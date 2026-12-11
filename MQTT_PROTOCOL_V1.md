# EEEM12 MQTT Protocol v1

MQTT 3.1.1 uses clean sessions. ESP32 uses TLS on port 8883. The browser uses `wss://<cluster-host>:8884/mqtt`. Use distinct MQTT credentials for the device and the operator. The device's HTTPS ingestion token is a third credential.

All seven topics use `oxycloud/v1/eem12-01/` as the exact prefix.

| Suffix | ESP32 | Operator | Delivery |
| --- | --- | --- | --- |
| `telemetry` | Publish | Subscribe | QoS 0, retain off |
| `state` | Publish | Subscribe | QoS 1, retain on |
| `availability` | Publish | Subscribe | QoS 1, retain on, including a last will |
| `ack` | Publish | Subscribe | QoS 1, retain off |
| `alarm` | Publish | Subscribe | QoS 1, retain off |
| `command` | Subscribe | Publish | QoS 1, retain off |
| `sync` | Subscribe | Publish | QoS 0, retain off |

Configure a separate direction, QoS and retain policy for each credential and topic. Verify denial of the reverse directions, wildcards and cross-device topics. The browser subscribes to exact names at QoS 1. A successful SUBACK proves those subscriptions succeeded. The full ACL and device credentials require separate verification. Use the cluster console to confirm the plan and permissions. HiveMQ documents one permission per Serverless credential, which cannot express these complementary rules. Keep remote writes disabled on that plan. [HiveMQ plan permissions](https://docs.hivemq.com/hivemq-platform/connect/access-management-options-per-cloud-plan.html)

## Telemetry and state

Both payloads are UTF-8 JSON objects with `protocol_version: 1`, `device_id`, `boot_id`, `timestamp_ms` (UTC epoch milliseconds), and nonnegative safe integer `seq`. Use a new boot ID for each ESP32 boot, one increasing sequence for telemetry and state snapshots, and synchronized UTC time. ACK state uses that sequence as well. The firmware should publish availability before the first state and publish a new availability timestamp on each MQTT reconnect. A Last Will can carry the connection-time timestamp. The browser uses matching boot ID, fresh non-retained readings and monotonic sequence to qualify live data.

The full snapshot carries the following fields.

- Nullable numbers. `do_mg_l`, `ph`, `temperature_c`, `pressure_bar`, `voltage_v`, `current_a`, `power_w`, `energy_kwh`, `line_frequency_hz`, `power_factor`, `vfd_frequency_hz`. An invalid sensor is represented by JSON `null`.
- Booleans. `system_enabled`, `motor_running`, `valve_open`, `mode_auto`, `vfd_manual`.
- Numbers. `freq_select` is 50 or 60 Hz. `do_min` and `do_max` are in mg/L and must satisfy `0 ≤ do_min < do_max ≤ 20`, matching the dashboard's slider range.
- Availability fields. `protocol_version`, `device_id`, `boot_id`, `timestamp_ms`, `online` (boolean). Publish `online: false` as the last will and on graceful shutdown.
- MQTT alarm fields. `protocol_version`, `device_id`, `boot_id`, `timestamp_ms`, `alarm_code`, `message`, `active` (boolean).
- `device_id`, `boot_id`, `record_id` and `alarm_code` are strings. IDs use 1–80 ASCII alphanumeric, underscore or hyphen characters. Alarm messages allow at most 500 UTF-16 code units.

While signed in and visible, the browser sends `{"protocol_version":1,"device_id":"eem12-01","timestamp_ms":<UTC milliseconds>}` on `sync` every 15 seconds when `syncEnabled` is configured. The ESP32 tracks whether it has received a recent valid heartbeat, publishes telemetry every second while viewed and every 30 seconds while idle. A 35-second viewer window is a suggested firmware implementation. The website considers readings stale at 8 seconds in viewer mode and 40 seconds in read-only idle mode. The device separately sends an HTTPS history sample every 60 seconds.

## Command and ACK

`body_b64` encodes the exact UTF-8 command body bytes in Base64URL without padding. The body has `protocol_version`, UUID v4 `command_id`, `device_id`, the current `boot_id`, `issued_at_ms`, `expires_at_ms`, `type` and `payload`. Lifetime is 10 seconds. The envelope's `sig` is lowercase hex HMAC-SHA256 of the UTF-8 string `oxycloud-command-v1.` concatenated with `body_b64`. The HMAC key is the **32 raw SHA-256 bytes** of the high-entropy secret already provisioned in the ESP32. Browser Web Crypto and an independent Node implementation are compared in the tests. Verify on the ESP32 with the same bytes and a test-only key before permitting remote commands.

The ESP32 derives the raw HMAC key by hashing its existing `COMMAND_SIGNING_KEY` UTF-8 value once. Apps Script can release that same digest as hex through `command-key` to sessions authorized at login when Remote Control and Safety Acceptance are both enabled on the server. The browser imports the digest directly into Web Crypto. Website Password is used solely for website authentication.

| Type | Payload | Guard |
| --- | --- | --- |
| `START` | `{}` | Confirmed system and motor off, fresh current boot, firmware physical permissives |
| `STOP` | `{}` | If other commands are pending, STOP can supersede them in the UI. The firmware must give STOP priority |
| `SET_MODE` | `{"value":true}` for Auto, `false` for Manual | Firmware mode permissives |
| `SET_VFD_MANUAL` | `{"value":true}` or `false` | Firmware mode permissives |
| `SET_FREQUENCY` | `{"value":50}` or `{"value":60}` | Fresh readback has `vfd_manual: true` |
| `SET_DO_MIN`, `SET_DO_MAX` | `{"value":<mg/L>}` | Range and ordering against verified device readback |

The firmware must verify the original signature bytes, identity, timestamps and current boot, and deduplicate `command_id` before applying a command. Preserve STOP priority, local physical interlocks and STOP, sequencing, fault behavior, and independent motor/valve readback across the MQTT and Blynk inputs. In particular, a pending START must never displace a STOP, and reconnect must not replay a START. There is no confirmed v1 calibration command in the inspected firmware, so this release exposes no calibration write.

ACK contains `protocol_version`, `device_id`, `boot_id`, `command_id`, `timestamp_ms`, `status`, `reason` (up to 180 characters, may be empty) and a full `state` snapshot. `status` is `APPLIED`, `REJECTED`, `DUPLICATE` or `UNKNOWN`. Browser state comes from validated telemetry/state or an `APPLIED` ACK with a newer current-boot snapshot. The MQTT PUBACK only confirms broker delivery. The UI waits for an ESP32 ACK and shows `UNKNOWN` on timeout, connection loss or device change. START has no automatic retry. After a START/STOP request, another START requires confirmed OFF and telemetry newer than the prior command's expiry.

Before enabling remote control, record acceptance for exact ACLs, steady and reconnect timing, expiry/replay/reboot, negative ACK and STOP precedence, VFD gating, physical readback, and safe simultaneous Blynk/local operation. Run the initial hardware checks with actuator power isolated and an independent physical STOP available. The website cannot replace the hardware STOP.

## Shared ESP32 test fixtures

Use [`tests/mqtt-interop/v1.json`](tests/mqtt-interop/v1.json) in the Web and ESP32 test suites. The file contains complete MQTT messages with topic, publisher QoS and retain settings, and JSON payloads for online Availability, the offline Last Will, Telemetry, State and ACK. The Availability payload fields are `protocol_version`, `device_id`, `boot_id`, `timestamp_ms` and boolean `online`.

For ESP32 verification, use `hmac.fixture_operator_access_code_utf8` as the test value of `COMMAND_SIGNING_KEY` and `hmac.verify_at_ms` as the test clock. Feed `hmac.command.payload` directly to the verifier. Compare the derived digest in hex with `hmac.expected_key_sha256_hex` and the decoded body byte-for-byte with `hmac.body_json_utf8`. Verify the HMAC against the envelope's original `body_b64` before parsing the body; JSON serialization can change the signed bytes. The ACK fixture uses the same command ID and boot ID. Use these fixed values in local tests only.

The `retain` fields describe what the ESP32 sets when publishing. In MQTT 3.1.1 the broker may deliver retained State with `retain: true` on subscription and delivers a live State publication with `retain: false` to an existing subscriber. The Web tests check both deliveries and the Last Will's connection-time timestamp.

## Local bidirectional simulator

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run simulator
```

Run from `eeem12-web`. The command opens the existing Dashboard and Login in a dedicated Chromium window on `127.0.0.1`. Enter the simulator-only password printed in the terminal. Close the window or press Ctrl+C to stop. The simulator uses in-memory Apps Script services, the same password, session and command-key checks as the website, and fresh credentials scoped to each run.

Simulator MQTT packets use `oxycloud/v1/eem12-sim-01/` inside that browser context. The simulator handles MQTT authentication and exact-topic subscriptions, validates command signatures, boot ID, expiry and replay, and returns ACK, State and Telemetry from its own model. External requests are blocked in the simulator context. The base build and the separate Remote Control build both use the production device ID in their config.

The simulator follows the default `VFD_DIGITAL_CONTROL` path in the available ESP32 sources. In `phase06d5a-integration/development`, `PumpController::start()` enables the VFD and `update()` opens the solenoid valve at `VFD_START_DELAY_MS` (5,000 ms). The active `stop()` stops the VFD and closes the valve immediately, including during START. The configured 5,000 ms STOP delay belongs to the inactive delayed-stop path.

System Enabled records the accepted system command. Pump LED follows the simulated VFD RUN output through `motor_running`, and Valve LED follows `valve_open` after the separate valve transition. The simulator also includes `vfd_running` in its local snapshots. Physical motor speed and valve position are outside this source-based model.

In Manual, enable the system and turn on VFD Manual (V20) to start. The 50/60 Hz selection (V21) changes actual VFD output once the Manual sequence is running. Auto starts at 60 Hz and applies the 6.2/6.8 mg/L defaults with the firmware's 30-second hold between automatic frequency changes. DO below Min selects 60 Hz and DO above Max selects 50 Hz. DO within the band retains the current frequency.

The simulator maps the MQTT v1 commands to the cited firmware control behavior. The available firmware uses Blynk and an older web transport, so its MQTT v1 ACK timing and deployed hardware behavior require separate verification.
