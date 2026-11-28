"""Keep authenticated ENGIE history separate from Fluvius billing inputs."""
from asyncio import Lock
from datetime import UTC, datetime, time, timedelta
from math import isfinite

import voluptuous as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store

from .const import DOMAIN, ENTRY_KIND, FLUVIUS_METER
from .estimate import BRUSSELS
from .fluvius.const import CONF_EAN, CONF_METER_TYPE, GAS_DAY_START_HOUR, METER_TYPE_GAS

STREAMS = {
    "electricity": ("import", "export"),
    "gas": ("gas",),
}


def number(obj, name):
    value = getattr(obj, name, None)
    return value if isinstance(value, (float, int)) and isfinite(value) else None


def supplier_rows(items, begin, finish, daily=False):
    for item in items:
        if item.start.tzinfo is None or item.end.tzinfo is None:
            continue
        start, end = item.start.astimezone(UTC), item.end.astimezone(UTC)
        durations = (23, 24, 25) if daily else (1,)
        if not (begin <= start < end <= finish and (end - start) / timedelta(hours=1) in durations):
            continue
        if start.minute or start.second or start.microsecond:
            continue
        key = start.isoformat() + "/" + end.isoformat() if daily else start.isoformat()
        yield key, {
            "import": [number(getattr(item.energy, "offtake", None), "kwh_sum"),
                       number(getattr(item.costs, "offtake", None), "amount_sum"), item.partial_data],
            "export": [number(getattr(item.energy, "injection", None), "kwh_sum"),
                       number(getattr(item.costs, "injection", None), "amount_sum"), item.partial_data],
            "gas": [number(item.gas, "kwh"), number(item.gas, "cost"), item.partial_data],
        }


def boundary(day, hour=0):
    return datetime.combine(day, time(hour), BRUSSELS).astimezone(UTC)


def compare(ledger, hours, daily, stream, start, end):
    hour = GAS_DAY_START_HOUR if stream == "gas" else 0
    first, last = boundary(start, hour).isoformat(), boundary(end, hour).isoformat()
    candidates = [values for stamp, values in hours.items() if first <= stamp < last]
    readings = [row for row in candidates if len(row) < 3 or not row[2]]
    days = {
        key: row for key, row in daily.items()
        if boundary(start).isoformat() <= key.split("/")[0] < boundary(end).isoformat() and not row[2]
    }
    day_costs = [row[1] for row in days.values() if row[1] is not None]
    costs = [row[1] for row in readings if row[1] is not None]
    pairs = []
    key = "injection_total" if stream == "export" else "consumption_total"
    aligned_gas = 0
    for i in range((end - start).days):
        day = start + timedelta(days=i)
        left, right = boundary(day, hour), boundary(day + timedelta(days=1), hour)
        count = int((right - left) / timedelta(hours=1))
        rows = [hours.get((left + timedelta(hours=j)).isoformat(), [None]) for j in range(count)]
        slots = [row[0] if len(row) < 3 or not row[2] else None for row in rows]
        if any(value is None for value in slots):
            aggregate = days.get(left.isoformat() + "/" + right.isoformat())
            if aggregate and aggregate[0] is not None:
                slots = [aggregate[0]]
            elif stream == "gas":
                left, right = boundary(day), boundary(day + timedelta(days=1))
                aggregate = days.get(left.isoformat() + "/" + right.isoformat())
                if not aggregate or aggregate[0] is None:
                    continue
                slots = [aggregate[0]]
            else:
                continue
        meter = ledger.published_electricity_day(left, right)
        if meter is not None and key in meter:
            pairs.append((day.isoformat(), sum(slots), meter[key]))
            aligned_gas += stream == "gas" and left.astimezone(BRUSSELS).hour == 0
    return {
        "usage_hours": sum(row[0] is not None for row in readings),
        "partial_hours": len(candidates) - len(readings),
        "cost_hours": len(costs),
        "daily_usage_days": sum(row[0] is not None for row in days.values()),
        "daily_cost_days": len(day_costs),
        "reported_eur": round(sum(day_costs or costs), 4) if day_costs or costs else None,
        "cost_source": "daily" if day_costs else "hourly" if costs else None,
        "matched_days": len(pairs),
        "engie_kwh": round(sum(a for _, a, _ in pairs), 4) if pairs else None,
        "fluvius_kwh": round(sum(b for _, _, b in pairs), 4) if pairs else None,
        "days_different_by_over_0_01_kwh": sum(abs(a-b) > .01 for _, a, b in pairs),
        "first_matched_date": pairs[0][0] if pairs else None,
        "last_matched_date": pairs[-1][0] if pairs else None,
        "midnight_aligned_gas_days": aligned_gas,
        "supplier_days": [
            {"start": bounds.split("/")[0], "end": bounds.split("/")[1], "kwh": row[0]}
            for bounds, row in sorted(days.items()) if row[0] is not None
        ] if stream == "gas" else [],
        "daily_differences": [
            {"date": day, "engie_kwh": round(a, 4), "fluvius_kwh": round(b, 4)}
            for day, a, b in pairs
        ],
    }


