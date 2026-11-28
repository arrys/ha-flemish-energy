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

// February 2026 ENGIE Easy Vast residential tariff card, Fluvius Zenne-Dijle.
const billTariff = {
  start: "2026-02-07",
  end: "2026-12-31",
  electricity: { day: .1625722, night: .1315036, export: .01732, certificates: .01582,
    network: .0587156, capacity: 59.4902, networkCap: .3472738,
    contribution: .0020417, excise: .0503288, supplierFixed: 69, metering: 18.92 },
  gas: { energy: .048601, contribution: .0010577, exciseLow: .0087238, exciseHigh: .0096229,
    supplierFixed: 55, metering: 18.92 },
};

function estimateBill({ electricity, gas }, peaks, annualGas, fund, period) {
  const gasDays = new Map(gas.map(day => [day.date, day.usage[0]]));
  const selected = electricity.filter(day => day.date.startsWith(period));
  const inTariff = selected.filter(({date}) => date >= billTariff.start && date <= billTariff.end);
  const electricityDays = inTariff.filter(({usage}) => usage.length === 4 && usage.every(Number.isFinite));
  const gasCount = inTariff.filter(({date}) => Number.isFinite(gasDays.get(date))).length;
  const days = electricityDays.filter(({date}) => Number.isFinite(gasDays.get(date)));
  const latest = days.at(-1)?.date.slice(0, 7);
  const months = Object.entries(peaks).filter(([month, kw]) =>
    month <= latest && Number.isFinite(kw)).sort(([a], [b]) => a.localeCompare(b)).slice(-12);
  if (!days.length || !months.length) return null;

  const sums = [0, 0, 0, 0];
  let gasKwh = 0;
  let fundCharge = 0;
  for (const { date, usage } of days) {
    usage.forEach((value, i) => { sums[i] += value; });
    gasKwh += gasDays.get(date);
    const [year, month] = date.split("-").map(Number);
    fundCharge += fund / new Date(Date.UTC(year, month, 0)).getUTCDate();
  }
  const [day, night, dayExport, nightExport] = sums;
  const kwh = day + night;
  const factor = days.length / 365;
  const e = billTariff.electricity;
  const g = billTariff.gas;
  const averagePeak = months.reduce((total, [, kw]) => total + Math.max(2.5, kw), 0) / months.length;
  const network = kwh * e.network;
  const capacity = averagePeak * e.capacity * factor;
  const capCredit = Math.max(0, network + capacity - kwh * e.networkCap);
  const electricityRows = [
    ["Energy and green certificates", day * e.day + night * e.night + kwh * e.certificates],
    ["Usage-based network charge", network],
    ["Capacity tariff", capacity],
    ["Network tariff cap adjustment", -capCredit],
    ["Supplier and metering fees", (e.supplierFixed + e.metering) * factor],
    ["Levies and energy fund", (e.contribution + e.excise) * kwh + fundCharge],
    ["Export compensation", -(dayExport + nightExport) * e.export],
    ["Welcome usage discount", -kwh * .044],
    ["Welcome fixed-fee discount", -e.supplierFixed * factor],
  ];
  const [gasNetworkFixed, gasNetworkRate] = annualGas <= 5000 ? [18.40, .02602] :
    annualGas <= 150000 ? [97.72, .01017] : [660.65, .00641];
  const lowShare = annualGas <= 12000 ? 1 : 12000 / annualGas;
  const gasRows = [
    ["Energy", gasKwh * g.energy],
    ["Network charge", gasNetworkFixed * factor + gasNetworkRate * gasKwh],
    ["Supplier and metering fees", (g.supplierFixed + g.metering) * factor],
    ["Levies", gasKwh * (g.contribution + g.exciseLow * lowShare + g.exciseHigh * (1 - lowShare))],
    ["Welcome usage discount", -gasKwh * .0133],
    ["Welcome fixed-fee discount", -g.supplierFixed * factor],
  ];
  const sum = rows => rows.reduce((total, [, amount]) => total + amount, 0);
  return { days: days.length, electricityDays: electricityDays.length, gasDays: gasCount, latest: days.at(-1).date, averagePeak, months: months.length,
    electricityRows, gasRows, electricity: sum(electricityRows), gas: sum(gasRows) };
}

