export const sensors = [
  "do_mg_l", "ph", "temperature_c", "pressure_bar", "voltage_v", "current_a",
  "power_w", "energy_kwh", "line_frequency_hz", "power_factor", "vfd_frequency_hz",
] as const;
const switches = ["system_enabled", "motor_running", "valve_open", "mode_auto", "vfd_manual"] as const;
export const topicNames = ["telemetry", "state", "availability", "ack", "alarm"] as const;
const commandLifetimeMs = 10_000;
const futureToleranceMs = 5_000;
export const viewerFreshnessMs = 8_000;
export const idleFreshnessMs = 40_000;
export const heartbeatMs = 15_000;
export const historySeconds = [600, 3600, 43200, 86400, 604800, 2592000] as const;

export type Identity = { protocol_version: 1; device_id: string; boot_id: string; timestamp_ms: number };
export type Reading = Identity & Record<(typeof sensors)[number], number | null> &
  Record<(typeof switches)[number], boolean> &
  { seq: number; freq_select: 50 | 60; do_min: number; do_max: number };
export type Availability = Identity & { online: boolean };
export type Alarm = Identity & { alarm_code: string; message: string; active: boolean };
export type AckStatus = "APPLIED" | "REJECTED" | "DUPLICATE" | "UNKNOWN";
export type Ack = Identity & { command_id: string; status: AckStatus; reason: string; state: Reading };
export type Command =
  | { type: "START" | "STOP"; payload: Record<string, never> }
  | { type: "SET_MODE" | "SET_VFD_MANUAL"; payload: { value: boolean } }
  | { type: "SET_FREQUENCY"; payload: { value: 50 | 60 } }
  | { type: "SET_DO_MIN" | "SET_DO_MAX"; payload: { value: number } };
export type CommandBody = Command & {
  protocol_version: 1; command_id: string; device_id: string; boot_id: string;
  issued_at_ms: number; expires_at_ms: number;
};
export const topic = (deviceId: string, name: (typeof topicNames)[number] | "command" | "sync") =>
  `oxycloud/v1/${deviceId}/${name}`;
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
export const epoch = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
export const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 80 && /^[A-Za-z0-9_-]+$/.test(value);
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
function isIdentity(value: unknown, deviceId: string): value is Identity & Record<string, unknown> {
  return isObject(value) && value.protocol_version === 1 && value.device_id === deviceId &&
    validId(value.boot_id) && epoch(value.timestamp_ms);
}
const limit = (value: unknown): value is number => finite(value) && value >= 0 && value <= 20;
export function parseReading(value: unknown, deviceId: string): Reading | null {
  if (!isIdentity(value, deviceId) || typeof value.seq !== "number" ||
      !Number.isSafeInteger(value.seq) || value.seq < 0 ||
      !sensors.every((name) => value[name] === null || finite(value[name])) ||
      !switches.every((name) => typeof value[name] === "boolean") ||
      (value.freq_select !== 50 && value.freq_select !== 60) ||
      !limit(value.do_min) || !limit(value.do_max) || value.do_min >= value.do_max) return null;
  return value as Reading;
}
export function parseAvailability(value: unknown, deviceId: string): Availability | null {
  return isIdentity(value, deviceId) && typeof value.online === "boolean" ? value as Availability : null;
}
export function parseAlarm(value: unknown, deviceId: string): Alarm | null {
  if (!isIdentity(value, deviceId) || !validId(value.alarm_code) ||
      typeof value.message !== "string" || value.message.length > 500 ||
      typeof value.active !== "boolean") return null;
  return value as Alarm;
}
export function parseAck(value: unknown, deviceId: string): Ack | null {
  if (!isIdentity(value, deviceId) || !validUuid(value.command_id) ||
      (value.status !== "APPLIED" && value.status !== "REJECTED" &&
       value.status !== "DUPLICATE" && value.status !== "UNKNOWN") ||
      typeof value.reason !== "string" || value.reason.length > 180) return null;
  const state = parseReading(value.state, deviceId);
  if (!state || state.boot_id !== value.boot_id || state.timestamp_ms > value.timestamp_ms + futureToleranceMs) return null;
  return { ...value, command_id: value.command_id, status: value.status, reason: value.reason, state };
}
export function fresh(timestamp: number, now: number, age: number) {
  return timestamp <= now + futureToleranceMs && now - timestamp < age;
}

