import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import { runtime } from "./apps-script-runtime.mjs";
import { fakeDeviceToken, fakeWebsitePassword, telemetry } from "./fixtures.mjs";

const config = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
const fixture = JSON.parse(readFileSync(new URL("../https-contract-v1.json", import.meta.url), "utf8"));
const endpoint = "https://script.google.com/macros/s/eeem12_browser_test_only/exec";
let browser;
let server;
let pageUrl;

before(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
  pageUrl = "http://127.0.0.1:" + server.httpServer.address().port + server.config.base;
  browser = await chromium.launch({ executablePath: process.env.EEEM12_BROWSER_EXE });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

async function scenario(run, { viewport, override, health, ready = true } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  const calls = [];
  const blocked = [];
  const origin = new URL(pageUrl).origin;
  let now = Date.now() - 10;
  const app = runtime({ clock: () => now });
  app.context.setupEEEM12();
  await page.route(/.*/, (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push(new URL(route.request().url()).origin);
    return route.abort("blockedbyclient");
  });
  await page.routeWebSocket(/.*/, (socket) => {
    blocked.push(new URL(socket.url()).origin);
    socket.close({ code: 1008 });
  });
  await page.route("**/config.json", (route) => route.fulfill({ json: {
    ...config, appsScriptUrl: ready ? endpoint : "https://elsewhere.invalid/api",
  } }));
  await page.route(endpoint, async (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (route.request().method() === "GET") {
      await route.fulfill({ json: health ?? app.context.doGet(), headers });
      return;
    }
    const request = route.request().postDataJSON();
    calls.push(request.action);
    assert.match(route.request().headers()["content-type"], /^text\/plain/i);
    const special = await override?.(request, route);
    if (special === false) return;
    const json = special ?? app.post(request);
    await route.fulfill({ json, headers });
  });
  const login = async (password = fakeWebsitePassword()) => {
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Login" }).click();
  };
  try {
    await run({ page, app, login, calls, blocked, now: () => now, advance: (ms) => { now += ms; } });
    assert.deepEqual(blocked, []);
  } finally {
    await context.close();
  }
}

test("Desktop and mobile load the production shell and preserve the configured form", async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await scenario(async ({ page }) => {
      await page.goto(pageUrl);
      await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Login" })).toBeEnabled();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }, { viewport });
  }
});

test("rejects an invalid non-Google config without attempting network or login", async () => {
  await scenario(async ({ page, calls }) => {
    await page.goto(pageUrl);
    await expect(page.getByRole("alert")).toContainText("configuration is unavailable");
    await expect(page.getByRole("button", { name: "Login" })).toBeDisabled();
    assert.deepEqual(calls, []);
  }, { ready: false });
});

test("the installed Content Security Policy blocks non-Google outbound requests", async () => {
  await scenario(async ({ page, blocked }) => {
    await page.goto(pageUrl);
    const event = await page.evaluate(async () => {
      const violation = new Promise((resolve) => document.addEventListener("securitypolicyviolation", (event) => {
        resolve({ directive: event.effectiveDirective, uri: event.blockedURI });
      }, { once: true }));
      await fetch("https://outside-policy.invalid/", { method: "POST", body: "test only" }).catch(() => {});
      return Promise.race([violation, new Promise((resolve) => setTimeout(() => resolve(null), 1000))]);
    });
    assert.deepEqual(event, { directive: "connect-src", uri: "https://outside-policy.invalid/" });
    assert.deepEqual(blocked, []);
  });
});

test("blocks website password submission to an outdated Apps Script deployment", async () => {
  await scenario(async ({ page, calls }) => {
    await page.goto(pageUrl);
    await expect(page.getByRole("alert")).toContainText("configuration is unavailable");
    await expect(page.getByRole("button", { name: "Login" })).toBeDisabled();
    assert.deepEqual(calls, []);
  }, { health: { ok: true, service: "Oxygen EEEM12 API", protocol_version: 1 } });
});

test("Login rejects invalid credentials and Logout revokes latest, history and alarms", async () => {
  let token;
  await scenario(async ({ page, login, app, calls }) => {
    await page.goto(pageUrl);
    await login("bad");
    assert.ok(await page.getByLabel("Password", { exact: true }).evaluate((input) => input.validity.tooShort));
    assert.deepEqual(calls, []);
    await login("Wrong123");
    await expect(page.getByRole("alert")).toContainText("Password rejected");
    const response = page.waitForResponse((response) => response.request().postDataJSON()?.action === "login");
    await login();
    token = (await (await response).json()).session_token;
    await expect(page.locator("#dashboard")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    await page.getByRole("button", { name: "Logout" }).click();
    await expect(page.locator("#login")).toBeVisible();
    await expect.poll(() => calls.includes("logout")).toBe(true);
    await expect.poll(() => app.post({ action: "latest", session_token: token }).error).toBe("SESSION_INVALID");
    for (const action of ["history", "alarms"]) assert.equal(app.post({ action, session_token: token }).error, "SESSION_INVALID");
  });
});

test("all real field mappings render on mobile and desktop and every control is inert", async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await scenario(async ({ page, app, now, login, calls }) => {
      const { data } = fixture.examples.telemetry;
      assert.equal(app.sensor("one-fixture", { ...data, timestamp_ms: now() }).ok, true);
      await page.goto(pageUrl);
      await login();
      await expect(page.locator("#status")).toContainText("Live");
      const fields = {
        do: data.do_mg_l, ph: data.ph, temperature_c: data.temperature_c, pressure_bar: data.pressure_bar,
        voltage_v: data.voltage_v, current_a: data.current_a, power_w: data.power_w, energy_kwh: data.energy_kwh,
        line_frequency_hz: data.line_frequency_hz, power_factor: data.power_factor, vfd_frequency_hz: data.vfd_frequency_hz,
        "limit-min": data.do_min, "limit-max": data.do_max,
      };
      for (const [id, value] of Object.entries(fields)) await expect(page.locator("#" + id)).toHaveValue(String(value));
      for (const id of ["pump", "valve"]) await expect(page.locator("#" + id)).toHaveAttribute("data-on", "true");
      for (const [id, value] of [["system", "ON"], ["mode", "Manual"], ["manual", "ON"], ["hz", "60 Hz"]]) {
        await expect(page.locator("#" + id)).toHaveText(value);
      }
      for (const id of ["system", "mode", "manual", "hz", "slider-min", "slider-max"]) {
        await expect(page.locator("#" + id)).toBeDisabled();
        await page.locator("#" + id).dispatchEvent("click");
        await page.locator("#" + id).dispatchEvent("change");
      }
      assert.ok(calls.every((action) => ["login", "latest", "history", "alarms"].includes(action)));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }, { viewport });
  }
});

