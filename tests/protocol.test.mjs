import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { commandAllowed, commandBody, DeviceState, idleFreshnessMs, importSigningKey, parseAck, parseAlarm,
  parseAvailability, parseReading, sign, topic } from "../src/protocol.ts";
import { deviceId, fakeWebsitePassword, identity, telemetry } from "./fixtures.mjs";

const now = 1796947200000;
const interop = JSON.parse(readFileSync(new URL("./mqtt-interop/v1.json", import.meta.url), "utf8"));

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

test("shared ESP32 Availability, Telemetry, State and ACK fixtures match the Web contract", () => {
  const { availability_online, availability_last_will, telemetry, state, ack } = interop.messages;
  for (const [packet, name, qos, retain] of [
    [availability_online, "availability", 1, true],
    [availability_last_will, "availability", 1, true],
    [telemetry, "telemetry", 0, false],
    [state, "state", 1, true],
    [ack, "ack", 1, false],
  ]) {
    assert.equal(packet.topic, topic(deviceId, name));
    assert.equal(packet.qos, qos);
    assert.equal(packet.retain, retain);
  }
  for (const availability of [availability_online, availability_last_will]) {
    assert.deepEqual(Object.keys(availability.payload).sort(),
      ["boot_id", "device_id", "online", "protocol_version", "timestamp_ms"]);
  }
  const online = parseAvailability(availability_online.payload, deviceId);
  const will = parseAvailability(availability_last_will.payload, deviceId);
  const first = parseReading(telemetry.payload, deviceId);
  const snapshot = parseReading(state.payload, deviceId);
  const reply = parseAck(ack.payload, deviceId);
  assert.ok(online && will && first && snapshot && reply);
  assert.equal(online.online, true);
  assert.equal(will.online, false);
  assert.equal(will.timestamp_ms, online.timestamp_ms);
  assert.equal(first.vfd_frequency_hz, null);
  assert.equal(reply.state.vfd_manual, true);
  assert.equal(reply.status, "APPLIED");
  assert.equal(parseAck({ ...reply, state: { ...reply.state, boot_id: "old" } }, deviceId), null);
  assert.equal(parseAck({ ...reply, status: "SUCCESS" }, deviceId), null);

  const device = new DeviceState(idleFreshnessMs);
  device.link(true);
  assert.equal(device.setAvailability(online, online.timestamp_ms, availability_online.retain), true);
  assert.equal(device.accept(first, first.timestamp_ms, telemetry.retain), true);
  assert.equal(device.accept(snapshot, snapshot.timestamp_ms, state.retain), false);
  assert.equal(device.accept(snapshot, snapshot.timestamp_ms, false), true);
  assert.equal(device.accept(reply.state, reply.timestamp_ms, ack.retain), true);
  assert.equal(device.setAvailability(will, reply.timestamp_ms + 100, availability_last_will.retain), true);
  assert.equal(device.view(reply.timestamp_ms + 100).status, "offline");
});

test("shared ESP32 HMAC fixture matches Web Crypto and rejects provisioning the SHA-256 digest", async () => {
  const vector = interop.hmac;
  const packet = vector.command;
  const envelope = packet.payload;
  const body = JSON.parse(vector.body_json_utf8);
  const code = vector.fixture_operator_access_code_utf8;
  assert.equal(packet.topic, topic(deviceId, "command"));
  assert.equal(packet.qos, 1);
  assert.equal(packet.retain, false);
  assert.equal(envelope.body_b64, Buffer.from(vector.body_json_utf8, "utf8").toString("base64url"));
  assert.equal(body.command_id, interop.messages.ack.payload.command_id);
  assert.equal(body.boot_id, interop.messages.ack.payload.boot_id);
  assert.equal(body.expires_at_ms - body.issued_at_ms, 10_000);
  assert.ok(vector.verify_at_ms >= body.issued_at_ms && vector.verify_at_ms < body.expires_at_ms);
  assert.equal(vector.signature_prefix_utf8, "oxycloud-command-v1.");

  const key = createHash("sha256").update(code, "utf8").digest();
  assert.equal(key.toString("hex"), vector.expected_key_sha256_hex);
  const signedInput = vector.signature_prefix_utf8 + envelope.body_b64;
  assert.equal(createHmac("sha256", key).update(signedInput, "utf8").digest("hex"), envelope.sig);
  assert.deepEqual(await sign(body, await importSigningKey(vector.expected_key_sha256_hex)), envelope);
  await assert.rejects(importSigningKey(fakeWebsitePassword()), /Invalid command signing key/);
  assert.notEqual((await sign(body, await importSigningKey(code))).sig, envelope.sig);
  for (const prehashed of [key, vector.expected_key_sha256_hex]) {
    const doubleHashed = createHash("sha256").update(prehashed).digest();
    assert.notEqual(createHmac("sha256", doubleHashed).update(signedInput, "utf8").digest("hex"), envelope.sig);
  }

  const generated = commandBody({ type: "SET_VFD_MANUAL", payload: { value: true } },
    interop.messages.state.payload, body.issued_at_ms);
  assert.deepEqual({ ...generated, command_id: body.command_id }, body);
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
