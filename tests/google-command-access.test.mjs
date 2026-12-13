import assert from "node:assert/strict";
import test from "node:test";
import { checkTestDeviceToken, loginTestOperator } from "./google-command-access.mjs";
import { fakeDeviceToken, fakeWebsitePassword } from "./fixtures.mjs";

test("Google TEST diagnostics identify the rejected credential without logging secret material", async () => {
  const credentialsRejected = async () => ({ ok: false, error: "AUTH_INVALID" });
  await assert.rejects(loginTestOperator(credentialsRejected, fakeWebsitePassword()), {
    message: "TEST Website Password login rejected (AUTH_INVALID)", code: "AUTH_INVALID",
  });
  await assert.rejects(checkTestDeviceToken(credentialsRejected, {}, fakeDeviceToken()), {
    message: "TEST Device Token or command configuration rejected (AUTH_INVALID)", code: "AUTH_INVALID",
  });
  await assert.rejects(loginTestOperator(async () => ({ ok: false, error: fakeDeviceToken() }), fakeWebsitePassword()), {
    message: "TEST Website Password login rejected", code: null,
  });
});

test("Google TEST device credential check does not create a heartbeat or dispatch a command", async () => {
  const identity = { device_id: "eem12-01", command_protocol_version: 1 };
  await checkTestDeviceToken(async (body) => {
    assert.deepEqual(body, { ...identity, action: "device-command-ack", device_token: fakeDeviceToken() });
    return { ok: false, error: "BAD_ACK" };
  }, identity, fakeDeviceToken());
  await assert.rejects(checkTestDeviceToken(async () => ({ error: "CONTROL_DISABLED" }), identity, fakeDeviceToken()), {
    message: "TEST Device Token or command configuration rejected (CONTROL_DISABLED)", code: "CONTROL_DISABLED",
  });
});
