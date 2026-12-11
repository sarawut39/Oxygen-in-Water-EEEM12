export const deviceId = "eem12-01";
export const fakeCode = () => "MOCK_EEEM12_" + "a".repeat(42);
export const fakeWebsitePassword = () => "Web!".repeat(2);
export const fakeMqttPassword = () => " MOCK_EEEM12_MQTT_" + "!".repeat(12) + " ";
export const fakeDeviceToken = () => "AUTHENTICATION_TEST_ONLY_" + "z".repeat(42);
export function identity(now, boot = "boot-a") {
  return { protocol_version: 1, device_id: deviceId, boot_id: boot, timestamp_ms: now };
}
export function telemetry(now, changes = {}) {
  return {
    ...identity(now), seq: 1, do_mg_l: 7.5, ph: 7.1, temperature_c: 24.3,
    pressure_bar: 0.33, voltage_v: 220, current_a: 0.4, power_w: 120, energy_kwh: 1.2,
    line_frequency_hz: 50, power_factor: 0.7, vfd_frequency_hz: null, system_enabled: false,
    motor_running: false, valve_open: false, mode_auto: true, vfd_manual: false, freq_select: 50,
    do_min: 4, do_max: 8, ...changes,
  };
}
