# EEEM12 HTTPS Command Contract v1

Branch `https-bidirectional-control` · Device `eem12-01`

คำสั่งเดินทางจาก Website ผ่าน Apps Script ไปยัง ESP32 และผลกลับจาก ESP32 มาที่ Website ผ่าน HTTPS เดิม Google Sheets ยังเก็บ Telemetry, Alarm และ History 30 วัน App Script เก็บสถานะคำสั่งใน Script Properties และเก็บ heartbeat ชั่วคราวใน Script Cache โดยไม่เพิ่มแท็บหรือบริการ [Telemetry Contract v1](HTTPS_API_CONTRACT.md) · [Machine-readable Command Contract](https-command-contract-v1.json)

## Authorization และการตั้งค่า

POST ไปยัง Apps Script `/exec` ด้วย `Content-Type: text/plain;charset=UTF-8` ทุก action ในเอกสารนี้ต้องส่ง `device_id: "eem12-01"` และ `command_protocol_version: 1` ตรวจ TLS hostname และ certificate ทั้ง Apps Script และ ContentService ใช้ GET ตาม redirect ไป `https://script.googleusercontent.com/` โดยไม่มี credential ใน redirect URL

- Browser ใช้ Website Session เดิม `command-submit` และ `command-status` ต้องมี session ที่ยังใช้ได้ ผู้ส่งคำสั่งเท่านั้นอ่านผลของ ID นั้นได้ Apps Script ตรวจ session ซ้ำตอนส่งคำสั่งให้ ESP32
- ESP32 ใช้ `device_token` เดิมผ่าน HTTPS ใน `device-command-poll` และ `device-command-ack` Device Token อยู่นอก Browser และถูกตรวจด้วย verifier ฝั่ง Apps Script
- ควบคุมได้เมื่อ `COMMAND_CONTROL_ENABLED=true` ใน Script Properties เท่านั้น ค่าเริ่มต้นปิด ชุดทดสอบใช้ TEST เดิมที่แยกจาก Production และเพิ่ม `Commands.gs` คู่กับ `Code.gs` และ `PasswordKdf.gs` การเปิด flag และตั้งค่า firmware สำหรับ TEST อยู่ภายใต้การอนุมัติของเจ้าของ

## คำสั่งและสถานะจริง

| UI | `field` | `value` |
| --- | --- | --- |
| Start / Stop | `system_enabled` | `true` / `false` |
| Manual / Auto | `mode_auto` | `false` / `true` |
| VFD Manual ON/OFF | `vfd_manual` | `true` / `false` |
| 50/60 Hz | `freq_select` | `50` / `60` |
| Set DO Min | `do_min` | 0–20 mg/L ขั้น 0.1 และต่ำกว่า DO Max |
| Set DO Max | `do_max` | 0–20 mg/L ขั้น 0.1 และสูงกว่า DO Min |

`expected` คือค่าล่าสุดของ field ที่ Browser อ่านจาก ESP32 คำสั่งเปลี่ยนเป็นค่าที่ระบุ เมื่อค่าปัจจุบันเปลี่ยนจาก `expected` Apps Script ปฏิเสธตอนรับหรือก่อนส่ง ESP32 ต้องตรวจอีกครั้งใน control loop เพื่อรับมือเมื่อ Blynk เปลี่ยนค่าพร้อมกัน

`state` ใช้ชนิดข้อมูลเดียวกับ Telemetry สำหรับ field ทั้ง 6 และเพิ่ม `motor_running` กับ `valve_open` สองตัวนี้เป็น feedback แบบอ่านอย่างเดียว Browser แสดง state ที่ ESP32 ยืนยันใหม่กว่า Telemetry โดยคงเซนเซอร์จาก Telemetry เดิม ACK ของ Start/Stop ยืนยันว่า controller รับการเปลี่ยน `system_enabled` หลังตรวจเงื่อนไข ส่วน LED อ่าน `motor_running` และ `valve_open` ตามสถานะจริงขณะนั้น ลำดับ delay และการทำงานของอุปกรณ์มาจาก controller เดิม

## Request, delivery และ ACK

