"""Present published electricity costs as a compact 30-day table."""

from collections import defaultdict
from datetime import UTC, date, datetime
from statistics import fmean

from .estimate import BRUSSELS, ELECTRICITY_PUBLICATION_GRACE_DAYS, day_window, finite_number

METRICS = ("consumption_high", "consumption_low", "injection_high", "injection_low")


def daily_tariff_rates(rows: list[dict]) -> dict[date, float]:
    """Average recorded hourly contract prices by Brussels calendar date."""
    days = defaultdict(list)
    for row in rows:
        timestamp = finite_number(row.get("start"))
        rate = finite_number(row.get("mean"))
        if timestamp is not None and rate is not None:
            day = datetime.fromtimestamp(timestamp, UTC).astimezone(BRUSSELS).date()
            days[day].append(rate)
    return {day: fmean(rates) for day, rates in days.items()}


def electricity_history(ledger, rates: dict[str, dict[date, float]], now: datetime) -> list[dict]:
    """Price days covered by the original meter readings."""
    days = []
    for offset in range(90, 0, -1):
        day, start, end = day_window(now, offset)
        numbers = ledger.published_electricity_day(start, end)
        if numbers and offset <= ELECTRICITY_PUBLICATION_GRACE_DAYS and (
            numbers.get("consumption_total") == 0 and numbers.get("injection_total") == 0
        ):
            numbers = None
        amounts = [
            numbers[metric] * rates[metric][day]
            if numbers is not None and metric in numbers and day in rates.get(metric, {}) else None
            for metric in METRICS
        ]
        days.append({"date": day.isoformat(), "usage": [numbers.get(metric) if numbers else None for metric in METRICS], "euros": amounts})
    return days
