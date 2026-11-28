"""Connect the native Energy dashboard to timestamped Flemish Energy readings."""
from datetime import UTC, datetime, time, timedelta

import voluptuous as vol
from homeassistant.components.energy.data import ENERGY_SOURCE_SCHEMA, async_get_manager
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.statistics import list_statistic_ids, statistics_during_period
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv, entity_registry as er

from .const import DOMAIN, ENTRY_KIND, FLUVIUS_METER
from .estimate import BRUSSELS
from .fluvius.const import CONF_METER_TYPE, METER_TYPE_GAS

IMPORT_FIELDS = ("stat_energy_from", "stat_cost", "entity_energy_price", "number_energy_price")
EXPORT_FIELDS = ("stat_energy_to", "stat_compensation", "entity_energy_price_export",
                 "number_energy_price_export")


def existing_source(source, replaced_ids):
    """Keep independent energy and power sources on partially replaced connections."""
    if source["type"] not in ("grid", "gas"):
        return source
    replace_import = source.get("stat_energy_from") in replaced_ids
    replace_export = source.get("stat_energy_to") in replaced_ids
    if not replace_import and not replace_export:
        return source
    if source["type"] == "gas":
        return None
    keep = source.copy()
    for fields, remove in ((IMPORT_FIELDS, replace_import), (EXPORT_FIELDS, replace_export)):
        if remove:
            for field in fields:
                keep[field] = None
    return keep if any(keep.get(key) for key in ("stat_energy_from", "stat_energy_to", "stat_rate", "power_config")) else None


def async_register_native_energy(hass):
    async def async_sync_native_energy(call):
        user_id = call.context.user_id
        user = await hass.auth.async_get_user(user_id) if user_id else None
        if not user or not user.is_admin:
            raise ServiceValidationError("An administrator is required to configure Energy")

        recorder = get_instance(hass)
        registry = er.async_get(hass)
        meters = []
        for entry in hass.config_entries.async_entries(DOMAIN):
            if entry.state is not ConfigEntryState.LOADED or entry.data.get(ENTRY_KIND) != FLUVIUS_METER:
                continue
            ledger = entry.runtime_data.coordinator.meter_statistics
            if not ledger or ledger.unit != "kWh":
                continue
            prefix = f"{DOMAIN}:{ledger.prefix}"
            gas = entry.data.get(CONF_METER_TYPE) == METER_TYPE_GAS
            source = {
                "type": "gas" if gas else "grid",
                "name": entry.title,
                "stat_energy_from": f"{prefix}_consumption_total",
            }
            if not gas:
                source["stat_energy_to"] = f"{prefix}_injection_total"
                source["cost_adjustment_day"] = 0
            meters.append((entry, prefix, source))

        if not meters:
            raise ServiceValidationError("No loaded Fluvius kWh meters were found")
        targets = {source[key] for _, _, source in meters
                   for key in ("stat_energy_from", "stat_energy_to") if key in source}
        metadata = await recorder.async_add_executor_job(list_statistic_ids, hass, targets)
        if not targets <= {item["statistic_id"] for item in metadata if item["has_sum"]}:
            raise ServiceValidationError("Wait for Recorder to finish importing Fluvius statistics")

        replaced = set()
        for entry, prefix, _ in meters:
            replaced.update(f"{prefix}_{metric}" for metric in (
                "consumption_total", "consumption_high", "consumption_low",
                "injection_total", "injection_high", "injection_low",
            ))
            replaced.update(item.entity_id for item in er.async_entries_for_config_entry(registry, entry.entry_id))

        manager = await async_get_manager(hass)
        current = (manager.data or {}).get("energy_sources", [])
        proposed = []
        for source in current:
            remaining = existing_source(source, replaced)
            if remaining is not None:
                proposed.append(remaining)
        proposed.extend(source for _, _, source in meters)
        proposed = ENERGY_SOURCE_SCHEMA(proposed)
        apply = call.data.get("apply", False)
        if apply and current != proposed:
            await manager.async_update({"energy_sources": proposed})

        yesterday = datetime.now(BRUSSELS).date() - timedelta(days=1)
        end = datetime.combine(yesterday + timedelta(days=1), time(), BRUSSELS).astimezone(UTC)
        start = datetime.combine(yesterday - timedelta(days=1), time(), BRUSSELS).astimezone(UTC)
        stats = await recorder.async_add_executor_job(
            statistics_during_period, hass, start, end, targets, "day", None, {"change"}
        )
        return {
            "applied": apply,
            "previous": current,
            "sources": manager.data["energy_sources"] if apply else proposed,
            "recent_recorder_usage": {
                identifier: [
                    {"date": datetime.fromtimestamp(row["start"], UTC).astimezone(BRUSSELS).date().isoformat(),
                     "kwh": row.get("change")} for row in rows
                ] for identifier, rows in stats.items()
            },
        }

    hass.services.async_register(
        DOMAIN, "sync_native_energy", async_sync_native_energy,
        schema=vol.Schema({vol.Optional("apply", default=False): cv.boolean}),
        supports_response=SupportsResponse.ONLY,
    )
