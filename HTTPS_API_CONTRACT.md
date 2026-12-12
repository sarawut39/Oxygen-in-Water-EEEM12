# Oxygen in Water EEEM12 HTTPS API v1

GitHub Pages อ่านข้อมูลจาก Apps Script โดยตรง ESP32 ส่ง snapshot ชุดเดียวกับที่ส่งให้ Blynk ผ่าน HTTPS และ Google Sheets เก็บประวัติ Dashboard ใช้ Website session สำหรับอ่านข้อมูล การควบคุมผ่าน HTTPS เปิดได้ตาม [Command Contract v1](HTTPS_COMMAND_CONTRACT.md) และค่าเริ่มต้นยังเป็น Read-only

## Transport

- Web app ปลายทางเป็น `https://script.google.com/macros/s/<deployment-id>/exec`
- `GET /exec` คืน health metadata `ok`, `service`, `protocol_version=1` และ `transport="https-telemetry"` โดยไม่คืน telemetry หรือ credentials
- ส่ง `POST` โดยใช้ UTF-8 JSON และ `Content-Type: text/plain;charset=UTF-8` ขนาด request ไม่เกิน 8,192 ไบต์
- ContentService อาจตอบ 302/303 ตามด้วย URL HTTPS ที่ `script.googleusercontent.com` ให้ใช้ GET เพื่ออ่าน response โดยไม่ส่ง POST body, session หรือ device token ซ้ำไปยัง redirect
- ตรวจ `ok` และ `error` ใน JSON หลัง HTTP สำเร็จ Credentials อยู่ใน POST body หรือ Script Properties ตามบทบาทและห้ามใส่ใน URL หรือ log
- `GET /exec?action=verification-scope` ใช้เฉพาะ TEST ที่ตั้ง `VERIFICATION_SPREADSHEET_ID` ตรงกับ workbook ที่เปิดจริง คืน `environment="test"` และ SHA-256 ของ workbook ID

