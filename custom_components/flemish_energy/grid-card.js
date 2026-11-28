const labels = ["Day import", "Night import", "Day export", "Night export"];
const colors = ["#b45309", "#f5a623", "#075985", "#38bdf8"];

function summarize(days, gas = false) {
  const totals = { count: 0, imported: 0, exported: 0 };
  for (const { euros } of days) {
    if (euros.length !== (gas ? 1 : 4) || !euros.every(Number.isFinite)) continue;
    totals.count++;
    if (gas) {
      totals.imported += euros[0];
      continue;
    }
    totals.imported += euros[0] + euros[1];
    totals.exported += euros[2] + euros[3];
  }
  return totals;
}

class FlemishEnergyGridCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.combined = false;
    this.range = 30;
  }

  setConfig(config) {
    this.config = config;
    this.render();
  }

  render() {
    const { title, excl_vat: exclVat, gas = false } = this.config;
    const days = this.config.days.slice(-this.range);
    const combined = !gas && this.combined;
    const names = gas ? ["Gas usage and cost"] : combined ? ["Import total", "Export total"] : labels;
    const palette = combined ? [colors[0], colors[2]] : colors;
    const values = days.map(({ usage, euros }) => {
      const group = series => [0, 2].map(i =>
        series[i] == null || series[i + 1] == null ? null : series[i] + series[i + 1]);
      return combined ? [group(usage), group(euros)] : [usage, euros];
    });
    const scales = [0, 1].map(axis => {
      const points = values.flatMap(value => value[axis]).filter(Number.isFinite);
      const low = Math.min(0, ...points);
      const high = Math.max(0, ...points);
      return { low, span: high - low || 1 };
    });
    const y = (value, axis) => 223 - 190 * (value - scales[axis].low) / scales[axis].span;
    const step = 710 / days.length;
    const x = index => 65 + step * (index + .5);
    const barWidth = Math.min(5, step / (names.length + 1));
    const tickEvery = Math.max(1, Math.ceil(days.length / 6));
    const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" });
    const totals = summarize(days, gas);
    const amount = value => totals.count ? money.format(value) : "—";
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
    const grid = Array.from({ length: 5 }, (_, i) => {
      const row = 223 - i * 47.5;
      return `<path d="M65 ${row}H784"/><text x="59" y="${row+4}" text-anchor="end">${number.format(scales[0].low + scales[0].span*i/4)}</text><text x="790" y="${row+4}">${money.format(scales[1].low + scales[1].span*i/4)}</text>`;
    }).join("");
    const marks = values.map(([usage, euros], index) => {
      const bars = usage.map((value, i) => value == null ? "" :
        `<rect x="${x(index) + (i - names.length / 2)*barWidth}" y="${Math.min(y(value, 0), y(0, 0))}" width="${barWidth}" height="${Math.max(1, Math.abs(y(value, 0)-y(0, 0)))}" fill="${palette[i]}" opacity=".55"/>`).join("");
      const lines = euros.map((value, i) => {
        if (value == null) return "";
        const previous = values[index - 1]?.[1][i];
        const segment = previous == null ? "" :
          `<path d="M${x(index-1)} ${y(previous, 1)}L${x(index)} ${y(value, 1)}" stroke="${palette[i]}" stroke-width="2" fill="none"/>`;
        return segment + `<circle cx="${x(index)}" cy="${y(value, 1)}" r="2.5" fill="${palette[i]}"/>`;
      }).join("");
      const date = index % tickEvery === 0 && (index === 0 || days.length - 1 - index >= tickEvery / 2) || index === days.length - 1
        ? `<text x="${x(index)}" y="245" text-anchor="middle">${days[index].date.slice(5)}</text>` : "";
      return bars + lines + date;
    }).join("");
    this.shadowRoot.innerHTML = `
      <style>
        header, footer { padding: 12px 16px; }
        header { display:flex; justify-content:space-between; gap:12px; align-items:center; flex-wrap:wrap; }
        button { font:inherit; cursor:pointer; color:var(--primary-text-color); background:var(--secondary-background-color); border:1px solid var(--divider-color); border-radius:20px; padding:7px 12px; }
        button[aria-pressed=true] { border-color:var(--primary-color); }
        .plot { overflow-x:auto; padding:0 8px; }
        svg { display:block; width:100%; min-width:550px; }
        svg text { font:12px sans-serif; fill:var(--secondary-text-color); }
        .grid path { stroke:var(--divider-color); }
        .target { fill:transparent; cursor:crosshair; }
        .target:focus { fill:var(--primary-color); fill-opacity:.15; outline:none; }
        .legend { display:flex; flex-wrap:wrap; gap:6px 16px; margin:8px 0; }
        .summary { display:flex; flex-wrap:wrap; gap:12px 30px; margin:0; padding:4px 16px; }
        .summary dt, .coverage { color:var(--secondary-text-color); font-size:.85em; }
        .summary dd { margin:4px 0 0; font-size:1.2em; font-weight:600; }
        .coverage { padding:0 16px; }
        footer { font-size:.9em; }
      </style>
      <ha-card>
        <header><strong></strong>${gas ? "" : `<button class="combine" type="button" aria-pressed="${combined}">Combine day and night</button>`}</header>
        <div role="group" aria-label="Chart date range" style="padding:0 16px 8px">
          ${[7, 30, 90].map(range => `<button type="button" data-range="${range}" aria-pressed="${range === this.range}">${range} days</button>`).join(" ")}
        </div>
        <dl class="summary" aria-label="${this.range}-day estimates">
          <div><dt>${gas ? "Estimated gas cost" : "Import cost"}</dt><dd>${amount(totals.imported)}</dd></div>
          ${gas ? "" : `
          <div><dt>Export compensation</dt><dd>${amount(totals.exported)}</dd></div>
          <div><dt>Net cost</dt><dd>${amount(totals.imported - totals.exported)}</dd></div>`}
        </dl>
        <p class="coverage">${totals.count} of ${this.range} days included · Estimated at recorded ENGIE rates${exclVat ? " excl. VAT" : ""}</p>
        <div class="plot">
          <svg viewBox="0 0 865 252" role="group" aria-label="Daily energy and estimated euro amounts">
            <text x="36" y="17">kWh</text><text x="804" y="17">EUR</text>
            <g class="grid">${grid}</g>${marks}
            ${days.map((day, i) => `<rect class="target" x="${x(i)-step/2}" y="29" width="${step}" height="195" tabindex="0" data-day="${i}" aria-label="${day.date}"/>`).join("")}
          </svg>
        </div>
        <footer>Bars: meter readings. Lines: estimates using the day's average recorded ENGIE rates. Missing rate history leaves gaps.
          <div class="legend">${names.map((name, i) => `<span><b style="color:${palette[i]}">●</b> ${name}</span>`).join("")}</div>
          <div class="detail" aria-live="polite">Hover or focus a day to see its readings and estimates.</div>
        </footer>
      </ha-card>`;
    this.shadowRoot.querySelector("strong").textContent = title;
    const toggle = this.shadowRoot.querySelector(".combine");
    toggle?.addEventListener("click", () => {
      this.combined = !this.combined;
      this.render();
      this.shadowRoot.querySelector(".combine").focus();
    });
    const detail = this.shadowRoot.querySelector(".detail");
    for (const button of this.shadowRoot.querySelectorAll("[data-range]")) {
      button.addEventListener("click", () => {
        this.range = Number(button.dataset.range);
        this.render();
        this.shadowRoot.querySelector(`[data-range="${this.range}"]`).focus();
      });
    }
    for (const target of this.shadowRoot.querySelectorAll(".target")) {
      const index = Number(target.dataset.day);
      const [usage, euros] = values[index];
      const message = [days[index].date, ...names.map((name, i) =>
        `${name}: ${usage[i] == null ? "—" : number.format(usage[i]) + " kWh"} / ${euros[i] == null ? "—" : money.format(euros[i])}`)].join(" · ");
      target.setAttribute("aria-label", message);
      for (const event of ["pointerenter", "focus", "click"]) {
        target.addEventListener(event, () => { detail.textContent = message; });
      }
    }
  }
}

if (!customElements.get("flemish-energy-grid-card")) {
  customElements.define("flemish-energy-grid-card", FlemishEnergyGridCard);
}
