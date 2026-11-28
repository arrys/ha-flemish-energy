"""Set up Flemish Energy."""

from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import ServiceValidationError

from .coordinator import create_coordinator
from .const import DOMAIN, ENTRY_KIND, FLUVIUS_METER, PIDPA_METER
from .dashboard import async_add_dashboard_source, async_remove_dashboard_source
from .engie_history import async_register_engie_history
from .fluvius import async_setup_entry as async_setup_meter
from .native_energy import async_register_native_energy
from .statistics_repair import async_register_statistics_repair


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Serve the dashboard card as a bundled frontend module."""
    url = "/flemish-energy-assets/grid-card.js"
    await hass.http.async_register_static_paths([
        StaticPathConfig(url, str(Path(__file__).with_name("grid-card.js")), False)
    ])
    add_extra_js_url(hass, f"{url}?v=0.4.40")

    async def async_read_bill_history(call: ServiceCall) -> dict:
        user_id = call.context.user_id
        user = await hass.auth.async_get_user(user_id) if user_id else None
        if user is None or not user.is_admin:
            raise ServiceValidationError("An administrator is required to read bill history")
        dashboard = hass.data.get(DOMAIN)
        if dashboard is None:
            return {}
        config = await dashboard.async_load(False)
        cards = [card for section in config["views"][0]["sections"] for card in section["cards"]]
        for card in cards:
            if "bill" not in card:
                continue
            peak = hass.states.get(card["peak_entity"])
            return {
                "electricity": card["bill"]["electricity"],
                "gas": card["bill"]["gas"],
                "peaks": peak.attributes.get("monthly_peaks_kw", {}) if peak else {},
                "period_selector": cards[0] if cards[0].get("type") == "energy-date-selection" else None,
                "period_panels": [
                    {"title": item["title"], "scope": item["period_scope"],
                     "reading_days": sum(any(value is not None for value in day["usage"])
                                         for day in item.get("days", [])),
                     "latest_reading": next(
                         (day for day in reversed(item.get("days", []))
                          if any(value is not None for value in day["usage"])), None
                     )}
                    for item in cards if "period_scope" in item and "title" in item
                ],
            }
        return {}

    hass.services.async_register(
        DOMAIN, "read_bill_history", async_read_bill_history, supports_response=SupportsResponse.ONLY
    )
    async_register_engie_history(hass)
    async_register_statistics_repair(hass)
    async_register_native_energy(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up the estimate sensor for this tariff."""
    if entry.data.get(ENTRY_KIND) == FLUVIUS_METER:
        return await async_setup_meter(hass, entry)
    if entry.data.get(ENTRY_KIND) == PIDPA_METER:
        async_add_dashboard_source(hass, entry)
        return True

    entry.runtime_data = create_coordinator(hass, entry)
    await entry.runtime_data.async_config_entry_first_refresh()
    await hass.config_entries.async_forward_entry_setups(entry, [Platform.SENSOR])
    async_add_dashboard_source(hass, entry)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload the estimate sensor."""
    if entry.data.get(ENTRY_KIND) == PIDPA_METER:
        async_remove_dashboard_source(hass, entry)
        return True
    if not await hass.config_entries.async_unload_platforms(entry, [Platform.SENSOR]):
        return False
    if entry.data.get(ENTRY_KIND) != FLUVIUS_METER:
        async_remove_dashboard_source(hass, entry)
    return True
