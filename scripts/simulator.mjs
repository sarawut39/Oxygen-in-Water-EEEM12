import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { generate, parser } from "mqtt-packet";
import { preview } from "vite";
import { topic, topicNames } from "../src/protocol.ts";
import { runtime } from "../tests/apps-script-runtime.mjs";
import { SimulatorDevice, simulatorDeviceId } from "./simulator-device.mjs";

const configPath = "/Oxygen-in-Water-EEEM12/config.json";
const operatorUsername = "eeem12-simulator";
const brokerHost = "eeem12-simulator.invalid";
export const simulatorWss = `wss://${brokerHost}:8884/mqtt`;
const appsScriptUrl = "https://script.google.com/macros/s/eeem12_simulator_only/exec";
const subscribeTopics = new Set(topicNames.map((name) => topic(simulatorDeviceId, name)));

function payloadJson(payload) {
  if (payload.length > 8192) return null;
  try { return JSON.parse(payload.toString("utf8")); } catch { return null; }
}

function handleSocket(socket, device, mqttPassword, ackDelayMs) {
  const decoder = parser();
  const subscribed = new Map();
  const replies = new Set();
  let authenticated = false;
  let closed = false;
  let timer;
  let valveTimer;
  let messageId = 0;
  const send = (packet) => { if (!closed) socket.send(generate(packet)); };
  const publish = (name, body, qos, retain = false) => {
    const fullTopic = topic(simulatorDeviceId, name);
    if (!subscribed.has(fullTopic)) return;
    const delivery = Math.min(qos, subscribed.get(fullTopic));
    messageId = messageId % 65535 + 1;
    send({ cmd: "publish", topic: fullTopic, payload: Buffer.from(JSON.stringify(body)),
      qos: delivery, retain, ...(delivery ? { messageId } : {}) });
  };
  const scheduleTelemetry = () => {
    clearTimeout(timer);
    if (!closed && !replies.size) timer = setTimeout(tick, device.telemetryInterval());
  };
  const tick = () => {
    publish("telemetry", device.telemetry(), 0);
    scheduleTelemetry();
  };
  const scheduleValveTransition = () => {
    clearTimeout(valveTimer);
    const delay = device.valveTransitionDelay();
    if (!closed && delay !== null) {
      valveTimer = setTimeout(() => {
        publish("state", device.snapshot(), 1);
        scheduleValveTransition();
      }, delay);
    }
  };
  const close = () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(valveTimer);
    for (const timer of replies) clearTimeout(timer);
    replies.clear();
  };

  decoder.on("error", () => socket.close({ code: 1002, reason: "Invalid simulator MQTT packet" }));
  decoder.on("packet", (packet) => {
    if (packet.cmd === "connect") {
      authenticated = packet.clean && packet.protocolVersion === 4 && packet.username === operatorUsername &&
        packet.password?.toString() === mqttPassword;
      send({ cmd: "connack", returnCode: authenticated ? 0 : 4, sessionPresent: false });
      return;
    }
    if (!authenticated) {
      socket.close({ code: 1008, reason: "Simulator MQTT authentication required" });
      return;
    }
    if (packet.cmd === "subscribe") {
      const granted = packet.subscriptions.map(({ topic: filter, qos }) => {
        if (!subscribeTopics.has(filter)) return 128;
        const delivery = Math.min(qos, 1);
        subscribed.set(filter, delivery);
        return delivery;
      });
      send({ cmd: "suback", messageId: packet.messageId, granted });
      publish("availability", device.availability(), 1, true);
      publish("state", device.snapshot(), 1, true);
      tick();
      scheduleValveTransition();
    } else if (packet.cmd === "publish" && !packet.retain) {
      if (packet.topic === topic(simulatorDeviceId, "sync") && packet.qos === 0) {
        const previousInterval = device.telemetryInterval();
        device.sync(packet.topic, payloadJson(packet.payload));
        if (previousInterval !== device.telemetryInterval()) scheduleTelemetry();
      } else if (packet.topic === topic(simulatorDeviceId, "command") && packet.qos === 1) {
        send({ cmd: "puback", messageId: packet.messageId });
        const ack = device.command(packet.topic, payloadJson(packet.payload));
        if (!ack) return;
        scheduleValveTransition();
        clearTimeout(timer);
        const reply = setTimeout(() => {
          replies.delete(reply);
          publish("ack", ack, 1);
          if (ack.status === "APPLIED") publish("state", device.snapshot(), 1);
          scheduleTelemetry();
        }, ackDelayMs);
        replies.add(reply);
      }
    } else if (packet.cmd === "pingreq") {
      send({ cmd: "pingresp" });
    } else if (packet.cmd === "disconnect") {
      close();
      socket.close();
    }
  });
  socket.onMessage((bytes) => decoder.parse(Buffer.from(bytes)));
  socket.onClose(close);
}

