import { isObject, validId } from "./protocol.ts";

export type Config = {
  brokerHost: string;
  mqttWssUrl: string;
  deviceId: string;
  operatorUsername: string;
  appsScriptUrl: string;
  syncEnabled: boolean;
  remoteControlEnabled: boolean;
};

export async function loadConfig(): Promise<Config> {
  const response = await fetch(import.meta.env.BASE_URL + "config.json", {
    cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Invalid public configuration");
  const config: unknown = await response.json();
  if (!isObject(config) || !validId(config.deviceId) ||
    typeof config.brokerHost !== "string" || typeof config.mqttWssUrl !== "string" ||
    typeof config.operatorUsername !== "string" || config.operatorUsername.length > 128 ||
    typeof config.appsScriptUrl !== "string" || typeof config.syncEnabled !== "boolean" ||
    typeof config.remoteControlEnabled !== "boolean" ||
    (config.remoteControlEnabled && !config.syncEnabled)) throw new Error("Invalid public configuration");

  const ws = new URL(config.mqttWssUrl);
  const script = new URL(config.appsScriptUrl);
  if (ws.protocol !== "wss:" || ws.hostname !== config.brokerHost || ws.pathname === "/" ||
    ws.username || ws.password || ws.search || ws.hash ||
    script.origin !== "https://script.google.com" || script.username || script.password ||
    script.search || script.hash || !/^\/macros\/s\/[\w-]+\/exec$/.test(script.pathname)) {
    throw new Error("Invalid public endpoints");
  }
  return config as Config;
}
