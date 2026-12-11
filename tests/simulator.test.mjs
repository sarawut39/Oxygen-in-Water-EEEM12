import assert from "node:assert/strict";
import test from "node:test";
import { SimulatorDevice, simulatorDeviceId } from "../scripts/simulator-device.mjs";
import { commandBody, importSigningKey, parseAck, parseReading, sign, topic } from "../src/protocol.ts";

test("simulator validates scope, signature, boot, expiry, replay and interlocks before applying commands", async () => {
  const bytes = Buffer.alloc(32, 0x42);
  const key = await importSigningKey(bytes.toString("hex"));
  let now = 1796947200000;
  const device = new SimulatorDevice(bytes, () => now);
  const simulatorTopic = topic(simulatorDeviceId, "command");
  const scoped = async (command, changes = {}) => sign({
    ...commandBody(command, device.snapshot(), now), ...changes,
  }, key);
  const start = await scoped({ type: "START", payload: {} });
  assert.equal(device.command(topic("eem12-01", "command"), start), null);
  assert.equal(device.command(simulatorTopic, { ...start, sig: "0".repeat(64) }), null);
  assert.equal(device.command(simulatorTopic, await scoped({ type: "START", payload: {} }, { device_id: "eem12-01" })), null);
  assert.equal(device.snapshot().motor_running, false);

  const rejected = await scoped({ type: "SET_FREQUENCY", payload: { value: 60 } });
  assert.equal(device.command(simulatorTopic, rejected).status, "REJECTED");
  const wrongBoot = await scoped({ type: "START", payload: {} }, { boot_id: "old" });
  assert.equal(device.command(simulatorTopic, wrongBoot).reason, "BOOT_MISMATCH");
  const tooLong = await scoped({ type: "START", payload: {} }, { expires_at_ms: now + 10_001 });
  assert.equal(device.command(simulatorTopic, tooLong).status, "REJECTED");
  const invalidBounds = await scoped({ type: "SET_DO_MAX", payload: { value: 4 } });
  assert.equal(device.command(simulatorTopic, invalidBounds).status, "REJECTED");
  assert.equal(device.snapshot().do_max, 6.8);
  const applied = parseAck(device.command(simulatorTopic, start), simulatorDeviceId);
  assert.equal(applied.status, "APPLIED");
  assert.equal(applied.state.motor_running, true);
  assert.equal(device.command(simulatorTopic, start).status, "DUPLICATE");
  const stop = await scoped({ type: "STOP", payload: {} });
  assert.equal(device.command(simulatorTopic, stop).state.motor_running, false);
  assert.equal(device.command(simulatorTopic, start).state.motor_running, false);
  now += 10_000;
  assert.equal(device.command(simulatorTopic, start).status, "REJECTED");
  assert.equal(parseReading(device.telemetry(), simulatorDeviceId).motor_running, false);
});

async function controlledSimulator() {
  const bytes = Buffer.alloc(32, 0x42);
  const key = await importSigningKey(bytes.toString("hex"));
  let now = 1796947200000;
  const device = new SimulatorDevice(bytes, () => now);
  const send = async (type, payload = {}) => {
    const reading = device.snapshot();
    const signed = await sign(commandBody({ type, payload }, reading, now), key);
    const ack = parseAck(device.command(topic(simulatorDeviceId, "command"), signed), simulatorDeviceId);
    assert.equal(ack.status, "APPLIED");
    return ack.state;
  };
  return { device, send, advance: (ms) => { now += ms; } };
}

function outputs(state) {
  return [state.system_enabled, state.motor_running, state.valve_open, state.vfd_running, state.vfd_frequency_hz];
}

test("digital VFD starts before the valve, which opens at 5,000 ms, and STOP closes it immediately", async () => {
  const { device, send, advance } = await controlledSimulator();
  assert.deepEqual(outputs(device.snapshot()), [false, false, false, false, 0]);
  assert.deepEqual(outputs(await send("START")), [true, true, false, true, 60]);
  assert.equal(device.valveTransitionDelay(), 5000);
  advance(4999);
  assert.equal(device.valveTransitionDelay(), 1);
  assert.deepEqual(outputs(device.telemetry()), [true, true, false, true, 60]);
  advance(1);
  assert.deepEqual(outputs(device.snapshot()), [true, true, true, true, 60]);
  assert.deepEqual(outputs(await send("STOP")), [false, false, false, false, 0]);
});

