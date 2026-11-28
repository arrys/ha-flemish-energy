"""Provide a managed Lovelace view for verified Flemish Energy sources."""

import json
import logging
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.exc import SQLAlchemyError
from homeassistant.components import frontend
from homeassistant.components.lovelace import LOVELACE_DATA
from homeassistant.components.lovelace.dashboard import LovelaceConfig
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.statistics import list_statistic_ids, statistics_during_period
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.json import cached_json_fragment

from .const import DOMAIN, ENTRY_KIND, FLUVIUS_METER, PIDPA_METER, PRICE, STATISTIC, WATER_SENSOR
from .cost_history import daily_tariff_rates, electricity_history, gas_history
from .estimate import BRUSSELS, day_window
from .fluvius.const import CONF_METER_TYPE, GAS_DAY_START_HOUR, METER_TYPE_GAS
from .electricity import (
    SERIES, TARIFF_METRICS, electricity_meter, electricity_series, engie_tariff_entities,
)

LOGGER = logging.getLogger(__name__)

TITLE = "Energy & Costs"
PATH = "flemish-energy"
ICON = "mdi:transmission-tower"
WATER_ICON = "mdi:water"

ESTIMATES = """Each estimate values published usage for the displayed day at the current contract rate.

{% for entity in ENTITY_IDS %}
{% if state_attr(entity, 'flemish_energy_estimate') %}
{% set day = state_attr(entity, 'usage_date') %}
{% set usage = state_attr(entity, 'usage_kwh') %}
{% set rate = state_attr(entity, 'rate_eur_per_kwh') %}

**{{ (state_attr(entity, 'friendly_name') or entity) | e }}**{% if day %} · {{ day }}{% endif %}

{% if has_value(entity) and usage is not none and rate is not none %}
**€{{ '%.2f' | format(states(entity) | float) }}** · {{ usage | round(3) }} kWh × €{{ rate }}/kWh
{% elif usage is none and (day or rate is not none) %}
Waiting for published readings.
{% elif rate is none and day %}
Waiting for the ENGIE rate.
{% else %}
Estimate unavailable.
{% endif %}
{% endif %}
{% else %}
Add a meter and rate through the Flemish Energy setup wizard.
{% endfor %}
"""

