import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { runtime, websiteVerifier, when } from "./apps-script-runtime.mjs";
import { deviceId, fakeCode, fakeDeviceToken, fakeWebsitePassword, telemetry } from "./fixtures.mjs";

const hash = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const day = 86400000;

test("setup and health preserve headers, login is throttled and sessions expire and revoke", () => {
  const app = runtime();
  assert.equal(app.context.setupEEEM12().ok, true);
  assert.equal(app.context.setupEEEM12().ok, true);
  assert.equal(app.sheets.get("Sensor_History").rows[0].length, 26);
  assert.equal(app.sheets.get("Alarm_History").rows[0].length, 7);
  assert.deepEqual(app.context.doGet(), { ok: true, service: "Oxygen EEEM12 API", protocol_version: 1, transport: "https-telemetry" });
  assert.equal(app.post({ action: "login", password: fakeWebsitePassword() }, "application/json").error, "BAD_REQUEST");
  assert.equal(app.post({ action: "history", seconds: 600 }).error, "SESSION_INVALID");
  const legacyToken = "a".repeat(96);
  app.props.set("EEEM12_SESSIONS_V1", JSON.stringify({ [hash("oxycloud-session-v1." + legacyToken)]: when + 60_000 }));
  assert.equal(app.post({ action: "session", session_token: legacyToken }).error, "SESSION_INVALID");
  for (let i = 0; i < 12; i++) assert.equal(app.login("bad").error, "AUTH_INVALID");
  assert.equal(app.login().error, "RATE_LIMITED");
  app.advance(5 * 60_000 + 1);
  const login = app.login();
  const { session_token, expires_at_ms } = login;
  assert.deepEqual(Object.keys(login).sort(), ["expires_at_ms", "ok", "session_token"]);
  assert.equal("command_signing_key_hex" in login, false);
  assert.equal(session_token.length, 96);
  assert.equal(expires_at_ms - when, 8 * 60 * 60 * 1000 + 5 * 60_000 + 1);
  assert.equal([...app.props.values()].some((value) => value.includes(session_token)), false);
  assert.equal(app.post({ action: "session", session_token }).ok, true);
  assert.equal(app.post({ action: "logout", session_token }).ok, true);
  assert.equal(app.post({ action: "session", session_token }).error, "SESSION_INVALID");
  const next = app.login();
  app.advance(8 * 60 * 60 * 1000);
  assert.equal(app.post({ action: "session", session_token: next.session_token }).error, "SESSION_INVALID");
});

test("website password is independent of the device token and the legacy broker settings", () => {
  const app = runtime();
  assert.equal([...fakeWebsitePassword()].length, 8);
  assert.deepEqual(app.login(fakeDeviceToken()), { ok: false, error: "AUTH_INVALID" });
  assert.deepEqual(app.post({ action: "login", access_code: fakeCode() }), { ok: false, error: "AUTH_INVALID" });
  const unicodePassword = "\u{1F310}".repeat(4) + " abc";
  app.props.set("WEBSITE_PASSWORD_VERIFIER", websiteVerifier(unicodePassword));
  assert.deepEqual(app.login("\u{1F310}".repeat(4) + " ab"), { ok: false, error: "AUTH_INVALID" });
  const login = app.login(unicodePassword);
  assert.equal(login.ok, true);
  assert.deepEqual(Object.keys(login).sort(), ["expires_at_ms", "ok", "session_token"]);
});