test("STOP during the 5,000 ms start delay cancels valve opening and a restart starts its own delay", async () => {
  const { device, send, advance } = await controlledSimulator();
  await send("START");
  advance(4999);
  assert.deepEqual(outputs(await send("STOP")), [false, false, false, false, 0]);
  assert.equal(device.valveTransitionDelay(), null);
  advance(1);
  assert.deepEqual(outputs(device.telemetry()), [false, false, false, false, 0]);
  assert.deepEqual(outputs(await send("START")), [true, true, false, true, 60]);
  advance(4999);
  assert.equal(device.telemetry().valve_open, false);
  advance(1);
  assert.equal(device.telemetry().valve_open, true);
});

test("manual VFD output requires system ON and Manual mode; frequency changes require the sequence to be running", async () => {
  const { device, send, advance } = await controlledSimulator();
  await send("SET_MODE", { value: false });
  await send("SET_VFD_MANUAL", { value: true });
  assert.deepEqual(outputs(device.snapshot()), [false, false, false, false, 0]);
  await send("SET_VFD_MANUAL", { value: false });
  assert.deepEqual(outputs(await send("START")), [true, false, false, false, 0]);
  await send("SET_MODE", { value: true });
  assert.deepEqual(outputs(device.snapshot()), [true, false, false, false, 0]);
  await send("SET_VFD_MANUAL", { value: true });
  assert.deepEqual(outputs(device.snapshot()), [true, false, false, false, 0]);
  assert.deepEqual(outputs(await send("SET_MODE", { value: false })), [true, true, false, true, 60]);
  const selected = await send("SET_FREQUENCY", { value: 50 });
  assert.equal(selected.freq_select, 50);
  assert.equal(selected.vfd_frequency_hz, 60);
  advance(5000);
  assert.deepEqual(outputs(device.snapshot()), [true, true, true, true, 60]);
  assert.deepEqual(outputs(await send("SET_FREQUENCY", { value: 50 })), [true, true, true, true, 50]);
  assert.deepEqual(outputs(await send("SET_VFD_MANUAL", { value: false })), [true, false, false, false, 0]);
});

test("Auto uses the firmware DO limits and 30-second hold to change frequency while keeping the motor on", async () => {
  const { device, send, advance } = await controlledSimulator();
  assert.equal(device.snapshot().do_min, 6.2);
  assert.equal(device.snapshot().do_max, 6.8);
  assert.equal((await send("SET_DO_MIN", { value: 6.2005 })).do_min, 6.2);
  await send("SET_DO_MIN", { value: 5.9 });
  await send("SET_DO_MAX", { value: 7 });
  device.setDissolvedOxygen(7.1);
  assert.deepEqual(outputs(await send("START")), [true, true, false, true, 60]);
  advance(29_999);
  assert.deepEqual(outputs(device.snapshot()), [true, true, true, true, 60]);
  advance(1);
  device.setDissolvedOxygen(7);
  assert.equal(device.snapshot().vfd_frequency_hz, 60);
  device.setDissolvedOxygen(7.1);
  assert.deepEqual(outputs(device.snapshot()), [true, true, true, true, 50]);
  device.setDissolvedOxygen(5.8);
  advance(29_999);
  assert.equal(device.snapshot().vfd_frequency_hz, 50);
  advance(1);
  device.setDissolvedOxygen(null);
  assert.equal(device.snapshot().vfd_frequency_hz, 50);
  device.setDissolvedOxygen(5.9);
  assert.equal(device.snapshot().vfd_frequency_hz, 50);
  device.setDissolvedOxygen(5.8);
  assert.deepEqual(outputs(device.snapshot()), [true, true, true, true, 60]);
});

test("simulator sync changes telemetry cadence only on its dedicated topic", () => {
  let now = 1796947200000;
  const device = new SimulatorDevice(Buffer.alloc(32, 0x42), () => now);
  const sync = { protocol_version: 1, device_id: simulatorDeviceId, timestamp_ms: now };
  assert.equal(device.telemetryInterval(), 30_000);
  device.sync(topic("eem12-01", "sync"), sync);
  assert.equal(device.telemetryInterval(), 30_000);
  device.sync(topic(simulatorDeviceId, "sync"), sync);
  assert.equal(device.telemetryInterval(), 1_000);
  now += 35_000;
  assert.equal(device.telemetryInterval(), 30_000);
});
