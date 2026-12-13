import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runtime, when } from "./apps-script-runtime.mjs";
import { deviceId, fakeDeviceToken } from "./fixtures.mjs";

const contract = JSON.parse(readFileSync(new URL("../https-command-contract-v1.json", import.meta.url), "utf8"));
const identity = { device_id: deviceId, command_protocol_version: 1 };
const link = { boot_id: "boot-a", connection_id: "link-a" };

function scenario() {
  let now = when;
  const app = runtime({ clock: () => now });
  const token = app.login().session_token;
  let seq = 0;
  let nonce = 0;
  const state = { ...contract.state };
  const advance = (ms) => { now += ms; };
  const enable = () => app.props.set("COMMAND_CONTROL_ENABLED", "true");
  const send = (action, fields) => app.post({ ...identity, action, ...fields });
  const poll = (fields = {}) => send("device-command-poll", {
    ...link, device_token: fakeDeviceToken(), timestamp_ms: now, poll_seq: seq++, state, ...fields,
  });
  const status = (id, session_token = token) => send("command-status", { session_token, command_id: id }).command;
  const request = (field = "system_enabled", value = true) => ({
    ...link, session_token: token, command_id: `${now}-${String(++nonce).padStart(32, "0")}`,
    field, value, expected: state[field],
  });
  const submit = (fields = request()) => send("command-submit", fields);
  const ack = (cmd, fields = {}) => send("device-command-ack", {
    ...link, device_token: fakeDeviceToken(), command_id: cmd.command_id,
    timestamp_ms: now, executed_at_ms: now, status: "applied", state, ...fields,
  });
  return { app, state, enable, advance, request, submit, poll, status, ack, send, token };
}

test("command API authenticates both principals and requires server opt-in and a fresh control loop", () => {
  const { enable, poll, submit, request, send } = scenario();
  assert.equal(poll().error, "CONTROL_DISABLED");
  assert.equal(submit().error, "CONTROL_DISABLED");
  enable();
  assert.equal(submit().error, "DEVICE_OFFLINE");
  assert.equal(poll({ device_token: "wrong" }).error, "AUTH_INVALID");
  assert.equal(poll({ command_protocol_version: 2 }).error, "BAD_COMMAND");
  assert.equal(poll({ device_id: "other" }).error, "BAD_COMMAND");
  assert.equal(poll().ok, true);
  assert.equal(submit({ ...request(), session_token: fakeDeviceToken() }).error, "SESSION_INVALID");
  assert.equal(submit({ ...request(), command_id: "bad" }).error, "BAD_COMMAND_ID");
  assert.equal(submit({ ...request(), field: "motor_running" }).error, "BAD_COMMAND");
  assert.equal(submit({ ...request(), value: "true" }).error, "BAD_COMMAND");
  assert.equal(submit(request("freq_select", 45)).error, "BAD_COMMAND");
  assert.equal(submit(request("do_min", 8)).error, "BAD_COMMAND");
  assert.equal(submit(request("do_max", 8.11)).error, "BAD_COMMAND");
  assert.equal(submit({ ...request(), expected: true }).error, "STATE_CHANGED");
  assert.equal(send("device-command-ack", { session_token: request().session_token }).error, "AUTH_INVALID");
  assert.equal(submit().command.status, "queued");
});

test("all six settings dispatch once and confirm only on matched authoritative ACK", () => {
  const { app, state, enable, poll, advance, request, submit, ack, status } = scenario();
  enable();
  assert.equal(poll().command, null);
  const changed = { system_enabled: true, mode_auto: false, vfd_manual: true, freq_select: 60, do_min: 4.1, do_max: 8.1 };
  const fields = Object.keys(changed);
  const pairs = [...Object.entries(changed), ...fields.map((field) => [field, contract.state[field]])];
  for (const [field, value] of pairs) {
    const entry = request(field, value);
    assert.ok(Object.hasOwn(contract.fields, field));
    assert.equal(submit(entry).command.status, "queued");
    assert.equal(submit(entry).command.status, "queued");
    assert.equal(submit(request(field, value)).error, "COMMAND_BUSY");
    const command = poll().command;
    assert.equal(command.command_id, entry.command_id);
    assert.equal(command.expected, state[field]);
    assert.equal(status(entry.command_id).status, "dispatched");
    assert.equal(poll().command, null);
    assert.equal(ack(command).error, "BAD_ACK");
    state[field] = value;
    assert.equal(ack(command).status, "applied");
    assert.equal(ack(command).status, "applied");
    assert.equal(ack(command, { status: "rejected" }).error, "COMMAND_CONFLICT");
    assert.equal(status(entry.command_id).status, "applied");
    assert.equal(submit({ ...entry, connection_id: "other" }).error, "COMMAND_CONFLICT");
    advance(100);
  }
  const anotherUser = app.login().session_token;
  const ledger = JSON.parse(app.props.get("EEEM12_COMMANDS_V1"));
  assert.equal(status(ledger.items[0].command_id, anotherUser), null);
  assert.equal(app.metrics.sheetOpens, 0);
});