test("HTTPS API has no command or signing-key route even with legacy remote-control properties set", () => {
  const app = runtime();
  app.props.set("COMMAND_SIGNING_KEY_HEX", hash(fakeCode()));
  app.props.set("REMOTE_CONTROL_ENABLED", "true");
  app.props.set("REMOTE_CONTROL_SAFETY_ACCEPTED", "true");
  const login = app.login();
  assert.deepEqual(Object.keys(login).sort(), ["expires_at_ms", "ok", "session_token"]);
  const session = app.post({ action: "session", session_token: login.session_token });
  assert.deepEqual(Object.keys(session).sort(), ["expires_at_ms", "ok"]);
  for (const action of ["command-key", "command", "sync"]) {
    assert.deepEqual(app.post({ action, session_token: login.session_token }), { ok: false, error: "BAD_ACTION" });
  }
});
test("device writes authenticate, validate schemas, deduplicate retries and neutralize formulas", () => {
  const app = runtime();
  app.context.setupEEEM12();
  const data = telemetry(when - 30);
  assert.equal(app.post({ action: "device-telemetry", device_token: fakeCode(),
    record_id: "row-a", data }).error, "AUTH_INVALID");
  assert.equal(app.post({ action: "device-telemetry", device_token: fakeWebsitePassword(),
    record_id: "row-a", data }).error, "AUTH_INVALID");
  assert.equal(app.sensor("row-a", { ...data, motor_running: "false" }).error, "INVALID_DATA");
  assert.equal(app.sensor("row-a", { ...data, timestamp_ms: when - 31 * day }).error, "INVALID_DATA");
  assert.deepEqual(app.sensor("row-a", data), { ok: true, record_id: "row-a" });
  app.advance(100);
  assert.deepEqual(app.sensor("row-a", data), { ok: true, record_id: "row-a" });
  assert.equal(app.sensor("row-a", { ...data, do_mg_l: 6 }).error, "RECORD_CONFLICT");
  assert.equal(app.sheets.get("Sensor_History").rows.length, 2);
  const message = '  =HYPERLINK("https://example.invalid")';
  const alarm = {
    action: "device-alarm", device_token: fakeDeviceToken(), record_id: "alarm-a",
    data: { timestamp_ms: when, device_id: deviceId, boot_id: "boot-a", alarm_code: "LOW_DO", message, active: true },
  };
  assert.equal(app.post(alarm).ok, true);
  assert.equal(app.post(alarm).ok, true);
  assert.equal(app.sheets.get("Alarm_History").rows[1][5], "\u200b" + message);
  assert.equal(app.sheets.get("Alarm_History").rows[1][6], true);
  const { session_token } = app.login();
  assert.equal(app.post({ action: "alarms", session_token }).alarms[0].message, message);
  assert.equal(app.post({ action: "history", session_token, seconds: 100 }).error, "INVALID_PERIOD");
  assert.deepEqual(app.post({ action: "history", session_token, seconds: 600 }).points, [{ time: when - 30, value: 7.5 }]);
});

test("downsampling preserves extremes and device scope; retention never deletes headers or other devices", () => {
  const app = runtime();
  app.context.setupEEEM12();
  app.sensor("base", telemetry(when - 10));
  const rows = app.sheets.get("Sensor_History").rows;
  const base = rows[1];
  for (let i = 1; i <= 1000; i++) {
    const copy = [...base];
    copy[0] = when - i * 60_000;
    copy[4] = `sim-${i}`;
    copy[7] = i === 500 ? 19.7 : i === 501 ? 0.7 : 7.8;
    rows.push(copy);
  }
  const scopedOut = [...base];
  scopedOut[2] = "some-other-device";
  scopedOut[7] = 81;
  rows.push(scopedOut, [when - 31 * day, when, deviceId], [when - 31 * day, when, "other"]);
  const { session_token } = app.login();
  const history = app.post({ action: "history", session_token, seconds: 2592000 });
  assert.ok(history.ok && history.points.length <= 480);
  assert.ok(history.points.some((point) => point.value === 19.7));
  assert.ok(history.points.some((point) => point.value === 0.7));
  assert.ok(!history.points.some((point) => point.value === 81));
  assert.equal(app.context.testRetentionEEEM12().ok, true);
  assert.equal(app.context.previewRetentionEEEM12().sheets.Sensor_History.eligible, 1);
  assert.equal(app.context.previewRetentionEEEM12().sheets.Sensor_History.removed, 0);
  assert.equal(app.context.pruneHistoryEEEM12().sheets.Sensor_History.removed, 1);
  assert.equal(rows.at(-1)[2], "other");
  assert.equal(rows[0][0], "timestamp_ms");
  app.context.installRetentionTriggerEEEM12();
  app.context.installRetentionTriggerEEEM12();
  assert.equal(app.triggers.length, 1);
});

