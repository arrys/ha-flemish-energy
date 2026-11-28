"""Correct a verified Fluvius archive jump in Recorder."""
from datetime import timedelta
from math import isclose

import voluptuous as vol
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.core import SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.util.dt import parse_datetime

from .const import DOMAIN


def async_register_statistics_repair(hass):
    async def async_remove_backfill_jump(call):
        user_id = call.context.user_id
        user = await hass.auth.async_get_user(user_id) if user_id else None
        if not user or not user.is_admin:
            raise ServiceValidationError("An administrator is required to correct Recorder statistics")

        start = parse_datetime(call.data["start_time"])
        if start is None or start.tzinfo is None or start.minute % 5 or start.second or start.microsecond:
            raise ServiceValidationError("Specify the start of the affected five-minute interval with a time zone")
        expected = call.data["recorded_jumps"]
        registry = er.async_get(hass)
        for entity in expected:
            registered = registry.async_get(entity)
            state = hass.states.get(entity)
            if not registered or registered.platform != DOMAIN or not state or (
                state.attributes.get("state_class") not in ("total", "total_increasing")
                or state.attributes.get("unit_of_measurement") != "kWh"
            ):
                raise ServiceValidationError("Only Flemish Energy cumulative kWh sensors can be corrected")

        recorder = get_instance(hass)
        records = await recorder.async_add_executor_job(
            statistics_during_period, hass, start, start + timedelta(minutes=5),
            set(expected), "5minute", None, {"change"},
        )
        actual = {}
        for entity, jump in expected.items():
            rows = records.get(entity, [])
            value = next((row.get("change") for row in rows if row.get("start") == start.timestamp()), None)
            if value is None or not isclose(value, jump, abs_tol=.01):
                raise ServiceValidationError("The recorded jump does not match the requested correction")
            actual[entity] = value
        for entity, jump in actual.items():
            recorder.async_adjust_statistics(entity, start, -jump, "kWh")
        return {"removed_kwh": actual, "start_time": start.isoformat()}

    hass.services.async_register(
        DOMAIN, "remove_backfill_jump", async_remove_backfill_jump,
        schema=vol.Schema({
            vol.Required("start_time"): cv.string,
            vol.Required("recorded_jumps"): vol.All(
                {cv.entity_id: vol.All(vol.Coerce(float), vol.Range(min=1))}, vol.Length(min=1)
            ),
        }),
        supports_response=SupportsResponse.ONLY,
    )