export async function attachSimulator(context, pageUrl, { ackDelayMs = 180 } = {}) {
  const url = new URL(pageUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new Error("Simulator requires a loopback preview URL");
  }
  const websitePassword = randomBytes(12).toString("hex");
  const mqttPassword = randomBytes(24).toString("hex");
  const key = randomBytes(32);
  const device = new SimulatorDevice(key);
  const app = runtime({ clock: Date.now, websitePassword, mqttPassword });
  app.props.set("REMOTE_CONTROL_ENABLED", "true");
  app.props.set("REMOTE_CONTROL_SAFETY_ACCEPTED", "true");
  app.props.set("COMMAND_SIGNING_KEY_HEX", key.toString("hex"));
  key.fill(0);
  app.context.setupEEEM12();
  let socketCount = 0;

  await context.route(/.*/, (route) => {
    const request = route.request();
    const address = new URL(request.url());
    if (address.origin === url.origin && address.pathname === configPath) {
      return route.fulfill({ json: {
        brokerHost, mqttWssUrl: simulatorWss, deviceId: simulatorDeviceId,
        operatorUsername, appsScriptUrl, syncEnabled: true, remoteControlEnabled: true,
      } });
    }
    if (address.href === appsScriptUrl && request.method() === "POST") {
      return route.fulfill({
        json: app.context.doPost({
          postData: { contents: request.postData(), type: request.headers()["content-type"] },
        }),
        headers: { "access-control-allow-origin": url.origin, "cache-control": "no-store" },
      });
    }
    if (address.origin === url.origin) return route.continue();
    return route.abort("blockedbyclient");
  });

  await context.routeWebSocket(/.*/, (socket) => {
    if (socket.url() !== simulatorWss) {
      socket.close({ code: 1008, reason: "External WebSockets blocked by simulator" });
      return;
    }
    socketCount++;
    handleSocket(socket, device, mqttPassword, ackDelayMs);
  });
  return { websitePassword, socketCount: () => socketCount };
}

export function startSimulatorPreview() {
  return preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
    plugins: [{
      name: "block-production-config-in-simulator",
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split("?")[0];
          if (path !== configPath && path !== "/config.json") return next();
          response.writeHead(403, { "content-type": "text/plain", "cache-control": "no-store" });
          response.end("Open the dedicated simulator browser window.");
        });
      },
    }],
  });
}

async function run() {
  const previewServer = await startSimulatorPreview();
  let browser;
  const stop = () => { void browser?.close(); };
  try {
    const url = `http://127.0.0.1:${previewServer.httpServer.address().port}${previewServer.config.base}`;
    browser = await chromium.launch({ headless: false, executablePath: process.env.EEEM12_BROWSER_EXE });
    process.once("SIGINT", stop);
    const context = await browser.newContext({ serviceWorkers: "block" });
    const { websitePassword } = await attachSimulator(context, url);
    const page = await context.newPage();
    const closed = new Promise((resolve) => page.once("close", resolve));
    await page.goto(url);
    await page.evaluate(() => { document.title = "EEEM12 Local Simulator"; });
    console.log(`Local simulator on ${url} · MQTT device ${simulatorDeviceId}`);
    console.log(`Simulator-only login password for this run: ${websitePassword}`);
    await closed;
  } finally {
    process.off("SIGINT", stop);
    await browser?.close();
    await previewServer.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
