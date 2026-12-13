import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

const production = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
const productionSheetSha256 = "5ffe3e7ce24eee392528db5786546be25f76bbc4fb6b3aeb4717fbf12019a207";

export class GoogleTestRequestError extends Error {}

export function createGoogleTestClock(sample, monotonic = () => performance.now()) {
  const elapsed = sample.receivedAt - sample.sentAt;
  const uncertainty = elapsed / 2 + 500;
  if (!Number.isFinite(sample.serverDate) || !Number.isFinite(sample.receivedAt) || !Number.isFinite(uncertainty) ||
      elapsed < 0 || uncertainty >= 5000) {
    throw new GoogleTestRequestError("Google TEST UTC calibration has no reliable Date sample");
  }
  // HTTP Date has one-second resolution. Estimate the midpoint of that unit
  // and carry time forward on a monotonic clock so OS clock jumps cannot enter SIL.
  const serverAtReceipt = sample.serverDate + uncertainty;
  return {
    now: () => Math.floor(serverAtReceipt + monotonic() - sample.receivedAt),
    offsetMs: Math.round(serverAtReceipt - sample.receivedWallTime),
    uncertaintyMs: Math.ceil(uncertainty),
  };
}

async function fetchTestResponse(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    throw new GoogleTestRequestError(error.name === "TimeoutError" ? "Google TEST request timed out" : "Google TEST network request failed");
  }
}

export async function request(url, body, metadata) {
  let response = await fetchTestResponse(url, {
    method: body ? "POST" : "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(35000),
    ...(body ? { headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) } : {}),
  });
  if ([302, 303].includes(response.status)) {
    let target;
    try { target = new URL(response.headers.get("location")); }
    catch { throw new GoogleTestRequestError("Google TEST returned an invalid redirect"); }
    if (target.origin !== "https://script.googleusercontent.com" || target.username || target.password) {
      throw new GoogleTestRequestError("Google TEST redirected outside Google ContentService");
    }
    await response.body?.cancel();
    response = await fetchTestResponse(target, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(20000) });
  }
  if (!response.ok) throw new GoogleTestRequestError(`Google TEST returned HTTP ${response.status}`);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new GoogleTestRequestError("Google TEST returned a non-JSON response");
  }
  if (metadata) metadata.now = Date.parse(response.headers.get("date") ?? "");
  try { return await response.json(); }
  catch { throw new GoogleTestRequestError("Google TEST returned invalid JSON"); }
}

export async function verifyGoogleTest(config, read = request) {
  if (!config || !config.password || !config.device_token) throw new Error("Missing TEST inputs");
  return verifyGoogleTestDestination(config, read);
}

export async function verifyGoogleTestDestination(config, read = request) {
  const endpoint = new URL(config.api_url);
  if (endpoint.origin !== "https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(endpoint.pathname) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.pathname === new URL(production.appsScriptUrl).pathname ||
      !/^[\w-]{30,100}$/.test(config.spreadsheet_id)) throw new Error("Unsafe TEST destination");
  const expected = createHash("sha256").update(config.spreadsheet_id, "utf8").digest();
  if (expected.toString("hex") === productionSheetSha256) throw new Error("Unsafe TEST spreadsheet");
  const probe = new URL(endpoint);
  probe.searchParams.set("action", "verification-scope");
  const scope = await read(probe);
  if (scope.ok !== true || scope.environment !== "test" || scope.transport !== "https-telemetry" ||
      scope.protocol_version !== 1 || !/^[a-f0-9]{64}$/.test(scope.spreadsheet_sha256 ?? "") ||
      !timingSafeEqual(expected, Buffer.from(scope.spreadsheet_sha256, "hex"))) throw new Error("TEST attestation mismatch");
  return endpoint;
}
