import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { createGoogleTestClock, GoogleTestRequestError, request, verifyGoogleTest } from "./google-test-target.mjs";
import { buildNativeCommandSil } from "./native-command-sil.mjs";
import { fakeDeviceToken, fakeWebsitePassword, telemetry } from "./fixtures.mjs";
import { CommandCheckError, loginTestOperator, requireCommandCheck as require } from "./google-command-access.mjs";

const contract = JSON.parse(readFileSync(new URL("../https-command-contract-v1.json", import.meta.url), "utf8"));
const settings = { system_enabled: true, mode_auto: false, vfd_manual: true, freq_select: 60, do_min: 5, do_max: 9 };
const identity = { command_protocol_version: contract.command_protocol_version, device_id: contract.device_id };
const same = (actual, expected) => Object.entries(expected).every(([key, value]) => actual?.[key] === value);
const keys = (actual, expected) => Object.keys(actual ?? {}).sort().join() === [...expected].sort().join();

async function suite({ config, post, wire, now, sleep, report }) {
  const runId = "verify-command-" + randomBytes(8).toString("hex");
  const state = { ...contract.state };
  const points = [];
  let link = runId, seq = 0, session;
  const recordPoll = (changes = {}) => wire({ op: "poll", token: config.device_token, boot: runId,
    link, seq: seq++, state, now: now(), ...changes });
  const poll = async () => {
    const body = recordPoll();
    const reply = await post(body);
    require(reply.ok && reply.poll_seq === body.poll_seq &&
      keys(reply, contract.response_fields[body.action]), "Firmware poll response rejected", reply);
    return reply;
  };
  const commandStatus = (id) => post({ ...identity, action: "command-status", session_token: session, command_id: id });
  const submit = async (field, value) => {
    const heartbeat = await poll();
    require(heartbeat.command === null, "existing queued command in isolated TEST");
    const id = `${heartbeat.server_time_ms}-${randomBytes(16).toString("hex")}`;
    const body = { ...identity, action: "command-submit", session_token: session, command_id: id,
      boot_id: runId, connection_id: link, field, value, expected: state[field] };
    const queued = await post(body);
    require(queued.ok && same(queued.command, { command_id: id, status: "queued" }), "Command was not queued", queued);
    return body;
  };
  const deliver = async (body) => {
    const { command } = await poll();
    require(keys(command, contract.response_fields.delivery) && same(command, {
      command_id: body.command_id, field: body.field, value: body.value, expected: body.expected,
      boot_id: runId, connection_id: link,
    }), "command delivery contract");
    return command;
  };
  const firmware = (delivery, permit) => wire({ delivery, permit, token: config.device_token, boot: runId,
    link, state, now: now() });

  try {
    await report("Command routes reject unauthorized requests", async () => {
      const denied = await post(recordPoll({ token: "unauthorized" }));
      require(denied.error === "AUTH_INVALID", "Invalid device credential was not rejected", denied);
      const noSession = await post({ ...identity, action: "command-submit" });
      require(noSession.error === "SESSION_INVALID", "Missing operator session was not rejected", noSession);
    });
    await report("TEST Website Password and session", async () => {
      session = await loginTestOperator(post, config.password);
    });
    await report("TEST Device Token and initial Firmware SIL heartbeat", async () => {
      const channel = await post(recordPoll());
      require(channel.ok && channel.command === null, "Isolated TEST control link unavailable", channel);
    });
    for (const [field, value] of Object.entries(settings)) {
      await report(field, async () => {
        const submitted = await submit(field, value);
        const delivery = await deliver(submitted);
        const result = firmware(delivery, true);
        require(result.decoded && result.calls === 1 && result.ack?.status === "applied" &&
          same(result.ack.state, { ...state, [field]: value }) && same(result.mirror, result.ack.state), "firmware ACK or mirror mismatched");
        const ack = await post(result.ack);
        require(ack.ok && same(ack, { status: "applied", command_id: submitted.command_id }), "Cloud ACK rejected", ack);
        Object.assign(state, result.ack.state);
        const timestamp_ms = now();
        const do_mg_l = 5 + points.length / 4;
        const reading = telemetry(timestamp_ms, { ...state, boot_id: runId, seq: points.length + 1, do_mg_l });
        const saved = await post({ action: "device-telemetry", device_token: config.device_token,
          record_id: `${runId}-${reading.seq}`, data: reading });
        require(saved.ok && saved.record_id === `${runId}-${reading.seq}`, "TEST Sheets write rejected", saved);
        const latest = await post({ action: "latest", session_token: session });
        const status = await commandStatus(submitted.command_id);
        require(latest.ok && same(latest.reading, reading) && status.command?.status === "applied", "Website readback did not match ACK");
        points.push({ time: timestamp_ms, value: do_mg_l });
        if (field === "system_enabled") {
          require((await post(result.ack)).status === "applied", "identical ACK retry not idempotent");
          require((await post({ ...result.ack, status: "rejected" })).error === "COMMAND_CONFLICT", "conflicting ACK was accepted");
          require((await post(submitted)).command?.status === "applied", "identical submit retried execution");
          require((await poll()).command === null, "duplicate command redelivered");
        }
      });
    }

    await report("TEST Sheets history readback of all six snapshots", async () => {
      let found = false;
      for (let attempt = 0; attempt < 2 && !found; attempt++) {
        if (attempt) await sleep(46000);
        const history = await post({ action: "history", session_token: session, seconds: 600 });
        found = history.ok && points.every((point) => history.points?.filter((entry) => same(entry, point)).length === 1);
      }
      require(found, "six distinct TEST snapshots not found in Sheet-backed history");
    });

    await report("Rejected firmware command", async () => {
      const submitted = await submit("system_enabled", false);
      const result = firmware(await deliver(submitted), false);
      require(result.calls === 0 && result.ack?.status === "rejected" && same(result.ack.state, state), "SIL interlock did not deny command");
      require((await post(result.ack)).status === "rejected" &&
        (await commandStatus(submitted.command_id)).command?.status === "rejected", "rejected command not exposed to operator");
    });

    await report("Expired command and changed connection", async () => {
      const expired = await submit("system_enabled", false);
      await sleep(contract.timing_ms.queue + 1000);
      require((await poll()).command === null && (await commandStatus(expired.command_id)).command?.status === "expired",
        "expired command was not discarded");
      const disconnected = await submit("system_enabled", false);
      link = `${runId}-reconnected`;
      seq = 0;
      require((await poll()).command === null && (await commandStatus(disconnected.command_id)).command?.status === "cancelled",
        "command from previous connection was not discarded");
    });
  } finally {
    if (session) await post({ action: "logout", session_token: session }).catch(() => {});
  }
}

