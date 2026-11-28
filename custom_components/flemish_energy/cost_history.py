"""Present published electricity costs as a compact 30-day table."""

from datetime import datetime

from .estimate import ELECTRICITY_PUBLICATION_GRACE_DAYS, day_window

METRICS = ("consumption_high", "consumption_low", "injection_high", "injection_low")


def cost_history_table(ledger, rates: dict[str, float], now: datetime) -> str:
    """Price days covered by the original meter readings."""
    lines = [
        "Estimated at current ENGIE rates. A dash means readings or a rate are unavailable.",
        "",
        "| Date | Day import cost | Night import cost | Day export credit | Night export credit |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for offset in range(1, 31):
        day, start, end = day_window(now, offset)
        numbers = ledger.published_electricity_day(start, end)
        if numbers and offset <= ELECTRICITY_PUBLICATION_GRACE_DAYS and (
            numbers.get("consumption_total") == 0 and numbers.get("injection_total") == 0
        ):
            numbers = None
        amounts = [
            f"€{numbers[metric] * rates[metric]:.2f}"
            if numbers is not None and metric in numbers and metric in rates else "—"
            for metric in METRICS
        ]
        lines.append(f"| {day:%d %b} | " + " | ".join(amounts) + " |")
    return "\n".join(lines)