test("command ledger bounds daily acceptance and rejects replayed IDs after the retention window", () => {
  const { enable, advance, poll, request, state, submit, ack } = scenario();
  enable();
  poll();
  let first;
  for (let i = 0; i < 60; i++) {
    const entry = request("system_enabled", !state.system_enabled);
    first ??= entry;
    assert.equal(submit(entry).command.status, "queued");
    const command = poll().command;
    state.system_enabled = command.value;
    assert.equal(ack(command).status, "applied");
    advance(30000);
    poll();
  }
  assert.equal(submit(first).error, "BAD_COMMAND_ID");
  assert.equal(submit(request("system_enabled", !state.system_enabled)).error, "COMMAND_LIMIT");
});

test("Offline, reboot, reconnection and revoked sessions discard queued commands", () => {
  const cases = [
    { wait: contract.timing_ms.presence + 1, fields: {} },
    { wait: 1, fields: { boot_id: "boot-b" } },
    { wait: 1, fields: { connection_id: "link-b" } },
    { wait: 1, fields: {}, logout: true },
  ];
  for (const { wait, fields, logout } of cases) {
    const { app, enable, advance, poll, request, submit, status, token } = scenario();
    enable();
    poll();
    advance(10000);
    const entry = request();
    assert.equal(submit(entry).command.status, "queued");
    if (logout) app.post({ action: "logout", session_token: token });
    // Online gap is measured from the last accepted poll, including the initial 10 seconds.
    advance(wait > 10000 ? wait - 10000 : wait);
    const reconnect = poll(fields);
    assert.equal(reconnect.command, null);
    if (!logout) assert.equal(status(entry.command_id).status, "cancelled");
    else assert.equal(JSON.parse(app.props.get("EEEM12_COMMANDS_V1")).items[0].reason, "SESSION_REVOKED");
  }
});

test("expiration, rejected ACK, late ACK and stale state are never reported as applied", () => {
  const { state, enable, advance, poll, request, submit, ack, status } = scenario();
  enable();
  poll();
  const expired = request();
  submit(expired);
  advance(contract.timing_ms.queue);
  assert.equal(poll().command, null);
  assert.equal(status(expired.command_id).status, "expired");
  const stale = request();
  submit(stale);
  state.system_enabled = true;
  assert.equal(poll().command, null);
  assert.equal(status(stale.command_id).reason, "STATE_CHANGED");
  const denied = request("system_enabled", false);
  submit(denied);
  const denyCommand = poll().command;
  assert.equal(ack(denyCommand, { status: "rejected" }).status, "rejected");
  const late = request("system_enabled", false);
  submit(late);
  const lateCommand = poll().command;
  const duplicatePoll = poll({ poll_seq: 0 });
  assert.equal(duplicatePoll.error, "BAD_CONTROL_LINK");
  assert.equal(ack(lateCommand, { boot_id: "boot-b" }).error, "COMMAND_NOT_FOUND");
  advance(contract.timing_ms.execution_max);
  state.system_enabled = false;
  assert.equal(ack(lateCommand).error, "COMMAND_EXPIRED");
  advance(contract.timing_ms.queue + contract.timing_ms.ack_grace_after_expiry);
  assert.equal(status(late.command_id).status, "timed_out");
  assert.equal(ack(lateCommand).error, "COMMAND_EXPIRED");
});

test("24 hours of 20-second idle device polls uses exactly 12,960 Properties reads and zero writes", () => {
  const { app, enable, advance, poll } = scenario();
  enable();
  const before = { ...app.metrics };
  for (let i = 0; i < 4320; i++) {
    assert.equal(poll().command, null);
    advance(contract.timing_ms.poll);
  }
  assert.equal(app.metrics.reads - before.reads, 12960);
  assert.equal(app.metrics.writes - before.writes, 0);
  assert.equal(app.metrics.sheetOpens - before.sheetOpens, 0);
});

test("dispatch and timeout write the ledger once each while unchanged polls leave it untouched", () => {
  const { app, enable, advance, poll, request, submit, status } = scenario();
  enable();
  poll();
  const entry = request();
  assert.equal(submit(entry).command.status, "queued");
  const before = app.metrics.writes;
  assert.equal(poll().command.command_id, entry.command_id);
  assert.equal(app.metrics.writes, before + 1);
  assert.equal(poll().command, null);
  assert.equal(app.metrics.writes, before + 1);
  advance(contract.timing_ms.queue + contract.timing_ms.ack_grace_after_expiry);
  assert.equal(poll().command, null);
  assert.equal(status(entry.command_id).status, "timed_out");
  assert.equal(app.metrics.writes, before + 2);
  assert.equal(poll().command, null);
  assert.equal(app.metrics.writes, before + 2);
});
