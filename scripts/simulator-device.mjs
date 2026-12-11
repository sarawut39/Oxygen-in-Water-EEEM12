import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { commandAllowed, epoch, fresh, isObject, topic } from "../src/protocol.ts";

export const simulatorDeviceId = "eem12-sim-01";
const commandUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const valveStartDelayMs = 5_000;
const autoFrequencyHoldMs = 30_000;

export class SimulatorDevice {
  #clock;
  #key;
  #seen = new Map();
  #bootId = randomUUID();
  #seq = 0;
  #viewingUntil = 0;
  #openValveAt = null;
  #lastAutoFrequencyChange;
  #state = {
    do_mg_l: 3.5, ph: 7.1, temperature_c: 24.3, pressure_bar: 0, voltage_v: 220,
    current_a: 0, power_w: 0, energy_kwh: 0, line_frequency_hz: 50, power_factor: null,
    vfd_frequency_hz: 0, system_enabled: false, vfd_running: false, valve_open: false,
    mode_auto: true, vfd_manual: false, freq_select: 60, do_min: 6.2, do_max: 6.8,
  };

  constructor(signingKey, clock = Date.now) {
    if (!Buffer.isBuffer(signingKey) || signingKey.length !== 32) throw new Error("Invalid simulator signing key");
    this.#clock = clock;
    this.#key = Buffer.from(signingKey);
    this.#lastAutoFrequencyChange = this.#clock();
  }

  #identity() {
    return {
      protocol_version: 1, device_id: simulatorDeviceId,
      boot_id: this.#bootId, timestamp_ms: this.#clock(),
    };
  }

  availability() {
    return { ...this.#identity(), online: true };
  }

  snapshot() {
    const identity = this.#identity();
    this.#update(identity.timestamp_ms);
    const state = this.#state;
    return { ...identity, seq: ++this.#seq, ...state, motor_running: state.vfd_running };
  }

  valveTransitionDelay() {
    return this.#openValveAt === null ? null : Math.max(0, this.#openValveAt - this.#clock());
  }

  setDissolvedOxygen(value) {
    if (value !== null && !Number.isFinite(value)) throw new Error("Invalid simulator DO reading");
    this.#state.do_mg_l = value;
  }

  telemetry() {
    const state = this.#state;
    if (state.do_mg_l !== null) {
      const step = state.vfd_running ? 0.02 : -0.01;
      state.do_mg_l = Math.max(0, Math.min(20, Math.round((state.do_mg_l + step) * 100) / 100));
    }
    state.energy_kwh += state.power_w * this.telemetryInterval() / 3.6e9;
    return this.snapshot();
  }

  telemetryInterval() {
    return this.#clock() < this.#viewingUntil ? 1_000 : 30_000;
  }

  sync(fullTopic, body) {
    const now = this.#clock();
    if (fullTopic === topic(simulatorDeviceId, "sync") && isObject(body) && body.protocol_version === 1 &&
        body.device_id === simulatorDeviceId && epoch(body.timestamp_ms) && fresh(body.timestamp_ms, now, 35_000)) {
      this.#viewingUntil = now + 35_000;
    }
  }

  command(fullTopic, envelope) {
    if (fullTopic !== topic(simulatorDeviceId, "command") || !isObject(envelope) ||
        typeof envelope.body_b64 !== "string" || !/^[A-Za-z0-9_-]{1,2048}$/.test(envelope.body_b64) ||
        typeof envelope.sig !== "string" || !/^[a-f0-9]{64}$/.test(envelope.sig)) return null;
    const encoded = Buffer.from(envelope.body_b64, "base64url");
    if (encoded.toString("base64url") !== envelope.body_b64) return null;
    const expected = createHmac("sha256", this.#key).update("oxycloud-command-v1." + envelope.body_b64).digest();
    if (!timingSafeEqual(expected, Buffer.from(envelope.sig, "hex"))) return null;
    let body;
    try { body = JSON.parse(encoded.toString("utf8")); } catch { return null; }
    if (!isObject(body) || body.protocol_version !== 1 || body.device_id !== simulatorDeviceId ||
        typeof body.command_id !== "string" || !commandUuid.test(body.command_id)) return null;

    const now = this.#clock();
    const ack = (status, reason = "") => ({
      ...this.#identity(), command_id: body.command_id, status, reason, state: this.snapshot(),
    });
    if (body.boot_id !== this.#bootId) return ack("REJECTED", "BOOT_MISMATCH");
    if (!epoch(body.issued_at_ms) || !epoch(body.expires_at_ms) || body.issued_at_ms > now + 5_000 ||
        body.expires_at_ms <= now || body.expires_at_ms <= body.issued_at_ms ||
        body.expires_at_ms - body.issued_at_ms > 10_000) return ack("REJECTED", "COMMAND_EXPIRED_OR_INVALID");
    for (const [id, expiry] of this.#seen) if (expiry <= now) this.#seen.delete(id);
    if (this.#seen.has(body.command_id)) return ack("DUPLICATE", "ALREADY_PROCESSED");
    this.#seen.set(body.command_id, body.expires_at_ms);
    const emptyPayload = body.type === "START" || body.type === "STOP";
    const state = this.#state;
    if (!isObject(body.payload) || (emptyPayload ? Object.keys(body.payload).length > 0 :
        Object.keys(body.payload).length !== 1 || !Object.hasOwn(body.payload, "value")) ||
        !commandAllowed(body, { ...state, motor_running: state.vfd_running })) {
      return ack("REJECTED", "INTERLOCK_OR_INVALID_PAYLOAD");
    }

    if (this.#openValveAt !== null && this.#openValveAt < now) this.#update(now);
    switch (body.type) {
      case "START":
        state.system_enabled = true;
        if (state.mode_auto || state.vfd_manual) this.#start(now);
        break;
      case "STOP":
        state.system_enabled = false;
        this.#stop();
        break;
      case "SET_MODE":
        this.#setMode(body.payload.value, now);
        break;
      case "SET_VFD_MANUAL":
        state.vfd_manual = body.payload.value;
        if (!state.mode_auto && state.system_enabled) {
          if (state.vfd_manual) {
            this.#setManualFrequency(state.freq_select);
            this.#start(now);
          } else this.#stop();
        }
        break;
      case "SET_FREQUENCY":
        this.#setManualFrequency(body.payload.value);
        break;
      case "SET_DO_MIN":
        if (Math.abs(body.payload.value - state.do_min) > 0.001) state.do_min = body.payload.value;
        break;
      case "SET_DO_MAX":
        if (Math.abs(body.payload.value - state.do_max) > 0.001) state.do_max = body.payload.value;
        break;
    }
    return ack("APPLIED");
  }

  // PumpController.cpp starts the digital VFD before opening the valve.
  #start(now) {
    const state = this.#state;
    if (state.vfd_running) return;
    state.vfd_running = true;
    state.vfd_frequency_hz = state.mode_auto ? 60 : state.freq_select;
    this.#openValveAt = now + valveStartDelayMs;
  }

  // The active stop() closes the valve immediately and leaves SEQ_STOPPED.
  #stop() {
    const state = this.#state;
    state.vfd_running = false;
    state.vfd_frequency_hz = 0;
    state.valve_open = false;
    this.#openValveAt = null;
  }

  #setMode(auto, now) {
    const state = this.#state;
    state.mode_auto = auto;
    if (state.vfd_running) state.vfd_frequency_hz = auto ? 60 : state.freq_select;
    if (!auto) {
      if (state.system_enabled && state.vfd_manual) this.#start(now);
      else this.#stop();
    }
  }

  #setManualFrequency(frequency) {
    const state = this.#state;
    state.freq_select = frequency;
    if (!state.mode_auto && state.valve_open && state.vfd_running) state.vfd_frequency_hz = frequency;
  }

  #update(now) {
    const state = this.#state;
    if (this.#openValveAt !== null && now >= this.#openValveAt) {
      state.valve_open = true;
      this.#openValveAt = null;
    }
    if (state.mode_auto && state.valve_open && state.vfd_running && state.do_mg_l !== null &&
        now - this.#lastAutoFrequencyChange >= autoFrequencyHoldMs) {
      const target = state.do_mg_l < state.do_min ? 60 :
        state.do_mg_l > state.do_max ? 50 : state.vfd_frequency_hz;
      if (target !== state.vfd_frequency_hz) {
        state.vfd_frequency_hz = target;
        this.#lastAutoFrequencyChange = now;
      }
    }

    state.pressure_bar = state.vfd_running ? 0.33 : 0;
    state.current_a = state.vfd_running ? 0.65 : 0;
    state.power_w = state.vfd_running ? 120 : 0;
    state.power_factor = state.vfd_running ? 0.84 : null;
  }
}
