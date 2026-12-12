export const sensors = [
  "do_mg_l", "ph", "temperature_c", "pressure_bar", "voltage_v", "current_a",
  "power_w", "energy_kwh", "line_frequency_hz", "power_factor", "vfd_frequency_hz",
] as const;
const switches = ["system_enabled", "motor_running", "valve_open", "mode_auto", "vfd_manual"] as const;
export const historySeconds = [600, 3600, 43200, 86400, 604800, 2592000] as const;
export const pollIntervalMs = 30_000;
export const staleAfterMs = 120_000;
export const offlineAfterMs = 150_000;
const futureToleranceMs = 5_000;

export type Reading = {
  protocol_version: 1; device_id: string; boot_id: string; timestamp_ms: number; seq: number;
  freq_select: 50 | 60; do_min: number; do_max: number;
} & Record<(typeof sensors)[number], number | null> & Record<(typeof switches)[number], boolean>;

export type ControlState = Pick<Reading, "system_enabled" | "mode_auto" | "vfd_manual" | "motor_running" |
  "valve_open" | "freq_select" | "do_min" | "do_max">;
export type ControlField = Exclude<keyof ControlState, "motor_running" | "valve_open">;
const controlFields: ControlField[] = ["system_enabled", "mode_auto", "vfd_manual", "freq_select", "do_min", "do_max"];
export type ControlPresence = {
  boot_id: string; connection_id: string; seen_at_ms: number; valid_until_ms: number;
  state_at_ms: number; state: ControlState;
};

export type Latest = { serverTime: number; receivedAt: number; reading: Reading; control?: ControlPresence } |
  { serverTime: number; receivedAt: null; reading: null };

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
export const epoch = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
export const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);

const limit = (value: unknown): value is number => finite(value) && value >= 0 && value <= 20;

export function parseReading(value: unknown, deviceId: string): Reading | null {
  if (!isObject(value) || value.protocol_version !== 1 || value.device_id !== deviceId ||
      !validId(value.boot_id) || !epoch(value.timestamp_ms) ||
      typeof value.seq !== "number" || !Number.isSafeInteger(value.seq) || value.seq < 0 ||
      !sensors.every((name) => value[name] === null || finite(value[name])) ||
      !switches.every((name) => typeof value[name] === "boolean") ||
      (value.freq_select !== 50 && value.freq_select !== 60) ||
      !limit(value.do_min) || !limit(value.do_max) || value.do_min >= value.do_max) return null;
  return value as Reading;
}

export function parseLatest(value: unknown, deviceId: string): Latest | null {
  if (!isObject(value) || !epoch(value.server_time_ms)) return null;
  const serverTime = value.server_time_ms;
  if (value.reading === null && value.received_at_ms === null) return { serverTime, receivedAt: null, reading: null };
  const reading = parseReading(value.reading, deviceId);
  if (!reading || !epoch(value.received_at_ms) || value.received_at_ms > serverTime + futureToleranceMs ||
      reading.timestamp_ms > value.received_at_ms + futureToleranceMs) return null;
  const control = parseControl(value.control, reading.boot_id, serverTime);
  return { serverTime, receivedAt: value.received_at_ms, reading, ...(control ? { control } : {}) };
}

function parseControl(value: unknown, bootId: string, now: number): ControlPresence | null {
  if (!isObject(value) || value.boot_id !== bootId || !validId(value.connection_id) ||
      !epoch(value.seen_at_ms) || value.seen_at_ms > now || !epoch(value.valid_until_ms) ||
      value.valid_until_ms !== value.seen_at_ms + 28000 || value.valid_until_ms <= now ||
      !epoch(value.state_at_ms) || value.state_at_ms > now + futureToleranceMs ||
      !isObject(value.state)) return null;
  const state = value.state;
  if (!switches.every((key) => typeof state[key] === "boolean") ||
      (state.freq_select !== 50 && state.freq_select !== 60) ||
      !limit(state.do_min) || !limit(state.do_max) || state.do_min >= state.do_max) return null;
  return {
    boot_id: bootId, connection_id: value.connection_id, seen_at_ms: value.seen_at_ms,
    valid_until_ms: value.valid_until_ms, state_at_ms: value.state_at_ms,
    state: { system_enabled: state.system_enabled as boolean, mode_auto: state.mode_auto as boolean,
      vfd_manual: state.vfd_manual as boolean, motor_running: state.motor_running as boolean,
      valve_open: state.valve_open as boolean, freq_select: state.freq_select, do_min: state.do_min, do_max: state.do_max },
  };
}

export class DeviceState {
  private online: boolean | null = null;
  private sample?: Latest;
  private observedAt = 0;
  private confirmedControl?: ControlPresence;

  disconnected() {
    this.online = false;
  }

  accept(latest: Latest, now: number) {
    this.online = true;
    const previous = this.sample?.reading;
    const reading = latest.reading;
    if (previous && reading && (reading.timestamp_ms < previous.timestamp_ms ||
      (reading.boot_id === previous.boot_id && reading.seq < previous.seq) ||
      (reading.boot_id !== previous.boot_id && reading.timestamp_ms === previous.timestamp_ms))) return false;
    const changed = reading !== null && (!previous || previous.boot_id !== reading.boot_id ||
      previous.seq !== reading.seq || previous.timestamp_ms !== reading.timestamp_ms);
    if (this.sample && latest.serverTime < this.sample.serverTime) return false;
    if (reading?.boot_id !== this.confirmedControl?.boot_id) this.confirmedControl = undefined;
    if (latest.reading && latest.control &&
        (!this.confirmedControl || latest.control.state_at_ms >= this.confirmedControl.state_at_ms)) {
      this.confirmedControl = latest.control;
    }
    this.sample = latest;
    this.observedAt = now;
    return changed;
  }

  controls(now: number) {
    if (!this.sample?.reading || !this.sample.control || this.view(now).status !== "live") return null;
    const serverTime = this.sample.serverTime + Math.max(0, now - this.observedAt);
    const link = this.sample.control;
    if (serverTime >= link.valid_until_ms) return null;
    const reading = this.sample.reading;
    if (reading.timestamp_ms > link.state_at_ms && controlFields.some((field) => {
      const observed = reading[field];
      const expected = link.state[field];
      return finite(observed) && finite(expected) ? Math.abs(observed - expected) > 1e-5 : observed !== expected;
    })) return null;
    return { ...link, serverTime };
  }

  display(reading: Reading | null) {
    const confirmed = this.confirmedControl;
    return reading && confirmed && confirmed.boot_id === reading.boot_id &&
      confirmed.state_at_ms >= reading.timestamp_ms ? { ...reading, ...confirmed.state } : reading;
  }

  view(now: number) {
    if (this.online === null) return { status: "checking", reading: null } as const;
    if (!this.online) return { status: "offline", reading: null } as const;
    if (!this.sample?.reading) return { status: "checking", reading: null } as const;
    const { serverTime, receivedAt, reading } = this.sample;
    const estimatedServerTime = serverTime + Math.max(0, now - this.observedAt);
    if (estimatedServerTime - receivedAt >= offlineAfterMs) return { status: "offline", reading: null } as const;
    if (estimatedServerTime - reading.timestamp_ms >= staleAfterMs) return { status: "stale", reading: null } as const;
    return { status: "live", reading } as const;
  }
}
