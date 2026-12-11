# ติดตั้ง Google Sheets และ Apps Script สำหรับ EEEM12

ใช้ Spreadsheet **Oxygen in Water EEEM12** เดิมและโปรเจกต์ Apps Script **Oxygen EEEM12 API** เดิม เปิดจาก Spreadsheet ผ่าน **Extensions → Apps Script** เก็บสิทธิ์เข้าถึง Spreadsheet เป็น **Restricted**. [Spreadsheet เดิม](https://docs.google.com/spreadsheets/d/16-BkS6BD0vr0DZSSJCkdICZz3aNz9-LvxzHchlqC4KY/edit)

## อัปเดต Code.gs และ Script Properties

1. เก็บสำเนา `Code.gs` และ manifest ปัจจุบันในที่ส่วนตัว จากนั้นเปิด `Code.gs` เดิมใน Apps Script แล้ววางเนื้อหาจาก `google-apps-script/Code.gs` ทั้งไฟล์
2. เปิด **Project Settings → Show "appsscript.json" manifest file in editor** แล้ววางเนื้อหาจาก `google-apps-script/appsscript.json` ใช้ V8 และ timezone `Asia/Bangkok`
3. ไปที่ **Project Settings → Script properties** เก็บ `SPREADSHEET_ID` เดิมไว้ ให้ตรงกับ `16-BkS6BD0vr0DZSSJCkdICZz3aNz9-LvxzHchlqC4KY` เพิ่ม `ACCESS_CODE_VERIFIER` และ `DEVICE_TOKEN_HASH` ตามวิธีด้านล่าง ระบบสร้างข้อมูล session และ rate limit เองเมื่อใช้งาน
4. เลือก `setupEEEM12` แล้วกด **Run** และอนุมัติ Google scopes ของบัญชีเจ้าของ สคริปต์ตรวจชื่อชีตและ headers ตามลำดับเดิม เมื่อพบ headers คนละแบบ ให้หยุดและตรวจชื่อคอลัมน์ก่อนดำเนินการ

### สร้างค่าลับ

ใช้ password manager ที่มีตัวสร้างแบบสุ่มเชิงเข้ารหัส สร้างเลขฐาน 16 สุ่มยาว 64 ตัวอักษรสองค่าที่แยกกัน เก็บค่าหนึ่งเป็น **Access Code** สำหรับ Google API และการลงนามคำสั่ง อีกค่าเป็น Device Token สำหรับ ESP32 ส่ง Google API หน้า Login รับรหัสของ broker แยกในช่อง **MQTT Password**

ใช้ Python ในเครื่องโดยกรอกผ่าน prompt แบบซ่อนตัวอักษร ตัวอย่างแสดงเพียงค่าที่ใช้ใส่ Script Properties

```python
from getpass import getpass
from hashlib import sha256

access = getpass("Operator access code: ").encode("utf-8")
device = getpass("Device token: ").encode("utf-8")
assert len(access) == len(device) == 64
assert all(c in b"0123456789abcdefABCDEF" for c in access + device)
assert access != device

verifier = sha256(b"oxycloud-access-verifier-v1." + access).hexdigest()
device_hash = sha256(device).hexdigest()
print("ACCESS_CODE_VERIFIER", verifier)
print("DEVICE_TOKEN_HASH", device_hash)
```

ตั้ง `COMMAND_SIGNING_KEY` ฝั่ง ESP32 เป็น **Operator Access Code ต้นฉบับ** ตามตัวอักษรที่ผู้ใช้กรอกในหน้าเว็บ Firmware ทำ SHA-256 กับข้อความ UTF-8 นี้ภายในหนึ่งครั้งเพื่อได้กุญแจ HMAC ขนาด 32 ไบต์ จึงห้าม provision ค่า SHA-256 ที่คำนวณไว้แล้ว ไม่ว่าจะอยู่ในรูปไบต์ดิบหรือ hex และห้ามใช้ `ACCESS_CODE_VERIFIER` แทน เก็บค่าต้นฉบับผ่านช่องทาง provision สำหรับ secret ของ ESP32 โดยแยกจาก credential ของ Device MQTT และ token สำหรับ Google API ใช้ค่าตัวอย่างเฉพาะในการทดสอบ ห้ามวางค่าจริงใน source, build, terminal history, Git, แชต หรือ error logs

## Deploy เวอร์ชันใหม่โดยรักษา URL

เปิด **Deploy → Manage deployments → Edit → Version: New version** ใน deployment เดิม ตั้ง **Execute as: Me** และ **Who has access: Anyone** เพื่อให้เบราว์เซอร์และ ESP32 ส่ง HTTPS request ได้โดยไม่ต้องมี Google cookie การตรวจสิทธิ์อ่านและเขียนอยู่ใน `doPost` ส่วน `doGet` แสดงสถานะบริการเท่านั้น หาก Workspace policy ไม่อนุญาตตัวเลือก Anyone ให้ตรวจนโยบายเจ้าของ deployment ก่อนใช้ต่อ. [Google Apps Script web apps](https://developers.google.com/apps-script/guides/web)

ทดสอบ URL เดิมโดยเปิดหน้าต่างส่วนตัว ควรได้ JSON ที่มี `ok: true`, `service` และ `protocol_version: 1` จากนั้นส่ง POST แบบ `Content-Type: text/plain;charset=UTF-8` ไปที่ `/exec` เบราว์เซอร์ใช้ CORS ตามปกติและติดตาม HTTPS redirect ของ Content Service ไปยัง Google ปลายทาง. [Apps Script URL เดิม](https://script.google.com/macros/s/AKfycbz7r3aA9r8dfilCJI5BoyHDQhiOXYXAOOm6jQA82X16F_0arGPosjFX9FE4K-1alDcu/exec) [Google Content Service](https://developers.google.com/apps-script/guides/content)

| POST action | ฟิลด์หลัง `action` | การตรวจสอบ |
| --- | --- | --- |
| `login` | `access_code` | รหัสถูกคืน `session_token` และ `expires_at_ms`; รหัสผิดได้ `AUTH_INVALID` |
| `session`, `logout` | `session_token` | ตรวจ session และยกเลิกฝั่งเซิร์ฟเวอร์เมื่อ logout |
| `history` | `session_token`, `seconds` | รับ 600, 3600, 43200, 86400, 604800 หรือ 2592000 คืน `end_ms` และจุด `{time,value}` สูงสุด 480 |
| `alarms` | `session_token` | คืนรายการ alarm ล่าสุดไม่เกิน 100 รายการในช่วง 30 วัน |
| `device-telemetry` | `device_token`, `record_id`, `data` | `data` คือ snapshot v1, ค่าที่อ่านไม่ได้เป็น `null` |
| `device-alarm` | `device_token`, `record_id`, `data` | `data` มี `timestamp_ms`, `device_id`, `boot_id`, `alarm_code`, `message`, `active` แบบ boolean |

หลัง deployment ใหม่ เปิดหน้า GitHub Pages ในเบราว์เซอร์จริงและตรวจว่า HTTPS redirect คืน JSON ที่เบราว์เซอร์อ่านได้ ทดสอบ access code ผิดและถูก การโหลดกราฟ การ logout และการอ่านซ้ำด้วย session ที่หมดอายุ ตรวจคำขอที่ไม่มี session ให้ได้ `SESSION_INVALID` โดยไม่มีข้อมูลกลับมา. [GitHub Pages เป้าหมาย](https://sarawut39.github.io/Oxygen-in-Water-EEEM12/)

หากยังพบ Google Sign-in/401 ให้ตรวจว่าแก้ version ใน deployment เดิมและเลือก Anyone สำเร็จ หากเว็บแอปแบบ Anyone คืน JSON ให้ ESP32 แต่เบราว์เซอร์ยังติด CORS ทางเลือกคือ relay HTTPS แบบ allowlist ของ Pages origin ที่ส่งต่อ POST และคงการตรวจ Access Code/session ใน Apps Script ต้องทดสอบก่อนเลือกผู้ให้บริการและตรวจว่าอยู่ในโควตาฟรี เก็บ Spreadsheet เป็น Restricted และให้เบราว์เซอร์อ่านผล JSON จริง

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
