import { connect, type MqttClient } from "mqtt";
import type { Config } from "./config.ts";
import { heartbeatMs, topic, topicNames } from "./protocol.ts";

type TopicName = (typeof topicNames)[number];
type Incoming = { name: TopicName; data: unknown; retained: boolean };

export class MqttLink {
  private client: MqttClient | null = null;
  private mqttPassword: string | null = null;
  private ready = false;
  private established = false;
  private retryMs = 1000;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private connectTimer?: ReturnType<typeof setTimeout>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private initial?: { resolve(): void; reject(error: Error): void };
  private readonly subscriptions: string[];

  constructor(
    private readonly config: Config,
    private readonly linkChanged: (connected: boolean) => void,
    private readonly received: (incoming: Incoming) => void,
  ) {
    this.subscriptions = topicNames.map((name) => topic(config.deviceId, name));
  }

  open(mqttPassword: string) {
    this.mqttPassword = mqttPassword;
    return new Promise<void>((resolve, reject) => {
      this.initial = { resolve, reject };
      this.connect();
    });
  }

  private connect() {
    const password = this.mqttPassword;
    if (password === null) return;
    let client: MqttClient;
    try {
      client = connect(this.config.mqttWssUrl, {
        username: this.config.operatorUsername,
        password,
        protocolVersion: 4,
        clean: true,
        reconnectPeriod: 0,
        resubscribe: false,
        queueQoSZero: false,
        connectTimeout: 8000,
        clientId: "ee12-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16),
        log: () => {},
      });
    } catch {
      this.failed("MQTT_UNAVAILABLE");
      return;
    }
    this.client = client;
    const beforeSubscribe: Incoming[] = [];
    this.connectTimer = setTimeout(() => this.failed("MQTT_UNAVAILABLE", client), 10_000);
    client.on("error", (error: Error & { code?: number }) => {
      this.failed(error.code === 4 || error.code === 5 ? "MQTT_AUTH" : "MQTT_UNAVAILABLE", client);
    });
    client.on("close", () => this.failed("MQTT_UNAVAILABLE", client));
    client.on("message", (fullTopic, bytes, packet) => {
      const name = topicNames[this.subscriptions.indexOf(fullTopic)];
      if (this.client !== client || !name || bytes.length > 8192) return;
      let data: unknown;
      try { data = JSON.parse(bytes.toString("utf8")); } catch { return; }
      const message = { name, data, retained: packet.retain };
      if (this.ready) this.received(message);
      else if (beforeSubscribe.length < 16) beforeSubscribe.push(message);
    });
    client.once("connect", () => {
      if (this.client !== client) return;
      // A reconnect uses a new client and the password held by this link.
      delete client.options.password;
      client.subscribe(this.subscriptions, { qos: 1 }, (error, grants) => {
        if (this.client !== client) return;
        if (error || !grants || grants.length !== this.subscriptions.length ||
          grants.some(({ qos }) => qos !== 0 && qos !== 1)) {
          this.failed("MQTT_SUBSCRIBE", client);
          return;
        }
        clearTimeout(this.connectTimer);
        this.ready = true;
        this.established = true;
        this.retryMs = 1000;
        this.linkChanged(true);
        beforeSubscribe.forEach(this.received);
        beforeSubscribe.length = 0;
        this.initial?.resolve();
        this.initial = undefined;
      });
    });
  }

  heartbeat(enabled: boolean) {
    if (!this.ready || !enabled || !this.config.syncEnabled) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
      return;
    }
    if (this.heartbeatTimer !== undefined) return;
    const send = () => {
      if (this.ready && this.client?.connected && !document.hidden) {
        this.client.publish(topic(this.config.deviceId, "sync"), JSON.stringify({
          protocol_version: 1, device_id: this.config.deviceId, timestamp_ms: Date.now(),
        }), { qos: 0, retain: false });
      }
    };
    send();
    this.heartbeatTimer = setInterval(send, heartbeatMs);
  }

  publishCommand(envelope: { body_b64: string; sig: string }) {
    if (!this.config.remoteControlEnabled || !this.ready || !this.client?.connected) {
      return Promise.reject(new Error("MQTT_UNAVAILABLE"));
    }
    const client = this.client;
    return new Promise<void>((resolve, reject) => {
      client.publish(topic(this.config.deviceId, "command"), JSON.stringify(envelope),
        { qos: 1, retain: false }, (error) => {
          if (error) reject(new Error("MQTT_UNAVAILABLE"));
          else resolve();
        });
    });
  }

  private dispose() {
    this.ready = false;
    clearTimeout(this.connectTimer);
    this.heartbeat(false);
    const client = this.client;
    this.client = null;
    if (client) {
      delete client.options.password;
      client.end(true);
    }
  }

  private failed(code: string, client?: MqttClient) {
    if (client && this.client !== client) return;
    this.dispose();
    this.linkChanged(false);
    this.initial?.reject(new Error(code));
    this.initial = undefined;
    if (this.established && this.mqttPassword !== null && code === "MQTT_UNAVAILABLE") {
      const wait = this.retryMs + Math.floor(Math.random() * 400);
      this.retryTimer = setTimeout(() => this.connect(), wait);
      this.retryMs = Math.min(this.retryMs * 2, 30_000);
    } else this.mqttPassword = null;
  }

  close() {
    this.mqttPassword = null;
    this.established = false;
    clearTimeout(this.retryTimer);
    this.initial?.reject(new Error("MQTT_UNAVAILABLE"));
    this.initial = undefined;
    this.dispose();
  }
}
