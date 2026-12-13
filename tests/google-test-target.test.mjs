import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createGoogleTestClock, request, verifyGoogleTest } from "./google-test-target.mjs";
import { fakeDeviceToken, fakeWebsitePassword } from "./fixtures.mjs";

const config = { api_url: "https://script.google.com/macros/s/fake-google-test/exec",
  spreadsheet_id: "fake-workbook-" + "s".repeat(32), password: fakeWebsitePassword(), device_token: fakeDeviceToken() };
const scope = { ok: true, transport: "https-telemetry", environment: "test", protocol_version: 1,
  spreadsheet_sha256: createHash("sha256").update(config.spreadsheet_id).digest("hex") };

test("Firmware SIL calibrates an ahead-of-server host clock using monotonic elapsed time", () => {
  const serverDate = 1797148800000;
  const sample = { sentAt: 400, receivedAt: 1400, receivedWallTime: serverDate + 65000, serverDate };
  let localMonotonic = sample.receivedAt;
  const clock = createGoogleTestClock(sample, () => localMonotonic);
  assert.equal(clock.offsetMs, -64000);
  assert.equal(clock.uncertaintyMs, 1000);
  assert.equal(clock.now(), serverDate + 1000);
  localMonotonic += 20000;
  assert.equal(clock.now(), serverDate + 21000);
  assert.throws(() => createGoogleTestClock({ ...sample, receivedAt: 10000 }), /no reliable Date sample/);
  assert.throws(() => createGoogleTestClock({ ...sample, serverDate: NaN }), /no reliable Date sample/);
});

test("blocked Google commands cannot reach the Production or a non-Google endpoint", async () => {
  const production = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
  for (const url of [production.appsScriptUrl, "https://outside-test.invalid/exec", config.api_url + "?skip=1"]) {
    let reached = false;
    await assert.rejects(verifyGoogleTest({ ...config, api_url: url }, async () => { reached = true; }), /Unsafe TEST destination/);
    assert.equal(reached, false);
  }
});

test("Google TEST allows the operator endpoint only after matching workbook attestation", async () => {
  for (const changes of [{ environment: "production" }, { spreadsheet_sha256: "a".repeat(64) }, { protocol_version: 2 }]) {
    await assert.rejects(verifyGoogleTest(config, async () => ({ ...scope, ...changes })), /attestation mismatch/);
  }
  const endpoint = await verifyGoogleTest(config, async (probe) => {
    assert.equal(probe.href, config.api_url + "?action=verification-scope");
    return scope;
  });
  assert.equal(endpoint.href, config.api_url);
});

test("Google ContentService redirects only to the allowed origin and drops the POST body", async (t) => {
  const destination = "https://script.googleusercontent.com/macros/echo?fixture=1";
  const fetcher = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url) === config.api_url) {
      assert.equal(options.method, "POST");
      assert.equal(JSON.parse(options.body).password, config.password);
      return new Response(null, { status: 302, headers: { Location: destination } });
    }
    assert.equal(String(url), destination);
    assert.equal(options.method, undefined);
    assert.equal(options.body, undefined);
    return Response.json({ ok: true });
  });
  assert.deepEqual(await request(new URL(config.api_url), { action: "login", password: config.password }), { ok: true });
  assert.equal(fetcher.mock.callCount(), 2);
  fetcher.mock.mockImplementation(async () => new Response(null, {
    status: 303, headers: { Location: "https://outside-test.invalid/exec" },
  }));
  await assert.rejects(request(new URL(config.api_url), { action: "login", password: config.password }));
  assert.equal(fetcher.mock.callCount(), 3);
});

test("command preflight checks both routes before the credential prompt", () => {
  const entry = fileURLToPath(new URL("./google-command-preflight.mjs", import.meta.url));
  const cases = [
    ["BAD_ACTION", "BAD_ACTION", 1, /still returns BAD_ACTION/],
    ["AUTH_INVALID", "BAD_ACTION", 1, /did not reject the missing session/],
    ["AUTH_INVALID", "SESSION_INVALID", 0, /without credentials/],
  ];
  for (const [poll, submit, exitCode, expected] of cases) {
    const fixture = `import assert from "node:assert/strict";
globalThis.fetch = async (url, options) => {
  if (url.searchParams.get("action") === "verification-scope") return Response.json(${JSON.stringify(scope)});
  assert.equal(url.href, ${JSON.stringify(config.api_url)});
  assert.equal(options.method, "POST");
  const body = JSON.parse(options.body);
  assert.ok(["device-command-poll", "command-submit"].includes(body.action));
  assert.deepEqual(body, { action: body.action, command_protocol_version: 1, device_id: "eem12-01" });
  return Response.json({ ok: false, error: body.action === "device-command-poll" ? ${JSON.stringify(poll)} : ${JSON.stringify(submit)} });
};`;
    const preload = "data:text/javascript;base64," + Buffer.from(fixture).toString("base64");
    const input = JSON.stringify({ api_url: config.api_url, spreadsheet_id: config.spreadsheet_id });
    const result = spawnSync(process.execPath, ["--import", preload, entry], { input, encoding: "utf8" });
    assert.equal(result.status, exitCode);
    assert.match(result.stdout + result.stderr, expected);
  }
});
