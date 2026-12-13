import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtime, when } from "./apps-script-runtime.mjs";
import { fakeDeviceToken, telemetry } from "./fixtures.mjs";

const [compiler = "g++", include] = process.argv.slice(2);
if (!include) throw new Error("Usage: node tests/command-sil.mjs G++ ARDUINOJSON_SRC");
const root = fileURLToPath(new URL("../", import.meta.url));
const build = mkdtempSync(join(tmpdir(), "eeem12-sil-"));
const exe = join(build, process.platform === "win32" ? "command-sil.exe" : "command-sil");
const run = (file, args, input) => {
  const output = spawnSync(file, args, { cwd: root, input, encoding: "utf8", timeout: 60000,
    env: { ...process.env, PATH: `${dirname(compiler)}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` } });
  if (output.error || output.status) throw new Error(output.error?.message ?? output.stderr ?? "Native SIL failed");
  return output.stdout;
};
run(compiler, ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-I", include, "-I", "firmware/tests", "-I", "firmware",
  "firmware/Eeem12ControllerBridge.cpp", "firmware/Eeem12CommandWire.cpp", "firmware/tests/command-sil.cpp", "-o", exe]);
const contract = JSON.parse(readFileSync(join(root, "https-command-contract-v1.json"), "utf8"));
const common = ["action", "command_protocol_version", "device_id"];
let now = when, seq = 0, counter = 0;
const boot = "boot-sil", link = "link-sil";
const base = { boot, link, token: fakeDeviceToken() };
const state = { ...contract.state };
const app = runtime({ clock: () => now });
app.context.setupEEEM12();
app.props.set("COMMAND_CONTROL_ENABLED", "true");
const session = app.login().session_token;
const identity = { device_id: contract.device_id, command_protocol_version: contract.command_protocol_version };
const wire = (extra) => JSON.parse(run(exe, [], JSON.stringify({ ...base, now, state, ...extra })));
const keys = (body) => assert.deepEqual(Object.keys(body).sort(), [...common, ...contract.request_fields[body.action]].sort());
const responseKeys = (body, name) => assert.deepEqual(Object.keys(body).sort(), [...contract.response_fields[name]].sort());
const poll = () => {
  const body = wire({ op: "poll", seq: seq++ });
  keys(body);
  assert.deepEqual(body.state, state);
  const reply = app.post(body);
  assert.equal(reply.ok, true);
  responseKeys(reply, body.action);
  assert.equal(reply.poll_seq, body.poll_seq);
  return reply;
};
const issue = (field, value) => {
  const id = `${now}-${String(++counter).padStart(32, "0")}`;
  const body = { ...identity, action: "command-submit", session_token: session, command_id: id,
    boot_id: boot, connection_id: link, field, value, expected: state[field] };
  keys(body);
  assert.equal(app.post(body).command?.status, "queued");
  const reply = poll();
  assert.equal(reply.command.command_id, id);
  responseKeys(reply.command, "delivery");
  assert.equal(poll().command, null);
  return reply.command;
};
assert.equal(poll().command, null);
const settings = { system_enabled: true, mode_auto: false, vfd_manual: true, freq_select: 60, do_min: 5, do_max: 9 };
for (const field of Object.keys(contract.fields)) {
  const delivery = issue(field, settings[field]);
  const result = wire({ delivery, permit: true });
  keys(result.ack);
  assert.equal(result.calls, 1);
  assert.equal(result.ack.status, "applied");
  assert.deepEqual(result.ack.state, { ...state, [field]: settings[field] });
  assert.deepEqual(result.mirror, result.ack.state);
  const receipt = app.post(result.ack);
  responseKeys(receipt, result.ack.action);
  assert.equal(receipt.status, "applied");
  assert.equal(app.post(result.ack).status, "applied");
  Object.assign(state, result.ack.state);
  assert.equal(app.sensor(`snapshot-${counter}`, telemetry(now, { ...state, boot_id: boot, seq: counter })).ok, true);
  const latest = app.post({ action: "latest", session_token: session });
  assert.deepEqual(JSON.parse(JSON.stringify(latest.control.state)), state);
  assert.equal(latest.reading[field], settings[field]);
  now += 30000;
  poll();
}
const delivery = issue("system_enabled", false);
for (const bad of [{ last: delivery.command_id }, { link: "other-network" }, { boot: "other-boot" },
  { now: delivery.execute_before_ms }, { delivery: { ...delivery, command_id: "x".repeat(46) } },
  { delivery: { ...delivery, expected: 1 } }, { delivery: { ...delivery, ack_deadline_ms: "invalid" } }]) {
  assert.equal(wire({ delivery, permit: true, ...bad }).decoded, false);
}
const revoked = wire({ delivery, permit: false });
assert.equal(revoked.calls, 0);
assert.equal(revoked.ack.status, "rejected");
assert.equal(app.post(revoked.ack).status, "rejected");
assert.equal(wire({ delivery, permit: true, delay_ms: 8000 }).calls, 0);
assert.equal(wire({ delivery, permit: true, state: { ...state, system_enabled: false } }).calls, 0);
assert.equal(wire({ delivery, permit: true, abandon: true }).calls, 0);
console.log("PASS Native command codec, controller mailbox and Blynk mirror ↔ Apps Script VM, six settings, duplicate ACK, expiry, stale state, link mismatch, interlock denial and abandoned command");