function forecastBill(bill, peaks, annualGas, fund, month) {
  const period = month ?? billTariff.end.slice(0, 4);
  const current = estimateBill(bill, peaks, annualGas, fund, period);
  const monthEnd = month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
    .toISOString().slice(0, 10) : billTariff.end;
  if (!current) return null;
  const end = monthEnd < billTariff.end ? monthEnd : billTariff.end;
  if (current.latest >= end) return null;

  const projected = { electricity: [...bill.electricity], gas: [...bill.gas] };
  const seasonality = new Set();
  const forecastDays = [];
  for (let date = new Date(current.latest + "T00:00:00Z");;) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.toISOString().slice(0, 10);
    if (day > end) break;
    forecastDays.push(day);
  }
  const cutoff = new Date(current.latest + "T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - 29);
  for (const fuel of ["electricity", "gas"]) {
    const complete = bill[fuel].filter(({usage}) => usage.every(Number.isFinite));
    const recent = complete.filter(({date}) => date >= cutoff.toISOString().slice(0, 10) && date <= current.latest);
    if (recent.length < 14) return null;
    const average = recent[0].usage.map((_, i) => recent.reduce((sum, day) => sum + day.usage[i], 0) / recent.length);
    const prior = new Map(complete.map(({date, usage}) => [date, usage]));
    const priorYear = date => Number(date.slice(0, 4)) - 1 + date.slice(4);
    const baseline = recent.map(({date}) => prior.get(priorYear(date))).filter(Boolean);
    // A zero-only baseline cannot be used to calculate a seasonal ratio.
    const baselineImport = baseline.reduce((sum, row) => sum + row[0] + (row[1] ?? 0), 0);
    const seasonal = baseline.length >= 14 && baselineImport > 0;
    const scale = seasonal ? (average[0] + (average[1] ?? 0)) / (baselineImport / baseline.length) : 0;
    const known = new Set(complete.map(({date}) => date));
    for (const date of forecastDays) {
      if (known.has(date)) continue;
      const history = seasonal ? prior.get(priorYear(date)) : null;
      if (history) seasonality.add(fuel);
      projected[fuel].push({ date, usage: history ? history.map(value => value * scale) : average });
    }
    // Remove unavailable rows replaced by projections and retain chronological order.
    projected[fuel] = [...new Map(projected[fuel].map(day => [day.date, day])).values()]
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  const total = estimateBill(projected, peaks, annualGas, fund, period);
  return { ...total, start: forecastDays[0], end, forecastDays: forecastDays.length, seasonality: [...seasonality] };
}

const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit",
});
const intervalTime = new Intl.DateTimeFormat(undefined, {
  timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset",
});

function usagePrice(fuel, usage, annualGas) {
  if (!usage || !usage.every(Number.isFinite)) return null;
  const e = billTariff.electricity;
  const g = billTariff.gas;
  const [day, night, dayExport, nightExport] = usage;
  const gasNetwork = annualGas <= 5000 ? .02602 : annualGas <= 150000 ? .01017 : .00641;
  const lowShare = annualGas <= 12000 ? 1 : 12000 / annualGas;
  return fuel === "electricity"
    ? day * e.day + night * e.night + (day + night) *
      (e.certificates + e.network + e.contribution + e.excise - .044) - (dayExport + nightExport) * e.export
    : day * (g.energy + gasNetwork + g.contribution + g.exciseLow * lowShare + g.exciseHigh * (1 - lowShare) - .0133);
}