1. **`device-command-poll`** ส่ง `device_token`, `boot_id`, `connection_id`, `timestamp_ms`, `poll_seq` และ `state` ทุกประมาณ 20 วินาที `boot_id` ต้องตรงกับ Telemetry ใช้ `connection_id` ใหม่เมื่อ reboot, Wi-Fi หลุด, HTTP poll ล้มเหลว หรือช่วงห่าง heartbeat ถึง 28 วินาที `poll_seq` เป็น integer ที่เพิ่มขึ้นใน connection เดียว timestamp ใช้ Unix UTC milliseconds จาก SNTP Server คืน `{ok, server_time_ms, poll_seq, command}` โดย `command` เป็น `null` เมื่อไม่มีคำสั่ง การกลับมา poll ครั้งแรกหลังขาด heartbeat ใช้สร้าง presence รอบใหม่และทิ้งคำสั่งเดิม
2. **`command-submit`** ส่ง `session_token`, `command_id`, `boot_id`, `connection_id`, `field`, `value`, `expected` ID รูปแบบ `13-digit-server-epoch-ms` ตามด้วย `-` และ hex สุ่ม 32 ตัว ใช้เวลาที่ประมาณจาก `latest.server_time_ms` ID ซ้ำกับ payload เดิมคืนสถานะเดิม ถ้าข้อมูลต่างกันได้ `COMMAND_CONFLICT` ระบบรับทีละคำสั่งและจำกัด 60 คำสั่งต่อรอบ 24 ชั่วโมง
3. **Delivery** Server อนุญาตให้ ESP32 เห็นแต่ละคำสั่งหนึ่งครั้ง โดยบันทึก `dispatched` ก่อนคืน `{command_id, boot_id, connection_id, field, value, expected, execute_before_ms, ack_deadline_ms}` คำสั่งหมดอายุในคิวที่ 25 วินาที เริ่มได้ก่อน `execute_before_ms` เท่านั้น ซึ่งไม่เกิน 8 วินาทีจากการส่งมอบและไม่เกินเวลาหมดอายุของคิว หาก response หาย ระบบจะไม่ส่งคำสั่งเดิมอีก
4. **`device-command-ack`** ส่ง `device_token`, `boot_id`, `connection_id`, `command_id`, `status` (`applied` หรือ `rejected`), `executed_at_ms` (เวลาที่ controller ตัดสินใจ), `timestamp_ms` (เวลาของ state ใน ACK) และ `state` ACK ต้องถึง Server ก่อน `ack_deadline_ms` ซึ่งอยู่หลังเวลาหมดอายุของคิว 15 วินาที `applied` ต้องมี field ตรงกับคำสั่ง ACK ซ้ำที่เหมือนเดิมได้รับการตอบรับเดิม ส่วน ACK ต่าง payload ได้ `COMMAND_CONFLICT`
5. **`command-status`** ส่ง `session_token` และ `command_id` Response `{ok, command}` มี `command_id`, `status`, `expires_at_ms`, `ack_deadline_ms` และ `reason` เมื่อมี หรือ `command: null` ถ้าไม่พบหรือไม่ใช่คำสั่งของ session นั้น Browser ตรวจสถานะทุกประมาณ 2 วินาทีเฉพาะขณะรอ และหยุดใน 42 วินาที Browser ไม่ส่งคำสั่งใหม่เองเมื่อ Submit response หายหรือเกิด Timeout

| `status` | ความหมาย |
| --- | --- |
| `queued` / `dispatched` | รอส่ง / ส่งมอบแล้วและยังรอ ACK |
| `applied` | ESP32 ยืนยันค่าของ field จาก controller แล้ว |
| `rejected` | Controller ปฏิเสธ หรือค่าจริงหรืออีกด้านของ DO threshold เปลี่ยนก่อนส่ง |
| `cancelled` | การเชื่อมต่อเปลี่ยนหรือ session ถูกเพิกถอนก่อนส่งมอบ |
| `expired` / `timed_out` | หมดอายุก่อนส่ง / ส่งไปแล้วแต่ Server ไม่มี ACK ที่ใช้ได้ภายในกำหนด Timeout ไม่สามารถยืนยันว่าคำสั่งส่งผลจริงหรือไม่ |

