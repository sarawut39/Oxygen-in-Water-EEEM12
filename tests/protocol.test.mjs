import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { commandAllowed, commandBody, DeviceState, idleFreshnessMs, parseAck, parseAlarm, parseAvailability,
  parseReading, sign, signingKey, topic } from "../src/protocol.ts";
import { deviceId, fakeCode, identity, telemetry } from "./fixtures.mjs";

const now = 1796947200000;
test("v1 rejects malformed types, cross-device messages and incomplete state", () => {
  assert.equal(parseReading(telemetry(now), deviceId).vfd_frequency_hz, null);
  for (const changes of [
    { protocol_version: 2 }, { device_id: "other" }, { timestamp_ms: "123" }, { boot_id: "" },
    { seq: -1 }, { motor_running: "true" }, { do_mg_l: "7" }, { do_max: 4 }, { freq_select: 55 },
    { ph: undefined }, { temperature_c: Infinity },
  ]) assert.equal(parseReading(telemetry(now, changes), deviceId), null);
  assert.equal(parseAvailability({ ...identity(now), online: 1 }, deviceId), null);
  assert.equal(parseAlarm({ ...identity(now), alarm_code: "LOW_DO", message: "Low DO", active: true }, deviceId).active, true);
  assert.equal(topic(deviceId, "command"), "oxycloud/v1/eem12-01/command");
});

test("telemetry requires current availability and ignores retained, reordered and old boot data", () => {
  const state = new DeviceState(idleFreshnessMs);
  state.link(true);
  assert.equal(state.view(now).status, "checking");
  assert.equal(state.accept(telemetry(now), now), false);
  assert.equal(state.setAvailability({ ...identity(now - 100), online: true }, now, true), true);
  assert.equal(state.accept(telemetry(now), now, true), false);
  assert.equal(state.accept(telemetry(now), now), true);
  assert.equal(state.accept(telemetry(now, { motor_running: true }), now), false);
  assert.equal(state.accept(telemetry(now + 5001, { seq: 2 }), now), false);
  assert.equal(state.view(now + idleFreshnessMs).status, "stale");
  assert.equal(state.hasOnlineBoot("boot-a"), true);
  assert.equal(state.setAvailability({ ...identity(now - 100), online: false }, now + 10, false), true);
  assert.equal(state.view(now + 10).status, "offline");
  assert.equal(state.hasOnlineBoot("boot-a"), false);
  assert.equal(state.setAvailability({ ...identity(now + 20, "boot-b"), online: true }, now + 20, false), true);
  assert.equal(state.accept(telemetry(now + 21, { boot_id: "boot-b" }), now + 21), true);
  assert.equal(state.setAvailability({ ...identity(now + 22), online: false }, now + 22, false), false);
  state.link(false);
  state.link(true);
  assert.equal(state.view(now + 25).reading, null);
  assert.equal(state.setAvailability({ ...identity(now + 20, "boot-b"), online: true }, now + 25, true), true);
  assert.equal(state.accept(telemetry(now + 21, { boot_id: "boot-b" }), now + 25), false);
  assert.equal(state.accept(telemetry(now + 25, { boot_id: "boot-b", seq: 2 }), now + 25), true);
});

test("Web Crypto signatures match independent Node HMAC byte-for-byte", async () => {
  const reading = telemetry(now);
  const body = commandBody({ type: "SET_FREQUENCY", payload: { value: 60 } }, reading, now);
  const envelope = await sign(body, await signingKey(fakeCode()));
  assert.equal(envelope.body_b64, Buffer.from(JSON.stringify(body), "utf8").toString("base64url"));
  const key = createHash("sha256").update(fakeCode(), "utf8").digest();
  const expected = createHmac("sha256", key).update("oxycloud-command-v1." + envelope.body_b64, "utf8").digest("hex");
  assert.equal(envelope.sig, expected);
  assert.equal(body.expires_at_ms - body.issued_at_ms, 10_000);
  const ack = { ...identity(now + 1), command_id: body.command_id, status: "APPLIED", reason: "", state: reading };
  assert.equal(parseAck(ack, deviceId).status, "APPLIED");
  assert.equal(parseAck({ ...ack, state: { ...reading, boot_id: "old" } }, deviceId), null);
  assert.equal(parseAck({ ...ack, status: "SUCCESS" }, deviceId), null);
});

test("VFD frequency, threshold ordering and START/STOP issuance checks", () => {
  const reading = telemetry(now);
  const freq = { type: "SET_FREQUENCY", payload: { value: 60 } };
  assert.equal(commandAllowed(freq, reading), false);
  assert.equal(commandAllowed(freq, { ...reading, vfd_manual: true }), true);
  assert.equal(commandAllowed({ type: "SET_DO_MAX", payload: { value: 4 } }, reading), false);
  assert.equal(commandAllowed({ type: "SET_DO_MIN", payload: { value: -0.1 } }, reading), false);
  assert.equal(commandAllowed({ type: "START", payload: {} }, { ...reading, motor_running: true }), false);
  assert.equal(commandAllowed({ type: "STOP", payload: {} }, reading), true);
});
