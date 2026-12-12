import { epoch, finite, isObject, parseLatest, validId } from "./protocol.ts";

export type Point = { time: number; value: number };
export type HistoryAlarm = {
  timestamp_ms: number; boot_id: string; alarm_code: string; message: string; active: boolean;
};
export type Session = { token: string; expiresAt: number };
export const sessionError = "SESSION_INVALID";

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
    if (result.error === sessionError || result.error === "AUTH_INVALID" || result.error === "RATE_LIMITED") {
      throw new Error(result.error);
    }
    throw new Error("HTTPS_UNAVAILABLE");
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
