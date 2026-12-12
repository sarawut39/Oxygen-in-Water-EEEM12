import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { telemetry } from "./fixtures.mjs";

const production = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
const productionSheetSha256 = "5ffe3e7ce24eee392528db5786546be25f76bbc4fb6b3aeb4717fbf12019a207";
const day = 86400000;
const fixture = JSON.parse(readFileSync(new URL("../https-contract-v1.json", import.meta.url), "utf8"));
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let config;
for await (const line of input) {
  try { config = JSON.parse(line); } catch { process.exitCode = 1; }
  break;
}
let token;
let stage = "TEST scope";
const report = (passed, name) => {
  console.log((passed ? "PASS " : "FAIL ") + name);
  if (!passed) process.exitCode = 1;
  return passed;
};
function notTested(name) {
  console.log("NOT TESTED " + name);
  process.exitCode = 1;
}
let endpoint;
async function request(url, body, metadata) {
  let response = await fetch(url, {
    method: body ? "POST" : "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(35000),
    ...(body ? { headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) } : {}),
  });
  if ([302, 303].includes(response.status)) {
    const target = new URL(response.headers.get("location"));
    if (target.origin !== "https://script.googleusercontent.com" || target.username || target.password) throw new Error();
    await response.body?.cancel();
    response = await fetch(target, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(20000) });
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error();
  if (metadata) metadata.now = Date.parse(response.headers.get("date") ?? "");
  return response.json();
}
const post = (action, fields = {}, metadata) => request(endpoint, { ...fields, action }, metadata);

