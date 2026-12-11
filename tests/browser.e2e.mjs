import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { generate, parser } from "mqtt-packet";
import { preview } from "vite";
import { deviceId, fakeCode, fakeMqttPassword, fakeWebsitePassword, identity, telemetry } from "./fixtures.mjs";

const config = JSON.parse(readFileSync("public/config.json", "utf8"));
const base = "/Oxygen-in-Water-EEEM12/";
const prefix = "oxycloud/v1/" + deviceId + "/";
const signingKeyHex = createHash("sha256").update(fakeCode(), "utf8").digest("hex");
let browser;
let server;
let url;

before(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
  url = "http://127.0.0.1:" + server.httpServer.address().port + base;
  browser = await chromium.launch({ executablePath: process.env.EEEM12_BROWSER_EXE });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function mocked(page, options = {}) {
  const connections = [];
  const requests = [];
  const token = "e".repeat(96);
  const operatorUsername = config.operatorUsername || "test-operator";
  const commandAuthorized = options.commandAuthorized ?? options.remoteControlEnabled ?? true;
  let sessionActive = false;
  await page.route("**/config.json", (route) => route.fulfill({ json: {
    ...config, operatorUsername,
    syncEnabled: options.syncEnabled ?? true, remoteControlEnabled: options.remoteControlEnabled ?? true,
  } }));
  await page.route(config.appsScriptUrl, async (route) => {
    const request = route.request();
    assert.equal(request.method(), "POST");
    assert.match(request.headers()["content-type"], /^text\/plain/i);
    const body = JSON.parse(request.postData());
    requests.push(body.action);
    let response = { ok: true };
    const now = await page.evaluate(() => Date.now());
    if (body.action === "login") {
      assert.deepEqual(Object.keys(body).sort(), ["action", "password"]);
      sessionActive = body.password === fakeWebsitePassword();
      response = sessionActive ?
        {
          ok: true, session_token: token, expires_at_ms: now + 120_000, command_authorized: commandAuthorized,
          mqtt_password: options.rejectMqtt ? "wrong" : fakeMqttPassword(),
        } :
        { ok: false, error: "AUTH_INVALID" };
    } else if (!sessionActive || body.session_token !== token) response = { ok: false, error: "SESSION_INVALID" };
    else if (body.action === "logout") sessionActive = false;
    else if (body.action === "history") response = { ok: true, end_ms: now, points: [{ time: now - 1000, value: 6.8 }] };
    else if (body.action === "alarms") response = { ok: true, alarms: [] };
    else if (body.action === "session") response = { ok: true, command_authorized: commandAuthorized };
    else if (body.action === "command-key") response = commandAuthorized && !options.rejectCommandKey ?
      { ok: true, command_signing_key_hex: signingKeyHex } : { ok: false, error: "COMMAND_FORBIDDEN" };
    await route.fulfill({ json: response, headers: { "access-control-allow-origin": "*" } });
  });
  await page.routeWebSocket(config.mqttWssUrl, (ws) => {
    const decoder = parser();
    const connection = { ws, packets: [], commands: [], ready: false };
    connections.push(connection);
    decoder.on("packet", (packet) => {
      connection.packets.push(packet.cmd);
      if (packet.cmd === "connect") {
        assert.equal(packet.clean, true);
        assert.equal(packet.username, operatorUsername);
        assert.notEqual(packet.password?.toString(), fakeWebsitePassword());
        connection.mqttAuthenticated = packet.password?.toString() === fakeMqttPassword();
        ws.send(generate({ cmd: "connack", returnCode: connection.mqttAuthenticated ? 0 : 4, sessionPresent: false }));
      }
      if (packet.cmd === "subscribe") {
        assert.deepEqual(packet.subscriptions.map((sub) => sub.topic), [
          "telemetry", "state", "availability", "ack", "alarm",
        ].map((name) => prefix + name));
        ws.send(generate({
          cmd: "suback", messageId: packet.messageId,
          granted: packet.subscriptions.map(() => options.denySubscribe ? 128 : 1),
        }));
        connection.ready = true;
      }
      if (packet.cmd === "publish" && packet.topic === prefix + "command") {
        assert.equal(packet.qos, 1);
        assert.equal(packet.retain, false);
        const envelope = JSON.parse(packet.payload.toString());
        const key = Buffer.from(signingKeyHex, "hex");
        const signature = createHmac("sha256", key).update("oxycloud-command-v1." + envelope.body_b64).digest("hex");
        assert.equal(envelope.sig, signature);
        connection.commands.push(JSON.parse(Buffer.from(envelope.body_b64, "base64url")));
        ws.send(generate({ cmd: "puback", messageId: packet.messageId }));
      }
      if (packet.cmd === "publish" && packet.topic === prefix + "sync") {
        connection.sync = (connection.sync ?? 0) + 1;
        assert.equal(packet.qos, 0);
        assert.equal(packet.retain, false);
      }
      if (packet.cmd === "pingreq") ws.send(generate({ cmd: "pingresp" }));
    });
    ws.onMessage((bytes) => decoder.parse(Buffer.from(bytes)));
    ws.onClose(() => { connection.closed = true; });
  });
  return { connections, requests, isSessionActive: () => sessionActive };
}

async function submitLogin(page, password = fakeWebsitePassword()) {
  await page.goto(url);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Login" }).click();
}
async function publish(connection, name, message, retain = false) {
  connection.ws.send(generate({ cmd: "publish", topic: prefix + name,
    payload: Buffer.from(JSON.stringify(message)), qos: 0, retain }));
}
async function live(page, connection, changes = {}, boot = "boot-a", online = true) {
  const now = await page.evaluate(() => Date.now());
  if (online) await publish(connection, "availability", { ...identity(now - 1, boot), online: true }, true);
  await publish(connection, "telemetry", telemetry(now, { boot_id: boot, ...changes }));
}
async function receives(items, length) {
  await expect.poll(() => items.length).toBe(length);
}

test("production Pages shell loads local subpath assets at desktop and mobile widths", { timeout: 25_000 }, async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    for (const operatorUsername of [config.operatorUsername, config.operatorUsername ? "" : "BLE_Client"]) {
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      try {
        if (operatorUsername !== config.operatorUsername) {
          await page.route("**/config.json", (route) => route.fulfill({ json: { ...config, operatorUsername } }));
        }
        await page.goto(url);
        await expect(page.getByRole("heading", { name: "Oxygen in Water" })).toBeVisible();
        const login = page.getByRole("button", { name: "Login" });
        const setupPending = page.getByText("Operator setup is pending", { exact: false });
        if (operatorUsername) {
          await expect(login).toBeEnabled();
          await expect(setupPending).toBeHidden();
        } else {
          await expect(setupPending).toBeVisible();
          await expect(login).toBeDisabled();
        }
        await expect(page.locator("#access-login input")).toHaveCount(1);
        const password = page.getByLabel("Password", { exact: true });
        await expect(password).toHaveAttribute("type", "password");
        await expect(password).toHaveAttribute("minlength", "8");
        await expect(password).toHaveJSProperty("required", true);
        await expect(page.locator("#dashboard")).toBeHidden();
        assert.equal(await page.locator(".login").evaluate((el) => getComputedStyle(el).maxWidth), "380px");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.goto(url + "404.html");
        assert.equal(await page.getByRole("link").getAttribute("href"), base);
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
  }
});

test("browser rejects short and incorrect passwords and revokes failed MQTT logins", { timeout: 30_000 }, async () => {
  for (const [options, password, error] of [
    [{}, "x".repeat(7), null],
    [{}, "x".repeat(8), "Password rejected"],
    [{ rejectMqtt: true }, fakeWebsitePassword(), "HiveMQ rejected the operator credentials"],
    [{ denySubscribe: true }, fakeWebsitePassword(), "HiveMQ rejected one or more device subscriptions"],
  ]) {
    const page = await browser.newPage();
    try {
      const fixture = await mocked(page, options);
      await submitLogin(page, password);
      if (error === null) {
        const input = page.getByLabel("Password", { exact: true });
        assert.equal(await input.evaluate((el) => el.validity.patternMismatch), true);
        assert.deepEqual(fixture.requests, []);
        assert.equal(fixture.connections.length, 0);
        continue;
      }
      await expect(page.getByRole("alert")).toContainText(error);
      await expect(page.locator("#dashboard")).toBeHidden();
      await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
      if (password === fakeWebsitePassword()) {
        await expect.poll(() => fixture.requests).toEqual(["login", "logout"]);
        await expect.poll(fixture.isSessionActive).toBe(false);
        await expect.poll(() => fixture.connections[0].closed).toBe(true);
      } else {
        assert.deepEqual(fixture.requests, ["login"]);
        assert.equal(fixture.connections.length, 0);
      }
    } finally { await page.close(); }
  }
});

test("website password authenticates once and MQTT uses the server credential until logout", { timeout: 25_000 }, async () => {
  const page = await browser.newPage();
  await page.clock.install();
  try {
    const { connections, requests, isSessionActive } = await mocked(page, { syncEnabled: false, remoteControlEnabled: false });
    await submitLogin(page);
    await expect(page.locator("#dashboard")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    assert.ok(connections[0].mqttAuthenticated);
    assert.ok(isSessionActive());

    connections[0].ws.close();
    await expect(page.locator("#status")).toContainText("Offline");
    await page.clock.fastForward(2000);
    await expect.poll(() => connections[1]?.ready).toBe(true);
    assert.ok(connections[1].mqttAuthenticated);
    assert.equal(requests.filter((action) => action === "login").length, 1);
    assert.equal(requests.includes("command-key"), false);

    connections[1].ws.close();
    await expect(page.locator("#status")).toContainText("Offline");
    await page.getByRole("button", { name: "Logout" }).click();
    await expect(page.getByRole("button", { name: "Login" })).toBeEnabled();
    await expect.poll(isSessionActive).toBe(false);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    await page.clock.fastForward(15_000);
    assert.equal(connections.length, 2);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, location.search]), [0, 0, ""]);
  } finally { await page.close(); }
});

