import "./style.css";
import { loadConfig, type Config } from "./config.ts";
import { addLivePoint, clearChart, drawChart, el, onRangeChange, range, render, setHistory } from "./dashboard-view.ts";
import { HistoryApi, sessionError, type HistoryAlarm, type Session } from "./history-api.ts";
import { MqttLink } from "./mqtt-link.ts";
import {
  commandAllowed, commandBody, DeviceState, fresh, idleFreshnessMs, parseAck, parseAlarm,
  parseAvailability, parseReading, sign, signingKey, viewerFreshnessMs,
  type Alarm, type Command, type CommandBody, type Reading,
} from "./protocol.ts";

type Pending = { body: CommandBody; timer: ReturnType<typeof setTimeout> };
type DashboardSession = {
  api: HistoryApi;
  history: Session;
  mqtt: MqttLink;
  device: DeviceState;
  key: CryptoKey | null;
  authenticated: boolean;
  connection: number;
  historyRequest: number;
  alarmsRequest: number;
  checkedAt: number;
  verifying: boolean;
  pending?: Pending;
  stopUntil: number;
  liveAlarms: Map<string, Alarm>;
  savedAlarms: HistoryAlarm[];
};

const access = el<HTMLInputElement>("access-code");
const mqttPasswordInput = el<HTMLInputElement>("mqtt-password");
const visibility = el<HTMLButtonElement>("access-visibility");
const submit = el<HTMLButtonElement>("access-submit");
const details = el<HTMLDetailsElement>("alarms");
const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "medium",
});
let config: Config | undefined;
let active: DashboardSession | undefined;
let loggingIn = false;
let loginAttempt = 0;
let pendingCredentials: { accessCode: string; mqttPassword: string } | undefined;
const buttons = ["system", "mode", "manual", "hz"] as const;
const sliders = ["min", "max"] as const;

function loginMessage(message = "") {
  el("access-error").textContent = message;
  el("access-error").hidden = !message;
}

function clearLoginInputs() {
  access.value = "";
  access.type = "password";
  mqttPasswordInput.value = "";
  visibility.textContent = "Show";
}

function commandMessage(message = "") {
  const status = el("command-status");
  status.textContent = message;
  status.hidden = !message;
}

function currentControl(session: DashboardSession | undefined): Reading | null {
  if (!config?.remoteControlEnabled || !session?.authenticated || Date.now() >= session.history.expiresAt ||
    document.hidden) return null;
  return session.device.view(Date.now()).reading;
}

function updateDashboard() {
  const session = active;
  if (!session?.authenticated) return;
  const now = Date.now();
  const view = session.device.view(now);
  const status = el("status");
  status.dataset.state = view.status;
  const available = currentControl(session);
  const pending = session.pending?.body.type;
  const mustStop = Boolean(pending || (available && (available.system_enabled || available.motor_running)) ||
    (session.stopUntil > 0 && (!available || available.timestamp_ms <= session.stopUntil)));
  status.textContent = {
    checking: "Waiting for ESP32 availability and telemetry",
    offline: "Offline • ESP32 or broker disconnected",
    stale: "Stale data • Waiting for fresh ESP32 telemetry",
    live: "Live • ESP32 telemetry",
  }[view.status] + (available ? "" : " • Controls disabled");

  el<HTMLButtonElement>("system").disabled = !available || pending === "STOP";
  el<HTMLButtonElement>("mode").disabled = !available || Boolean(pending);
  el<HTMLButtonElement>("manual").disabled = !available || Boolean(pending);
  el<HTMLButtonElement>("hz").disabled = !available?.vfd_manual || Boolean(pending);
  sliders.forEach((id) => { el<HTMLInputElement>(`slider-${id}`).disabled = !available || Boolean(pending); });
  render(view.reading);
  const system = el("system");
  system.title = available ? (mustStop ? "Request STOP" : "Request START") : "Remote control unavailable";
  system.setAttribute("aria-label", available ? system.title : "System Off / On");
  el("clock").textContent = time.format(now) + " ICT";
}

