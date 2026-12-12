const DEVICE_ID = "eem12-01";
const DAY_MS = 86400000;
const RETENTION_MS = 30 * DAY_MS;
const SESSION_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const SESSION_LIMIT = 32;
const FUTURE_MS = 5000;
const SENSOR_KEYS = [
  "do_mg_l", "ph", "temperature_c", "pressure_bar", "voltage_v", "current_a",
  "power_w", "energy_kwh", "line_frequency_hz", "power_factor", "vfd_frequency_hz",
];
const SWITCH_KEYS = ["system_enabled", "motor_running", "valve_open", "mode_auto", "vfd_manual"];
const SENSOR_HEADERS = [
  "timestamp_ms", "received_at_ms", "device_id", "boot_id", "record_id", "protocol_version", "seq",
  ...SENSOR_KEYS, ...SWITCH_KEYS, "freq_select", "do_min", "do_max",
];
const ALARM_HEADERS = ["timestamp_ms", "device_id", "boot_id", "alarm_id", "alarm_code", "message", "status"];
const HISTORY_PERIODS = [600, 3600, 43200, 86400, 604800, 2592000];
const SESSION_PROPERTY = "EEEM12_SESSIONS_V2";
const THROTTLE_PROPERTY = "EEEM12_LOGIN_LIMIT_V1";
const LATEST_PROPERTY = "EEEM12_LATEST_TELEMETRY_V1";
const RETENTION_HANDLER = "pruneHistoryEEEM12";
const TEXT_ESCAPE = "\u200b";

function doGet(e) {
  const health = { ok: true, service: "Oxygen EEEM12 API", protocol_version: 1, transport: "https-telemetry" };
  if (e && e.parameter && e.parameter.action === "verification-scope") {
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty("VERIFICATION_SPREADSHEET_ID");
    if (!expected || expected !== props.getProperty("SPREADSHEET_ID")) return json_({ ok: false, error: "BAD_ACTION" });
    try {
      const book = workbook_(props);
      if (book.getId() !== expected) return json_({ ok: false, error: "BAD_ACTION" });
      return json_({ ...health, environment: "test", spreadsheet_sha256: digest_(book.getId()) });
    } catch (_) {
      return json_({ ok: false, error: "INTERNAL" });
    }
  }
  return json_(health);
}

function doPost(e) {
  try {
    const body = parseBody_(e);
    const props = PropertiesService.getScriptProperties();
    const now = Date.now();
    const action = body.action;
    if (action === "login") return json_(login_(props, body.password, now));
    if (action === "command-submit" || action === "command-status" ||
        action === "device-command-poll" || action === "device-command-ack") {
      return json_(commandApi_(props, body));
    }
    if (action === "device-telemetry" || action === "device-alarm") {
      requireDevice_(props, body.device_token);
      return json_(writeDevice_(props, body, now, action === "device-alarm"));
    }
    if (action === "logout") return json_(logout_(props, body.session_token, now));
    if (action === "session" || action === "latest" || action === "history" || action === "alarms") {
      const session = requireSession_(props, body.session_token, now);
      if (action === "session") return json_({
        ok: true, expires_at_ms: session.expiry,
      });
      if (action === "latest") {
        const row = latestTelemetry_(props, now);
        const serverTime = Date.now();
        const control = commandPresence_(serverTime);
        const reading = row ? readingFromRow_(row) : null;
        return json_({ ok: true, server_time_ms: serverTime, received_at_ms: row ? row[1] : null, reading,
          ...(control && reading && control.boot_id === reading.boot_id ? { control } : {}) });
      }
      if (action === "history") {
        if (!HISTORY_PERIODS.includes(body.seconds)) fail_("INVALID_PERIOD");
        return json_(cachedRead_("history-" + body.seconds, now, 45, () => readHistory_(props, body.seconds, now)));
      }
      return json_(cachedRead_("alarms", now, 30, () => readAlarms_(props, now)));
    }
    fail_("BAD_ACTION");
  } catch (error) {
    return json_({ ok: false, error: error instanceof ApiError_ ? error.message : "INTERNAL" });
  }
}

