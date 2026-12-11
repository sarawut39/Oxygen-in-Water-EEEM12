import type { Point } from "./history-api.ts";
import { finite, historySeconds, type Reading } from "./protocol.ts";
export const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const fields = [
  ["ph", "pH", "pH"],
  ["temperature_c", "Temp", "°C"],
  ["pressure_bar", "Pressure", "bar"],
  ["vfd_frequency_hz", "VFD Frequency", "Hz"],
  ["voltage_v", "Voltage", "V"],
  ["current_a", "Current", "A"],
  ["power_w", "Power", "W"],
  ["energy_kwh", "Energy", "kWh"],
  ["line_frequency_hz", "Frequency", "Hz"],
  ["power_factor", "PF", ""],
] as const;
const format = (x: unknown) => (finite(x) ? String(Number(x.toFixed(3))) : "");
for (const [id, name, unit] of fields) {
  const card = document.createElement("article");
  card.dataset.metric = id;
  card.innerHTML = `<h2><label for="${id}">${name}</label></h2><div class="reading"><input class="editable" id="${id}" type="text" readonly placeholder="--"><span>${unit}</span></div>`;
  el("metrics").append(card);
}
for (const id of ["min", "max"] as const) {
  const label = `Set DO ${id === "min" ? "Min" : "Max"}`;
  const block = document.createElement("div");
  block.innerHTML = `<label for="limit-${id}">${label}</label><div class="limit"><input id="limit-${id}" class="editable" type="text" readonly placeholder="--"><input id="slider-${id}" type="range" aria-label="${label} slider" min="0" max="20" step="0.1" disabled data-unknown="true"></div>`;
  el("limits").append(block);
}
function readout(id: string, x: unknown) {
  el<HTMLInputElement>(id).value = format(x);
}
function switchState(id: string, x: unknown) {
  const b = el<HTMLButtonElement>(id);
  b.textContent = typeof x === "boolean" ? (x ? "ON" : "OFF") : "—";
  b.dataset.known = String(typeof x === "boolean");
  b.title = typeof x === "boolean" ? "" : "No confirmed data";
  if (typeof x === "boolean") b.setAttribute("aria-pressed", String(x));
  else b.removeAttribute("aria-pressed");
}
function indicator(id: string, x: unknown) {
  const b = el(id);
  b.dataset.on = String(x === true);
  b.dataset.unknown = String(typeof x !== "boolean");
  b.setAttribute(
    "aria-label",
    `${id} ${typeof x === "boolean" ? (x ? "ON" : "OFF") : "unknown"}`,
  );
}
export function render(r: Reading | null) {
  const x: Partial<Reading> = r ?? {};
  readout("do", x.do_mg_l);
  for (const [id] of fields) {
    readout(id, x[id]);
    const reading = el<HTMLInputElement>(id);
    reading.style.width = `${Math.max(2, reading.value.length)}ch`;
  }
  const angle = finite(x.do_mg_l)
    ? 13.5 * Math.min(20, Math.max(0, x.do_mg_l))
    : 0;
  el("gauge").style.background =
    `conic-gradient(from 225deg,#515bd4 ${angle}deg,#dedfe0 0deg 270deg,transparent 0deg)`;
  switchState("system", x.system_enabled);
  switchState("manual", x.vfd_manual);
  indicator("pump", x.motor_running);
  indicator("valve", x.valve_open);
  const m = el("mode");
  m.dataset.mode = x.mode_auto === undefined ? "" : x.mode_auto ? "AUTO" : "MANUAL";
  m.dataset.known = String(!!m.dataset.mode);
  m.textContent =
    x.mode_auto === undefined ? "—" : x.mode_auto ? "Auto" : "Manual";
  const hz = el("hz");
  const f = x.freq_select;
  hz.dataset.frequency = f === 50 || f === 60 ? String(f) : "unknown";
  hz.dataset.known = String(f === 50 || f === 60);
  hz.textContent = f === 50 || f === 60 ? `${f} Hz` : "—";
  hz.title = f === 50 || f === 60 ? "" : "No confirmed data";
  for (const id of ["min", "max"] as const) {
    const v = x[`do_${id}`];
    readout(`limit-${id}`, v);
    const slider = el<HTMLInputElement>(`slider-${id}`);
    slider.dataset.unknown = String(!finite(v));
    if (finite(v)) {
      if (document.activeElement !== slider || slider.disabled) slider.value = String(v);
      slider.style.backgroundImage = `linear-gradient(to right,#0be477 ${Number(slider.value) * 5}%,#dededf ${Number(slider.value) * 5}%)`;
    } else slider.style.backgroundImage = "none";
  }
}
const periodLabels = ["Live", "1H", "12H", "1D", "7D", "30D"];
export let range: number = historySeconds[0];
let history: Point[] = [];
let historyError = false;
let onRangeChanged = () => {};

export function onRangeChange(callback: () => void) {
  onRangeChanged = callback;
}
export function setHistory(points: Point[], error = false) {
  history = points;
  historyError = error;
  drawChart();
}
export function clearChart() {
  live.clear();
  setHistory([]);
}
export function addLivePoint(reading: Reading) {
  if (reading.do_mg_l !== null) live.set(reading.timestamp_ms, {
    time: reading.timestamp_ms, value: reading.do_mg_l,
  });
  drawChart();
}
const live = new Map<number, Point>();
const shortChartTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const longChartTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", day: "2-digit", month: "short",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
for (const [index, seconds] of historySeconds.entries()) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = periodLabels[index];
  b.dataset.range = String(seconds);
  b.onclick = () => {
    range = seconds;
    setHistory([]);
    onRangeChanged();
  };
  el("periods").append(b);
}
export function drawChart(now = Date.now()) {
  for (const b of Array.from(el("periods").children))
    b.setAttribute(
      "aria-pressed",
      String(Number((b as HTMLElement).dataset.range) === range),
    );
  const end = now;
  const start = end - range * 1000;
  for (const time of live.keys()) {
    if (time < end - 600000) live.delete(time);
  }
  const points = [
    ...new Map(
      [...history, ...(range === 600 ? live.values() : [])].map((p) => [p.time, p]),
    ).values(),
  ]
    .filter((p) => p.time >= start && p.time <= end)
    .sort((a, b) => a.time - b.time);
  let low = 0,
    high = 20;
  for (const p of points) {
    low = Math.min(low, p.value);
    high = Math.max(high, p.value);
  }
  for (const [id, value] of [["high", high], ["mid", low / 2 + high / 2], ["low", low]] as const) {
    el(`axis-do-${id}`).textContent = format(value);
  }
  const timeFormat = range >= 86400 ? longChartTime : shortChartTime;
  for (const [id, time] of [["start", start], ["mid", start + range * 500], ["end", end]] as const)
    el(`axis-time-${id}`).textContent = timeFormat.format(time);
  const scale = Math.max(high, -low);
  const coords = points.map((p) => [
    5 + (350 * (p.time - start)) / (range * 1000),
    114 - 108 * ((p.value / scale - low / scale) / (high / scale - low / scale)),
  ]);
  document
    .getElementById("series")!
    .setAttribute(
      "d",
      coords.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" "),
    );
  const last = coords.at(-1),
    dot = document.getElementById("point")!;
  dot.setAttribute("visibility", last ? "visible" : "hidden");
  if (last) {
    dot.setAttribute("cx", String(last[0]));
    dot.setAttribute("cy", String(last[1]));
  }
  el("empty").hidden = points.length > 0 && !historyError;
  el("empty").textContent = historyError
    ? "History unavailable"
    : "No data";
}
