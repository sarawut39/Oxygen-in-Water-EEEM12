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

export type Latest = { serverTime: number; receivedAt: number; reading: Reading } |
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
  return { serverTime, receivedAt: value.received_at_ms, reading };
}

export class DeviceState {
  private online: boolean | null = null;
  private sample?: Latest;
  private observedAt = 0;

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
    this.sample = latest;
    this.observedAt = now;
    return changed;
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