export class DeviceState {
  private connected = false;
  private availability: Availability | null = null;
  private reading: Reading | null = null;
  private watermark: Reading | null = null;
  private latestOnline: Availability | null = null;
  private retired = new Set<string>();
  private readonly freshnessMs: number;

  constructor(freshnessMs: number) {
    this.freshnessMs = freshnessMs;
  }

  link(connected: boolean) {
    this.connected = connected;
    this.availability = null;
    this.reading = null;
  }

  hasOnlineBoot(bootId: string) {
    return this.connected && this.availability?.online === true && this.availability.boot_id === bootId;
  }

  setAvailability(value: Availability, now: number, retained: boolean) {
    if (!this.connected || value.timestamp_ms > now + futureToleranceMs || this.retired.has(value.boot_id)) return false;
    const previous = this.latestOnline;
    if (!value.online) {
      if (previous && previous.boot_id !== value.boot_id) return false;
      this.availability = value;
      this.reading = null;
      return true;
    }
    if (previous) {
      if (value.timestamp_ms < previous.timestamp_ms) return false;
      if (previous.boot_id !== value.boot_id) {
        if (value.timestamp_ms <= (this.watermark?.timestamp_ms ?? previous.timestamp_ms)) return false;
        this.retired.add(previous.boot_id);
        if (this.retired.size > 32) this.retired.delete(this.retired.values().next().value!);
        this.reading = null;
        this.watermark = null;
      } else if (this.availability?.online === false &&
        (retained || value.timestamp_ms <= previous.timestamp_ms)) return false;
    }
    this.availability = value;
    this.latestOnline = value;
    return true;
  }

  accept(value: Reading, now: number, retained = false) {
    if (retained || !this.connected || !this.availability?.online ||
      value.boot_id !== this.availability.boot_id || value.timestamp_ms < this.availability.timestamp_ms ||
      !fresh(value.timestamp_ms, now, this.freshnessMs)) return false;
    const previous = this.watermark;
    if (previous && (value.seq <= previous.seq || value.timestamp_ms < previous.timestamp_ms)) return false;
    this.reading = value;
    this.watermark = value;
    return true;
  }

  view(now: number) {
    if (!this.connected || this.availability?.online === false) return { status: "offline", reading: null } as const;
    if (!this.reading && !this.availability) return { status: "checking", reading: null } as const;
    if (!this.reading || !fresh(this.reading.timestamp_ms, now, this.freshnessMs)) {
      return { status: "stale", reading: null } as const;
    }
    return { status: "live", reading: this.reading } as const;
  }
}

export function commandAllowed(command: Command, state: Reading) {
  switch (command.type) {
    case "START": return !state.system_enabled && !state.motor_running;
    case "STOP": return true;
    case "SET_MODE":
    case "SET_VFD_MANUAL": return typeof command.payload.value === "boolean";
    case "SET_FREQUENCY":
      return state.vfd_manual && (command.payload.value === 50 || command.payload.value === 60);
    case "SET_DO_MIN": return limit(command.payload.value) && command.payload.value < state.do_max;
    case "SET_DO_MAX": return limit(command.payload.value) && command.payload.value > state.do_min;
  }
}

export function commandBody(command: Command, state: Reading, now = Date.now()): CommandBody {
  return {
    protocol_version: 1, command_id: crypto.randomUUID(), device_id: state.device_id,
    boot_id: state.boot_id, issued_at_ms: now, expires_at_ms: now + commandLifetimeMs,
    ...command,
  };
}

const encoder = new TextEncoder();
export async function importSigningKey(keyHex: string) {
  if (!/^[a-f0-9]{64}$/.test(keyHex)) throw new Error("Invalid command signing key");
  const bytes = Uint8Array.from(keyHex.match(/../g)!, (byte) => Number.parseInt(byte, 16));
  try {
    return await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  } finally {
    bytes.fill(0);
  }
}
export async function sign(body: CommandBody, key: CryptoKey) {
  const encoded = encoder.encode(JSON.stringify(body));
  const body_b64 = btoa(String.fromCharCode(...encoded)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode("oxycloud-command-v1." + body_b64));
  const sig = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { body_b64, sig };
}