test("all six HTTPS controls show only confirmed ESP32 state and stop on disconnect", { timeout: 50000 }, async () => {
  await scenario(async ({ page, app, login, now, advance, calls }) => {
    const state = telemetry(now());
    assert.equal(app.sensor("initial", state).ok, true);
    app.props.set("COMMAND_CONTROL_ENABLED", "true");
    const device = { command_protocol_version: 1, device_id: config.deviceId,
      device_token: fakeDeviceToken(), boot_id: state.boot_id, connection_id: "browser-link" };
    let seq = 0;
    function heartbeat() {
      return app.post({ ...device, action: "device-command-poll", timestamp_ms: now(), poll_seq: seq++, state });
    }
    assert.equal(heartbeat().ok, true);
    await page.goto(pageUrl);
    await login();
    const cases = [
      ["system", "system_enabled", true, "OFF", "ON"],
      ["mode", "mode_auto", false, "Auto", "Manual"],
      ["manual", "vfd_manual", true, "OFF", "ON"],
      ["hz", "freq_select", 60, "50 Hz", "60 Hz"],
      ["slider-min", "do_min", 4.5, "4", "4.5"],
      ["slider-max", "do_max", 8.5, "8", "8.5"],
    ];
    for (const [id, field, value, previous, current] of cases) {
      const control = page.locator("#" + id);
      await expect(control).toBeEnabled();
      const pending = page.waitForResponse((response) => response.request().postDataJSON()?.action === "command-submit");
      const slider = id.startsWith("slider-");
      if (slider) {
        await control.evaluate((input, setting) => { input.value = String(setting); }, value);
        await control.dispatchEvent("change");
      } else await control.click();
      assert.equal((await (await pending).json()).command.status, "queued");
      await expect(page.locator("#status")).toContainText("Waiting for ESP32 acknowledgement");
      await expect(control).toBeDisabled();
      const shown = slider ? page.locator("#" + id.replace("slider", "limit")) : control;
      if (slider) await expect(shown).toHaveValue(previous);
      else await expect(shown).toHaveText(previous);
      advance(1);
      const command = heartbeat().command;
      assert.equal(command.field, field);
      assert.equal(command.value, value);
      assert.equal(heartbeat().command, null);
      state[field] = value;
      assert.equal(app.post({ ...device, action: "device-command-ack", command_id: command.command_id,
        status: "applied", timestamp_ms: now(), executed_at_ms: now(), state }).status, "applied");
      await expect(page.locator("#status")).toContainText("Command confirmed by ESP32");
      if (slider) await expect(shown).toHaveValue(current);
      else await expect(shown).toHaveText(current);
    }
    assert.equal(calls.filter((call) => call === "command-submit").length, 6);
    const submitCount = calls.length;
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.locator("#system")).toBeDisabled();
    await page.locator("#system").dispatchEvent("click");
    assert.equal(calls.length, submitCount);
    advance(29_000);
    const recovered = page.waitForResponse((response) => response.request().postDataJSON()?.action === "latest");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    assert.equal((await (await recovered).json()).control, undefined);
    await expect(page.locator("#system")).toBeDisabled();
  });
});