async function verifyBrowser(expectedAlarm) {
  const { chromium, expect } = await import("@playwright/test");
  const { preview } = await import("vite");
  const server = await preview({
    root: fileURLToPath(new URL("../", import.meta.url)),
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  let browser;
  let page;
  let browserToken;
  let receivedReading;
  try {
    browser = await chromium.launch({ executablePath: process.env.EEEM12_BROWSER_EXE });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    const address = origin + server.config.base;
    await context.route(/.*/, (route) => {
      const target = new URL(route.request().url());
      if (target.origin === origin || target.href === endpoint.href ||
        (target.origin === "https://script.googleusercontent.com" && route.request().method() === "GET")) {
        return route.continue();
      }
      return route.abort("blockedbyclient");
    });
    await context.route(origin + server.config.base + "config.json", (route) => route.fulfill({
      json: { deviceId: production.deviceId, appsScriptUrl: endpoint.href },
    }));
    await context.routeWebSocket(/.*/, (socket) => socket.close({ code: 1008 }));
    page = await context.newPage();
    page.on("response", async (response) => {
      try {
        if (response.url() === endpoint.href || new URL(response.url()).origin === "https://script.googleusercontent.com") {
          const body = await response.json();
          if (/^[a-f0-9]{96}$/.test(body.session_token ?? "")) browserToken = body.session_token;
          if (body.reading?.device_id === production.deviceId && Number.isSafeInteger(body.received_at_ms)) {
            receivedReading = body.reading;
          }
        }
      } catch {}
    });
    await page.goto(address);
    await page.getByLabel("Password", { exact: true }).fill(config.password);
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page.locator("#status")).toContainText("Live", { timeout: 35_000 });
    await expect.poll(async () => {
      if (!receivedReading) return false;
      const measured = receivedReading.do_mg_l;
      const displayed = measured === null ? "" : String(Number(measured.toFixed(3)));
      return (await page.locator("#do").inputValue()) === displayed;
    }).toBe(true);
    await expect(page.locator("#system")).toBeDisabled();
    await page.getByRole("button", { name: "30D" }).click();
    await expect(page.locator("#series")).toHaveAttribute("d", /^M.*L/, { timeout: 25_000 });
    await page.locator("#alarms summary").click();
    await expect(page.locator("#alarm-list")).toContainText(expectedAlarm, { timeout: 20_000 });
    await page.getByRole("button", { name: "Logout" }).click();
    await expect(page.locator("#login")).toBeVisible();
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
    if (browserToken) await post("logout", { session_token: browserToken }).catch(() => {});
  }
}

try {
  if (!config) throw new Error();
  endpoint = new URL(config.api_url);
  if (endpoint.origin !== "https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(endpoint.pathname) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.pathname === new URL(production.appsScriptUrl).pathname ||
      !/^[\w-]{30,100}$/.test(config.spreadsheet_id) ||
      !config.password || !config.device_token) throw new Error();
  const hash = createHash("sha256").update(config.spreadsheet_id, "utf8").digest();
  if (hash.toString("hex") === productionSheetSha256) throw new Error();
  const scopeUrl = new URL(endpoint);
  scopeUrl.searchParams.set("action", "verification-scope");
  const scope = await request(scopeUrl);
  if (scope.ok !== true || scope.environment !== "test" || scope.transport !== "https-telemetry" ||
      scope.protocol_version !== 1 || !/^[a-f0-9]{64}$/.test(scope.spreadsheet_sha256 ?? "") ||
      !timingSafeEqual(hash, Buffer.from(scope.spreadsheet_sha256, "hex"))) throw new Error();
  console.log("PASS New HTTPS TEST deployment attests the configured non-Production spreadsheet");

  stage = "authentication";
  const rejected = await post("login", { password: randomBytes(16).toString("hex") });
  report(rejected.error === "AUTH_INVALID", "Incorrect website password rejected");
  const metadata = {};
  const login = await post("login", { password: config.password }, metadata);
  if (login.ok !== true || !/^[a-f0-9]{96}$/.test(login.session_token ?? "")) throw new Error();
  token = login.session_token;
  report(Object.keys(login).sort().join() === "expires_at_ms,ok,session_token", "Login response contains only session metadata");
  report(Math.abs(login.expires_at_ms - metadata.now - 28800000) < 60000, "Session expiry is 8 hours");
  const session = await post("session", { session_token: token });
  report(session.ok === true && session.expires_at_ms === login.expires_at_ms, "Session validation returns the same expiry");
  report((await post("latest")).error === "SESSION_INVALID", "Unauthenticated latest is denied");
  report((await post("command-key", { session_token: token })).error === "BAD_ACTION", "Command-key route is absent");

  stage = "telemetry/alarm writes";
  const runId = "verify-https-" + randomBytes(8).toString("hex");
  console.log("INFO TEST fixture prefix " + runId);
  const now = (Number.isFinite(metadata.now) ? metadata.now : Date.now()) - 2000;
  const entries = [
    // Use opposite in-range extrema so dense history downsampling retains these TEST points.
    telemetry(now - 29 * day, { boot_id: runId, seq: 1, do_mg_l: 0 }),
    telemetry(now - 7 * day, { boot_id: runId, seq: 2, do_mg_l: 20 }),
    { ...fixture.examples.telemetry.data, boot_id: runId, seq: 3, timestamp_ms: now, do_mg_l: 7.33 },
  ];
  const write = (action, id, data, deviceToken = config.device_token) =>
    post(action, { record_id: id, data, device_token: deviceToken });
  const alarm = { ...fixture.examples.alarm.data, boot_id: runId, timestamp_ms: now, message: runId };
  for (const [action, sample] of [["device-telemetry", entries[2]], ["device-alarm", alarm]]) {
    const result = await write(action, runId + "-invalid-token", sample, randomBytes(24).toString("hex"));
    report(result.error === "AUTH_INVALID", action + " rejects wrong device token");
    const expired = await write(action, runId + "-expired", { ...sample, timestamp_ms: now - 31 * day });
    report(expired.error === "INVALID_DATA", action + " rejects rows beyond 30 days");
  }
  for (const [index, data] of entries.slice(0, 2).entries()) {
    const id = runId + "-" + index;
    const result = await write("device-telemetry", id, data);
    report(result.ok === true && result.record_id === id, "Stored TEST telemetry row " + (index + 1));
  }
  const clock = await post("latest", { session_token: token });
  if (!Number.isSafeInteger(clock.server_time_ms)) throw new Error();
  entries[2].timestamp_ms = clock.server_time_ms;
  const latestId = runId + "-2";
  const recent = await write("device-telemetry", latestId, entries[2]);
  report(recent.ok === true && recent.record_id === latestId, "Stored TEST telemetry row 3");
  const first = await post("latest", { session_token: token });
  const latestValid = (response) => response.ok === true && Number.isSafeInteger(response.received_at_ms) &&
    Object.entries(entries[2]).every(([field, value]) => response.reading?.[field] === value);
  const superseded = (response) => response.ok === true && response.reading?.boot_id !== runId &&
    response.reading?.timestamp_ms > entries[2].timestamp_ms;
  if (superseded(first)) notTested("Latest field readback was superseded by newer device telemetry");
  else report(latestValid(first), "Latest reads back all sensor and equipment fields");
  const alarmId = runId + "-alarm";
  const storedAlarm = await write("device-alarm", alarmId, alarm);
  report(storedAlarm.ok === true && storedAlarm.record_id === alarmId, "Stored TEST alarm");
  const duplicated = await write("device-telemetry", latestId, entries[2]);
  const conflicted = await write("device-telemetry", latestId, { ...entries[2], valve_open: false });
  report(duplicated.ok === true && conflicted.error === "RECORD_CONFLICT", "Telemetry retry is idempotent and conflict is rejected");
  const repeatedAlarm = await write("device-alarm", alarmId, alarm);
  const conflictAlarm = await write("device-alarm", alarmId, { ...alarm, active: false });
  report(repeatedAlarm.ok === true && conflictAlarm.error === "RECORD_CONFLICT", "Alarm retry is idempotent and conflict is rejected");
  const after = await post("latest", { session_token: token });
  if (superseded(after) || superseded(first)) notTested("Latest receive timestamp was superseded by newer device telemetry");
  else report(latestValid(after) && after.received_at_ms === first.received_at_ms, "Duplicate did not refresh receive timestamp");
  stage = "30-day history and alarm reads";
  const read = () => Promise.all([
    post("history", { session_token: token, seconds: 2592000 }),
    post("history", { session_token: token, seconds: 600 }),
    post("alarms", { session_token: token }),
  ]);
  const historyValid = (history, expected) => history.ok === true && Array.isArray(history.points) && expected.every((data) =>
    history.points.filter((point) => point.time === data.timestamp_ms && point.value === data.do_mg_l).length === 1);
  const alarmValid = (result) => result.ok === true && Array.isArray(result.alarms) && result.alarms.filter((entry) =>
    entry.boot_id === runId && entry.message === alarm.message && entry.active === true).length === 1;
  let [history, recentHistory, alarms] = await read();
  const historyCheck = () => historyValid(history, entries.slice(0, 2));
  const recentHistoryCheck = () => historyValid(recentHistory, entries.slice(-1));
  if (!historyCheck() || !recentHistoryCheck() || !alarmValid(alarms)) {
    await new Promise((resolve) => setTimeout(resolve, 46000));
    [history, recentHistory, alarms] = await read();
  }
  report(historyCheck(), "30-day history reads back the two historical TEST points once");
  report(recentHistoryCheck(), "Live history contains the retried telemetry record once");
  report(alarmValid(alarms), "Alarm history reads the stored alarm once");
  stage = "Chromium directly reading the HTTPS TEST deployment";
  if ((latestValid(first) || superseded(first)) && historyCheck() && alarmValid(alarms)) {
    try {
      await verifyBrowser(runId);
      report(true, "Chromium direct TEST Login, Latest, 30-day chart, Alarm, disabled controls and Logout");
    } catch {
      report(false, "Chromium direct TEST Login, Latest, 30-day chart, Alarm, disabled controls and Logout");
    }
  } else notTested("Chromium direct TEST is blocked until prerequisite API reads succeed");
} catch {
  notTested("Checks stopped during " + stage);
} finally {
  if (token) {
    try {
      const exited = await post("logout", { session_token: token });
      const rejected = await post("latest", { session_token: token });
      report(exited.ok === true && rejected.error === "SESSION_INVALID", "Logout revokes live access");
    } catch {
      notTested("TEST session cleanup could not be confirmed");
    }
  }
  if (config) config.password = config.device_token = "";
  token = undefined;
}
