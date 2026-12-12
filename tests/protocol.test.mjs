import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DeviceState, parseLatest, parseReading, sensors, staleAfterMs, offlineAfterMs } from "../src/protocol.ts";
import { deviceId, telemetry } from "./fixtures.mjs";

const when = 1796947200000;
const reading = telemetry(when);
const snapshot = (sample, serverTime = when, receivedAt = when) => ({ reading: sample, serverTime, receivedAt });

test("HTTPS fixture parses through the production telemetry and latest validators", () => {
  const fixture = JSON.parse(readFileSync(new URL("../https-contract-v1.json", import.meta.url), "utf8"));
  assert.deepEqual(parseReading(fixture.examples.telemetry.data, deviceId), fixture.examples.telemetry.data);
  assert.deepEqual(parseLatest(fixture.examples.latest, deviceId)?.reading, fixture.examples.telemetry.data);
});

test("invalid device, missing sensor, non-finite values, invalid switches and thresholds are rejected", () => {
  assert.equal(parseReading(reading, "other-device"), null);
  for (const name of sensors) {
    assert.equal(parseReading({ ...reading, [name]: undefined }, deviceId), null);
    assert.equal(parseReading({ ...reading, [name]: NaN }, deviceId), null);
    assert.equal(parseReading({ ...reading, [name]: null }, deviceId)?.[name], null);
  }
  for (const name of ["system_enabled", "motor_running", "valve_open", "mode_auto", "vfd_manual"]) {
    assert.equal(parseReading({ ...reading, [name]: 0 }, deviceId), null);
  }
  assert.equal(parseReading({ ...reading, freq_select: 55 }, deviceId), null);
  assert.equal(parseReading({ ...reading, seq: -1 }, deviceId), null);
  assert.equal(parseReading({ ...reading, do_min: 10 }, deviceId), null);
  assert.equal(parseReading({ ...reading, do_max: 21 }, deviceId), null);
});

test("latest rejects malformed server times, mismatched empty readings and future time tampering", () => {
  assert.deepEqual(parseLatest({ server_time_ms: when, received_at_ms: null, reading: null }, deviceId),
    { serverTime: when, receivedAt: null, reading: null });
  assert.equal(parseLatest({ server_time_ms: when, received_at_ms: null, reading }, deviceId), null);
  assert.equal(parseLatest({ server_time_ms: when, received_at_ms: when + 5001, reading }, deviceId), null);
  assert.equal(parseLatest({ server_time_ms: when, received_at_ms: when,
    reading: { ...reading, timestamp_ms: when + 5001 } }, deviceId), null);
});

test("telemetry ages from live to stale to offline without showing a fabricated measurement", () => {
  const state = new DeviceState();
  assert.equal(state.view(0).status, "checking");
  assert.equal(state.accept(snapshot(reading), 0), true);
  assert.equal(state.view(staleAfterMs - 1).status, "live");
  assert.deepEqual(state.view(staleAfterMs), { status: "stale", reading: null });
  assert.deepEqual(state.view(offlineAfterMs), { status: "offline", reading: null });
});

test("same sample does not refresh last measurement or received time on reconnect", () => {
  const state = new DeviceState();
  assert.equal(state.accept(snapshot(reading), 0), true);
  state.disconnected();
  assert.equal(state.view(100).status, "offline");
  assert.equal(state.accept(snapshot(reading, when + offlineAfterMs, when), offlineAfterMs), false);
  assert.equal(state.view(offlineAfterMs).status, "offline");
  const next = telemetry(when + offlineAfterMs + 100, { seq: 2 });
  assert.equal(state.accept(snapshot(next, next.timestamp_ms, next.timestamp_ms), offlineAfterMs + 100), true);
  assert.deepEqual(state.view(offlineAfterMs + 100).reading, next);
});

test("old, future, out-of-order and previous-boot responses cannot replace a recent reading", () => {
  const state = new DeviceState();
  assert.equal(state.accept(snapshot(reading), 0), true);
  const next = telemetry(when + 500, { boot_id: "reboot", seq: 0 });
  assert.equal(state.accept(snapshot(next, when + 500, when + 500), 500), true);
  assert.equal(state.accept(snapshot(reading, when + 1000), 1000), false);
  assert.equal(state.accept(snapshot(telemetry(when + 501, { boot_id: "reboot", seq: 1 }), when + 499), 1000), false);
  assert.deepEqual(state.view(1000).reading, next);
});

test("failed first HTTPS request is offline and approved empty recovery displays unknown", () => {
  const state = new DeviceState();
  state.disconnected();
  assert.deepEqual(state.view(10), { status: "offline", reading: null });
  assert.equal(state.accept({ serverTime: when, receivedAt: null, reading: null }, 20), false);
  assert.deepEqual(state.view(20), { status: "checking", reading: null });
});

test("a newer ESP32 reading blocks a command based on an older Blynk setting", () => {
  const device = new DeviceState();
  const next = telemetry(when + 1000, { system_enabled: true, seq: 2 });
  const control = { boot_id: next.boot_id, connection_id: "link", seen_at_ms: when,
    valid_until_ms: when + 28000, state_at_ms: when, state: reading };
  const parse = (heartbeat) => parseLatest({ server_time_ms: when + 1000, received_at_ms: when + 1000,
    reading: next, control: heartbeat }, deviceId);
  device.accept(parse(control), 1000);
  assert.equal(device.controls(1000), null);
  assert.equal(device.display(device.view(1000).reading).system_enabled, true);
  device.accept(parse({ ...control, state_at_ms: when + 1000, state: next }), 1000);
  assert.equal(device.controls(1000).state.system_enabled, true);
  assert.equal(device.controls(28000), null);
});