function renderAlarms() {
  const session = active;
  const boot = session?.device.view(Date.now()).reading?.boot_id;
  const current = session?.liveAlarms ?? new Map<string, Alarm>();
  const count = boot ? [...current.values()].filter((alarm) => alarm.boot_id === boot && alarm.active).length : 0;
  el("active-alarms").textContent = count ? `(${count} active)` : "";
  if (!details.open) return;
  const entries = new Map<string, HistoryAlarm>();
  for (const alarm of [...(session?.savedAlarms ?? []), ...current.values()]) {
    entries.set(`${alarm.boot_id}/${alarm.alarm_code}/${alarm.timestamp_ms}`, alarm);
  }
  const recent = [...entries.values()].sort((a, b) => b.timestamp_ms - a.timestamp_ms).slice(0, 100);
  el("alarm-list").replaceChildren(...recent.map((alarm) => {
    const row = document.createElement("li");
    row.textContent = `${time.format(alarm.timestamp_ms)} ICT · ${alarm.alarm_code} · ${alarm.active ? "Active" : "Cleared"} · ${alarm.message}`;
    return row;
  }));
}

async function logout(message = "", leaving = false) {
  const session = active;
  active = undefined;
  ++loginAttempt;
  session?.mqtt.close();
  if (session?.pending) clearTimeout(session.pending.timer);
  if (session) {
    session.key = null;
    const token = session.history.token;
    session.history.token = "";
    if (token) void session.api.logout(token, leaving).catch(() => {
      if (!leaving && !active && el("login").hidden === false) {
        loginMessage("Signed out locally. History session revocation could not be confirmed.");
      }
    });
  }
  loggingIn = false;
  if (pendingCredentials) {
    pendingCredentials.accessCode = "";
    pendingCredentials.mqttPassword = "";
    pendingCredentials = undefined;
  }
  clearLoginInputs();
  access.disabled = mqttPasswordInput.disabled = visibility.disabled = false;
  el("login").hidden = false;
  el("dashboard").hidden = true;
  el("alarm-status").textContent = "";
  render(null);
  renderAlarms();
  clearChart();
  commandMessage();
  submit.disabled = !config?.operatorUsername;
  loginMessage(message);
  if (!leaving) access.focus();
}

function historySessionInvalid(error: unknown, session: DashboardSession) {
  if (active === session && error instanceof Error && error.message === sessionError) {
    void logout("Session expired. Sign in again.");
    return true;
  }
  return false;
}

async function loadHistory() {
  const session = active;
  if (!session?.authenticated || document.hidden) return;
  const request = ++session.historyRequest;
  try {
    const result = await session.api.history(session.history.token, range);
    if (active === session && request === session.historyRequest) setHistory(result.points);
  } catch (error) {
    if (historySessionInvalid(error, session)) return;
    if (active === session && request === session.historyRequest) setHistory([], true);
  }
}

async function loadAlarms() {
  const session = active;
  if (!session?.authenticated || !details.open || document.hidden) return;
  const request = ++session.alarmsRequest;
  try {
    const alarms = await session.api.alarms(session.history.token);
    if (active !== session || request !== session.alarmsRequest) return;
    session.savedAlarms = alarms;
    el("alarm-status").textContent = alarms.length ? "" : "No alarms in the last 30 days";
    renderAlarms();
  } catch (error) {
    if (historySessionInvalid(error, session)) return;
    if (active === session && request === session.alarmsRequest) el("alarm-status").textContent = "Alarm history unavailable";
  }
}

function finishCommand(session: DashboardSession, pending: Pending, status: string, reason = "") {
  if (active !== session || session.pending !== pending) return;
  clearTimeout(pending.timer);
  delete session.pending;
  commandMessage(`${pending.body.type} · ${status}${reason ? " · " + reason : ""}`);
  updateDashboard();
}

async function requestCommand(command: Command) {
  const session = active;
  const reading = currentControl(session);
  if (!session?.key || !reading || !commandAllowed(command, reading)) return;
  const previous = session.pending;
  if (previous && (command.type !== "STOP" || previous.body.type === "STOP")) return;
  if (command.type === "START" && reading.timestamp_ms <= session.stopUntil) return;
  const body = commandBody(command, reading);
  const connection = session.connection;
  if (previous) clearTimeout(previous.timer);
  if (command.type === "START" || command.type === "STOP") session.stopUntil = body.expires_at_ms;
  const pending: Pending = {
    body,
    timer: setTimeout(() => finishCommand(session, pending, "UNKNOWN", "ESP32 acknowledgement timed out"), 10_000),
  };
  session.pending = pending;
  commandMessage(`${body.type} · Pending`);
  updateDashboard();
  try {
    const envelope = await sign(body, session.key);
    if (active !== session || session.pending !== pending) return;
    const current = currentControl(session);
    if (session.connection !== connection || current?.boot_id !== body.boot_id ||
      Date.now() >= body.expires_at_ms || !commandAllowed(command, current)) {
      finishCommand(session, pending, "UNKNOWN", "Device state changed");
      return;
    }
    await session.mqtt.publishCommand(envelope);
  } catch {
    finishCommand(session, pending, "UNKNOWN", "MQTT confirmation unavailable");
  }
}

