# ติดตั้ง Google Sheets และ Apps Script สำหรับ EEEM12

ใช้ Spreadsheet **Oxygen in Water EEEM12** เดิมและโปรเจกต์ Apps Script **Oxygen EEEM12 API** เดิม เปิดจาก Spreadsheet ผ่าน **Extensions → Apps Script** เก็บสิทธิ์เข้าถึง Spreadsheet เป็น **Restricted**. [Spreadsheet เดิม](https://docs.google.com/spreadsheets/d/16-BkS6BD0vr0DZSSJCkdICZz3aNz9-LvxzHchlqC4KY/edit)

## ติดตั้ง Login แบบ Password ช่องเดียว

1. เก็บสำเนา `Code.gs` ปัจจุบันไว้เป็นการส่วนตัว แล้วแทนที่ด้วย `google-apps-script/Code.gs` ใน Apps Script โปรเจกต์เดิม
2. ใน Editor ใช้ **+ → Script** สร้างไฟล์ชื่อ `PasswordKdf` แล้ววางเนื้อหาทั้งหมดจาก `google-apps-script/PasswordKdf.gs` ไฟล์นี้มี PBKDF2 สำหรับ V8 พร้อมใบอนุญาต MIT ใช้ `appsscript.json` และ timezone `Asia/Bangkok` เดิม
3. ไปที่ **Project Settings → Script properties** แล้วตั้งค่าตามตาราง
4. อัปเดต Apps Script deployment เดิมเป็นเวอร์ชันใหม่ จากนั้นเผยแพร่หน้า Pages รุ่นเดียวกันตาม [คู่มือ GitHub Pages](GITHUB_PAGES_INSTALLATION.md) เมื่อเปลี่ยนรุ่น ผู้ใช้ต้อง Login ใหม่เพราะ session รุ่นนี้ใช้ `EEEM12_SESSIONS_V2` เตรียมอัปเดตทั้งสองฝั่งในช่วงเดียวกัน เพราะหน้า Login เดิมส่งฟิลด์ `access_code` ส่วนรุ่นนี้ส่ง `password`

| Script Property | วิธีตั้งค่า |
| --- | --- |
| `WEBSITE_PASSWORD_VERIFIER` | เพิ่มผล PBKDF2 จากขั้นตอนด้านล่าง ใช้ Password เว็บไซต์ที่ผู้ใช้ตั้งเอง 8–128 ตัวอักษร |
| `MQTT_PASSWORD` | เพิ่มรหัสผ่านปัจจุบันของบัญชี `BLE_Client` ตามตัวอักษรเดิมใน broker |
| `REMOTE_CONTROL_ENABLED` | ตั้งเป็น `false` หรือเว้นไว้สำหรับรุ่นนี้ |
| `REMOTE_CONTROL_SAFETY_ACCEPTED` | ตั้งเป็น `false` หรือเว้นไว้ จนกว่าจะมีผลยืนยัน Hardware Safety Acceptance |
| `COMMAND_SIGNING_KEY_HEX` | เว้นไว้สำหรับรุ่นนี้ หากต้องเปิด Remote Control ในอนาคต ให้ใช้เลขฐาน 16 ตัวพิมพ์เล็ก 64 ตัวของ SHA-256 ที่ตรงกับกุญแจ ESP32 ตามรายละเอียดด้านล่าง |
| `SPREADSHEET_ID`, `DEVICE_TOKEN_HASH` | ใช้ค่าเดิมของ Spreadsheet และ ESP32 |
| `ACCESS_CODE_VERIFIER` | เป็น property ของ Login รุ่นก่อน เก็บไว้ได้ระหว่างช่วง rollback หลังยืนยันการย้ายรุ่นแล้วจึงนำออก |

Apps Script จัดการ `EEEM12_SESSIONS_V2` และ `EEEM12_LOGIN_LIMIT_V1` เอง เก็บค่าในตารางไว้ใน Script Properties ของโปรเจกต์เดิมเท่านั้น

### คำนวณ verifier สำหรับ Password เว็บไซต์

รัน Python ในเครื่องแล้วกรอก Password เว็บไซต์ผ่าน prompt แบบซ่อนตัวอักษร โปรแกรมแสดงเฉพาะ verifier ที่จะวางใน `WEBSITE_PASSWORD_VERIFIER` ใช้ PBKDF2-HMAC-SHA-256 จำนวน 600,000 รอบและ salt สุ่ม 16 ไบต์. [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

```python
from getpass import getpass
from hashlib import pbkdf2_hmac
from secrets import token_bytes

password = getpass("Website password: ")
if not 8 <= len(password) <= 128 or any(ch in password for ch in "\0\r\n"):
    raise SystemExit("Use 8 to 128 characters without line breaks.")
salt = token_bytes(16)
digest = pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000)
print(f"pbkdf2-sha256$600000${salt.hex()}${digest.hex()}")
```

สำหรับการติดตั้งปัจจุบันให้เปิดใช้งานแบบ read-only หากเปิด Remote Control ในอนาคตหลังผ่าน ACL, Protocol และ Hardware Safety Acceptance ให้ใช้ secret แบบ entropy สูงตัวเดิมที่ ESP32 เก็บเป็น `COMMAND_SIGNING_KEY` คำนวณ SHA-256 ของข้อความ UTF-8 นั้นหนึ่งครั้ง แล้วเก็บ digest ในรูป hex ภายใต้ `COMMAND_SIGNING_KEY_HEX` ฝั่ง Apps Script เบราว์เซอร์ใช้ไบต์ของ digest เป็นกุญแจ HMAC โดยตรง ส่วน ESP32 ยังคำนวณจาก secret เดิมของเครื่อง ห้ามใช้ Password เว็บไซต์หรือค่า verifier เป็น Signing Key

## Deploy เวอร์ชันใหม่โดยรักษา URL

เปิด **Deploy → Manage deployments → Edit → Version: New version** ใน deployment เดิม ตั้ง **Execute as: Me** และ **Who has access: Anyone** เพื่อให้เบราว์เซอร์และ ESP32 ส่ง HTTPS request ได้โดยไม่ต้องมี Google cookie การตรวจสิทธิ์อ่านและเขียนอยู่ใน `doPost` ส่วน `doGet` แสดงสถานะบริการเท่านั้น หาก Workspace policy ไม่อนุญาตตัวเลือก Anyone ให้ตรวจนโยบายเจ้าของ deployment ก่อนใช้ต่อ. [Google Apps Script web apps](https://developers.google.com/apps-script/guides/web)

ทดสอบ URL เดิมโดยเปิดหน้าต่างส่วนตัว ควรได้ JSON ที่มี `ok: true`, `service` และ `protocol_version: 1` จากนั้นส่ง POST แบบ `Content-Type: text/plain;charset=UTF-8` ไปที่ `/exec` เบราว์เซอร์ใช้ CORS ตามปกติและติดตาม HTTPS redirect ของ Content Service ไปยัง Google ปลายทาง. [Apps Script URL เดิม](https://script.google.com/macros/s/AKfycbz7r3aA9r8dfilCJI5BoyHDQhiOXYXAOOm6jQA82X16F_0arGPosjFX9FE4K-1alDcu/exec) [Google Content Service](https://developers.google.com/apps-script/guides/content)

| POST action | ฟิลด์หลัง `action` | การตรวจสอบ |
| --- | --- | --- |
| `login` | `password` | รหัสถูกคืน `session_token`, `expires_at_ms`, `mqtt_password` และ `command_authorized` ผ่าน HTTPS โปรแกรมคืน `AUTH_INVALID` เมื่อรหัสผิด |
| `session`, `logout` | `session_token` | ตรวจ session และยกเลิกฝั่งเซิร์ฟเวอร์เมื่อ logout |
| `command-key` | `session_token` | คืน `command_signing_key_hex` เฉพาะ session ที่ได้รับอนุญาตตอน Login และขณะที่ Remote Control กับ Safety Acceptance ฝั่งเซิร์ฟเวอร์เป็น `true` |
| `history` | `session_token`, `seconds` | รับ 600, 3600, 43200, 86400, 604800 หรือ 2592000 คืน `end_ms` และจุด `{time,value}` สูงสุด 480 |
| `alarms` | `session_token` | คืนรายการ alarm ล่าสุดไม่เกิน 100 รายการในช่วง 30 วัน |
| `device-telemetry` | `device_token`, `record_id`, `data` | `data` คือ snapshot v1, ค่าที่อ่านไม่ได้เป็น `null` |
| `device-alarm` | `device_token`, `record_id`, `data` | `data` มี `timestamp_ms`, `device_id`, `boot_id`, `alarm_code`, `message`, `active` แบบ boolean |

หลัง deployment ใหม่ เปิดหน้า GitHub Pages ในเบราว์เซอร์จริง ทดสอบ Password ผิดและถูก การรับ telemetry ผ่าน MQTT การโหลดกราฟ การ Logout และการอ่านซ้ำด้วย session ที่หมดอายุ ตรวจคำขอที่ไม่มี session ให้ได้ `SESSION_INVALID` และตรวจว่า `command-key` คืน `COMMAND_FORBIDDEN` เมื่อใช้ session แบบ read-only. [GitHub Pages เป้าหมาย](https://sarawut39.github.io/Oxygen-in-Water-EEEM12/)

หากยังพบ Google Sign-in/401 ให้ตรวจว่าแก้ version ใน deployment เดิมและเลือก Anyone สำเร็จ หากเว็บแอปแบบ Anyone คืน JSON ให้ ESP32 แต่เบราว์เซอร์ยังติด CORS ทางเลือกคือ relay HTTPS แบบ allowlist ของ Pages origin ที่ส่งต่อ POST และคงการตรวจ Password และ session ใน Apps Script ต้องทดสอบก่อนเลือกผู้ให้บริการและตรวจว่าอยู่ในโควตาฟรี เก็บ Spreadsheet เป็น Restricted และให้เบราว์เซอร์อ่านผล JSON จริง

## ทดสอบการเขียนและ Retention

1. ทดสอบ POST ด้วย ESP32 ที่มี Device Token หลังแยก actuator ตามขั้นตอนหน้างาน ตรวจว่า response คืน `{"ok":true,"record_id":"…"}` และชีตมีแถวเดียวต่อ record ID ส่ง record ID และข้อมูลเดิมซ้ำแล้วควรได้ผลเดิม ส่วน ID เดิมกับข้อมูลที่ต่างกันได้ `RECORD_CONFLICT` ตรวจ token ผิดว่าได้ `AUTH_INVALID`
2. ให้ firmware ส่ง sample ทุก 60 วินาที เก็บ timestamp UTC epoch milliseconds และใช้ record ID เดิมสำหรับ retry ของตัวอย่างเดียวกัน `received_at_ms` มาจาก backend ใช้ response JSON เป็นหลักฐานการรับข้อมูลโดย ESP32 ต้องตรวจใบรับรอง TLS และรองรับ redirect สำหรับการอ่านผลจาก Google
3. ตรวจชีต `Sensor_History` และ `Alarm_History` ว่าข้อมูลตรงกับอุปกรณ์จริงโดยเฉพาะ `alarm_id` จาก `record_id` และ `status` แบบ boolean จาก `active` เว็บแสดงเวลา Asia/Bangkok
4. เลือก `testRetentionEEEM12` และกด **Run** ก่อนใช้งานจริง ฟังก์ชันนี้ทดสอบข้อมูลตัวอย่างแยกในหน่วยความจำ รวมถึง header, timestamp เท่าขอบ, แถวที่มีข้อมูลผิดรูปแบบ และแถวของอุปกรณ์อื่น
5. เลือก `previewRetentionEEEM12` และกด **Run** ตรวจจำนวน `eligible` ใน Execution log เทียบกับแถวของ `eem12-01` ที่เก่ากว่า 30 วัน โดย `removed` ต้องเป็น 0
6. เมื่อผ่านทุกข้อ ให้รัน `installRetentionTriggerEEEM12` จากบัญชีเจ้าของเดียวกัน ตรวจหน้า **Triggers** ให้มี time-driven trigger ของ `pruneHistoryEEEM12` รายวันหนึ่งรายการ ช่วง 03:00–04:00 Asia/Bangkok และตรวจ Executions หลังรอบแรก การติดตั้งซ้ำจากบัญชีเดียวกันใช้ trigger เดิม

Apps Script session ใช้อายุ 8 ชั่วโมงและอนุญาตพร้อมกันสูงสุด 32 session มีการจำกัดการลองรหัสผิดรวม 12 ครั้งต่อช่วง 5 นาที Logout ยกเลิก History session และปิด MQTT client ในแท็บ รหัสผ่าน MQTT แบบถาวรยังใช้เชื่อมต่อ broker ได้จนกว่าจะเปลี่ยนหรือถอนสิทธิ์ที่ broker

## Rollback

ถ้าต้องย้อนเวอร์ชันให้เปิด **Deploy → Manage deployments → Edit** เลือกเวอร์ชันก่อนหน้าใน deployment เดิมเพื่อรักษา URL ถ้าต้องหยุด retention ให้ลบเฉพาะ daily trigger ของ `pruneHistoryEEEM12` การย้อนเวอร์ชันไม่กู้แถวที่ถูก retention ลบไปแล้ว ให้ตรวจสำเนาส่วนตัวก่อนเปิด trigger จริง