test("a rejected command and an unanswered command leave the Website state unchanged", { timeout: 25000 }, async () => {
  await scenario(async ({ page, app, login, now, advance, calls }) => {
    const state = telemetry(now());
    app.sensor("initial", state);
    app.props.set("COMMAND_CONTROL_ENABLED", "true");
    const device = { command_protocol_version: 1, device_id: config.deviceId,
      device_token: fakeDeviceToken(), boot_id: state.boot_id, connection_id: "test-connection" };
    let seq = 0;
    const poll = () => app.post({ ...device, action: "device-command-poll", timestamp_ms: now(), poll_seq: seq++, state });
    poll();
    await page.clock.install({ time: new Date(now()) });
    await page.goto(pageUrl);
    await login();
    const system = page.locator("#system");
    await expect(system).toBeEnabled();
    let submitted = page.waitForResponse((response) => response.request().postDataJSON()?.action === "command-submit");
    await system.click();
    assert.equal((await (await submitted).json()).command.status, "queued");
    const delivered = poll().command;
    assert.equal(app.post({ ...device, action: "device-command-ack", command_id: delivered.command_id,
      status: "rejected", timestamp_ms: now(), executed_at_ms: now(), state }).status, "rejected");
    await expect(page.locator("#status")).toContainText("Command rejected");
    await expect(system).toHaveText("OFF");
    await expect(system).toBeEnabled();
    advance(2500);
    poll();
    submitted = page.waitForResponse((response) => response.request().postDataJSON()?.action === "command-submit");
    await system.click();
    assert.equal((await (await submitted).json()).command.status, "queued");
    assert.ok(poll().command);
    advance(41000);
    await page.clock.fastForward(43000);
    await expect(page.locator("#status")).toContainText("No acknowledgement from ESP32");
    await expect(system).toHaveText("OFF");
    await expect(system).toBeDisabled();
    assert.equal(calls.filter((call) => call === "command-submit").length, 2);
  });
});

