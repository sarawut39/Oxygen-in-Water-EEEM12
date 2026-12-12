function verifyRetentionOnTestSheetEEEM12() {
  const expectedWorkbookHash = "323872f4e3acae3696ff17fec9aae665a738bee5efb3b311110691f81610db38";
  const props = PropertiesService.getScriptProperties();
  const assertTestWorkbook = () => {
    const id = props.getProperty("SPREADSHEET_ID");
    if (!id || digest_(id) !== expectedWorkbookHash) throw new Error("TEST_WORKBOOK_MISMATCH");
  };
  assertTestWorkbook();
  const book = workbook_(props);
  if (digest_(book.getId()) !== expectedWorkbookHash) throw new Error("TEST_WORKBOOK_MISMATCH");

  const now = Date.now();
  const expired = now - 31 * DAY_MS;
  const runId = "retention-test-" + Utilities.getUuid();
  const telemetry = {
    timestamp_ms: now, device_id: DEVICE_ID, boot_id: runId, protocol_version: 1, seq: 1,
    ...Object.fromEntries(SENSOR_KEYS.map((key) => [key, key === "do_mg_l" ? 7.4 : null])),
    ...Object.fromEntries(SWITCH_KEYS.map((key) => [key, false])),
    freq_select: 50, do_min: 4, do_max: 8,
  };
  const alarm = {
    timestamp_ms: now, device_id: DEVICE_ID, boot_id: runId,
    alarm_code: "TEST_RETENTION", message: "TEST " + runId, active: true,
  };
  const cases = [
    { name: "Sensor_History", headers: SENSOR_HEADERS, idColumn: 5, deviceColumn: 3,
      row: (id) => telemetryRow_(telemetry, id, now) },
    { name: "Alarm_History", headers: ALARM_HEADERS, idColumn: 4, deviceColumn: 2,
      row: (id) => alarmRow_(alarm, id, now) },
  ];
  const variants = ["expired", "recent", "foreign"];
  for (const test of cases) {
    test.sheet = sheet_(book, test.name, test.headers);
    test.ids = variants.map((variant) => runId + "-" + variant);
  }
  const findRow = (test, id) => {
    const count = test.sheet.getLastRow() - 1;
    if (!count) return null;
    return test.sheet.getRange(2, test.idColumn, count, 1)
      .createTextFinder(id).matchEntireCell(true).matchCase(true).findNext();
  };

  let result;
  try {
    withLock_(() => {
      for (const test of cases) {
        if (retentionPlan_(test.sheet, Date.now() - RETENTION_MS).length) {
          throw new Error("TEST_WORKBOOK_HAS_OTHER_EXPIRED_ROWS");
        }
      }
      for (const test of cases) {
        const rows = test.ids.map((id, index) => {
          const row = test.row(id);
          if (variants[index] !== "recent") row[0] = expired;
          if (variants[index] === "foreign") row[test.deviceColumn - 1] = "eem12-retention-test-other";
          return row;
        });
        assertTestWorkbook();
        test.sheet.getRange(test.sheet.getLastRow() + 1, 1, rows.length, test.headers.length).setValues(rows);
      }
      SpreadsheetApp.flush();
    });

    assertTestWorkbook();
    const before = previewRetentionEEEM12();
    if (!before.ok || !before.dry_run || !cases.every((test) => {
      const count = before.sheets[test.name];
      return count.eligible === 1 && count.removed === 0 && test.ids.every((id) => findRow(test, id));
    })) throw new Error("TEST_RETENTION_PREVIEW_MISMATCH");

    assertTestWorkbook();
    const pruned = pruneHistoryEEEM12();
    assertTestWorkbook();
    const after = previewRetentionEEEM12();
    if (!pruned.ok || pruned.dry_run || !after.ok || !after.dry_run || !cases.every((test) => {
      const removed = pruned.sheets[test.name];
      const remaining = after.sheets[test.name];
      const [expiredId, recentId, foreignId] = test.ids;
      sheet_(book, test.name, test.headers);
      return removed.eligible === 1 && removed.removed === 1 && remaining.eligible === 0 &&
        remaining.removed === 0 && !findRow(test, expiredId) && findRow(test, recentId) && findRow(test, foreignId);
    })) throw new Error("TEST_RETENTION_RESULT_MISMATCH");

    result = { status: "PASS", run_id: runId, before: before.sheets, pruned: pruned.sheets,
      after: after.sheets, recent_and_other_device_rows_preserved: true, headers_preserved: true };
  } finally {
    withLock_(() => {
      for (const test of cases) {
        for (const id of test.ids) {
          const fixture = findRow(test, id);
          if (!fixture) continue;
          assertTestWorkbook();
          test.sheet.deleteRow(fixture.getRow());
        }
      }
      SpreadsheetApp.flush();
    });
  }
  console.info(JSON.stringify(result));
  return result;
}