Browser เปิดปุ่มเมื่อมี Telemetry สดและ heartbeat ฝั่งควบคุมของ Boot เดียวกัน ก่อนสั่งครั้งต่อไปหลังผลคำสั่งต้องอ่าน `latest` ใหม่ Server ปฏิเสธคำสั่งเมื่อ heartbeat หมดอายุ แม้คำขอจาก Browser จะเกิดในช่วงที่ยังไม่ได้อัปเดตหน้าจอ Cache หายหรือ Server ปิด flag ทำให้การควบคุมไม่พร้อมใช้งาน หากการสื่อสารขาดหลังเริ่มใช้คำสั่งแล้ว การยืนยันผลต้องมาจาก Telemetry บน ESP32 หลังเชื่อมต่อใหม่

`latest` เพิ่ม `control` เฉพาะเมื่อมี presence ที่ยังใช้ได้และ Boot ID ตรงกับ `reading` ในผลตอบกลับ `control` ประกอบด้วย `boot_id`, `connection_id`, `seen_at_ms`, `valid_until_ms`, `state_at_ms`, `poll_seq` และ `state` Browser ปิดปุ่มเมื่อค่าใน Telemetry ที่ใหม่กว่าขัดแย้งกับค่าที่ heartbeat ยืนยัน

## การเชื่อมกับ Firmware ESP32

เพิ่มโมดูล `Eeem12Https` ใน firmware source ที่ใช้งานจริง โดยส่ง `Eeem12ControlHooks` เข้า `begin()` เพื่อให้ทำงานสองทิศทาง การเรียก `begin()` แบบเดิมโดยไม่ส่ง hooks ยังคงอ่านอย่างเดียว

- `readState` คืน snapshot ของ local controller ที่ Blynk และ Telemetry ใช้ร่วมกัน ให้คืน `false` ถ้าสถานะยังไม่พร้อม
- `apply` ส่งค่าที่ระบุไปยังจุดรับคำสั่งเดียวกับ Blynk โดยคง Local/Remote permission, manual/auto rules, threshold validation, delay และ Safety Interlock เดิม ห้ามขับ GPIO, valve, pump หรือ VFD โดยตรงจาก HTTPS worker ให้ controller ตรวจ `mayApply(command)`, ค่า `expected` และเงื่อนไขปัจจุบันอีกครั้งทันที ณ จุดตัดสินใจ หากใช้คิวข้าม task ให้ปฏิเสธก่อน apply เมื่อ deadline หรือ connection generation เปลี่ยน
- คืน `decisionAtMs` จาก UTC ตอน controller รับหรือปฏิเสธ และคืน `applied=true` หลังยืนยันค่าที่ใช้จริงเท่านั้น ใช้ผล controller ชุดเดียวกับที่ Blynk แสดง ถ้าไม่สามารถยืนยันได้ในช่วง ACK ให้รายงาน Timeout ผ่าน Website โดยเปิดให้อ่าน snapshot ต่อ
- โมดูล HTTPS worker แยกจาก control loop ไม่รับคำสั่งจาก Blynk Cloud และไม่ต้องรอการเชื่อมต่อ Blynk การซิงโครไนซ์ค่ากลับไป Blynk ต้องใช้อินเทอร์เฟซเดิมของ firmware เมื่อ Blynk เชื่อมต่อได้และส่ง state ตามโควตาที่มี

Branch นี้มี transport, controller mailbox และตัวสร้าง Candidate ที่ผูก hooks กับซอร์สอ้างอิง `phase06d5a-integration/development` แล้ว การใช้กับ Production firmware ต้องเทียบ revision ของเครื่องจริงและยืนยันบนบอร์ด [ขั้นตอนและหลักฐาน Software Verification](FINAL_VERIFICATION.md)

ซอร์สอ้างอิง `phase06d5a-integration/development/src/main.cpp` มีจุดรับ Blynk ต่อไปนี้ ให้ตรวจชื่อและ semantics กับ Production firmware รุ่นที่จะติดตั้งก่อนผูก hooks

