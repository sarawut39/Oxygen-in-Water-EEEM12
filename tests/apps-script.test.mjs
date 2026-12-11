import assert from "node:assert/strict";
import { createHash, pbkdf2Sync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import { deviceId, fakeCode, fakeDeviceToken, fakeMqttPassword, fakeWebsitePassword, telemetry } from "./fixtures.mjs";

const source = readFileSync(new URL("../google-apps-script/Code.gs", import.meta.url), "utf8");
const kdfSource = readFileSync(new URL("../google-apps-script/PasswordKdf.gs", import.meta.url), "utf8");
const hash = (text) => createHash("sha256").update(text, "utf8").digest("hex");
function websiteVerifier(password) {
  const salt = Buffer.alloc(16, 0x5a);
  const digest = pbkdf2Sync(password, salt, 600_000, 32, "sha256").toString("hex");
  return `pbkdf2-sha256$600000$${salt.toString("hex")}$${digest}`;
}
const verifier = websiteVerifier(fakeWebsitePassword());
const when = 1796947200000;
const day = 86400000;

function runtime() {
  let now = when;
  let locked = false;
  const props = new Map([
    ["SPREADSHEET_ID", "test-workbook"],
    ["DEVICE_TOKEN_HASH", hash(fakeDeviceToken())],
    ["WEBSITE_PASSWORD_VERIFIER", verifier],
    ["MQTT_PASSWORD", fakeMqttPassword()],
  ]);
  const cache = new Map();
  const sheets = new Map();
  const triggers = [];
  const properties = {
    getProperty: (key) => props.get(key),
    setProperty: (key, value) => props.set(key, value),
  };
  const cacheApi = {
    get: (key) => cache.get(key),
    put: (key, value) => cache.set(key, value),
  };
  const insertSheet = (name) => {
    const rows = [];
    const sheet = {
      rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => Math.max(0, ...rows.map((row) => row.length)),
      getMaxColumns: () => 26,
      setFrozenRows() {},
      appendRow: (row) => rows.push([...row]),
      deleteRows: (start, count) => rows.splice(start - 1, count),
      getRange(row, col, height, width) {
        const getValues = () => rows.slice(row - 1, row - 1 + height)
          .map((line) => Array.from({ length: width }, (_, i) => line[col - 1 + i] ?? ""));
        return {
          getValues,
          setValues(value) {
            for (const [offset, line] of value.entries()) {
              rows[row - 1 + offset] = [...line];
            }
          },
          createTextFinder(value) {
            return {
              matchEntireCell() { return this; },
              matchCase() { return this; },
              findNext() {
                const index = getValues().findIndex(([cell]) => cell === value);
                return index >= 0 ? { getRow: () => row + index } : null;
              },
            };
          },
        };
      },
    };
    sheets.set(name, sheet);
    return sheet;
  };
  const context = createContext({
    Date: class extends Date { static now() { return now; } },
    PropertiesService: { getScriptProperties: () => properties },
    CacheService: { getScriptCache: () => cacheApi },
    SpreadsheetApp: {
      openById: (id) => {
        assert.equal(id, "test-workbook");
        return { insertSheet, getSheetByName: (name) => sheets.get(name) };
      },
      flush() {},
    },
    LockService: { getScriptLock: () => ({
      tryLock() {
        if (locked) return false;
        locked = true;
        return true;
      },
      releaseLock() { locked = false; },
    }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
      computeDigest: (_, value) => [...createHash("sha256").update(value, "utf8").digest()],
      newBlob(value) {
        assert.equal(locked, false, "password derivation should run outside the script lock");
        return { getBytes: () => [...Buffer.from(value, "utf8")].map((byte) => byte > 127 ? byte - 256 : byte) };
      },
      getUuid: randomUUID,
    },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (value) => ({
      setMimeType: () => JSON.parse(value),
    }) },
    ScriptApp: {
      EventType: { CLOCK: "CLOCK" },
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (trigger) => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger(handler) {
        return {
          timeBased() { return this; },
          everyDays(value) { assert.equal(value, 1); return this; },
          atHour(value) { assert.equal(value, 3); return this; },
          inTimezone(value) { assert.equal(value, "Asia/Bangkok"); return this; },
          create() { triggers.push({ getHandlerFunction: () => handler, getEventType: () => "CLOCK" }); },
        };
      },
    },
  });
  runInContext(kdfSource, context);
  runInContext(source, context);
  function post(body, type = "text/plain;charset=UTF-8") {
    return context.doPost({ postData: { contents: JSON.stringify(body), type } });
  }
  const login = (password = fakeWebsitePassword()) => post({ action: "login", password });
  const sensor = (record_id, data) => post({
    action: "device-telemetry", device_token: fakeDeviceToken(), record_id, data,
  });
  return { context, post, login, sensor, sheets, props, triggers, advance: (ms) => { now += ms; } };
}

test("setup and health preserve headers, login is throttled and sessions expire and revoke", () => {
  const app = runtime();
  assert.equal(app.context.setupEEEM12().ok, true);
  assert.equal(app.context.setupEEEM12().ok, true);
  assert.equal(app.sheets.get("Sensor_History").rows[0].length, 26);
  assert.equal(app.sheets.get("Alarm_History").rows[0].length, 7);
  assert.deepEqual(app.context.doGet(), { ok: true, service: "Oxygen EEEM12 API", protocol_version: 1 });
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
  assert.equal(login.mqtt_password, fakeMqttPassword());
  assert.equal(login.command_authorized, false);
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

test("website password verification is separate from MQTT and legacy credentials", () => {
  const app = runtime();
  assert.equal([...fakeWebsitePassword()].length, 8);
  assert.deepEqual(app.login(fakeMqttPassword()), { ok: false, error: "AUTH_INVALID" });
  assert.deepEqual(app.post({ action: "login", access_code: fakeCode() }), { ok: false, error: "AUTH_INVALID" });
  const unicodePassword = "\u{1F310}".repeat(4) + " abc";
  app.props.set("WEBSITE_PASSWORD_VERIFIER", websiteVerifier(unicodePassword));
  assert.deepEqual(app.login("\u{1F310}".repeat(4) + " ab"), { ok: false, error: "AUTH_INVALID" });
  assert.equal(app.login(unicodePassword).mqtt_password, fakeMqttPassword());
  app.props.delete("MQTT_PASSWORD");
  assert.deepEqual(app.login(unicodePassword), { ok: false, error: "UNCONFIGURED" });
});

test("command signing key requires current server flags and an authorized, unrevoked session", () => {
  const app = runtime();
  const key = hash(fakeCode());
  app.props.set("COMMAND_SIGNING_KEY_HEX", key);
  const requestKey = (token) => app.post({ action: "command-key", session_token: token });
  const readOnly = app.login();
  assert.equal(readOnly.command_authorized, false);
  assert.deepEqual(requestKey(), { ok: false, error: "SESSION_INVALID" });
  app.props.set("REMOTE_CONTROL_ENABLED", "true");
  const safetyPending = app.login();
  assert.equal(safetyPending.command_authorized, false);
  assert.deepEqual(requestKey(safetyPending.session_token), { ok: false, error: "COMMAND_FORBIDDEN" });
  app.props.set("REMOTE_CONTROL_SAFETY_ACCEPTED", "true");
  const authorized = app.login();
  assert.equal(authorized.command_authorized, true);
  assert.equal("command_signing_key_hex" in authorized, false);
  assert.deepEqual(requestKey(readOnly.session_token), { ok: false, error: "COMMAND_FORBIDDEN" });
  assert.deepEqual(requestKey(authorized.session_token), { ok: true, command_signing_key_hex: key });
  const verified = app.post({ action: "session", session_token: authorized.session_token });
  assert.equal(verified.command_authorized, true);
  assert.equal("mqtt_password" in verified || "command_signing_key_hex" in verified, false);
  app.props.set("REMOTE_CONTROL_ENABLED", "false");
  assert.deepEqual(requestKey(authorized.session_token), { ok: false, error: "COMMAND_FORBIDDEN" });
  assert.equal(app.post({ action: "session", session_token: authorized.session_token }).command_authorized, false);
  app.props.set("REMOTE_CONTROL_ENABLED", "true");
  assert.equal(app.post({ action: "logout", session_token: authorized.session_token }).ok, true);
  assert.deepEqual(requestKey(authorized.session_token), { ok: false, error: "SESSION_INVALID" });
  const expiring = app.login();
  app.advance(8 * 60 * 60 * 1000);
  assert.deepEqual(requestKey(expiring.session_token), { ok: false, error: "SESSION_INVALID" });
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