class EnergyCostsDashboard(LovelaceConfig):
    """Build the dashboard from the integration's loaded entries."""

    def __init__(self, hass: HomeAssistant, path: str) -> None:
        super().__init__(
            hass,
            path,
            {
                "id": path,
                "title": TITLE,
                "icon": ICON,
                "mode": "yaml",
                "require_admin": False,
                "show_in_sidebar": True,
            },
        )
        self.sources: dict[str, ConfigEntry] = {}

    @property
    def mode(self) -> str:
        """Expose the integration-managed view as read-only in Lovelace."""
        return "yaml"

    async def async_get_info(self) -> dict[str, Any]:
        return {"mode": self.mode, "views": 1}

    async def async_load(self, force: bool) -> dict[str, Any]:
        charts = []
        other_estimates = []
        electricity = {}
        water_cards = []
        for entry in sorted(self.sources.values(), key=lambda item: item.title.casefold()):
            if entry.data.get(ENTRY_KIND) == PIDPA_METER:
                entity_id = entry.data[WATER_SENSOR]
                water_cards.append({
                    "type": "tile", "entity": entity_id, "name": entry.title, "icon": WATER_ICON,
                })
                water_cards.append(await self._async_usage_chart(entity_id, entry.title, unit="m³"))
                continue
            if meter := electricity_meter(entry.data[STATISTIC]):
                electricity.setdefault(meter, []).append(entry)
            else:
                charts.append(await self._async_usage_chart(entry.data[STATISTIC], entry.title))
                if entity_id := er.async_get(self.hass).async_get_entity_id(
                    "sensor", DOMAIN, f"{entry.entry_id}_estimate"
                ):
                    other_estimates.append(entity_id)

        sections = []
        electricity_cards = await self._async_electricity_cards(electricity) if electricity else []
        gas_cards = await self._async_gas_cards()
        grid = [card for card in electricity_cards if "days" in card and "series" not in card]
        peaks = [card["peak_entity"] for card in electricity_cards if "peak_entity" in card]
        if len(grid) == len(peaks) == len(gas_cards) == 1 and len(electricity) == 1:
            sections.append({
                "type": "grid", "column_span": 2,
                "cards": [{
                    "type": "custom:flemish-energy-grid-card",
                    "title": "Total bill estimate",
                    "bill": {
                        "electricity": grid[0]["days"],
                        "gas": gas_cards[0]["days"],
                    },
                    "peak_entity": peaks[0],
                    "grid_options": {"columns": "full"},
                }],
            })
        if electricity_cards:
            sections.append({
                "type": "grid",
                "column_span": 2,
                "cards": electricity_cards,
            })
        if gas_cards:
            sections.append({"type": "grid", "column_span": 2, "cards": gas_cards})
        if charts:
            sections.append({
                "type": "grid",
                "cards": [
                    {"type": "heading", "heading": "Published usage"},
                    *charts,
                ],
            })
        if other_estimates:
            sections.append({
                "type": "grid",
                "cards": [
                    {"type": "heading", "heading": "Current-rate estimates"},
                    {
                        "type": "markdown",
                        "content": ESTIMATES.replace("ENTITY_IDS", json.dumps(other_estimates)),
                        "grid_options": {"columns": "full"},
                    },
                ],
            })
        if water_cards:
            sections.append({
                "type": "grid",
                "cards": [
                    {"type": "heading", "heading": "Water usage", "icon": WATER_ICON},
                    *water_cards,
                ],
            })

        period_cards = [
            card for section in sections for card in section["cards"]
            if "bill" in card or "days" in card
        ]
        available_dates = sorted({
            point["date"]
            for card in period_cards
            for point in card.get("days", ())
            if any(value is not None for value in point["usage"])
        })
        if period_cards:
            for card in period_cards:
                card["period_scope"] = self.url_path
            sections.insert(0, {
                "type": "grid", "column_span": 2,
                "cards": [{
                    "type": "custom:flemish-energy-grid-card",
                    "period_selector": available_dates,
                    "period_scope": self.url_path,
                    "grid_options": {"columns": "full"},
                }],
            })

        return {
            "title": TITLE,
            "views": [
                {
                    "title": TITLE,
                    "path": "energy",
                    "icon": ICON,
                    "type": "sections",
                    "max_columns": 2,
                    "sections": sections,
                },
            ],
        }

    async def _async_electricity_cards(
        self, meters: dict[str, list[ConfigEntry]]
    ) -> list[dict[str, Any]]:
        """Build one import/export chart per meter from existing Recorder sources."""
        candidates = {f"{meter}_{metric}" for meter in meters for metric in SERIES}
        available = {entry.data[STATISTIC] for entries in meters.values() for entry in entries}
        try:
            metadata = await get_instance(self.hass).async_add_executor_job(
                list_statistic_ids, self.hass, candidates
            )
            available.update(item["statistic_id"] for item in metadata if item["has_sum"])
        except (HomeAssistantError, SQLAlchemyError, ValueError):
            LOGGER.debug("Could not discover related electricity statistics", exc_info=True)

        cards: list[dict[str, Any]] = [
            {"type": "heading", "heading": "Electricity", "icon": ICON},
        ]
        for meter, entries in meters.items():
            meter_id = meter.split(":", 1)[1].split("_electricity_", 1)[0]
            title = (
                "Grid import and export"
                if len(meters) == 1
                else f"Grid import and export · Meter …{meter_id[-4:].upper()}"
            )
            tariffs, tax = engie_tariff_entities(
                self.hass, meter, (entry.data[PRICE] for entry in entries)
            )
            rate_entities = {
                metric: tariffs[tariff]
                for metric, tariff in TARIFF_METRICS.items()
                if tariff in tariffs
            }
            meter_entry = self._electricity_entry(meter)
            if meter_entry:
                ledger = meter_entry.runtime_data.coordinator.meter_statistics
                now = datetime.now(UTC)
                rates = await self._async_tariff_history(rate_entities, now)
                cards.append({
                    "type": "custom:flemish-energy-grid-card",
                    "title": title,
                    "days": electricity_history(ledger, rates, now),
                    "excl_vat": bool(tax),
                    "grid_options": {"columns": "full"},
                })
                peak = er.async_get(self.hass).async_get_entity_id(
                    "sensor", DOMAIN, f"{meter_entry.entry_id}_peak_power"
                )
                if peak:
                    cards.append({
                        "type": "custom:flemish-energy-grid-card",
                        "title": "Monthly electricity peak",
                        "peak_entity": peak,
                        "grid_options": {"columns": "full"},
                    })
                if rate_entities:
                    days = sorted({day for values in rates.values() for day in values})
                    cards.append({
                        "type": "custom:flemish-energy-grid-card",
                        "title": "ENGIE tariff history",
                        "series": [SERIES[metric][0] for metric in rate_entities],
                        "unit": "€/kWh",
                        "average": True,
                        "days": [
                            {"date": day.isoformat(),
                             "usage": [rates.get(metric, {}).get(day) for metric in rate_entities],
                             "euros": []}
                            for day in days
                        ],
                        "grid_options": {"columns": "full"},
                    })
            else:
                cards.append(await self._async_usage_chart(
                    entries[0].data[STATISTIC], title, entities=electricity_series(meter, available)
                ))
        return cards

    async def _async_gas_cards(self) -> list[dict[str, Any]]:
        """Build gas charts from configured Fluvius meters and matching ENGIE rates."""
        cards = []
        now = datetime.now(UTC)
        for entry in self.hass.config_entries.async_entries(DOMAIN):
            if (
                entry.state is not ConfigEntryState.LOADED
                or entry.data.get(ENTRY_KIND) != FLUVIUS_METER
                or entry.data.get(CONF_METER_TYPE) != METER_TYPE_GAS
            ):
                continue
            ledger = entry.runtime_data.coordinator.meter_statistics
            if not ledger or ledger.unit != "kWh":
                continue
            tariffs, tax = engie_tariff_entities(self.hass, f"{DOMAIN}:{ledger.prefix}", ())
            entity = tariffs.get(("offtake", "total_hours"))
            rates = await self._async_tariff_history(
                {"gas": entity} if entity else {}, now, start_hour=GAS_DAY_START_HOUR
            )
            cards.append({
                "type": "custom:flemish-energy-grid-card",
                "title": f"Gas usage and estimated cost · {entry.title}",
                "gas": True,
                "days": gas_history(ledger, rates.get("gas", {}), now, GAS_DAY_START_HOUR),
                "excl_vat": bool(tax),
                "grid_options": {"columns": "full"},
            })
        return cards

    async def _async_tariff_history(
        self, entities: dict[str, str], now: datetime, *, start_hour: int = 0
    ) -> dict:
        if not entities:
            return {}
        _, start, _ = day_window(now, 367 if start_hour else 366)
        _, midnight, tomorrow = day_window(now, 0)
        end = tomorrow if start_hour else midnight
        try:
            rows = await get_instance(self.hass).async_add_executor_job(
                statistics_during_period, self.hass, start, end, set(entities.values()),
                "hour", None, {"mean"},
            )
        except (HomeAssistantError, SQLAlchemyError, ValueError):
            LOGGER.debug("Could not load ENGIE tariff history", exc_info=True)
            return {}
        return {
            metric: daily_tariff_rates(rows.get(entity, []), start_hour)
            for metric, entity in entities.items()
        }

    def _electricity_entry(self, meter: str) -> ConfigEntry | None:
        for entry in self.hass.config_entries.async_entries(DOMAIN):
            if entry.data.get(ENTRY_KIND) != FLUVIUS_METER or entry.state is not ConfigEntryState.LOADED:
                continue
            ledger = entry.runtime_data.coordinator.meter_statistics
            if ledger and f"{DOMAIN}:{ledger.prefix}" == meter:
                return entry
        return None

    async def _async_usage_chart(
        self, source: str, title: str, *, unit: str = "kWh", entities: list | None = None
    ) -> dict[str, Any]:
        series = entities or [{"entity": source, "name": title}]
        ids = [item["entity"] for item in series]
        now = datetime.now(UTC)
        _, start, _ = day_window(now, 366)
        _, end, _ = day_window(now, 0)
        points = {}
        try:
            rows = await get_instance(self.hass).async_add_executor_job(
                statistics_during_period, self.hass, start, end, set(ids), "day", None, {"change"}
            )
            for i, entity in enumerate(ids):
                for row in rows.get(entity, []):
                    if row.get("start") is None or row.get("change") is None:
                        continue
                    day = datetime.fromtimestamp(row["start"], UTC).astimezone(BRUSSELS).date().isoformat()
                    points.setdefault(day, [None] * len(ids))[i] = row["change"]
        except (HomeAssistantError, SQLAlchemyError, ValueError):
            LOGGER.debug("Could not load usage statistics", exc_info=True)
        return {
            "type": "custom:flemish-energy-grid-card",
            "title": title,
            "series": [item["name"] for item in series],
            "unit": unit,
            "days": [{"date": day, "usage": values, "euros": []} for day, values in sorted(points.items())],
            "grid_options": {"columns": "full"},
        }

    async def async_json(self, force: bool):
        return cached_json_fragment(await self.async_load(force))

    @callback
    def async_add_source(self, entry: ConfigEntry) -> None:
        self.sources[entry.entry_id] = entry
        self._config_updated()

    @callback
    def async_remove_source(self, entry: ConfigEntry) -> None:
        self.sources.pop(entry.entry_id, None)
        self._config_updated()