function startSession(api: HistoryApi, history: Session, key: CryptoKey | null, settings: Config): DashboardSession {
  const device = new DeviceState(settings.syncEnabled ? viewerFreshnessMs : idleFreshnessMs);
  const mqtt = new MqttLink(settings, (connected) => {
    if (active !== session) return;
    ++session.connection;
    device.link(connected);
    session.liveAlarms.clear();
    if (!connected && session.pending) finishCommand(session, session.pending, "UNKNOWN", "MQTT disconnected");
    mqtt.heartbeat(session.authenticated && !document.hidden);
    updateDashboard();
    renderAlarms();
  }, ({ name, data, retained }) => {
    if (active !== session) return;
    const now = Date.now();
    const before = device.view(now).reading;
    if (name === "availability") {
      const availability = parseAvailability(data, settings.deviceId);
      if (availability && device.setAvailability(availability, now, retained)) {
        if (!availability.online || (before && availability.boot_id !== before.boot_id)) {
          session.liveAlarms.clear();
        }
        if (session.pending && (!availability.online || availability.boot_id !== session.pending.body.boot_id)) {
          finishCommand(session, session.pending, "UNKNOWN", "ESP32 availability changed");
        }
      }
    } else if (name === "ack") {
      const ack = parseAck(data, settings.deviceId);
      const pending = session.pending;
      if (!retained && ack && pending && ack.command_id === pending.body.command_id &&
        ack.boot_id === pending.body.boot_id && ack.timestamp_ms >= pending.body.issued_at_ms - 5000 &&
        ack.timestamp_ms <= pending.body.expires_at_ms + 5000 && now < pending.body.expires_at_ms &&
        device.hasOnlineBoot(ack.boot_id) && fresh(ack.timestamp_ms, now, 10_000)) {
        if (ack.status === "APPLIED" && device.accept(ack.state, now)) addLivePoint(ack.state);
        finishCommand(session, pending, ack.status, ack.reason);
      }
    } else if (name === "alarm") {
      const alarm = parseAlarm(data, settings.deviceId);
      if (!retained && alarm && device.hasOnlineBoot(alarm.boot_id) && fresh(alarm.timestamp_ms, now, 40_000)) {
        const prior = session.liveAlarms.get(alarm.alarm_code);
        if (!prior || prior.timestamp_ms < alarm.timestamp_ms) {
          if (!prior && session.liveAlarms.size >= 100) session.liveAlarms.delete(session.liveAlarms.keys().next().value!);
          session.liveAlarms.set(alarm.alarm_code, alarm);
        }
      }
    } else {
      const reading = parseReading(data, settings.deviceId);
      if (reading && device.accept(reading, now, retained)) addLivePoint(reading);
    }
    if (name !== "alarm") updateDashboard();
    if (name === "alarm" || name === "availability") renderAlarms();
  });
  const session: DashboardSession = {
    api, history, mqtt, device, key, authenticated: false, connection: 0,
    historyRequest: 0, alarmsRequest: 0, checkedAt: Date.now(), verifying: false,
    stopUntil: 0, liveAlarms: new Map(), savedAlarms: [],
  };
  return session;
}

