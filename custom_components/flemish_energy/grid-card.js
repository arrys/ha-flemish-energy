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

function monthlyPoints(days, year, average) {
  return Array.from({length: 12}, (_, index) => {
    const date = year + "-" + String(index + 1).padStart(2, "0");
    const month = days.filter(day => day.date.startsWith(date));
    const aggregate = (key, means = false) => days[0][key].map((_, i) => {
      const values = month.map(day => day[key][i]).filter(Number.isFinite);
      if (!values.length) return null;
      return values.reduce((sum, value) => sum + value, 0) / (means ? values.length : 1);
    });
    return {date, usage: aggregate("usage", average), euros: aggregate("euros")};
  });
}

function monthPoints(days, month, sample) {
  const [year, number] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const published = new Map(days.map(day => [day.date, day]));
  return Array.from({length: count}, (_, index) => {
    const date = month + "-" + String(index + 1).padStart(2, "0");
    return published.get(date) ?? {date, usage: sample.usage.map(() => null), euros: sample.euros.map(() => null)};
  });
}

const periodEvents = new EventTarget();
const selectedPeriods = new Map();
const calendarViews = {year: "Year", month: "Month", day: "Day"};

function periodFromDate(view, date) {
  return {view, date, selection: date?.slice(0, {year: 4, month: 7, day: 10}[view])};
}

class FlemishEnergyGridCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.combined = false;
    this.onPeriodChange = event => {
      if (event.detail === this.config?.period_scope && !this.config.period_selector) this.render();
    };
  }

  setConfig(config) {
    this.config = config;
    this.render();
  }

  connectedCallback() {
    periodEvents.addEventListener("change", this.onPeriodChange);
    if (this.config) this.render();
  }

  disconnectedCallback() {
    periodEvents.removeEventListener("change", this.onPeriodChange);
  }

  get calendarPeriod() {
    return selectedPeriods.get(this.config.period_scope) ?? {view: "year", selection: undefined};
  }

  renderPeriodSelector() {
    const scope = this.config.period_scope;
    const dates = this.config.period_selector;
    const first = dates[0];
    const last = dates.at(-1);
    const current = this.calendarPeriod;
    const date = current.date >= first && current.date <= last ? current.date : last;
    const publish = (view, chosen) => {
      selectedPeriods.set(scope, periodFromDate(view, chosen));
      periodEvents.dispatchEvent(new CustomEvent("change", {detail: scope}));
    };
    if (current.date !== date) {
      selectedPeriods.set(scope, periodFromDate(current.view, date));
      queueMicrotask(() => periodEvents.dispatchEvent(new CustomEvent("change", {detail: scope})));
    }

    const nativeInput = this.hassData && customElements.get("ha-date-input");
    const nativeSelector = this.hassData && !nativeInput && customElements.get("ha-selector");
    const pickerTag = nativeInput ? "ha-date-input" : nativeSelector ? "ha-selector" : "input";
    this.shadowRoot.innerHTML = `
      <style>
        section { padding: 16px; display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; }
        .modes { display: inline-flex; gap: 4px; flex-wrap: wrap; }
        button, input { font: inherit; color: var(--primary-text-color); background: var(--card-background-color);
          border: 1px solid var(--divider-color); padding: 7px 12px; border-radius: 8px; }
        button { cursor: pointer; }
        button[aria-pressed=true] { border-color: var(--primary-color); color: var(--primary-color); }
        .date { min-width: 10rem; max-width: 100%; }
      </style>
      <ha-card><section>
        <div class="modes" role="group" aria-label="Period">
          ${Object.entries(calendarViews).map(([view, label]) => `<button type="button"
            data-view="${view}" aria-pressed="${view === current.view}">${label}</button>`).join("")}
        </div>
        ${date ? pickerTag === "input"
          ? '<input class="date" type="date" aria-label="Select date">'
          : `<${pickerTag} class="date"></${pickerTag}>`
          : "<span>No published readings</span>"}
      </section></ha-card>`;
    const pick = this.shadowRoot.querySelector(".date");
    if (!pick) return;
    pick.value = date;
    if (nativeInput) {
      pick.locale = this.hassData.locale;
      pick.accessibleLabel = "Select date";
    }
    if (nativeSelector) {
      pick.hass = this.hassData;
      pick.selector = {date: {}};
      pick.label = "Date";
    }
    if (!nativeSelector) {
      pick.min = first;
      pick.max = last;
    }
    pick.addEventListener(pickerTag === "input" ? "change" : "value-changed", event => {
      const chosen = pickerTag === "input" ? pick.value : event.detail.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(chosen) || chosen < first || chosen > last) {
        pick.value = this.calendarPeriod.date;
        return;
      }
      publish(this.calendarPeriod.view, chosen);
    });
    const buttons = this.shadowRoot.querySelectorAll("[data-view]");
    for (const button of buttons) {
      button.addEventListener("click", () => {
        publish(button.dataset.view, this.calendarPeriod.date);
        for (const mode of buttons) {
          mode.setAttribute("aria-pressed", String(mode === button));
        }
      });
    }
  }

  set hass(hass) {
    const firstHass = !this.hassData;
    this.hassData = hass;
    if (this.config?.period_selector && firstHass) this.render();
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
    const {view, selection} = this.calendarPeriod;
    const annualGas = settings?.annualGas ?? 0;
    const result = settings && (view === "year" || view === "month") && selection
      ? estimateBill(bill, peaks, annualGas, settings.fund, selection) : null;
    const latestDay = bill.electricity.findLast(day => day.usage.every(Number.isFinite))?.date;
    const forecast = result && latestDay?.startsWith(selection)
      ? forecastBill(bill, peaks, annualGas, settings.fund, view === "month" ? selection : undefined) : null;
    const daily = settings && view === "day" && selection >= billTariff.start && selection <= billTariff.end ? {
      electricity: usagePrice("electricity", bill.electricity.find(day => day.date === selection)?.usage, annualGas),
      gas: usagePrice("gas", bill.gas.find(day => day.date === selection)?.usage, annualGas),
    } : null;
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
      </style>
      <ha-card><section>
        <header><strong>Total bill estimate</strong><span class="muted">VAT included</span></header>
        <p class="muted">ENGIE Easy Vast · February 2026 · Fluvius Zenne-Dijle</p>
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
        ` : `<p>${settings ? "Waiting for complete meter readings and a published monthly peak." :
          "Select this tariff only if it matches your contract and network area."}</p>`}
      </section></ha-card>`;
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
    if (this.config.period_selector) {
      this.renderPeriodSelector();
      return;
    }
    if (this.config.bill) {
      this.renderBill();
      return;
    }
    if (this.config.peak_entity) {
      this.renderPeak();
      return;
    }
    const { title, excl_vat: exclVat, gas = false, series, unit = "kWh", average = false } = this.config;
    const history = this.config.days;
    const {view, selection} = this.calendarPeriod;
    const selectedDays = selection ? history.filter(({date}) => date.startsWith(selection)) : [];
    const hasReadings = selectedDays.some(({usage}) => usage.some(Number.isFinite));
    let days = selectedDays;
    if (hasReadings && view === "year") days = monthlyPoints(selectedDays, selection, average);
    if (hasReadings && view === "month") days = monthPoints(selectedDays, selection, history[0]);
    const combined = !series && !gas && this.combined;
    const names = series ?? (gas ? ["Gas usage and cost"] : combined ? ["Import total", "Export total"] : labels);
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
    const step = 710 / Math.max(1, days.length);
    const x = index => 65 + step * (index + .5);
    const barWidth = Math.min(22, step / (names.length + 1));
    const tickEvery = Math.max(1, Math.ceil(days.length / 6));
    const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" });
    const totals = summarize(selectedDays, gas);
    const amount = value => totals.count ? money.format(value) : "—";
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
    const grid = Array.from({ length: 5 }, (_, i) => {
      const row = 223 - i * 47.5;
      return `<path d="M65 ${row}H784"/><text x="59" y="${row+4}" text-anchor="end">${number.format(scales[0].low + scales[0].span*i/4)}</text>${series ? "" : `<text x="790" y="${row+4}">${money.format(scales[1].low + scales[1].span*i/4)}</text>`}`;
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
        <header><strong></strong>${gas || series ? "" : `<button class="combine" type="button" aria-pressed="${combined}">Combine day and night</button>`}</header>
        ${series ? "" : `<dl class="summary" aria-label="Period estimates">
          <div><dt>${gas ? "Estimated gas cost" : "Import cost"}</dt><dd>${amount(totals.imported)}</dd></div>
          ${gas ? "" : `
          <div><dt>Export compensation</dt><dd>${amount(totals.exported)}</dd></div>
          <div><dt>Net cost</dt><dd>${amount(totals.imported - totals.exported)}</dd></div>`}
        </dl>
        <p class="coverage">${totals.count} days priced · Recorded ENGIE rates${exclVat ? " excl. VAT" : ""}</p>`}
        ${hasReadings ? `<div class="plot">
          <svg viewBox="0 0 865 252" role="group" aria-label="Readings for the selected period">
            <text class="unit" x="36" y="17"></text>${series ? "" : '<text x="804" y="17">EUR</text>'}
            <g class="grid">${grid}</g>${marks}
            ${days.map((day, i) => `<rect class="target" x="${x(i)-step/2}" y="29" width="${step}" height="195" tabindex="0" data-day="${i}" aria-label="${day.date}"/>`).join("")}
          </svg>
        </div>` : '<p class="coverage">No published readings for this period.</p>'}
        <footer>${series ? (average ? "Monthly bars show averages of recorded daily rates." : "Bars sum published readings.") :
          "Bars sum published readings. Cost estimates use recorded ENGIE rates and cover priced days only."}
          <div class="legend">${names.map((name, i) => `<span><b style="color:${palette[i]}">●</b> ${name}</span>`).join("")}</div>
          <div class="detail" aria-live="polite">Hover or focus a point for details.</div>
        </footer>
      </ha-card>`;
    this.shadowRoot.querySelector("strong").textContent = title;
    this.shadowRoot.querySelector(".unit").textContent = unit;
    const toggle = this.shadowRoot.querySelector(".combine");
    toggle?.addEventListener("click", () => {
      this.combined = !this.combined;
      this.render();
      this.shadowRoot.querySelector(".combine").focus();
    });
    const detail = this.shadowRoot.querySelector(".detail");
    for (const target of this.shadowRoot.querySelectorAll(".target")) {
      const index = Number(target.dataset.day);
      const [usage, euros] = values[index];
      const message = [days[index].date, ...names.map((name, i) =>
        `${name}: ${usage[i] == null ? "—" : number.format(usage[i]) + " " + unit}${series ? "" : " / " + (euros[i] == null ? "—" : money.format(euros[i]))}`)].join(" · ");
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
