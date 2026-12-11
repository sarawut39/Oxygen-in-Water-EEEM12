import { epoch, finite, isObject, validId } from "./protocol.ts";

export type Point = { time: number; value: number };
export type HistoryAlarm = {
  timestamp_ms: number; boot_id: string; alarm_code: string; message: string; active: boolean;
};
export type Session = { token: string; expiresAt: number };
type LoginResult = { session: Session; mqttPassword: string; commandAuthorized: boolean };
export const sessionError = "SESSION_INVALID";
const commandForbidden = "COMMAND_FORBIDDEN";

export class HistoryApi {
  constructor(private readonly url: string) {}

  private async post(body: Record<string, unknown>, options: { keepalive?: boolean } = {}) {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "follow",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15_000),
      ...options,
    });
    if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) {
      throw new Error("HISTORY_UNAVAILABLE");
    }
    const result: unknown = await response.json();
    if (!isObject(result)) throw new Error("HISTORY_UNAVAILABLE");
    if (result.ok === true) return result;
    if (result.error === sessionError || result.error === commandForbidden ||
      result.error === "AUTH_INVALID" || result.error === "RATE_LIMITED") {
      throw new Error(result.error);
    }
    throw new Error("HISTORY_UNAVAILABLE");
  }

  async login(password: string): Promise<LoginResult> {
    const data = await this.post({ action: "login", password });
    if (typeof data.session_token !== "string" || !/^[a-f0-9]{96}$/.test(data.session_token) ||
      !epoch(data.expires_at_ms) || data.expires_at_ms <= Date.now() ||
      typeof data.mqtt_password !== "string" || !data.mqtt_password ||
      typeof data.command_authorized !== "boolean") throw new Error("HISTORY_UNAVAILABLE");
    return {
      session: { token: data.session_token, expiresAt: data.expires_at_ms },
      mqttPassword: data.mqtt_password,
      commandAuthorized: data.command_authorized,
    };
  }

  async commandKey(token: string) {
    try {
      const data = await this.post({ action: "command-key", session_token: token });
      if (typeof data.command_signing_key_hex !== "string" || !/^[a-f0-9]{64}$/.test(data.command_signing_key_hex)) {
        throw new Error("HISTORY_UNAVAILABLE");
      }
      return data.command_signing_key_hex;
    } catch (error) {
      if (error instanceof Error && error.message === commandForbidden) return null;
      throw error;
    }
  }

  async verify(token: string) {
    const data = await this.post({ action: "session", session_token: token });
    return data.command_authorized === true;
  }

  async logout(token: string, keepalive = false) {
    try {
      await this.post({ action: "logout", session_token: token }, { keepalive });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== sessionError) throw error;
    }
  }

  async history(token: string, seconds: number) {
    const data = await this.post({ action: "history", session_token: token, seconds });
    if (!epoch(data.end_ms) || !Array.isArray(data.points) || data.points.length > 480) {
      throw new Error("HISTORY_UNAVAILABLE");
    }
    const points = data.points.filter((p): p is Point => isObject(p) && epoch(p.time) && finite(p.value));
    return { end: data.end_ms, points };
  }

  async alarms(token: string) {
    const data = await this.post({ action: "alarms", session_token: token });
    if (!Array.isArray(data.alarms) || data.alarms.length > 100) throw new Error("HISTORY_UNAVAILABLE");
    return data.alarms.filter((a): a is HistoryAlarm => isObject(a) && epoch(a.timestamp_ms) &&
      validId(a.boot_id) && validId(a.alarm_code) && typeof a.message === "string" &&
      typeof a.active === "boolean");
  }
}