visibility.onclick = () => {
  access.type = access.type === "password" ? "text" : "password";
  visibility.textContent = access.type === "password" ? "Show" : "Hide";
};
el<HTMLFormElement>("access-login").onsubmit = async (event) => {
  event.preventDefault();
  const settings = config;
  if (!settings?.operatorUsername || loggingIn) return;
  const credentials = { accessCode: access.value, mqttPassword: mqttPasswordInput.value };
  pendingCredentials = credentials;
  clearLoginInputs();
  access.disabled = mqttPasswordInput.disabled = visibility.disabled = true;
  submit.disabled = true;
  loggingIn = true;
  const attempt = ++loginAttempt;
  loginMessage();
  const api = new HistoryApi(settings.appsScriptUrl);
  try {
    const authorizing = api.login(credentials.accessCode);
    if (!settings.remoteControlEnabled) credentials.accessCode = "";
    const history = await authorizing;
    if (attempt !== loginAttempt) {
      void api.logout(history.token, true).catch(() => {});
      return;
    }
    const session = startSession(api, history, null, settings);
    active = session;
    if (settings.remoteControlEnabled) {
      const key = signingKey(credentials.accessCode);
      credentials.accessCode = "";
      session.key = await key;
    }
    if (active !== session) {
      session.key = null;
      return;
    }
    const opening = session.mqtt.open(credentials.mqttPassword);
    credentials.mqttPassword = "";
    await opening;
    if (active !== session) return;
    session.authenticated = true;
    el("login").hidden = true;
    el("dashboard").hidden = false;
    session.mqtt.heartbeat(!document.hidden);
    updateDashboard();
    void loadHistory();
  } catch (error) {
    if (attempt !== loginAttempt) return;
    const message = {
      AUTH_INVALID: "Access code rejected.",
      RATE_LIMITED: "Too many attempts. Wait before trying again.",
      MQTT_AUTH: "HiveMQ rejected the operator credentials.",
      MQTT_SUBSCRIBE: "HiveMQ rejected one or more device subscriptions.",
      MQTT_UNAVAILABLE: "HiveMQ is unavailable.",
    }[error instanceof Error ? error.message : ""] ?? "History authentication is unavailable.";
    await logout(message);
  } finally {
    credentials.accessCode = "";
    credentials.mqttPassword = "";
    if (pendingCredentials === credentials) pendingCredentials = undefined;
    if (attempt === loginAttempt) loggingIn = false;
  }
};

el("dashboard-logout").onclick = () => { void logout(); };
el("system").onclick = () => {
  const session = active;
  const reading = currentControl(session);
  if (session && reading) void requestCommand({
    type: reading.system_enabled || reading.motor_running || session.pending ||
      reading.timestamp_ms <= session.stopUntil ? "STOP" : "START", payload: {},
  });
};
el("mode").onclick = () => {
  const reading = currentControl(active);
  if (reading) void requestCommand({ type: "SET_MODE", payload: { value: !reading.mode_auto } });
};
el("manual").onclick = () => {
  const reading = currentControl(active);
  if (reading) void requestCommand({ type: "SET_VFD_MANUAL", payload: { value: !reading.vfd_manual } });
};
el("hz").onclick = () => {
  const reading = currentControl(active);
  if (reading) void requestCommand({ type: "SET_FREQUENCY", payload: { value: reading.freq_select === 50 ? 60 : 50 } });
};
for (const id of sliders) {
  const slider = el<HTMLInputElement>(`slider-${id}`);
  slider.onchange = () => {
    const value = slider.valueAsNumber;
    const reading = currentControl(active);
    if (reading) {
      slider.value = String(reading[`do_${id}`]);
      void requestCommand({ type: id === "min" ? "SET_DO_MIN" : "SET_DO_MAX", payload: { value } });
    }
  };
}

onRangeChange(() => { void loadHistory(); });
details.ontoggle = () => { void loadAlarms(); renderAlarms(); };
document.addEventListener("visibilitychange", () => {
  active?.mqtt.heartbeat(Boolean(active.authenticated) && !document.hidden);
  updateDashboard();
  if (!document.hidden) { void loadHistory(); void loadAlarms(); }
});
window.addEventListener("pagehide", () => { void logout("", true); });

setInterval(() => {
  const session = active;
  if (!session?.authenticated) return;
  const now = Date.now();
  if (now >= session.history.expiresAt) {
    void logout("Session expired. Sign in again.");
    return;
  }
  if (document.hidden) return;
  updateDashboard();
  renderAlarms();
  drawChart(now);
  if (!session.verifying && now - session.checkedAt >= 60_000) {
    session.checkedAt = now;
    session.verifying = true;
    void session.api.verify(session.history.token).catch((error) => {
      historySessionInvalid(error, session);
    }).finally(() => { session.verifying = false; });
    void loadHistory();
    void loadAlarms();
  }
}, 1000);

render(null);
drawChart();
void loadConfig().then((settings) => {
  config = settings;
  submit.disabled = !settings.operatorUsername;
  if (!settings.operatorUsername) loginMessage("Operator setup is pending. Remote control is disabled.");
}).catch(() => { loginMessage("The website configuration is unavailable."); });