@callback
def async_add_dashboard_source(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Register one sidebar panel and attach the loaded source."""
    if dashboard := hass.data.get(DOMAIN):
        dashboard.async_add_source(entry)
        return

    dashboards = hass.data[LOVELACE_DATA].dashboards
    path = PATH
    suffix = 2
    while path in dashboards or frontend.async_panel_exists(hass, path):
        path = f"{PATH}-{suffix}"
        suffix += 1

    dashboard = EnergyCostsDashboard(hass, path)
    dashboards[path] = dashboard
    try:
        frontend.async_register_built_in_panel(
            hass,
            "lovelace",
            frontend_url_path=path,
            sidebar_title=TITLE,
            sidebar_icon=ICON,
            show_in_sidebar=True,
            config={"mode": dashboard.mode},
        )
    except ValueError:
        dashboards.pop(path)
        raise

    hass.data[DOMAIN] = dashboard
    dashboard.async_add_source(entry)


@callback
def async_remove_dashboard_source(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove the source and unregister the owned panel after the last unload."""
    dashboard = hass.data[DOMAIN]
    dashboard.async_remove_source(entry)
    if dashboard.sources:
        return

    hass.data.pop(DOMAIN)
    hass.data[LOVELACE_DATA].dashboards.pop(dashboard.url_path)
    frontend.async_remove_panel(hass, dashboard.url_path)
