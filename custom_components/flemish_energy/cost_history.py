"""Present published electricity costs as a compact 30-day table."""

from base64 import b64encode
from datetime import datetime
from html import escape

from .estimate import ELECTRICITY_PUBLICATION_GRACE_DAYS, day_window

METRICS = ("consumption_high", "consumption_low", "injection_high", "injection_low")


def cost_history_chart(ledger, rates: dict[str, float], now: datetime) -> str | None:
    """Price days covered by the original meter readings."""
    days = []
    for offset in range(30, 0, -1):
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
        days.append((day, amounts))
    values = [amount for _, amounts in days for amount in amounts if amount is not None]
    if not values:
        return None
    low, high = min(0, min(values)), max(0, max(values))
    span = high - low or 1
    def y(value):
        return 220 - (value - low) * 190 / span

    colors = ("#b45309", "#f5a623", "#075985", "#38bdf8")
    labels = ("Day import", "Night import", "Day export", "Night export")
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 280" font-family="sans-serif">']
    svg.append('<rect width="840" height="280" rx="12" fill="#f8fafc"/>')
    for i in range(5):
        value = low + span * i / 4
        row = y(value)
        svg.append(f'<path d="M66 {row:.1f}H814" stroke="#cbd5e1"/>')
        svg.append(f'<text x="60" y="{row+4:.1f}" text-anchor="end" font-size="12" fill="#334155">€{value:.2f}</text>')
    for index, (day, amounts) in enumerate(days):
        x = 70 + index * 24.8
        if index % 5 == 0 or index == 29:
            svg.append(f'<text x="{x+9:.1f}" y="241" text-anchor="middle" font-size="11" fill="#334155">{day:%d %b}</text>')
        for series, amount in enumerate(amounts):
            if amount is None:
                continue
            baseline, point = y(0), y(amount)
            tip = escape(f"{day:%d %b}: {labels[series]} €{amount:.2f}")
            svg.append(f'<rect x="{x+series*5:.1f}" y="{min(baseline, point):.1f}" width="4" height="{max(1, abs(point-baseline)):.1f}" fill="{colors[series]}"><title>{tip}</title></rect>')
    for index, label in enumerate(labels):
        x = 100 + index * 175
        svg.append(f'<rect x="{x}" y="255" width="10" height="10" fill="{colors[index]}"/><text x="{x+16}" y="265" font-size="13" fill="#334155">{label}</text>')
    svg.append("</svg>")
    encoded = b64encode("".join(svg).encode()).decode()
    return f"data:image/svg+xml;base64,{encoded}"