function usageCosts(bill, annualGas, resolution, date) {
  const minutes = resolution === "quarter" ? 15 : 60;
  const slots = new Map();
  for (const [fuel, intervals, native] of [
    ["electricity", bill.electricity_intervals, 15],
    ["gas", minutes === 60 ? bill.gas_intervals : [], 60],
  ]) {
    for (const { start, end, usage } of intervals) {
      const instant = Date.parse(start);
      if ((Date.parse(end) - instant) / 60000 !== native || !usage.every(Number.isFinite)) continue;
      const dateKey = localDate.format(new Date(instant));
      if (dateKey !== date || dateKey < billTariff.start || dateKey > billTariff.end) continue;
      const slot = Math.floor(instant / (minutes * 60000)) * minutes * 60000;
      if (!slots.has(slot)) slots.set(slot, { electricity: [], gas: [] });
      const cost = usagePrice(fuel, usage, annualGas);
      slots.get(slot)[fuel].push(cost);
    }
  }
  return [...slots].sort(([a], [b]) => a - b).map(([time, slot]) => ({
    time,
    electricity: slot.electricity.length === minutes / 15 ? slot.electricity.reduce((a, b) => a + b, 0) : null,
    gas: slot.gas.length === 1 ? slot.gas[0] : null,
  }));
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

  set hass(hass) {
    const entity = this.config?.peak_entity;
    if (!entity) return;
    const state = hass.states[entity];
    if (state === this.peakState) return;
    this.peakState = state;
    this.render();
  }

  renderBill() {
    const key = "flemish-energy-bill-easy-vast-2026";
    const settings = JSON.parse(localStorage.getItem(key) ?? "null");
    const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" });
    const peaks = this.peakState?.attributes?.monthly_peaks_kw ?? {};
    const bill = this.config.bill;
    const inTariff = date => date >= billTariff.start && date <= billTariff.end;
    const dayOptions = [...new Set([...bill.electricity, ...bill.gas]
      .filter(({date, usage}) => inTariff(date) && usage.every(Number.isFinite))
      .map(({date}) => date))].sort().reverse();
    const intervalDates = [...new Set([...bill.electricity_intervals, ...bill.gas_intervals]
      .map(({start}) => localDate.format(new Date(start))).filter(inTariff))].sort().reverse();
    const annualGas = settings?.annualGas ?? 0;
    const choices = {
      year: [...new Set(dayOptions.map(date => date.slice(0, 4)))],
      month: [...new Set(dayOptions.map(date => date.slice(0, 7)))],
      day: dayOptions,
      hour: intervalDates.filter(date => usageCosts(bill, annualGas, "hour", date)
        .some(row => row.electricity != null || row.gas != null)),
      quarter: intervalDates.filter(date => usageCosts(bill, annualGas, "quarter", date)
        .some(row => row.electricity != null)),
    };
    const view = choices[this.billView]?.length ? this.billView : "year";
    const subdaily = view === "hour" || view === "quarter";
    const options = choices[view];
    const selection = options.includes(this.billSelection) ? this.billSelection : options[0];
    const result = settings && (view === "year" || view === "month") && selection
      ? estimateBill(bill, peaks, annualGas, settings.fund, selection) : null;
    const forecast = result && choices[view][0] === selection
      ? forecastBill(bill, peaks, annualGas, settings.fund, view === "month" ? selection : undefined) : null;
    const daily = settings && view === "day" && selection ? {
      electricity: usagePrice("electricity", bill.electricity.find(day => day.date === selection)?.usage, annualGas),
      gas: usagePrice("gas", bill.gas.find(day => day.date === selection)?.usage, annualGas),
    } : null;
    const intervals = settings && subdaily ? usageCosts(bill, annualGas, view, selection) : [];
    const showGasHours = view === "hour" && intervals.some(row => row.gas != null);
    const showElectricHours = intervals.some(row => row.electricity != null);
    const expected = selection ? view === "year"
      ? (Date.UTC(Number(selection) + 1, 0, 1) - Date.UTC(Number(selection), 0, 1)) / 86400000
      : new Date(Date.UTC(Number(selection.slice(0, 4)), Number(selection.slice(5)), 0)).getUTCDate() : 0;
    const amount = value => value == null ? "—" : money.format(value);
    const details = rows => rows.filter(([, amount]) => amount !== 0)
      .map(([label, amount]) => `<div><span>${label}</span><span>${money.format(amount)}</span></div>`).join("");
    this.shadowRoot.innerHTML = `
      <style>
        section { padding: 16px; }
        header { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; }
        header strong { font-size: 1.25rem; }
        .muted { color: var(--secondary-text-color); font-size: .9rem; }
        .totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 16px 0; }
        .totals div { background: var(--secondary-background-color); border-radius: 12px; padding: 12px; }
        .totals div:first-child { border: 1px solid var(--primary-color); }
        .totals dt { font-size: .875rem; }
        .totals small { display: block; margin-top: 7px; color: var(--secondary-text-color); }
        .totals dd { margin: 4px 0 0; font-size: 1.45rem; font-weight: 600; font-variant-numeric: tabular-nums; }
        form { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; margin: 12px 0; }
        select, input, button { font: inherit; color: var(--primary-text-color); background: var(--card-background-color);
          border: 1px solid var(--divider-color); padding: 6px 8px; border-radius: 6px; }
        label { display: grid; gap: 4px; }
        details { margin: 10px 0; }
        details div { display: flex; justify-content: space-between; gap: 12px; }
        summary { cursor: pointer; padding: 6px 0; }
        nav { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
        button[aria-pressed=true] { border-color: var(--primary-color); }
        .intervals { max-height: 22rem; overflow: auto; }
        table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
        th, td { padding: 6px; text-align: right; border-bottom: 1px solid var(--divider-color); }
        th:first-child, td:first-child { text-align: left; }
      </style>
      <ha-card><section>
        <header><strong>Total bill estimate</strong><span class="muted">VAT included</span></header>
        <p class="muted">ENGIE Easy Vast · February 2026 · Fluvius Zenne-Dijle</p>
        ${settings ? `<nav aria-label="Cost periods">
          ${Object.entries({year:"Year",month:"Month",day:"Day",hour:"Hour",quarter:"15 minutes"})
            .filter(([value]) => choices[value].length)
            .map(([value, label]) => `<button type="button" data-view="${value}" aria-pressed="${view === value}">${label}</button>`).join("")}
          ${!options.length ? "" : `<select class="period" aria-label="Select period">${options.map(period =>
            `<option ${period === selection ? "selected" : ""}>${period}</option>`).join("")}</select>`}
        </nav>` : ""}
        ${result ? `
          <dl class="totals">
            ${[
              ["Combined", result.electricity + result.gas, forecast && forecast.electricity + forecast.gas],
              ["Electricity", result.electricity, forecast?.electricity],
              ["Gas", result.gas, forecast?.gas],
            ].map(([name, actual, projected]) => `<div><dt>${name}</dt><dd>${money.format(actual)}
              ${projected != null ? `<small>${money.format(projected)} · Forecast through ${forecast.end}</small>` : ""}
            </dd></div>`).join("")}
          </dl>
          ${forecast ? `<p class="muted">Forecast adds ${forecast.forecastDays} days after the latest shared reading.
            ${forecast.seasonality.length ? `Uses comparable prior-year readings where available for ${forecast.seasonality.join(" and ")}.` : "Comparable prior-year usage was unavailable."}
            Remaining projected days use recent usage. Past gaps are excluded. The capacity charge uses published peaks.</p>` : ""}
          <p class="muted">${result.days} of ${expected} complete days through ${result.latest}. Electricity: ${result.electricityDays} days available. Gas: ${result.gasDays} days available.</p>
        ` : ""}
        <details ${settings ? "" : "open"}><summary>Tariff settings</summary>
        <form>
          <label>Annual gas usage (kWh)
            <input name="annualGas" type="number" min="0" max="1000000" required>
            <small>0–5,000 kWh selects the lowest network band.</small>
          </label>
          <label>Flemish energy fund
            <select name="fund"><option value="0">Principal residence</option>
              <option value="10.07">Other residence</option></select>
          </label>
          <button type="submit">Use this tariff</button>
        </form></details>
        ${result ? `
          <details><summary>Electricity breakdown</summary>
            ${details(result.electricityRows)}
            <p>Estimated billed peak ${result.averagePeak.toFixed(3)} kW from ${result.months} published months.</p>
          </details>
          <details><summary>Gas breakdown</summary>${details(result.gasRows)}</details>
          <p>Annual fees are prorated. Assumes annual electricity import up to 20,000 kWh.
            Welcome discounts are estimated and the fixed-fee discounts are prorated. Advances and account adjustments are excluded.</p>
        ` : daily ? `
          <dl class="totals">
            <div><dt>Combined usage</dt><dd>${amount(daily.electricity == null || daily.gas == null
              ? null : daily.electricity + daily.gas)}</dd></div>
            <div><dt>Electricity</dt><dd>${amount(daily.electricity)}</dd></div>
            <div><dt>Gas</dt><dd>${amount(daily.gas)}</dd></div>
          </dl>
          <p class="muted">Daily usage after discounts. Gas days start at 06:00. Fixed fees and capacity are included in Month and Year.</p>
        ` : settings && subdaily ? `
          <p>Usage charges after welcome discounts. Only recent published intervals are shown. Fixed fees and capacity are in the bill totals.
            ${view === "quarter" ? "Gas is published hourly." : ""}</p>
          ${intervals.length ? `<div class="intervals"><table>
            <thead><tr><th>Brussels time</th>${showElectricHours ? "<th>Electricity</th>" : ""}${showGasHours ? "<th>Gas</th>" : ""}</tr></thead>
            <tbody>${intervals.map(row => `<tr><td>${intervalTime.format(row.time)}</td>
              ${showElectricHours ? `<td>${amount(row.electricity)}</td>` : ""}
              ${showGasHours ? `<td>${amount(row.gas)}</td>` : ""}</tr>`).join("")}</tbody>
          </table></div>` : "<p>No published intervals for this day.</p>"}
        ` : `<p>${settings ? "Waiting for complete meter readings and a published monthly peak." :
          "Select this tariff only if it matches your contract and network area."}</p>`}
      </section></ha-card>`;
    for (const button of this.shadowRoot.querySelectorAll("[data-view]")) {
      button.addEventListener("click", () => {
        this.billView = button.dataset.view;
        this.billSelection = undefined;
        this.renderBill();
        this.shadowRoot.querySelector(`[data-view="${this.billView}"]`).focus();
      });
    }
    this.shadowRoot.querySelector(".period")?.addEventListener("change", event => {
      this.billSelection = event.target.value;
      this.renderBill();
      this.shadowRoot.querySelector(".period").focus();
    });
    const form = this.shadowRoot.querySelector("form");
    form.elements.annualGas.value = settings?.annualGas ?? 0;
    form.elements.fund.value = settings?.fund ?? 0;
    form.addEventListener("submit", event => {
      event.preventDefault();
      localStorage.setItem(key, JSON.stringify({
        annualGas: Number(form.elements.annualGas.value),
        fund: Number(form.elements.fund.value),
      }));
      this.renderBill();
    });
  }

  renderPeak() {
    const attributes = this.peakState?.attributes;
    const history = attributes?.monthly_peaks_kw ?? {};
    const published = Object.keys(history).filter(month =>
      /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number.isFinite(history[month])).sort();
    const latestMonth = published.at(-1);
    const months = [];
    if (latestMonth) {
      const [year, month] = latestMonth.split("-").map(Number);
      for (let offset = 11; offset >= 0; offset--) {
        const date = new Date(Date.UTC(year, month - 1 - offset, 1));
        months.push(date.toISOString().slice(0, 7));
      }
    }
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
    const max = Math.max(1, ...months.map(month => history[month] ?? 0));
    const grid = Array.from({ length: 5 }, (_, i) => {
      const y = 200 - 40 * i;
      return `<path d="M60 ${y}H832"/><text x="54" y="${y + 4}" text-anchor="end">${number.format(max * i / 4)}</text>`;
    }).join("");
    const bars = months.map((month, i) => {
      const x = 92 + i * 64;
      const value = history[month];
      const height = Number.isFinite(value) ? Math.max(1, 160 * value / max) : 0;
      const mark = height ? `<rect x="${x - 15}" y="${200 - height}" width="30" height="${height}"
        tabindex="0" role="img" aria-label="${month}, ${number.format(value)} kW">
        <title>${month}: ${number.format(value)} kW</title></rect>` : "";
      return mark + `<text x="${x}" y="222" text-anchor="middle">${month}</text>`;
    }).join("");
    this.shadowRoot.innerHTML = `
      <style>
        header, p { padding: 12px 16px; margin: 0; }
        .plot { overflow-x: auto; }
        svg { display: block; width: 100%; min-width: 640px; }
        text { font: 12px sans-serif; fill: var(--secondary-text-color); }
        path { stroke: var(--divider-color); }
        rect { fill: var(--primary-color); }
        rect:focus { outline: 2px solid var(--primary-text-color); }
      </style>
      <ha-card>
        <header><strong></strong></header>
        <p class="latest"></p>
        ${months.length ? `<div class="plot"><svg viewBox="0 0 850 235" role="group" aria-label="Monthly peak electricity import in kilowatts">
          <text x="26" y="22">kW</text>${grid}${bars}
        </svg></div>` : ""}
      </ha-card>`;
    this.shadowRoot.querySelector("strong").textContent = this.config.title;
    const spike = new Date(attributes?.spike_window_start);
    const timestamp = Number.isFinite(spike.getTime())
      ? ` · ${new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Brussels",
      }).format(spike)}` : "";
    this.shadowRoot.querySelector(".latest").textContent = latestMonth
      ? `Latest published peak: ${number.format(history[latestMonth])} kW${timestamp}`
      : "Waiting for a published Fluvius monthly peak.";
  }

  render() {
    if (this.config.bill) {
      this.renderBill();
      return;
    }
    if (this.config.peak_entity) {
      this.renderPeak();
      return;
    }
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