test("the browser requests signing keys only when both client configuration and the session allow it", { timeout: 30_000 }, async () => {
  for (const [options, expectedKeyRequests] of [
    [{ syncEnabled: false, remoteControlEnabled: false, commandAuthorized: true }, 0],
    [{ commandAuthorized: false }, 0],
    [{ rejectCommandKey: true }, 1],
  ]) {
    const page = await browser.newPage();
    try {
      const { connections, requests } = await mocked(page, options);
      await submitLogin(page);
      await expect(page.locator("#dashboard")).toBeVisible();
      await live(page, connections[0]);
      await expect(page.locator("#status")).toContainText("Live");
      await expect(page.locator("#system")).toBeDisabled();
      await expect(page.locator("#manual")).toBeDisabled();
      assert.equal(requests.filter((action) => action === "command-key").length, expectedKeyRequests);
      assert.equal(connections[0].commands.length, 0);
    } finally { await page.close(); }
  }
});

test("mobile dashboard displays genuine packets and chart, masks remote writes in read-only mode", { timeout: 25_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  try {
    const { connections } = await mocked(page, { syncEnabled: false, remoteControlEnabled: false });
    await submitLogin(page);
    await expect(page.locator("#dashboard")).toBeVisible();
    await live(page, connections[0], { motor_running: true });
    await expect(page.locator("#do")).toHaveValue("7.5");
    await expect(page.locator("#pump")).toHaveAttribute("data-on", "true");
    await expect(page.locator("#system")).toBeDisabled();
    await expect(page.locator("#hz")).toBeDisabled();
    await page.getByRole("button", { name: "30D" }).click();
    await expect(page.locator("#series")).toHaveAttribute("d", /^M/);
    const now = await page.evaluate(() => Date.now());
    await publish(connections[0], "alarm", {
      ...identity(now), alarm_code: "LOW_DO", message: "Low dissolved oxygen", active: true,
    });
    await expect(page.locator("#active-alarms")).toHaveText("(1 active)");
    await page.locator("#alarms summary").click();
    await expect(page.locator("#alarm-list")).toContainText("Low dissolved oxygen");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(connections[0].sync, undefined);
    assert.equal(connections[0].commands.length, 0);
  } finally { await page.close(); }
});