| `field` | จุดอ้างอิงใน control loop |
| --- | --- |
| `system_enabled` | V12 และ `applyStartStop` ซึ่งเรียก gate ของแต่ละ origin และอัปเดต Blynk ด้วย `setConfirmedStartStopState` |
| `mode_auto` | V13 และ handler ที่ตั้งโหมด รีเซ็ต PID เมื่อเข้า Auto และใช้ลำดับ Manual เดิม |
| `vfd_manual` | V20 ผ่านเงื่อนไข Manual และ system enabled ของ handler เดิม |
| `freq_select` | V21 ใช้ `true` สำหรับ 50 Hz และ `false` สำหรับ 60 Hz ส่วนการนำค่าที่ตั้งไปใช้กับ VFD อยู่ใน logic เดิม |
| `do_min` / `do_max` | V23 / V24 ใช้ handler ตรวจค่าคู่ปัจจุบันและการบันทึก config เดิม |

## Google Free Tier

ประมาณการสำหรับ ESP32 หนึ่งเครื่อง ใช้หนึ่งหน้าต่างเว็บที่มองเห็นตลอดวัน เปิด login/alarms และคำสั่งภายในงบด้านล่างตามจำนวนจริง Google นับ Properties reads/writes 50,000 ต่อวันสำหรับบัญชีทั่วไป [Google Apps Script Quotas](https://developers.google.com/apps-script/guides/services/quotas)

| รายการ | Properties operations ต่อวัน |
| --- | ---: |
| Telemetry ทุก 60 วินาที + latest/history/alarm reads หนึ่งหน้าต่าง ตามงบเดิม | 20,160 |
| ESP32 command poll ทุก 20 วินาที 4,320 calls × 3 reads | 12,960 |
| เผื่อ 60 คำสั่ง × 60 operations ต่อรายการ รวม Submit, Dispatch, ACK และ retry, Status ประมาณทุก 2 วินาที และอ่าน latest หลังผล | 3,600 |
| **รวมหนึ่งหน้าต่าง** | **36,720 (73.44%)** |
| **ถ้าสองหน้าต่างเปิดตลอดวัน** | **51,120 (102.24%)** |

ใช้หนึ่งหน้าต่างต่อเนื่องเพื่อเหลืองบให้ Login, alarm writes, การเปลี่ยนช่วงกราฟ, retention และงานอื่นของบัญชีเดียวกัน ค่าใช้จริงของการรันบน Google ครบ 24 ชั่วโมงยัง **NOT TESTED** การรับคำสั่งและ ACK ไม่เปิด Spreadsheet และไม่ใช้ `UrlFetchApp` ทดสอบด้วย Apps Script VM ว่า idle poll 4,320 ครั้งใช้ 12,960 Properties reads และไม่เขียน Properties หรือเปิด Spreadsheet

## ผล Verification ของ Branch

| ขอบเขต | ผล |
| --- | --- |
| Typecheck, Build, Source/Dist Secret Scan | PASS |
| Unit/API/Integration | **29/29 PASS** รวม authorization, ค่าและชนิดข้อมูลของทั้ง 6 field, duplicate/conflict, ACK ปฏิเสธและล่าช้า, session revocation, expiry, disconnect/reconnect และ quota |
| Browser End-to-End | **15/15 PASS** ใช้ Apps Script source ใน VM พร้อม ESP32 จำลอง ทดสอบทั้ง 6 ปุ่ม, รอ ACK, คำสั่งถูกปฏิเสธและ timeout, submit response หาย, disabled เมื่อ offline, Telemetry/History เดิม และ Blynk quota exhaustion แบบจำลอง |
| ESP32 Transport Compile/Link | **PASS** PlatformIO `esp32dev`, Arduino-ESP32 2.0.17, ArduinoJson 7.4.3 ด้วยโปรเจกต์ทดสอบแยก |
| Google TEST ของ revision คำสั่งและโควตาบัญชีจริง | **NOT TESTED** ผลของ Branch นี้มาจาก Apps Script VM |
| Hardware Verification | **NOT TESTED** รวมการผูก hooks กับ Production firmware, การทำงานจริงของ Safety Interlock, ผลทางกายภาพของคำสั่ง และความสอดคล้องกับ Blynk บนบอร์ดจริง |