class ApiError_ extends Error {}
function fail_(code) { throw new ApiError_(code); }
function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function parseBody_(e) {
  const post = e && e.postData;
  if (!post || typeof post.contents !== "string" || post.contents.length > 8192 ||
      Number(post.length) > 8192 || !/^text\/plain(?:\s*;\s*charset=utf-8)?$/i.test(post.type || "")) {
    fail_("BAD_REQUEST");
  }
  let body;
  try { body = JSON.parse(post.contents); } catch (_) { fail_("BAD_REQUEST"); }
  if (!object_(body)) fail_("BAD_REQUEST");
  return body;
}
function object_(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function finite_(value) { return typeof value === "number" && Number.isFinite(value); }
function epoch_(value) { return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000; }
function id_(value) { return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value); }
function limit_(value) { return finite_(value) && value >= 0 && value <= 20; }
function digest_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map((byte) => ("0" + (byte & 255).toString(16)).slice(-2)).join("");
}
function verifier_(props, name) {
  const value = props.getProperty(name);
  if (!value || !/^[0-9a-f]{64}$/.test(value)) fail_("UNCONFIGURED");
  return value;
}
function equalDigest_(a, b) {
  let difference = 0;
  for (let i = 0; i < 64; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
function credential_(value) {
  return typeof value === "string" && value.length >= 32 && value.length <= 128 &&
    /^[\x21-\x7e]+$/.test(value);
}
function websitePassword_(value) {
  if (typeof value !== "string" || value.length > 256 || /[\0\r\n\uD800-\uDFFF]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 8 && length <= 128;
}
function verifyWebsitePassword_(password, saltHex, expected) {
  const salt = Uint8Array.from(saltHex.match(/../g), (byte) => parseInt(byte, 16));
  const passwordBytes = Uint8Array.from(Utilities.newBlob(password).getBytes());
  let derived;
  try {
    derived = eeem12PasswordKdf_.derive(passwordBytes, salt);
    const hex = Array.from(derived, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return equalDigest_(hex, expected);
  } finally {
    passwordBytes.fill(0);
    if (derived) derived.fill(0);
  }
}
function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) fail_("BUSY");
  try { return work(); } finally { lock.releaseLock(); }
}
function getState_(props, name) {
  const value = props.getProperty(name);
  return value ? JSON.parse(value) : {};
}
function cleanSessions_(sessions, now) {
  for (const key of Object.keys(sessions)) {
    if (!validSession_(sessions[key], now)) delete sessions[key];
  }
  return sessions;
}
function validSession_(session, now) {
  return object_(session) && epoch_(session.expiry) && session.expiry > now;
}
function login_(props, password, now) {
  const verifier = props.getProperty("WEBSITE_PASSWORD_VERIFIER");
  const parts = /^pbkdf2-sha256\$600000\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(verifier || "");
  if (!parts) fail_("UNCONFIGURED");

  // Reserve a rate-limit slot before deriving the password, without holding the lock during PBKDF2.
  const windowUntil = withLock_(() => {
    const prior = getState_(props, THROTTLE_PROPERTY);
    const window = prior.until > now ? prior : { until: now + LOGIN_WINDOW_MS, failures: 0 };
    if (window.failures >= 12) fail_("RATE_LIMITED");
    window.failures++;
    props.setProperty(THROTTLE_PROPERTY, JSON.stringify(window));
    return window.until;
  });
  if (!websitePassword_(password) || !verifyWebsitePassword_(password, parts[1], parts[2])) fail_("AUTH_INVALID");

  return withLock_(() => {
    if (props.getProperty("WEBSITE_PASSWORD_VERIFIER") !== verifier) fail_("AUTH_INVALID");
    const window = getState_(props, THROTTLE_PROPERTY);
    if (window.until === windowUntil && window.failures > 0) {
      window.failures--;
      props.setProperty(THROTTLE_PROPERTY, JSON.stringify(window));
    }
    const issuedAt = Date.now();
    const sessions = cleanSessions_(getState_(props, SESSION_PROPERTY), issuedAt);
    if (Object.keys(sessions).length >= SESSION_LIMIT) fail_("RATE_LIMITED");
    const token = [Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid()].join("").replace(/-/g, "");
    const expiry = issuedAt + SESSION_MS;
    sessions[digest_("oxycloud-session-v2." + token)] = { expiry };
    props.setProperty(SESSION_PROPERTY, JSON.stringify(sessions));
    return { ok: true, session_token: token, expires_at_ms: expiry };
  });
}
function requireSession_(props, token, now) {
  if (typeof token !== "string" || !/^[0-9a-f]{96}$/.test(token)) fail_("SESSION_INVALID");
  const key = digest_("oxycloud-session-v2." + token);
  const session = getState_(props, SESSION_PROPERTY)[key];
  if (!validSession_(session, now)) fail_("SESSION_INVALID");
  return { key, ...session };
}
function logout_(props, token, now) {
  return withLock_(() => {
    const session = requireSession_(props, token, now);
    const sessions = cleanSessions_(getState_(props, SESSION_PROPERTY), now);
    delete sessions[session.key];
    props.setProperty(SESSION_PROPERTY, JSON.stringify(sessions));
    return { ok: true };
  });
}
function requireDevice_(props, token) {
  const verifier = verifier_(props, "DEVICE_TOKEN_HASH");
  if (!credential_(token) || !equalDigest_(verifier, digest_(token))) fail_("AUTH_INVALID");
}

function workbook_(props) {
  const id = props.getProperty("SPREADSHEET_ID");
  if (!id) fail_("UNCONFIGURED");
  return SpreadsheetApp.openById(id);
}
function sheet_(book, name, headers, setup) {
  let sheet = book.getSheetByName(name);
  if (!sheet && setup) sheet = book.insertSheet(name);
  if (!sheet) fail_("SCHEMA_MISMATCH");
  if (setup && !sheet.getLastRow()) {
    if (sheet.getMaxColumns() < headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  if (sheet.getLastColumn() !== headers.length) fail_("SCHEMA_MISMATCH");
  const existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (!headers.every((name, index) => name === existing[index])) fail_("SCHEMA_MISMATCH");
  return sheet;
}
function setupEEEM12() {
  return withLock_(() => {
    const book = workbook_(PropertiesService.getScriptProperties());
    sheet_(book, "Sensor_History", SENSOR_HEADERS, true);
    sheet_(book, "Alarm_History", ALARM_HEADERS, true);
    SpreadsheetApp.flush();
    return { ok: true };
  });
}
function deviceIdentity_(data, now) {
  return object_(data) && data.device_id === DEVICE_ID && id_(data.boot_id) &&
    epoch_(data.timestamp_ms) && data.timestamp_ms >= now - RETENTION_MS &&
    data.timestamp_ms <= now + FUTURE_MS;
}
function telemetryRow_(data, record, now) {
  if (!deviceIdentity_(data, now) || data.protocol_version !== 1 ||
    !Number.isSafeInteger(data.seq) || data.seq < 0 ||
    !SENSOR_KEYS.every((key) => data[key] === null || finite_(data[key])) ||
    !SWITCH_KEYS.every((key) => typeof data[key] === "boolean") ||
    (data.freq_select !== 50 && data.freq_select !== 60) ||
    !limit_(data.do_min) || !limit_(data.do_max) || data.do_min >= data.do_max) fail_("INVALID_DATA");
  return [
    data.timestamp_ms, now, data.device_id, data.boot_id, record, data.protocol_version, data.seq,
    ...SENSOR_KEYS.map((key) => data[key] === null ? "" : data[key]),
    ...SWITCH_KEYS.map((key) => data[key]), data.freq_select, data.do_min, data.do_max,
  ];
}
function readingFromRow_(row) {
  const reading = {
    timestamp_ms: row[0], device_id: row[2], boot_id: row[3], protocol_version: row[5], seq: row[6],
  };
  for (const [index, name] of SENSOR_KEYS.entries()) reading[name] = row[7 + index] === "" ? null : row[7 + index];
  const offset = 7 + SENSOR_KEYS.length;
  for (const [index, name] of SWITCH_KEYS.entries()) reading[name] = row[offset + index];
  const limits = offset + SWITCH_KEYS.length;
  return { ...reading, freq_select: row[limits], do_min: row[limits + 1], do_max: row[limits + 2] };
}
function validLatestRow_(row, now) {
  if (!Array.isArray(row) || row.length !== SENSOR_HEADERS.length || !epoch_(row[1]) ||
      row[1] > now + FUTURE_MS || !id_(row[4]) || row[0] > row[1] + FUTURE_MS) return false;
  try {
    telemetryRow_(readingFromRow_(row), row[4], now);
    return true;
  } catch (_) {
    return false;
  }
}
function latestRecord_(props, bookId) {
  const saved = getState_(props, LATEST_PROPERTY);
  return saved.bookId === bookId ? saved.row : undefined;
}
function newerTelemetry_(row, prior) {
  return !prior || (row[3] === prior[3] ? row[0] >= prior[0] && row[6] > prior[6] : row[0] > prior[0]);
}
function bootstrapLatest_(props, bookId, sheet, now) {
  const count = sheet.getLastRow() - 1;
  let row = null;
  if (count > 0) {
    const candidates = sheet.getRange(2, 1, count, 7).getValues()
      .map((entry, index) => ({ entry, number: index + 2 }))
      .filter(({ entry }) => entry[2] === DEVICE_ID && epoch_(entry[0]) &&
        entry[0] >= now - RETENTION_MS && entry[0] <= now + FUTURE_MS &&
        id_(entry[3]) && Number.isSafeInteger(entry[6]) && entry[6] >= 0);
    while (candidates.length) {
      let best = 0;
      for (let i = 1; i < candidates.length; i++) {
        if (newerTelemetry_(candidates[i].entry, candidates[best].entry)) best = i;
      }
      const current = sheet.getRange(candidates[best].number, 1, 1, SENSOR_HEADERS.length).getValues()[0];
      if (validLatestRow_(current, now)) { row = current; break; }
      candidates.splice(best, 1);
    }
  }
  props.setProperty(LATEST_PROPERTY, JSON.stringify({ bookId, row }));
  return row;
}
function latestTelemetry_(props, now) {
  const bookId = props.getProperty("SPREADSHEET_ID");
  if (!bookId) fail_("UNCONFIGURED");
  const saved = latestRecord_(props, bookId);
  if (saved !== undefined) return validLatestRow_(saved, now) ? saved : null;
  return withLock_(() => {
    const current = latestRecord_(props, bookId);
    if (current !== undefined) return validLatestRow_(current, now) ? current : null;
    return bootstrapLatest_(props, bookId, sheet_(SpreadsheetApp.openById(bookId), "Sensor_History", SENSOR_HEADERS), now);
  });
}
function rememberTelemetry_(props, bookId, sheet, row, now) {
  let latest = latestRecord_(props, bookId);
  if (latest === undefined) latest = bootstrapLatest_(props, bookId, sheet, now);
  if (!validLatestRow_(latest, now) || newerTelemetry_(row, latest)) {
    props.setProperty(LATEST_PROPERTY, JSON.stringify({ bookId, row }));
  }
}
function escapeText_(value) {
  return /^[\s\u200b]*[=+\-@]/.test(value) || value.startsWith(TEXT_ESCAPE) ? TEXT_ESCAPE + value : value;
}
function readText_(value) {
  if (typeof value !== "string") return "";
  return value.startsWith(TEXT_ESCAPE) ? value.slice(1) : value;
}
function alarmRow_(data, record, now) {
  if (!deviceIdentity_(data, now) || !id_(data.alarm_code) ||
    typeof data.message !== "string" || data.message.length > 500 ||
    typeof data.active !== "boolean") fail_("INVALID_DATA");
  return [data.timestamp_ms, data.device_id, data.boot_id, record, data.alarm_code,
    escapeText_(data.message), data.active];
}
function writeDevice_(props, body, now, alarm) {
  const record = body.record_id;
  if (!id_(record)) fail_("INVALID_RECORD_ID");
  const row = alarm ? alarmRow_(body.data, record, now) : telemetryRow_(body.data, record, now);
  return withLock_(() => {
    const bookId = props.getProperty("SPREADSHEET_ID");
    if (!bookId) fail_("UNCONFIGURED");
    const book = SpreadsheetApp.openById(bookId);
    const sheet = alarm ? sheet_(book, "Alarm_History", ALARM_HEADERS) : sheet_(book, "Sensor_History", SENSOR_HEADERS);
    const last = sheet.getLastRow();
    const match = last > 1 && sheet.getRange(2, alarm ? 4 : 5, last - 1, 1)
      .createTextFinder(record).matchEntireCell(true).matchCase(true).findNext();
    let stored = row;
    if (match) {
      const existing = sheet.getRange(match.getRow(), 1, 1, row.length).getValues()[0];
      if (!row.every((value, index) => (!alarm && index === 1) || value === existing[index])) {
        fail_("RECORD_CONFLICT");
      }
      stored = existing;
    } else {
      sheet.appendRow(row);
      SpreadsheetApp.flush();
    }
    if (!alarm) rememberTelemetry_(props, bookId, sheet, stored, now);
    return { ok: true, record_id: record };
  });
}

function cachedRead_(key, now, ttl, load) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "eeem12-v1-" + key + "-" + Math.floor(now / (ttl * 1000));
  const value = cache.get(cacheKey);
  if (value) return JSON.parse(value);
  return withLock_(() => {
    const current = cache.get(cacheKey);
    if (current) return JSON.parse(current);
    const result = load();
    const serialized = JSON.stringify(result);
    if (serialized.length <= 30000) cache.put(cacheKey, serialized, ttl);
    return result;
  });
}

function readHistory_(props, seconds, now) {
  const sheet = sheet_(workbook_(props), "Sensor_History", SENSOR_HEADERS);
  const count = sheet.getLastRow() - 1;
  const start = now - seconds * 1000;
  const points = [];
  if (count > 0) {
    const times = sheet.getRange(2, 1, count, 3).getValues();
    const inScope = ([t, , device]) => device === DEVICE_ID && epoch_(t) && t >= start && t <= now;
    const first = times.findIndex(inScope);
    if (first !== -1) {
      let last = times.length - 1;
      while (last > first && !inScope(times[last])) last--;
      const values = sheet.getRange(first + 2, SENSOR_HEADERS.indexOf("do_mg_l") + 1, last - first + 1, 1).getValues();
      for (let i = first; i <= last; i++) {
        const t = times[i][0];
        const v = values[i - first][0];
        if (inScope(times[i]) && finite_(v)) points.push({ time: t, value: v });
      }
    }
  }
  return { ok: true, end_ms: now, points: downsample_(points, start, now) };
}
function downsample_(points, start, end) {
  if (points.length <= 480) return points.sort((a, b) => a.time - b.time);
  const buckets = Array.from({ length: 240 }, () => []);
  for (const point of points) {
    const index = Math.min(239, Math.floor((point.time - start) / (end - start) * 240));
    const bucket = buckets[index];
    if (!bucket.length) { bucket.push(point, point); continue; }
    if (point.value < bucket[0].value) bucket[0] = point;
    if (point.value >= bucket[1].value) bucket[1] = point;
  }
  return buckets.flatMap((bucket) => bucket[0] === bucket[1] ? bucket.slice(0, 1) : bucket)
    .sort((a, b) => a.time - b.time);
}
function readAlarms_(props, now) {
  const sheet = sheet_(workbook_(props), "Alarm_History", ALARM_HEADERS);
  const count = sheet.getLastRow() - 1;
  const rows = count > 0 ? sheet.getRange(2, 1, count, ALARM_HEADERS.length).getValues() : [];
  const alarms = rows
    .filter(([t, device, boot, , code, message, status]) => device === DEVICE_ID && epoch_(t) &&
      t >= now - RETENTION_MS && t <= now && id_(boot) && id_(code) &&
      typeof message === "string" && typeof status === "boolean")
    .sort((a, b) => b[0] - a[0]).slice(0, 100)
    .map(([t, , boot, , code, message, status]) => ({
      timestamp_ms: t, boot_id: boot, alarm_code: code, message: readText_(message), active: status,
    }));
  return { ok: true, alarms };
}

function retentionRanges_(rows, cutoff) {
  const ranges = [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const [stamp, device] = rows[index];
    if (device !== DEVICE_ID || !epoch_(stamp) || stamp >= cutoff) continue;
    const row = index + 2;
    const previous = ranges[ranges.length - 1];
    if (previous && previous.start === row + 1) {
      previous.start = row;
      previous.count++;
    } else ranges.push({ start: row, count: 1 });
  }
  return ranges;
}
function retentionPlan_(sheet, cutoff) {
  const count = sheet.getLastRow() - 1;
  const width = sheet.getName() === "Sensor_History" ? 3 : 2;
  if (!count) return [];
  const rows = sheet.getRange(2, 1, count, width).getValues();
  return retentionRanges_(rows.map((row) => [row[0], row[width - 1]]), cutoff);
}
function runRetention_(dryRun) {
  return withLock_(() => {
    const deadline = Date.now() + 240000;
    const cutoff = Date.now() - RETENTION_MS;
    const props = PropertiesService.getScriptProperties();
    const bookId = props.getProperty("SPREADSHEET_ID");
    if (!bookId) fail_("UNCONFIGURED");
    const book = SpreadsheetApp.openById(bookId);
    const sheets = [
      sheet_(book, "Sensor_History", SENSOR_HEADERS), sheet_(book, "Alarm_History", ALARM_HEADERS),
    ];
    const result = {};
    for (const sheet of sheets) {
      const ranges = retentionPlan_(sheet, cutoff);
      let removed = 0;
      for (const { start, count } of ranges) {
        if (Date.now() >= deadline) break;
        if (!dryRun) sheet.deleteRows(start, count);
        removed += count;
      }
      result[sheet.getName()] = { eligible: ranges.reduce((sum, range) => sum + range.count, 0), removed: dryRun ? 0 : removed };
    }
    if (!dryRun) {
      SpreadsheetApp.flush();
      const latest = latestRecord_(props, bookId);
      if (latest && latest[0] < cutoff) props.setProperty(LATEST_PROPERTY, JSON.stringify({ bookId, row: null }));
    }
    return { ok: true, dry_run: dryRun, sheets: result };
  });
}
function previewRetentionEEEM12() {
  const result = runRetention_(true);
  console.info(JSON.stringify(result));
  return result;
}
function pruneHistoryEEEM12() { return runRetention_(false); }
function testRetentionEEEM12() {
  const rows = [[10, DEVICE_ID], [20, DEVICE_ID], [2, DEVICE_ID], [1, "other"], [9, DEVICE_ID],
    [8, DEVICE_ID], ["7", DEVICE_ID]];
  const ranges = retentionRanges_(rows, 10);
  const fakeSheet = [["header"], ...rows.map((row) => row.slice())];
  for (const { start, count } of ranges) fakeSheet.splice(start - 1, count);
  const expected = [["header"], rows[0], rows[1], rows[3], rows[6]];
  if (JSON.stringify(fakeSheet) !== JSON.stringify(expected)) throw new Error("RETENTION_TEST_FAILED");
  return { ok: true };
}
function installRetentionTriggerEEEM12() {
  testRetentionEEEM12();
  return withLock_(() => {
    const existing = ScriptApp.getProjectTriggers().filter((trigger) =>
      trigger.getHandlerFunction() === RETENTION_HANDLER && trigger.getEventType() === ScriptApp.EventType.CLOCK);
    if (existing.length) {
      existing.slice(1).forEach((trigger) => ScriptApp.deleteTrigger(trigger));
    } else {
      ScriptApp.newTrigger(RETENTION_HANDLER).timeBased().everyDays(1).atHour(3)
        .inTimezone("Asia/Bangkok").create();
    }
    return { ok: true };
  });
}