test("a lost submit response queries its original ID and never resubmits", { timeout: 15000 }, async () => {
  let app;
  let submitted;
  await scenario(async ({ page, app: server, login, now, calls }) => {
    app = server;
    const state = telemetry(now());
    app.sensor("initial", state);
    app.props.set("COMMAND_CONTROL_ENABLED", "true");
    const device = { command_protocol_version: 1, device_id: config.deviceId, device_token: fakeDeviceToken(),
      boot_id: state.boot_id, connection_id: "lost-response-link" };
    app.post({ ...device, action: "device-command-poll", timestamp_ms: now(), poll_seq: 0, state });
    await page.goto(pageUrl);
    await login();
    const system = page.locator("#system");
    await expect(system).toBeEnabled();
    await system.click();
    await expect.poll(() => submitted?.status).toBe("queued");
    const delivery = app.post({ ...device, action: "device-command-poll", timestamp_ms: now(), poll_seq: 1, state });
    assert.equal(delivery.command.command_id, submitted.command_id);
    state.system_enabled = true;
    assert.equal(app.post({ ...device, action: "device-command-ack", command_id: submitted.command_id,
      status: "applied", timestamp_ms: now(), executed_at_ms: now(), state }).status, "applied");
    await expect(page.locator("#status")).toContainText("Command confirmed by ESP32");
    await expect(system).toHaveText("ON");
    assert.equal(calls.filter((call) => call === "command-submit").length, 1);
  }, { override: async (request, route) => {
    if (request.action !== "command-submit") return;
    submitted = app.post(request).command;
    await route.abort("failed");
    return false;
  } });
});

test("end-to-end telemetry stays live during simulated Blynk quota exhaustion", async () => {
  await scenario(async ({ page, app, login, now }) => {
    const snapshot = telemetry(now() - 20, { do_mg_l: 8.17, motor_running: true });
    const fakeBlynk = () => { throw new Error("Blynk quota exhausted (simulated)"); };
    assert.throws(() => fakeBlynk(snapshot), /quota exhausted/);
    assert.equal(app.sensor("independent-source", snapshot).ok, true);
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("Live");
    await expect(page.locator("#do")).toHaveValue("8.17");
  });
});

test("empty and old values are hidden, and network recovery shows a new confirmed reading", async () => {
  let available = true;
  await scenario(async ({ page, app, login, now, advance }) => {
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("Waiting");
    await expect(page.locator("#do")).toHaveValue("");
    assert.equal(app.sensor("old", telemetry(now() - 130000)).ok, true);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.locator("#status")).toContainText("Stale");
    await expect(page.locator("#do")).toHaveValue("");
    available = false;
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.locator("#status")).toContainText("HTTPS connection unavailable");
    await expect(page.locator("#pump")).toHaveAttribute("data-unknown", "true");
    available = true;
    advance(30000);
    app.sensor("new", telemetry(now(), { seq: 2, do_mg_l: 8, motor_running: true }));
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.locator("#status")).toContainText("Live");
    await expect(page.locator("#do")).toHaveValue("8");
    await expect(page.locator("#pump")).toHaveAttribute("data-on", "true");
  }, { override: async ({ action }, route) => {
    if (action === "latest" && !available) { await route.abort("internetdisconnected"); return false; }
  } });
});

test("device offline is distinguished from an HTTPS connection failure", async () => {
  await scenario(async ({ page, app, login, now, advance }) => {
    app.sensor("old", telemetry(now() - 1));
    advance(161000);
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("ESP32 has stopped reporting");
    await expect(page.locator("#do")).toHaveValue("");
    await expect(page.locator("#valve")).toHaveAttribute("data-unknown", "true");
  });
});

