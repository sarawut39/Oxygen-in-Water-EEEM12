import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { attachSimulator, simulatorWss, startSimulatorPreview } from "../scripts/simulator.mjs";
import { simulatorDeviceId } from "../scripts/simulator-device.mjs";

test("bidirectional simulator authenticates and confirms every dashboard control", { timeout: 45_000 }, async () => {
  const server = await startSimulatorPreview();
  let browser;
  try {
    const url = `http://127.0.0.1:${server.httpServer.address().port}${server.config.base}`;
    assert.equal((await fetch(url + "config.json")).status, 403);
    browser = await chromium.launch({ executablePath: process.env.EEEM12_BROWSER_EXE });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const { websitePassword, socketCount } = await attachSimulator(context, url, { ackDelayMs: 375 });
    const page = await context.newPage();
    await page.goto(url);
    const password = page.getByLabel("Password", { exact: true });
    const login = page.getByRole("button", { name: "Login" });
    await password.fill("wrong-simulator-input");
    await login.click();
    await expect(page.getByRole("alert")).toHaveText("Password rejected.");
    assert.equal(socketCount(), 0);
    await password.fill(websitePassword);
    await login.click();
    await expect(page.locator("#status")).toContainText("Live");
    const config = await page.evaluate(() => fetch("config.json").then((response) => response.json()));
    assert.equal(config.deviceId, simulatorDeviceId);
    assert.equal(config.mqttWssUrl, simulatorWss);
    assert.equal(socketCount(), 1);
    assert.equal(await page.evaluate(async () => {
      try {
        await fetch("https://eeem12-external.invalid/");
        return "unexpected success";
      } catch {
        return "blocked";
      }
    }), "blocked");
    assert.equal(await page.evaluate(() => new Promise((resolve) => {
      const socket = new WebSocket("wss://eeem12-external.invalid/mqtt", "mqtt");
      socket.onclose = ({ code }) => resolve(code);
    })), 1008);

    const system = page.locator("#system");
    const pump = page.locator("#pump");
    const valve = page.locator("#valve");
    const status = page.locator("#command-status");
    const mode = page.locator("#mode");
    const manual = page.locator("#manual");
    const hz = page.locator("#hz");
    const min = page.getByRole("slider", { name: "Set DO Min slider" });
    const max = page.getByRole("slider", { name: "Set DO Max slider" });
    const applied = async (type) => expect(status).toHaveText(`${type} · APPLIED`);
    await expect(pump).toHaveAttribute("data-on", "false");
    await expect(page.locator("#limit-min")).toHaveValue("6.2");
    await expect(page.locator("#limit-max")).toHaveValue("6.8");
    await expect(hz).toBeDisabled();
    const startClickedAt = Date.now();
    await system.click();
    await expect(status).toHaveText("START · Pending");
    assert.equal(await pump.getAttribute("data-on"), "false");
    await applied("START");
    await expect(system).toHaveText("ON");
    await expect(pump).toHaveAttribute("data-on", "true");
    await expect(page.locator("#vfd_frequency_hz")).toHaveValue("60");
    await expect(valve).toHaveAttribute("data-on", "false");
    await expect(valve).toHaveAttribute("data-on", "true", { timeout: 7_000 });
    assert.ok(Date.now() - startClickedAt >= 5_000);

    await mode.click();
    await applied("SET_MODE");
    await expect(mode).toHaveText("Manual");
    await expect(system).toHaveText("ON");
    await expect(pump).toHaveAttribute("data-on", "false");
    await expect(valve).toHaveAttribute("data-on", "false");

    await manual.click();
    await applied("SET_VFD_MANUAL");
    await expect(manual).toHaveText("ON");
    await expect(hz).toHaveText("60 Hz");
    await expect(pump).toHaveAttribute("data-on", "true");
    await expect(valve).toHaveAttribute("data-on", "false");
    await expect(valve).toHaveAttribute("data-on", "true", { timeout: 7_000 });
    await hz.click();
    await applied("SET_FREQUENCY");
    await expect(hz).toHaveText("50 Hz");
    await expect(page.locator("#vfd_frequency_hz")).toHaveValue("50");
    await hz.click();
    await applied("SET_FREQUENCY");
    await expect(hz).toHaveText("60 Hz");
    await expect(page.locator("#vfd_frequency_hz")).toHaveValue("60");
    await manual.click();
    await applied("SET_VFD_MANUAL");
    await expect(manual).toHaveText("OFF");
    await expect(system).toHaveText("ON");
    await expect(pump).toHaveAttribute("data-on", "false");
    await expect(valve).toHaveAttribute("data-on", "false");
    await expect(hz).toBeDisabled();
    await mode.click();
    await applied("SET_MODE");
    await expect(mode).toHaveText("Auto");
    await expect(pump).toHaveAttribute("data-on", "false");

    await min.fill("4.5");
    await applied("SET_DO_MIN");
    await expect(page.locator("#limit-min")).toHaveValue("4.5");
    await expect(min).toHaveValue("4.5");
    await max.fill("9");
    await applied("SET_DO_MAX");
    await expect(page.locator("#limit-max")).toHaveValue("9");
    await expect(max).toHaveValue("9");

    await system.click();
    await applied("STOP");
    await expect(system).toHaveText("OFF");
    await expect(pump).toHaveAttribute("data-on", "false");
    await expect(valve).toHaveAttribute("data-on", "false");
    await expect(page.locator("#vfd_frequency_hz")).toHaveValue("0");
    await page.getByRole("button", { name: "Logout" }).click();
    await expect(login).toBeVisible();
    await expect(password).toHaveValue("");
  } finally {
    await browser?.close();
    await server.close();
  }
});