[Google Apps Script ContentService](https://developers.google.com/apps-script/guides/content)

## Actions

| Action | ข้อมูลเพิ่มจาก `action` | ผลเมื่อสำเร็จ |
| --- | --- | --- |
| `login` | `password` | `session_token` และ `expires_at_ms` เท่านั้นนอกเหนือจาก `ok` |
| `session` | `session_token` | `expires_at_ms` |
| `logout` | `session_token` | เพิกถอน session และคืน `ok=true` |
| `latest` | `session_token` | `server_time_ms`, `received_at_ms`, `reading` |
| `history` | `session_token`, `seconds` | `end_ms` และ `points: [{time, value}]` สูงสุด 480 จุด |
| `alarms` | `session_token` | `alarms` ล่าสุดในช่วง 30 วัน สูงสุด 100 รายการ |
| `device-telemetry` | `device_token`, `record_id`, `data` | `ok=true` และ `record_id` เดิม |
| `device-alarm` | `device_token`, `record_id`, `data` | `ok=true` และ `record_id` เดิม |

Website Password ใช้ PBKDF2-SHA256 verifier เดิมและขั้นต่ำ 8 ตัวอักษรตามการตรวจฝั่งเซิร์ฟเวอร์ Login จำกัด 12 ความพยายามที่ยังค้างหรือล้มเหลวต่อ 5 นาที และ session มีอายุ 8 ชั่วโมง Device Token ใช้ SHA-256 ที่แยกจาก Website Password คงรูปแบบเดิมที่รับ printable ASCII รหัส 0x21–0x7E ความยาว 32–128 ตัวอักษร Device Token เขียนได้เฉพาะ telemetry/alarm และใช้แทน session token ไม่ได้

## Telemetry และสถานะ

- ทุก sample ใช้ `protocol_version: 1`, `device_id: "eem12-01"`, `boot_id` ใหม่ต่อการบูต, `seq` เพิ่มขึ้นภายใน boot และ `timestamp_ms` เป็น UTC epoch milliseconds ตอนอ่านค่า
- ตัวเลขเซนเซอร์เป็น finite number หรือ `null` เมื่อแหล่งข้อมูลไม่พร้อม คงชื่อ field `do_mg_l`, `ph`, `temperature_c`, `pressure_bar`, `voltage_v`, `current_a`, `power_w`, `energy_kwh`, `line_frequency_hz`, `power_factor`, `vfd_frequency_hz`
- `system_enabled`, `motor_running`, `valve_open`, `mode_auto`, `vfd_manual` เป็น boolean `freq_select` เป็น 50 หรือ 60 `do_min` และ `do_max` อยู่ในช่วง 0–20 mg/L และ Min ต้องต่ำกว่า Max
- Pump และ Valve ใช้ `motor_running` และ `valve_open` ตามลำดับ VFD แสดงทั้ง Manual setting, frequency ที่เลือก และความถี่จริงจาก `vfd_frequency_hz`
- Alarm ใช้ `device_id`, `boot_id`, `timestamp_ms`, `alarm_code`, `message` ไม่เกิน 500 ตัวอักษร และ `active` แบบ boolean

`latest` คืน `reading=null` และ `received_at_ms=null` ถ้ายังไม่มี sample เซิร์ฟเวอร์เก็บเวลาที่รับครั้งแรกและไม่เลื่อนเมื่อ retry ประวัติที่มาทีหลังและ sequence ที่ย้อนกลับเก็บเป็นประวัติได้โดยไม่แทนค่าล่าสุด Browser ใช้เวลาจากเซิร์ฟเวอร์ร่วมกับ elapsed time ของเครื่องแสดงผล Sample อายุ 120 วินาทีขึ้นไปแสดง Stale และถ้าไม่มี record ล่าสุดที่รับภายใน 150 วินาทีจะแสดง Offline การอ่านล้มเหลวหรือ timeout ก็แสดง Offline ค่าปัจจุบันและ LED กลับเป็น unknown และกราฟใช้เฉพาะจุดที่บันทึกจริง

## Retry, retention และ error codes

`record_id` ใช้ A–Z, a–z, 0–9, underscore หรือ hyphen ความยาว 1–80 ตัวอักษร ใช้ ID เดิมและ payload เดิมทุกครั้งที่ retry รายการเดิมตอบสำเร็จโดยไม่เพิ่มแถว หาก ID เดิมเปลี่ยน payload จะคืน `RECORD_CONFLICT` เซิร์ฟเวอร์ตรวจตัวตนอุปกรณ์ เวลา UTC ไม่เกินเวลารับ 5 วินาที และปฏิเสธ sample ที่เก่ากว่า 30 วัน เก็บ schema ของ `Sensor_History` กับ `Alarm_History` เดิม และใช้ retention trigger เดิมเพื่อลบประวัติพ้นกำหนด

ช่วง `history` ที่อนุญาตคือ 600, 3,600, 43,200, 86,400, 604,800 และ 2,592,000 วินาที เก็บค่าต่ำสุดและสูงสุดของแต่ละช่วงเมื่อ downsample การเปลี่ยนแปลงในผล history/alarm ที่ถูก cache อาจเห็นช้าสูงสุด 45/30 วินาทีตามลำดับ `latest` อ่าน index โดยตรง

| Error | ความหมาย |
| --- | --- |
| `BAD_REQUEST`, `BAD_ACTION` | Request malformed หรือ action ไม่รองรับ รวม route ควบคุมเดิม |
| `AUTH_INVALID`, `SESSION_INVALID`, `RATE_LIMITED` | Credential ไม่ผ่าน session หมดอายุหรือถูกเพิกถอน หรือเกินขีดจำกัด Login |
| `INVALID_PERIOD`, `INVALID_RECORD_ID`, `INVALID_DATA` | ช่วงเวลา, ID หรือข้อมูลไม่ตรงกับสัญญา |
| `RECORD_CONFLICT` | พบ record ID เดิมกับ payload ที่แตกต่าง |
| `UNCONFIGURED`, `SCHEMA_MISMATCH` | ตั้งค่า Apps Script หรือโครงสร้าง workbook ยังไม่ครบ |
| `BUSY`, `INTERNAL` | ให้ ESP32 retry ด้วย backoff และใช้ request เดิม |

ตัวอย่างที่ไม่มี credential อยู่ใน [https-contract-v1.json](https-contract-v1.json) ใช้ใน TEST เท่านั้น