test("latest is authenticated and returns every sensor and equipment state without exposing a credential", () => {
  const app = runtime();
  app.context.setupEEEM12();
  assert.deepEqual(app.post({ action: "latest" }), { ok: false, error: "SESSION_INVALID" });
  assert.deepEqual(app.post({ action: "latest", session_token: fakeDeviceToken() }), { ok: false, error: "SESSION_INVALID" });
  const { session_token } = app.login();
  const latest = () => app.post({ action: "latest", session_token });
  assert.deepEqual(latest(), { ok: true, server_time_ms: when, received_at_ms: null, reading: null });
  const snapshot = telemetry(when - 500, {
    system_enabled: true, motor_running: true, valve_open: true, mode_auto: false, vfd_manual: true,
    freq_select: 60, vfd_frequency_hz: 60, do_min: 4.2, do_max: 9.4,
  });
  assert.equal(app.sensor("full-reading", snapshot).ok, true);
  assert.deepEqual(latest(), { ok: true, server_time_ms: when, received_at_ms: when, reading: snapshot });
  assert.equal(app.post({ action: "logout", session_token }).ok, true);
  assert.equal(latest().error, "SESSION_INVALID");
});

test("latest keeps the original receive time across retries and ignores history backfill and same-boot reorder", () => {
  const app = runtime();
  app.context.setupEEEM12();
  const { session_token } = app.login();
  const latest = () => app.post({ action: "latest", session_token });
  const snapshot = telemetry(when, { seq: 3 });
  assert.equal(app.sensor("latest", snapshot).ok, true);
  app.advance(1000);
  assert.equal(app.sensor("latest", snapshot).ok, true);
  assert.equal(app.sensor("history", telemetry(when - day, { boot_id: "boot-old" })).ok, true);
  assert.equal(app.sensor("delayed", telemetry(when + 100, { seq: 2 })).ok, true);
  assert.equal(latest().received_at_ms, when);
  assert.deepEqual(latest().reading, snapshot);
  const reboot = telemetry(when + 300, { boot_id: "boot-new", seq: 0, do_mg_l: null });
  assert.equal(app.sensor("new-boot", reboot).ok, true);
  assert.deepEqual(latest().reading, reboot);
});

test("latest bootstraps the newest valid legacy Sheets row and retries an interrupted index write", () => {
  const app = runtime();
  app.context.setupEEEM12();
  const { session_token } = app.login();
  const latest = () => app.post({ action: "latest", session_token });
  const first = telemetry(when - 1000, { do_mg_l: 9 });
  app.sensor("saved", first);
  app.sensor("backfill", telemetry(when - day, { boot_id: "old" }));
  app.props.delete("EEEM12_LATEST_TELEMETRY_V1");
  assert.deepEqual(latest().reading, first);
  const next = telemetry(when, { seq: 2, do_mg_l: 6.2 });
  const props = app.context.PropertiesService.getScriptProperties();
  const setProperty = props.setProperty;
  props.setProperty = (key, value) => {
    if (key === "EEEM12_LATEST_TELEMETRY_V1") throw new Error("simulated interrupted write");
    return setProperty(key, value);
  };
  assert.equal(app.sensor("retry", next).error, "INTERNAL");
  assert.deepEqual(latest().reading, first);
  props.setProperty = setProperty;
  assert.equal(app.sensor("retry", next).ok, true);
  assert.deepEqual(latest().reading, next);
  assert.equal(app.sheets.get("Sensor_History").rows.length, 4);
});

test("retention preserves a preview and removes the expired latest snapshot from the read index", () => {
  const app = runtime();
  app.context.setupEEEM12();
  app.sensor("old-index", telemetry(when));
  app.advance(31 * day);
  const { session_token } = app.login();
  assert.equal(app.post({ action: "latest", session_token }).reading, null);
  assert.deepEqual(JSON.parse(JSON.stringify(app.context.previewRetentionEEEM12().sheets.Sensor_History)),
    { eligible: 1, removed: 0 });
  assert.equal(app.context.pruneHistoryEEEM12().sheets.Sensor_History.removed, 1);
  assert.equal(JSON.parse(app.props.get("EEEM12_LATEST_TELEMETRY_V1")).row, null);
});

