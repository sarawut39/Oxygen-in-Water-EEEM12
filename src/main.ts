import "./style.css";
import { loadConfig, type Config } from "./config.ts";
import { addLivePoint, clearChart, drawChart, el, onRangeChange, range, render, setHistory } from "./dashboard-view.ts";
import { HistoryApi, sessionError, type HistoryAlarm, type Session } from "./history-api.ts";
import { DeviceState, pollIntervalMs } from "./protocol.ts";

type DashboardSession = {
  api: HistoryApi;
  credentials: Session;
  deviceId: string;
  device: DeviceState;
  lifetime: AbortController;
  pollTimer?: ReturnType<typeof setTimeout>;
  pending?: AbortController;
  historyRequest?: AbortController;
  alarmRequest?: AbortController;
  readFailed: boolean;
  nextPoll: number;
  refreshAfter: number;
  alarms: HistoryAlarm[];
};

const passwordInput = el<HTMLInputElement>("website-password");
const visibility = el<HTMLButtonElement>("access-visibility");
const submit = el<HTMLButtonElement>("access-submit");
const details = el<HTMLDetailsElement>("alarms");
const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "medium",
});
let config: Config | undefined;
let active: DashboardSession | undefined;
let loginAttempt = 0;
let loggingIn = false;

function loginMessage(message = "") {
  el("access-error").textContent = message;
  el("access-error").hidden = !message;
}

function clearLoginInput() {
  passwordInput.value = "";
  passwordInput.type = "password";
  visibility.textContent = "Show";
}

function updateDashboard() {
  const session = active;
  if (!session) return;
  const view = session.device.view(performance.now());
  const status = el("status");
  status.dataset.state = view.status;
  status.textContent = {
    checking: "Waiting for ESP32 telemetry",
    offline: session.readFailed ? "Offline • HTTPS connection unavailable" : "Offline • ESP32 has stopped reporting",
    stale: "Stale data • Waiting for fresh ESP32 telemetry",
    live: "Live • ESP32 telemetry",
  }[view.status] + " • Controls disabled";
  render(view.reading);
  el("clock").textContent = time.format(Date.now()) + " ICT";
}

function renderAlarms() {
  const session = active;
  const boot = session?.device.view(performance.now()).reading?.boot_id;
  const current = new Map<string, HistoryAlarm>();
  for (const alarm of session?.alarms ?? []) {
    if (alarm.boot_id !== boot) continue;
    const previous = current.get(alarm.alarm_code);
    if (!previous || alarm.timestamp_ms > previous.timestamp_ms) current.set(alarm.alarm_code, alarm);
  }
  const count = [...current.values()].filter((alarm) => alarm.active).length;
  el("active-alarms").textContent = count ? "(" + count + " active)" : "";
  if (!details.open) return;
  el("alarm-list").replaceChildren(...(session?.alarms ?? []).map((alarm) => {
    const row = document.createElement("li");
    row.textContent = time.format(alarm.timestamp_ms) + " ICT · " + alarm.alarm_code +
      " · " + (alarm.active ? "Active" : "Cleared") + " · " + alarm.message;
    return row;
  }));
}

function logout(message = "", leaving = false) {
  const session = active;
  active = undefined;
  ++loginAttempt;
  if (session) {
    clearTimeout(session.pollTimer);
    session.lifetime.abort();
    session.pending?.abort();
    const token = session.credentials.token;
    session.credentials.token = "";
    if (token) void session.api.logout(token, leaving).catch(() => {
      if (!leaving && !active && el("login").hidden === false) {
        loginMessage("Signed out locally. Session revocation could not be confirmed.");
      }
    });
  }
  loggingIn = false;
  clearLoginInput();
  passwordInput.disabled = visibility.disabled = false;
  el("login").hidden = false;
  el("dashboard").hidden = true;
  el("alarm-status").textContent = "";
  render(null);
  renderAlarms();
  clearChart();
  submit.disabled = !config;
  loginMessage(message);
  if (!leaving) passwordInput.focus();
}

function sessionInvalid(error: unknown, session: DashboardSession) {
  if (active !== session || !(error instanceof Error) || error.message !== sessionError) return false;
  logout("Session expired. Sign in again.");
  return true;
}

async function loadHistory() {
  const session = active;
  if (!session || document.hidden) return;
  session.historyRequest?.abort();
  const request = new AbortController();
  session.historyRequest = request;
  const signal = AbortSignal.any([request.signal, session.lifetime.signal]);
  try {
    const result = await session.api.history(session.credentials.token, range, signal);
    if (!signal.aborted && active === session) setHistory(result.points);
  } catch (error) {
    if (!signal.aborted && active === session && !sessionInvalid(error, session)) setHistory([], true);
  }
}

async function loadAlarms() {
  const session = active;
  if (!session || document.hidden) return;
  session.alarmRequest?.abort();
  const request = new AbortController();
  session.alarmRequest = request;
  const signal = AbortSignal.any([request.signal, session.lifetime.signal]);
  try {
    const alarms = await session.api.alarms(session.credentials.token, signal);
    if (signal.aborted || active !== session) return;
    session.alarms = alarms;
    el("alarm-status").textContent = alarms.length ? "" : "No alarms in the last 30 days";
    renderAlarms();
  } catch (error) {
    if (!signal.aborted && active === session && !sessionInvalid(error, session)) {
      el("alarm-status").textContent = "Alarm history unavailable";
    }
  }
}