def matched_groups(hass):
    agreements = {}
    for entry in hass.config_entries.async_entries("engie_be"):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        runtime = entry.runtime_data
        for ban, household in getattr(runtime, "households", {}).items():
            for ean in getattr(household.prices.data, "eans", ()):
                agreements.setdefault(ean[:18], []).append((entry.entry_id, ban, runtime.relations.client))
    meters = {}
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED and entry.data.get(ENTRY_KIND) == FLUVIUS_METER:
            meters.setdefault(entry.data.get(CONF_EAN), []).append(entry)
    groups = {}
    for ean, entries in meters.items():
        matches = agreements.get(ean, [])
        if len(entries) != 1 or len(matches) != 1:
            continue
        entry = entries[0]
        ledger = entry.runtime_data.coordinator.meter_statistics
        fuel = "gas" if entry.data.get(CONF_METER_TYPE) == METER_TYPE_GAS else "electricity"
        if ledger and ledger.unit == "kWh":
            account, ban, client = matches[0]
            group = groups.setdefault((account, ban), (client, []))
            group[1].append((ean, fuel, ledger))
    return groups


def async_register_engie_history(hass):
    store = Store(hass, 1, f"{DOMAIN}.engie_history")
    report_store = Store(hass, 1, f"{DOMAIN}.engie_history_report")
    lock = Lock()

    async def async_import(call):
        from aioengiebelgium import EngieBeError, UsageGranularity

        user_id = call.context.user_id
        user = await hass.auth.async_get_user(user_id) if user_id else None
        if not user or not user.is_admin:
            raise ServiceValidationError("An administrator is required to import ENGIE history")
        today = datetime.now(BRUSSELS).date()
        end = call.data.get("end_date", today)
        start = call.data.get("start_date", end - timedelta(days=30))
        if end > today or not 0 < (end - start).days <= 366:
            raise ServiceValidationError("Select a past range between 1 and 366 days")
        daily = call.data.get("resolution", "hourly") == "daily"
        groups = matched_groups(hass)
        if not groups:
            raise ServiceValidationError("No unambiguous ENGIE agreement and Fluvius meter match")
        async with lock:
            data = await store.async_load() or {}
            result = []
            source_rows = accepted_rows = partial_rows = 0
            for (_, ban), (client, links) in groups.items():
                for i in range(0, (end - start).days, 30):
                    left = start + timedelta(days=i)
                    right = min(end, left + timedelta(days=30))
                    try:
                        # ENGIE can omit older agreements unless simulations are requested.
                        # Only actual energy and cost fields are read below.
                        response = await client.async_get_usage_details(
                            ban, left, right,
                            granularity=UsageGranularity.DAILY if daily else UsageGranularity.HOURLY,
                            include_simulation=True
                        )
                    except EngieBeError as err:
                        raise ServiceValidationError("ENGIE could not supply historical usage") from err
                    source_rows += len(response.items)
                    rows = dict(supplier_rows(response.items, boundary(left), boundary(right), daily))
                    accepted_rows += sum(any(any(value is not None for value in values[:2]) and not values[2]
                                             for values in row.values()) for row in rows.values())
                    partial_rows += sum(item.partial_data for item in response.items)
                    for ean, fuel, _ in links:
                        stored = data.setdefault(ean, {})
                        for stream in STREAMS[fuel]:
                            destination = stored.setdefault("daily", {}) if daily else stored
                            hours = destination.setdefault(stream, {})
                            for stamp, values in rows.items():
                                if any(value is not None for value in values[stream][:2]):
                                    hours[stamp] = values[stream]
                for ean, fuel, ledger in links:
                    result.append({"meter_suffix": ean[-4:], "streams": {
                        stream: compare(ledger, data[ean].get(stream, {}),
                                        data[ean].get("daily", {}).get(stream, {}), stream, start, end)
                        for stream in STREAMS[fuel]
                    }})
            report = {"start": start.isoformat(), "end_exclusive": end.isoformat(), "meters": result,
                      "source_rows": source_rows, "actual_rows": accepted_rows, "partial_rows": partial_rows,
                      "resolution": "daily" if daily else "hourly"}
            await store.async_save(data)
            await report_store.async_save(report)
        return report

    hass.services.async_register(
        DOMAIN, "import_engie_history", async_import,
        schema=vol.Schema({
            vol.Optional("start_date"): cv.date, vol.Optional("end_date"): cv.date,
            vol.Optional("resolution"): vol.In(("hourly", "daily")),
        }),
        supports_response=SupportsResponse.ONLY,
    )