test("TEST attestation requires an exact Sheet property binding and exposes only its digest", () => {
  const app = runtime();
  const request = { parameter: { action: "verification-scope" } };
  assert.deepEqual(app.context.doGet(request), { ok: false, error: "BAD_ACTION" });
  app.props.set("VERIFICATION_SPREADSHEET_ID", "another-workbook");
  assert.deepEqual(app.context.doGet(request), { ok: false, error: "BAD_ACTION" });
  app.props.set("VERIFICATION_SPREADSHEET_ID", "test-workbook");
  const scope = app.context.doGet(request);
  assert.equal(scope.transport, "https-telemetry");
  assert.equal(scope.environment, "test");
  assert.equal(scope.spreadsheet_sha256, hash("test-workbook"));
  assert.ok(!JSON.stringify(scope).includes("test-workbook"));
});

test("poll quota model: 30-second latest uses exactly three Properties reads and no Sheet operation per hit", () => {
  const app = runtime();
  app.context.setupEEEM12();
  app.sensor("first", telemetry(when));
  const { session_token } = app.login();
  const before = { ...app.metrics };
  for (let index = 0; index < 2880; index++) {
    assert.equal(app.post({ action: "latest", session_token }).ok, true);
  }
  assert.equal(app.metrics.sheetOpens - before.sheetOpens, 0);
  assert.equal(app.metrics.writes - before.writes, 0);
  assert.equal(app.metrics.reads - before.reads, 8640);
});

test("alarm ingestion binds the credential and device, retains clear transitions and rejects conflicting retries", () => {
  const app = runtime();
  app.context.setupEEEM12();
  const data = { device_id: deviceId, boot_id: "boot-a", timestamp_ms: when, alarm_code: "LOW_DO",
    message: "Low DO", active: true };
  const create = { action: "device-alarm", device_token: fakeDeviceToken(), record_id: "alarm-start", data };
  assert.equal(app.post({ ...create, device_token: fakeCode() }).error, "AUTH_INVALID");
  assert.equal(app.post({ ...create, data: { ...data, device_id: "other" } }).error, "INVALID_DATA");
  assert.equal(app.post({ ...create, record_id: "" }).error, "INVALID_RECORD_ID");
  assert.equal(app.post(create).ok, true);
  assert.equal(app.post(create).ok, true);
  assert.equal(app.post({ ...create, data: { ...data, active: false } }).error, "RECORD_CONFLICT");
  app.advance(1000);
  assert.equal(app.post({ ...create, record_id: "alarm-clear", data: { ...data, active: false,
    timestamp_ms: when + 1000 } }).ok, true);
  const { session_token } = app.login();
  assert.deepEqual(app.post({ action: "alarms", session_token }).alarms.map((alarm) => alarm.active), [false, true]);
  assert.equal(app.sheets.get("Alarm_History").rows.length, 3);
});

test("old incomplete request bodies, an oversized request and a POST with no body fail closed", () => {
  const app = runtime();
  assert.equal(app.context.doPost().error, "BAD_REQUEST");
  assert.equal(app.context.doPost({ postData: { contents: "{invalid", type: "text/plain" } }).error, "BAD_REQUEST");
  assert.equal(app.post([]).error, "BAD_REQUEST");
  assert.equal(app.post({ action: "latest", padding: "x".repeat(8192) }).error, "BAD_REQUEST");
  assert.equal(app.metrics.sheetOpens, 0);
});

test("concurrent history and alarm readers reuse their cache bucket without opening Sheets repeatedly", () => {
  const app = runtime();
  app.context.setupEEEM12();
  app.sensor("reading", telemetry(when - 5));
  const { session_token } = app.login();
  const baseline = app.metrics.sheetOpens;
  for (let index = 0; index < 10; index++) {
    assert.equal(app.post({ action: "history", session_token, seconds: 600 }).ok, true);
    assert.equal(app.post({ action: "alarms", session_token }).ok, true);
  }
  assert.equal(app.metrics.sheetOpens - baseline, 2);
});

test("read-only session credentials cannot write telemetry even when supplied in both fields", () => {
  const app = runtime();
  app.context.setupEEEM12();
  const { session_token } = app.login();
  const result = app.post({ action: "device-telemetry", session_token, device_token: session_token,
    record_id: "without-device-role", data: telemetry(when) });
  assert.equal(result.error, "AUTH_INVALID");
  assert.equal(app.sheets.get("Sensor_History").rows.length, 1);
});