test("desktop dashboard checks VFD, rejects mismatched ACK, prioritizes STOP, times out and reconnects cleanly", { timeout: 45_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.clock.install();
  const errors = [];
  const leaked = [];
  await page.addInitScript(() => {
    localStorage.setItem("debug", "*");
  });
  page.on("console", (message) => {
    if ([fakeWebsitePassword(), fakeMqttPassword().trim(), signingKeyHex].some((secret) => message.text().includes(secret))) {
      leaked.push(message.type());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const { connections, requests } = await mocked(page);
    await submitLogin(page);
    await expect(page.locator("#dashboard")).toBeVisible();
    assert.equal(requests.filter((action) => action === "command-key").length, 1);
    const conn = connections[0];
    await expect.poll(() => conn.sync).toBe(1);
    await live(page, conn);
    await expect(page.locator("#status")).toContainText("Live");
    await expect(page.locator("#hz")).toBeDisabled();
    await page.locator("#manual").click();
    await receives(conn.commands, 1);
    await expect(page.locator("#command-status")).toContainText("Pending");
    const ackTime = await page.evaluate(() => Date.now());
    const ack = { ...identity(ackTime), command_id: conn.commands[0].command_id, status: "APPLIED", reason: "",
      state: telemetry(ackTime, { seq: 2, vfd_manual: true }) };
    await publish(conn, "ack", { ...ack, command_id: crypto.randomUUID() });
    await expect(page.locator("#manual")).toHaveText("OFF");
    await publish(conn, "ack", ack);
    await expect(page.locator("#command-status")).toContainText("APPLIED");
    await expect(page.locator("#hz")).toBeEnabled();
    await page.locator("#system").click();
    await receives(conn.commands, 2);
    assert.equal(conn.commands[1].type, "START");
    await expect(page.locator("#pump")).toHaveAttribute("data-on", "false");
    await page.locator("#system").click();
    await receives(conn.commands, 3);
    assert.equal(conn.commands[2].type, "STOP");
    await page.clock.fastForward(11_000);
    await expect(page.locator("#command-status")).toContainText("STOP · UNKNOWN");
    await expect(page.locator("#status")).toContainText("Stale data");
    await expect(page.locator("#system")).toBeDisabled();
    await expect(page.locator("#pump")).toHaveAttribute("data-unknown", "true");
    const offlineTime = await page.evaluate(() => Date.now());
    await publish(conn, "availability", { ...identity(offlineTime), online: false });
    await expect(page.locator("#status")).toContainText("Offline");
    conn.ws.close();
    await page.clock.fastForward(2_000);
    await expect.poll(() => connections.length).toBe(2);
    await expect.poll(() => connections[1].ready).toBe(true);
    await live(page, connections[1], { seq: 1 }, "boot-b");
    await expect(page.locator("#status")).toContainText("Live");
    assert.equal(connections[1].commands.length, 0);
    await page.getByRole("button", { name: "Logout" }).click();
    await expect(page.locator("#dashboard")).toBeHidden();
    await expect.poll(() => requests.includes("logout")).toBe(true);
    await expect.poll(() => connections[1].closed).toBe(true);
    await page.clock.fastForward(15_000);
    assert.equal(connections.length, 2);
    assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage), sessionStorage.length, location.search]),
      [["debug"], 0, ""]);
    assert.deepEqual(leaked, []);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