async function poll(session: DashboardSession) {
  if (active !== session || document.hidden || session.pending) return;
  clearTimeout(session.pollTimer);
  const request = new AbortController();
  session.pending = request;
  try {
    const latest = await session.api.latest(session.credentials.token, session.deviceId, request.signal);
    if (active !== session || request.signal.aborted) return;
    session.readFailed = false;
    session.nextPoll = pollIntervalMs;
    if (session.device.accept(latest, performance.now())) {
      const reading = session.device.view(performance.now()).reading;
      if (reading) addLivePoint(reading);
    }
    if (performance.now() >= session.refreshAfter) {
      session.refreshAfter = performance.now() + 60_000;
      void loadHistory();
      void loadAlarms();
    }
  } catch (error) {
    if (active !== session || request.signal.aborted || sessionInvalid(error, session)) return;
    session.readFailed = true;
    session.device.disconnected();
    session.nextPoll = Math.min(session.nextPoll * 2, 120_000);
  } finally {
    if (session.pending === request) session.pending = undefined;
    if (active === session && !request.signal.aborted && !document.hidden) {
      updateDashboard();
      renderAlarms();
      session.pollTimer = setTimeout(() => { void poll(session); }, session.nextPoll);
    }
  }
}

function resume() {
  const session = active;
  if (!session || document.hidden) return;
  if (Date.now() >= session.credentials.expiresAt) {
    logout("Session expired. Sign in again.");
    return;
  }
  session.refreshAfter = 0;
  void poll(session);
}

visibility.onclick = () => {
  passwordInput.type = passwordInput.type === "password" ? "text" : "password";
  visibility.textContent = passwordInput.type === "password" ? "Show" : "Hide";
};

el<HTMLFormElement>("access-login").onsubmit = async (event) => {
  event.preventDefault();
  const settings = config;
  if (!settings || loggingIn) return;
  passwordInput.disabled = visibility.disabled = submit.disabled = true;
  loggingIn = true;
  const attempt = ++loginAttempt;
  loginMessage();
  const api = new HistoryApi(settings.appsScriptUrl);
  const authorizing = api.login(passwordInput.value);
  clearLoginInput();
  try {
    const credentials = await authorizing;
    if (attempt !== loginAttempt) {
      void api.logout(credentials.token, true).catch(() => {});
      credentials.token = "";
      return;
    }
    active = {
      api, credentials, deviceId: settings.deviceId, device: new DeviceState(), lifetime: new AbortController(),
      readFailed: false, nextPoll: pollIntervalMs, refreshAfter: performance.now() + 60_000, alarms: [],
    };
    el("login").hidden = true;
    el("dashboard").hidden = false;
    updateDashboard();
    void loadHistory();
    void loadAlarms();
    void poll(active);
  } catch (error) {
    if (attempt !== loginAttempt) return;
    const reason = error instanceof Error ? error.message : "";
    logout(reason === "AUTH_INVALID" ? "Password rejected." :
      reason === "RATE_LIMITED" ? "Too many attempts. Wait before trying again." :
        "HTTPS authentication is unavailable.");
  } finally {
    if (attempt === loginAttempt) loggingIn = false;
  }
};

for (const id of ["system", "mode", "manual", "hz"]) el<HTMLButtonElement>(id).disabled = true;
el("dashboard-logout").onclick = () => { logout(); };
onRangeChange(() => { void loadHistory(); });
details.ontoggle = () => { if (details.open) void loadAlarms(); renderAlarms(); };
document.addEventListener("visibilitychange", () => {
  if (!active) return;
  if (document.hidden) {
    clearTimeout(active.pollTimer);
    const pending = active.pending;
    active.pending = undefined;
    pending?.abort();
    active.historyRequest?.abort();
    active.alarmRequest?.abort();
  } else {
    resume();
  }
});
window.addEventListener("online", resume);
window.addEventListener("offline", () => {
  if (!active) return;
  active.readFailed = true;
  active.device.disconnected();
  const pending = active.pending;
  active.pending = undefined;
  pending?.abort();
  updateDashboard();
  if (!document.hidden) {
    const session = active;
    clearTimeout(session.pollTimer);
    session.pollTimer = setTimeout(() => { void poll(session); }, pollIntervalMs);
  }
});
window.addEventListener("pagehide", () => { logout("", true); });

setInterval(() => {
  if (!active) return;
  if (Date.now() >= active.credentials.expiresAt) {
    logout("Session expired. Sign in again.");
    return;
  }
  if (document.hidden) return;
  updateDashboard();
  renderAlarms();
  drawChart();
}, 1000);

render(null);
drawChart();
void loadConfig().then(async (settings) => {
  await new HistoryApi(settings.appsScriptUrl).verifyTransport();
  config = settings;
  submit.disabled = false;
}).catch(() => { loginMessage("The website configuration is unavailable."); });