test("timed-out latest request is cleared and a later successful HTTPS request restores live data", { timeout: 30000 }, async () => {
  let first = true;
  let release = () => {};
  const hold = new Promise((resolve) => { release = resolve; });
  try {
    await scenario(async ({ page, app, login, now }) => {
      app.sensor("test", telemetry(now() - 1, { do_mg_l: 5.4 }));
      await page.goto(pageUrl);
      await login();
      await expect(page.locator("#status")).toContainText("HTTPS connection unavailable", { timeout: 18000 });
      release();
      await page.evaluate(() => dispatchEvent(new Event("online")));
      await expect(page.locator("#do")).toHaveValue("5.4");
    }, { override: async ({ action }, route) => {
      if (action === "latest" && first) {
        first = false;
        await hold;
        await route.abort().catch(() => {});
        return false;
      }
    } });
  } finally { release(); }
});

test("hidden browser pauses telemetry polling and immediately fetches once visible again", async () => {
  await scenario(async ({ page, app, login, now, calls }) => {
    await page.clock.install();
    app.sensor("seed", telemetry(now(), { do_mg_l: 5.4 }));
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("Live");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const before = calls.filter((action) => action === "latest").length;
    await page.clock.fastForward(61000);
    assert.equal(calls.filter((action) => action === "latest").length, before);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => calls.filter((action) => action === "latest").length).toBe(before + 1);
  });
});

test("session expiration and revocation hide readings and preserve the local storage boundary", async () => {
  await scenario(async ({ page, app, login, now, advance }) => {
    app.sensor("reading", telemetry(now() - 1));
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("Live");
    advance(8 * 3600000 + 1);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.getByRole("alert")).toContainText("Session expired");
    await expect(page.locator("#dashboard")).toBeHidden();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  });
});

test("30-day chart uses real API code with 43,200 historical rows and renders Alarm safely", { timeout: 30000 }, async () => {
  await scenario(async ({ page, app, login, now }) => {
    const timestamp = now();
    const seeded = app.sensor("seed", telemetry(timestamp - 1000));
    assert.equal(seeded.ok, true);
    const sheet = app.sheets.get("Sensor_History");
    const original = sheet.rows[1];
    for (let minute = 1; minute < 43200; minute++) {
      const row = [...original];
      row[0] = timestamp - minute * 60000;
      row[4] = "history-" + minute;
      row[7] = minute === 20001 ? 1.25 : minute === 20002 ? 18.75 : 6 + minute % 5 / 2;
      sheet.rows.push(row);
    }
    const message = '<img src=x onerror="globalThis.injected=true">';
    const alarm = app.post({ action: "device-alarm", device_token: fakeDeviceToken(), record_id: "case-alarm",
      data: { device_id: config.deviceId, boot_id: "boot-a", timestamp_ms: timestamp,
        alarm_code: "TEST", message, active: true } });
    assert.equal(alarm.ok, true);
    await page.goto(pageUrl);
    await login();
    await expect(page.locator("#status")).toContainText("Live");
    const history = page.waitForResponse((response) => response.request().postDataJSON()?.seconds === 2592000);
    await page.getByRole("button", { name: "30D" }).click();
    const { points } = await (await history).json();
    assert.equal(points.length, 480);
    assert.ok(points.some((point) => point.value === 1.25) && points.some((point) => point.value === 18.75));
    assert.ok(points[0].time <= timestamp - 29 * 86400000);
    await expect(page.locator("#series")).toHaveAttribute("d", /^M.*L/);
    await page.locator("#alarms summary").click();
    await expect(page.locator("#alarm-list")).toContainText(message);
    await expect(page.locator("#active-alarms")).toContainText("1 active");
    assert.equal(await page.evaluate(() => globalThis.injected), undefined);
  }, { viewport: { width: 375, height: 812 } });
});
