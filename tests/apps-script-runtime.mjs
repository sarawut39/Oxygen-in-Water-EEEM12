import assert from "node:assert/strict";
import { createHash, pbkdf2Sync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { fakeDeviceToken, fakeWebsitePassword } from "./fixtures.mjs";

const source = readFileSync(new URL("../google-apps-script/Code.gs", import.meta.url), "utf8");
const kdfSource = readFileSync(new URL("../google-apps-script/PasswordKdf.gs", import.meta.url), "utf8");
const commandsSource = readFileSync(new URL("../google-apps-script/Commands.gs", import.meta.url), "utf8");
const hash = (text) => createHash("sha256").update(text, "utf8").digest("hex");
export function websiteVerifier(password) {
  const salt = Buffer.alloc(16, 0x5a);
  const digest = pbkdf2Sync(password, salt, 600_000, 32, "sha256").toString("hex");
  return `pbkdf2-sha256$600000$${salt.toString("hex")}$${digest}`;
}
const verifier = websiteVerifier(fakeWebsitePassword());
export const when = 1796947200000;

export function runtime({
  clock = () => when,
  websitePassword = fakeWebsitePassword(),
} = {}) {
  let offset = 0;
  let locked = false;
  const props = new Map([
    ["SPREADSHEET_ID", "test-workbook"],
    ["DEVICE_TOKEN_HASH", hash(fakeDeviceToken())],
    ["WEBSITE_PASSWORD_VERIFIER", websitePassword === fakeWebsitePassword() ? verifier : websiteVerifier(websitePassword)],
  ]);
  const metrics = { reads: 0, writes: 0, sheetOpens: 0 };
  const cache = new Map();
  const sheets = new Map();
  const triggers = [];
  const properties = {
    getProperty: (key) => { metrics.reads++; return props.get(key); },
    setProperty: (key, value) => { metrics.writes++; return props.set(key, value); },
  };
  const cacheApi = {
    get: (key) => cache.get(key),
    put: (key, value) => cache.set(key, value),
    remove: (key) => cache.delete(key),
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
      deleteRow: (row) => rows.splice(row - 1, 1),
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
    Date: class extends Date { static now() { return clock() + offset; } },
    PropertiesService: { getScriptProperties: () => properties },
    CacheService: { getScriptCache: () => cacheApi },
    SpreadsheetApp: {
      openById: (id) => {
        assert.equal(id, "test-workbook");
        metrics.sheetOpens++;
        return { getId: () => id, insertSheet, getSheetByName: (name) => sheets.get(name) };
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
  runInContext(commandsSource, context);
  function post(body, type = "text/plain;charset=UTF-8") {
    return context.doPost({ postData: { contents: JSON.stringify(body), type } });
  }
  const login = (password = websitePassword) => post({ action: "login", password });
  const sensor = (record_id, data) => post({
    action: "device-telemetry", device_token: fakeDeviceToken(), record_id, data,
  });
  return { context, post, login, sensor, sheets, props, triggers, metrics, advance: (ms) => { offset += ms; } };
}
