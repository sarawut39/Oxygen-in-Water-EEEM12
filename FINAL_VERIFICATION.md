# Final Verification — EEEM12 HTTPS Bidirectional Control

Branch `https-bidirectional-control` · Production Web baseline `a1d98e5`

Website, Apps Script และ Firmware Candidate อ้างอิงเชื่อมครบสำหรับ Start/Stop, Auto/Manual, VFD Manual, 50/60 Hz และ DO Min/Max หลักฐานด้านล่างแยกผล Software ออกจาก Google TEST และอุปกรณ์จริง ค่าเริ่มต้นของ Candidate ปิดการควบคุมและใช้ค่าตั้งเครือข่ายว่าง

## ผลตรวจและหลักฐาน

| ขอบเขต | ผล | หลักฐาน |
| --- | --- | --- |
| Typecheck และ Unit/API/Integration | **PASS 29/29** | `npm.cmd run typecheck`, `npm.cmd test` ตรวจ session/Device Token, ACK, replay, expiration, cutoff, rate limit, duplicate และ Telemetry/Alarm/Retention 30 วัน |
| Browser Regression และ Error Handling | **PASS 16/16** | `npm.cmd run test:browser` ตรวจ Desktop/Mobile, ปุ่มทั้งหก, สถานะก่อน ACK, หลุดระหว่างส่ง, ปฏิเสธ, timeout, ไม่ submit ซ้ำหลัง response หาย, Login/Logout, กราฟ/ประวัติ และโหลดต่อระหว่างจำลอง Blynk quota exhaustion |
| Native C++ SIL และ Command Contract | **PASS** | `npm.cmd run test:sil` ใช้ codec, controller mailbox และ Blynk mirror จาก C++ จริงรับส่งกับ Apps Script VM ตรวจชื่อและชนิด field ทั้งหก, request/response keys, ACK ซ้ำ, ID/boot/link ไม่ตรง, stale state, หมดอายุ, ปฏิเสธด้วย interlock จำลอง และยกเลิกคิว |
| Sync ระหว่าง Website, Blynk และ ESP32 | **PASS ใน SIL** | ใช้ snapshot ที่ยืนยันแล้วส่ง ACK, `latest` และ Blynk widget fixture เทียบค่าทั้ง 6 รายการพร้อม Motor/Valve ตรงกัน แยก Blynk network worker ออกจากลูปควบคุมและ HTTPS worker |
| Web Security และ Build | **PASS** | `npm.cmd run build` และ Source/Dist/Tracked secret scan ผ่าน Browser บล็อกปลายทางนอก Content Security Policy ซึ่งอนุญาตเฉพาะ origin เว็บ, Apps Script และ Google ContentService |
| Firmware Candidate เต็ม | **PASS Compile/Link** | PlatformIO `esp32dev`, Espressif32 7.0.1, Arduino-ESP32 2.0.17, ArduinoJson 7.4.3 และ Blynk 1.4.0 เทียบไฟล์ `lib/Control` 10 ไฟล์กับซอร์สอ้างอิงแล้วตรงกันทุกไบต์ Dependency OneWire มีคำเตือน preprocessor จากเวอร์ชันที่ติดตั้ง Build จบสำเร็จ |
| Production API ปัจจุบัน | **PASS เฉพาะ GET health** | ตรวจ TLS และ redirect `302` ไป `script.googleusercontent.com` แล้วได้ `200` กับ `https-telemetry` ไม่ส่งคำสั่งไปปลายทางเดิม |
| Google TEST สำหรับ revision คำสั่ง | **NOT TESTED** | ยังไม่มี credential และ deployment ของ revision นี้สำหรับการทดสอบ cloud จริง ตรวจตรรกะเดียวกันใน Apps Script VM แล้ว |
| Cross-network กับ ESP32/Blynk จริง และโควตาจริง | **NOT TESTED** | Browser จำลองการแยก origin และ outage แล้ว ยังไม่ได้ทดสอบจากเครือข่ายบอร์ดจริงถึง Google TEST/Blynk หรือวัด usage 24 ชั่วโมง |
| Hardware Verification | **NOT TESTED** | ยังไม่มี ESP32 สำหรับตรวจ handshake/SNTP, Safety Interlock, ลำดับ Start/Stop, VFD, DO, Motor/Valve feedback และพฤติกรรมระหว่าง quota exhaustion บนฮาร์ดแวร์ |

ชุด Software ที่รันได้ในเครื่องมี **Unit/Integration 29/29 และ Browser 16/16 ผ่าน** รวมทั้ง Native SIL และ Build ตามตาราง ไม่มี FAIL ค้างในชุดดังกล่าว ผล NOT TESTED แยกจากคะแนนนี้

## Security, reliability และ quota

