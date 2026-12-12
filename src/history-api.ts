import { epoch, finite, isObject, parseLatest, validId, type ControlField, type ControlPresence } from "./protocol.ts";

export type Point = { time: number; value: number };
export type HistoryAlarm = {
  timestamp_ms: number; boot_id: string; alarm_code: string; message: string; active: boolean;
};
export type Session = { token: string; expiresAt: number };
export const sessionError = "SESSION_INVALID";
const commandErrors = ["CONTROL_DISABLED", "DEVICE_OFFLINE", "COMMAND_BUSY", "COMMAND_LIMIT",
  "BAD_COMMAND", "BAD_COMMAND_ID", "COMMAND_CONFLICT", "STATE_CHANGED"];
const commandStates = ["queued", "dispatched", "applied", "rejected", "cancelled", "expired", "timed_out"] as const;
export type CommandResult = { status: (typeof commandStates)[number]; reason?: string };

export class HistoryApi {
  constructor(private readonly url: string) {}

  async verifyTransport() {
    const response = await fetch(this.url, {
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) {
      throw new Error("HTTPS_UNAVAILABLE");
    }
    const health: unknown = await response.json();
    if (!isObject(health) || health.ok !== true || health.protocol_version !== 1 ||
      health.transport !== "https-telemetry") throw new Error("HTTPS_UNAVAILABLE");
  }

  private async post(body: Record<string, unknown>, options: { keepalive?: boolean; signal?: AbortSignal } = {}) {
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "follow",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      keepalive: options.keepalive,
      signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    });
    if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) {
      throw new Error("HTTPS_UNAVAILABLE");
    }
    const result: unknown = await response.json();
    if (!isObject(result)) throw new Error("HTTPS_UNAVAILABLE");
    if (result.ok === true) return result;
    if (typeof result.error === "string" && (result.error === sessionError || result.error === "AUTH_INVALID" ||
        result.error === "RATE_LIMITED" || commandErrors.includes(result.error))) {
      throw new Error(result.error);
    }
    throw new Error("HTTPS_UNAVAILABLE");
  }

  async submitCommand(token: string, deviceId: string, id: string, link: ControlPresence,
    field: ControlField, value: boolean | number, signal: AbortSignal) {
    const result = await this.post({ action: "command-submit", command_protocol_version: 1, session_token: token,
      device_id: deviceId, command_id: id, boot_id: link.boot_id, connection_id: link.connection_id,
      field, value, expected: link.state[field] }, { signal });
    const command = this.commandResult(result.command, id);
    if (!command) throw new Error("HTTPS_UNAVAILABLE");
    return command;
  }

  async commandStatus(token: string, deviceId: string, id: string, signal: AbortSignal) {
    const result = await this.post({ action: "command-status", command_protocol_version: 1, session_token: token,
      device_id: deviceId, command_id: id }, { signal });
    return this.commandResult(result.command, id);
  }

  private commandResult(value: unknown, id: string): CommandResult | null {
    if (value === null) return null;
    if (!isObject(value) || value.command_id !== id || !commandStates.some((status) => status === value.status)) {
      throw new Error("HTTPS_UNAVAILABLE");
    }
    return { status: value.status as CommandResult["status"],
      ...(typeof value.reason === "string" ? { reason: value.reason } : {}) };
  }

  async login(password: string): Promise<Session> {
    const data = await this.post({ action: "login", password });
    if (typeof data.session_token !== "string" || !/^[a-f0-9]{96}$/.test(data.session_token) ||
      !epoch(data.expires_at_ms) || data.expires_at_ms <= Date.now()) throw new Error("HTTPS_UNAVAILABLE");
    return { token: data.session_token, expiresAt: data.expires_at_ms };
  }

  async latest(token: string, deviceId: string, signal: AbortSignal) {
    const data = await this.post({ action: "latest", session_token: token }, { signal });
    const result = parseLatest(data, deviceId);
    if (!result) throw new Error("HTTPS_UNAVAILABLE");
    return result;
  }

  async logout(token: string, keepalive = false) {
    try {
      await this.post({ action: "logout", session_token: token }, { keepalive });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== sessionError) throw error;
    }
  }

  async history(token: string, seconds: number, signal: AbortSignal) {
    const data = await this.post({ action: "history", session_token: token, seconds }, { signal });
    if (!epoch(data.end_ms) || !Array.isArray(data.points) || data.points.length > 480) {
      throw new Error("HTTPS_UNAVAILABLE");
    }
    const points = data.points.filter((p): p is Point => isObject(p) && epoch(p.time) && finite(p.value));
    return { end: data.end_ms, points };
  }

  async alarms(token: string, signal: AbortSignal) {
    const data = await this.post({ action: "alarms", session_token: token }, { signal });
    if (!Array.isArray(data.alarms) || data.alarms.length > 100) throw new Error("HTTPS_UNAVAILABLE");
    return data.alarms.filter((a): a is HistoryAlarm => isObject(a) && epoch(a.timestamp_ms) &&
      validId(a.boot_id) && validId(a.alarm_code) && typeof a.message === "string" &&
      typeof a.active === "boolean");
  }
}