const [compiler, include, mode] = process.argv.slice(2);
const model = mode === "--vm";
const target = model ? "VM ONLY" : "GOOGLE TEST";
function report(name, status, detail) { console.log(JSON.stringify({ target, name, status, ...(detail ? { detail } : {}) })); }
let native;
let active = "TEST attestation";
try {
  let post, config, now = Date.now, sleep = wait;
  if (model) {
    const { runtime, when } = await import("./apps-script-runtime.mjs");
    let clock = when;
    const app = runtime({ clock: () => clock });
    app.context.setupEEEM12();
    app.props.set("COMMAND_CONTROL_ENABLED", "true");
    config = { password: fakeWebsitePassword(), device_token: fakeDeviceToken() };
    now = () => clock;
    sleep = async (ms) => { clock += ms; };
    post = async (body) => { clock += 1; return app.post(body); };
  } else {
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      if (line.trim()) config = JSON.parse(line.replace(/^\uFEFF/, ""));
      break;
    }
    if (!config) throw new Error("Missing TEST inputs");
    let sample;
    const sampleRead = async (url) => {
      const sentAt = performance.now();
      const metadata = {};
      const reply = await request(url, undefined, metadata);
      sample = { sentAt, receivedAt: performance.now(), receivedWallTime: Date.now(), serverDate: metadata.now };
      return reply;
    };
    const endpoint = await verifyGoogleTest(config, sampleRead);
    report(active, "PASS");
    active = "Google TEST UTC calibration";
    let clock;
    try { clock = createGoogleTestClock(sample); }
    catch {
      await sampleRead(endpoint);
      clock = createGoogleTestClock(sample);
    }
    now = clock.now;
    report(active, "PASS", `Google minus host ${clock.offsetMs} ms; uncertainty ${clock.uncertaintyMs} ms`);
    post = (body) => request(endpoint, body);
  }
  active = "Native firmware SIL build";
  native = buildNativeCommandSil(compiler, include);
  report(active, "PASS");
  await suite({ config, post, wire: native.exchange, now, sleep, report: async (name, check) => {
    active = name;
    await check();
    report(name, "PASS");
  } });
} catch (error) {
  const missingInput = error.message === "Missing TEST inputs";
  const unavailable = error instanceof CommandCheckError && ["BAD_ACTION", "CONTROL_DISABLED", "UNCONFIGURED"].includes(error.code);
  report(active, missingInput || unavailable || active === "TEST attestation" ? "NOT TESTED" : "FAIL",
    error instanceof CommandCheckError || error instanceof GoogleTestRequestError || missingInput ? error.message : "Check did not complete");
  process.exitCode = 1;
} finally {
  native?.close();
}
