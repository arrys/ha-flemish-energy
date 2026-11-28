"""Present published electricity costs as a compact 30-day table."""

from datetime import datetime

from .estimate import ELECTRICITY_PUBLICATION_GRACE_DAYS, day_window

METRICS = ("consumption_high", "consumption_low", "injection_high", "injection_low")


def electricity_history(ledger, rates: dict[str, float], now: datetime) -> list[dict]:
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
            numbers[metric] * rates[metric]
            if numbers is not None and metric in numbers and metric in rates else None
            for metric in METRICS
        ]
        days.append({"date": day.isoformat(), "usage": [numbers.get(metric) if numbers else None for metric in METRICS], "euros": amounts})
    return days
