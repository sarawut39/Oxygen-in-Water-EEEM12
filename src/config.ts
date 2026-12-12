import { isObject, validId } from "./protocol.ts";

export type Config = { deviceId: string; appsScriptUrl: string };

export async function loadConfig(): Promise<Config> {
  const response = await fetch(import.meta.env.BASE_URL + "config.json", {
    cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Invalid public configuration");
  const config: unknown = await response.json();
  if (!isObject(config) || !validId(config.deviceId) || typeof config.appsScriptUrl !== "string") {
    throw new Error("Invalid public configuration");
  }
  const script = new URL(config.appsScriptUrl);
  if (script.origin !== "https://script.google.com" || script.username || script.password ||
    script.search || script.hash || !/^\/macros\/s\/[\w-]+\/exec$/.test(script.pathname)) {
    throw new Error("Invalid public endpoint");
  }
  return { deviceId: config.deviceId, appsScriptUrl: config.appsScriptUrl };
}