- Website ใช้ Website Session ส่วน poll/ACK ใช้ Device Token การส่งคำสั่งเป็นแบบครั้งเดียวและผูกกับ Boot ID, Connection ID, deadline และค่าที่คาดไว้ Controller loop ตรวจเงื่อนไขซ้ำก่อนเปลี่ยนค่า หาก Blynk STOP เข้ามาในรอบเดียวกันจะปฏิเสธคำสั่งเว็บในรอบนั้น ลำดับการขับอุปกรณ์และ interlock เดิมอยู่ใน `PumpController` และ gate ของ reference source [HTTPS Command Contract](HTTPS_COMMAND_CONTRACT.md) · [NIST Guide to OT Security](https://csrc.nist.gov/pubs/sp/800/82/r3/final)
- Reference Candidate ใช้ Blynk TLS บนพอร์ต 443 แทนพอร์ต 80 ของ reference เดิม เมื่อ Blynk reconnect จะเผยแพร่ snapshot ล่าสุดจาก ESP32 ก่อนเปิดรับการเปลี่ยนค่า และไม่ได้เรียก `syncVirtual` เพื่อนำค่าเก่าจาก Cloud มาใช้ Worker แบ่งการเผยแพร่ไม่เกิน 6 ค่าต่อกลุ่มต่อวินาที บวก Alarm ได้ 1 รายการ จึงอยู่ต่ำกว่าคำแนะนำ 10 ค่าต่อวินาที สถานะ Blynk อัปเดตได้เมื่อ Cloud เชื่อมต่อและบัญชีมีโควตา ส่วน HTTPS worker ไม่ต้องอาศัย Blynk [Blynk security](https://docs.blynk.io/en/blynk.cloud/security) · [Blynk rate guidance](https://docs.blynk.io/en/blynk-library-firmware-api/limitations-and-recommendations)
- Google Properties คำนวณ **36,720/50,000 ครั้งต่อวัน** สำหรับ ESP32 หนึ่งเครื่อง เว็บหนึ่งหน้าต่างเปิดต่อเนื่อง และ 60 คำสั่งต่อวัน การจำลอง idle poll 4,320 รอบใช้ **12,960 reads, 0 writes, 0 Sheet opens** สองหน้าต่างเปิดต่อเนื่องประมาณ **51,120 ครั้ง** ส่วน Blynk ใช้โควตาแยกจาก Google [Google Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
- V14–V17 ของ Blynk สำหรับ setpoint และ PID ยังทำงานผ่าน handler เดิมใน Candidate ขอบเขต Website ใช้หก control เดิมของ Dashboard Layout, สี, CSS และหน้า Login คงรูปแบบเดิม [HTTPS Command Contract](HTTPS_COMMAND_CONTRACT.md)

## ทำซ้ำและงานค้างก่อนใช้งานจริง

สร้าง Firmware Candidate ในโฟลเดอร์ใหม่จากซอร์สอ้างอิงที่ตัวสร้างตรวจ SHA-256 ไว้ เครื่องมือแยกสำเนา Candidate ออกจาก source เดิมและล้างค่าตั้งเครือข่ายในสำเนา ใช้ไฟล์ `Eeem12SiteConfig.h` ของ Candidate เป็นจุดตั้ง URL, Device Token และ CA สำหรับ TEST ผ่านกระบวนการจัดการ credentials ของทีม

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:browser
npm.cmd run scan
npm.cmd run scan -- --dist
npm.cmd run test:sil -- 'C:/msys64/ucrt64/bin/g++.exe' '../phase06d5a-integration/development/.pio/libdeps/esp32dev/ArduinoJson/src'
node scripts/prepare-reference-firmware.mjs ../phase06d5a-integration/development ../isolated/eeem12-https-candidate
pio run --project-dir ../isolated/eeem12-https-candidate -e esp32dev
```

1. นำ revision นี้ไปยัง Apps Script TEST ที่ใช้ Sheet แยกจาก Production และตรวจ security/ACK/timeout/retention กับ deployment จริง รวมทั้งบันทึก usage 24 ชั่วโมง
2. เทียบ Firmware Candidate กับ source และ configuration ของ ESP32 ที่จะใช้งานจริง ตรวจว่า Blynk datastream ของปุ่มควบคุมไม่ได้เปิดการส่งค่า Cloud เก่าให้อุปกรณ์เมื่อ reconnect และยืนยัน TLS กับ Blynk endpoint ที่ใช้งาน
3. เมื่อมีบอร์ดและได้รับอนุมัติ ให้ทดสอบบนเครือข่ายที่แยกจาก Browser ตั้งแต่ cold boot, SNTP/TLS, Blynk quota exhaustion, การหลุดแล้ว reconnect, interlock และ feedback จริงของอุปกรณ์ ก่อนเปิดใช้ Production

ไม่มีการ Flash, Push หรือ Deploy Production ในการตรวจรอบนี้
