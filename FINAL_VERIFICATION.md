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
| Google TEST Version 3 สำหรับ revision คำสั่ง | **PASS 15/15 · FAIL 0** | Firmware SIL ส่งคำสั่งครบทั้ง 6 ฟังก์ชันและอ่าน snapshots กลับจาก Google Sheets TEST จริง [หลักฐานล่าสุด](archive/google-command-sil-20261213T162234241Z.log) |
| Cross-network กับ ESP32/Blynk จริง และโควตาจริง | **NOT TESTED** | Browser จำลองการแยก origin และ outage แล้ว ยังไม่ได้ทดสอบจากเครือข่ายบอร์ดจริงถึง Google TEST/Blynk หรือวัด usage 24 ชั่วโมง |
| Hardware Verification | **NOT TESTED** | ยังไม่มี ESP32 สำหรับตรวจ handshake/SNTP, Safety Interlock, ลำดับ Start/Stop, VFD, DO, Motor/Valve feedback และพฤติกรรมระหว่าง quota exhaustion บนฮาร์ดแวร์ |

ชุด Google TEST Version 3 ผ่าน **15/15 (100%) · FAIL 0** ชุด Software ในเครื่องของ Branch ผ่านตามตาราง และ Regression หลังแก้ parser ผ่าน 36/36 ผล Hardware และการวัดโควตาจริง 24 ชั่วโมงแยกจากคะแนนเหล่านี้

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

1. บันทึกการใช้โควตาและความพร้อมใช้งานจริงตลอด 24 ชั่วโมงเมื่อทดสอบบนเครือข่ายที่จะใช้งาน รอบ Firmware SIL ครบ 15 รายการบน TEST Version 3 แล้ว
2. เทียบ Firmware Candidate กับ source และ configuration ของ ESP32 ที่จะใช้งานจริง ตรวจว่า Blynk datastream ของปุ่มควบคุมไม่ได้เปิดการส่งค่า Cloud เก่าให้อุปกรณ์เมื่อ reconnect และยืนยัน TLS กับ Blynk endpoint ที่ใช้งาน
3. เมื่อมีบอร์ดและได้รับอนุมัติ ให้ทดสอบบนเครือข่ายที่แยกจาก Browser ตั้งแต่ cold boot, SNTP/TLS, Blynk quota exhaustion, การหลุดแล้ว reconnect, interlock และ feedback จริงของอุปกรณ์ ก่อนเปิดใช้ Production

ไม่มีการ Flash, Push หรือ Deploy Production ในการตรวจรอบนี้

## Release alignment และ Google TEST รอบปิดงาน

**Firmware ที่เจ้าของยืนยัน** ESP32 Integration **80/80 PASS, FAIL 0** สำหรับ SHA `0524e3f681914710357090361a27eea63a5440ee` ผลนี้อ้างจากเจ้าของและผูกกับ SHA ที่ใช้จริง

**Release ที่จัดชุด** SHA `263b46f832deb2dc953e5a0d3303ad4d4bc09bd2` เก็บซอร์สและ Contract จาก Git tree เดียวกันใน [EEEM12-HTTPS-263b46f.zip](archive/EEEM12-HTTPS-263b46f.zip) ตรวจ Git tree หลังแตก ZIP ตรงกับ commit และ Secret Scan ผ่านทั้ง 54 ไฟล์ [SHA-256 และไฟล์สำคัญ](archive/EEEM12-HTTPS-263b46f.sha256)

| ส่วนที่เทียบระหว่าง `0524e3f` กับ `263b46f` | ผลต่อ ESP32 |
| --- | --- |
| JSON Contract | เพิ่ม `response_fields` เป็นเอกสารสำหรับ poll, ACK และ command delivery เท่านั้น หลังแยกส่วนที่เพิ่มแล้ว JSON ที่เหลือตรงกันทั้งไฟล์ ค่า version, endpoint actions, timing, command fields และ request keys คงเดิม |
| Apps Script และ Browser command source | `Code.gs`, `Commands.gs`, source ที่สร้างและ parse คำสั่งใน Browser และ `public/config.json` ตรงกันทุกไบต์ `index.html` เพิ่ม CSP สำหรับปลายทางเว็บ |
| Firmware C++ | แยก wire codec เป็น `Eeem12CommandWire.h/.cpp` และตรวจรูป Command ID กับชนิด deadline เข้มขึ้น เพิ่ม mailbox และ Blynk mirror สำหรับซอร์สอ้างอิง `Eeem12Https.h` ตรงกันทุกไบต์ Firmware ที่ผ่านชุด `0524e3f` ใช้โปรโตคอลเดิมได้ หากย้ายไปซอร์ส `263b46f` ให้ใช้ชุด C++ ที่ตรงกันทั้งชุดแล้วคอมไพล์ใหม่ |

### หลักฐานการรันรอบนี้

| รายการ | ผล |
| --- | --- |
| Contract/source alignment และ ZIP | **PASS** JSON schema เดิมและ Apps Script ตรงกัน Release ZIP ตรงกับ Git tree |
| Firmware SIL runner ของ Google TEST ในโหมด VM | **PASS** ผ่านทั้ง 6 คำสั่งพร้อม native ACK, mirror state, ปฏิเสธสิทธิ์, duplicate ACK, duplicate submit, expire/reconnect และอ่าน snapshots ครบทั้ง 6 รายการ ใช้ Apps Script VM และ Sheets จำลอง |
| ตัวตรวจขอบเขต TEST, credentials และ UTC | **PASS 7/7** ปฏิเสธ Production, ตรวจ workbook, ตรวจ redirect, ตรวจ routes และ credentials แยกกัน และทดสอบการปรับเวลา SIL |
| Google Apps Script และ Google Sheets TEST จริง | **PASS 15/15** รันครบ 6 คำสั่งบน TEST Version 3 และอ่านหก snapshots กลับจากประวัติใน Sheets [หลักฐานล่าสุด](archive/google-command-sil-20261213T162234241Z.log) |
| Hardware Verification | **NOT TESTED** ไม่มีบอร์ด ESP32 ผล ESP32 Integration 80/80 ของเจ้าของและ SIL แยกจากผล Hardware |

ชุด Software Verification บน Google TEST ปิดงานแล้วที่ **15/15 PASS · FAIL 0** รอบปรับ UTC ตรวจเฉพาะตัวรันและชุด cloud จริง ไม่รัน Browser หรือ ESP32 Integration 80/80 ของเจ้าของซ้ำ

### ใช้ deployment TEST เดิม

การรันก่อนอัปเดตเป็น Version 3 ยืนยัน workbook TEST และ Native Firmware SIL build ได้ แต่ `device-command-poll` คืน `BAD_ACTION` เพราะ revision ใน deployment ตอนนั้นยังไม่มี command routes [หลักฐานย้อนหลัง](archive/google-command-sil-20261213T154704138Z.log)

Apps Script Editor แจ้ง `ParseError: Unexpected token =` ที่ `Commands.gs` บรรทัด 174 ตอนบันทึก `||=` ซึ่งเป็น logical assignment ฉบับแก้เปลี่ยนเป็นการกำหนดค่า boolean ปกติและคงเงื่อนไขการเขียน ledger เดิม การตรวจครอบคลุมทั้งไฟล์ `Commands.gs` และ `Code.gs` ด้วยตัวตรวจ syntax แบบ global script และ compatibility gate ระดับ ES2019 รวมถึงการเรียก host API ที่ Apps Script ไม่มี `Code.gs` ผ่านโดยคงไฟล์เดิม ส่วน manifest ยังใช้ V8 [Google Apps Script V8 runtime](https://developers.google.com/apps-script/guides/v8-runtime#v8_runtime_limitations)

| การตรวจหลังแก้ parser | ผล |
| --- | --- |
| Syntax/compatibility ของทั้งสองไฟล์ | **PASS 2/2** รวม regression ที่ยืนยันว่าตัวตรวจจับ `||=` และ host API ที่ไม่รองรับ |
| Unit/API/Integration | **PASS 36/36** รวมเขียน ledger ครั้งเดียวเมื่อส่งคำสั่งหรือ timeout และไม่เขียนเพิ่มเมื่อสถานะยังเดิม |
| Browser command regression | **PASS 3/3** ครบหก control, rejected/timeout และการกู้ผลจาก submit response ที่หาย |
| Firmware SIL กับ Apps Script VM | **PASS 6/6 ฟังก์ชัน** พร้อม ACK และอ่าน snapshots กลับจาก Sheet จำลอง |
| PowerShell TEST launcher, Web Build และ Source Secret Scan | **PASS** Launcher ตรวจ syntax และ SHA-256 ของไฟล์ที่จะวาง TEST ทดสอบลำดับ clipboard ใน fixture แล้ว |
| Apps Script Editor และ Google TEST จริงของฉบับแก้ | เจ้าของยืนยัน Deploy TEST Version 3 สำเร็จ และ Firmware SIL ผ่าน **15/15** บน deployment เดิม Hardware คง **NOT TESTED** |

ZIP ของ `263b46f` เป็นหลักฐานของ release เดิม ให้ใช้สคริปต์ด้านล่างสำหรับไฟล์ Apps Script ฉบับแก้ SHA-256 ของ `Commands.gs` ฉบับนี้คือ `cd75f759349d71c85ea94b3faa913661386245d2560f0d335858d38166daa100` ไม่มีการเปลี่ยน ESP32, Command Contract, Credentials หรือ Production

Copy & Run ใน PowerShell เครื่องนี้ สคริปต์ตรวจ syntax และ SHA-256 ก่อนคัดลอกทีละไฟล์ให้วางใน TEST Editor จากนั้นจะแสดงขั้นตอนอัปเดต deployment TEST เดิมโดยคง URL, สิทธิ์ และ workbook เดิม สคริปต์จะตรวจ `/exec` และ Sheet ID แบบไม่ใช้ credentials ก่อน หากยังได้ `BAD_ACTION` จะหยุดก่อนขอ Website Password หรือ Device Token เมื่อผ่านแล้ว ให้ใช้ credentials เดิมผ่าน Secure Prompt สคริปต์จะรัน Firmware SIL จริงต่อและบันทึก evidence ใน `archive/google-command-sil-*.log`

```powershell
Set-Location -LiteralPath 'D:\Oxygen EEM12\OxyCloud-TypeScript\eeem12-web'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-google-command-test.ps1 -UpdateTestSource
```

ถ้า TEST deploy ฉบับแก้แล้ว ให้ละ `-UpdateTestSource` หากต้องการส่งงานต่อหลังเตรียมข้อมูล ให้เพิ่ม `-PrepareOnly` และส่ง `Ready` ในแชตโดยไม่ส่งรหัส

ตัวรันปฏิเสธ Production URL และ Spreadsheet hash ก่อนส่งคำสั่ง ตรวจ attestation ของ workbook ที่ API เปิดจริง ส่ง snapshots เฉพาะ TEST และลบไฟล์ DPAPI ชั่วคราวหลังรัน ตัวเลือก `--vm` ใช้สำหรับตรวจตัวรันในเครื่องและแสดง `VM ONLY` แยกจาก `GOOGLE TEST` ไม่มีการ Deploy Production

### ติดตาม Google TEST Version 3

การรัน Version 3 ครั้งแรกผ่าน TEST attestation และ Native Firmware SIL build แต่ log รวมแจ้งเพียง `Check did not complete` [หลักฐานย้อนหลัง](archive/google-command-sil-20261213T160516914Z.log) ตัวรันวินิจฉัยแยกขั้นแล้วพบว่า Website Password ผ่านและ API รับ Device Token แต่ heartbeat ได้ `BAD_CONTROL_LINK` [หลักฐานวินิจฉัย](archive/google-command-sil-20261213T162048029Z.log)

ตัวรันฉบับวินิจฉัยใหม่แยกผลการตรวจเส้นทางโดยไม่มี credentials, Website Password และ Device Token/heartbeat เป็นคนละขั้น ใน Secure Prompt จะตรวจทั้งสอง route ก่อนขอรหัส จากนั้นตรวจ Password และ Token แยกกัน โดยใช้ ACK ที่จงใจไม่ครบเพื่อยืนยัน Token โดยไม่สร้าง control link หรือส่งคำสั่ง หากรหัสตัวใดถูกปฏิเสธจะขอกรอกเฉพาะตัวนั้น ข้อมูล DPAPI ที่ผ่านการเตรียมจะอยู่ชั่วคราวเมื่อรันไม่ผ่านเพื่อใช้ตรวจซ้ำ และจะถูกลบเมื่อรันสำเร็จ

การวัด HTTP Date จาก Google TEST สามครั้งพบว่าเวลาเครื่อง Web เร็วกว่า Google ประมาณ 64 วินาที เกินหน้าต่างเวลาของ heartbeat ตัวรัน Firmware SIL จึงเริ่มจากเวลา UTC ของ Google TEST ที่ผ่าน attestation แล้วเดินเวลาต่อด้วย monotonic clock ไม่แก้เวลา Windows หรือเงื่อนไขรับ timestamp ของ Apps Script รอบที่ผ่านวัด Google เทียบ host ได้ −63,510 มิลลิวินาที [หลักฐานรันล่าสุด](archive/google-command-sil-20261213T162234241Z.log)

| ผลปิด Google TEST Version 3 | สถานะ |
| --- | --- |
| Attestation, ปรับ UTC, Native SIL build, ปฏิเสธคำขอไม่มีสิทธิ์, Website Password และ Device Token/heartbeat | **PASS 6/6** |
| Start/Stop, Manual/Auto, VFD Manual, 50/60 Hz, DO Min และ DO Max | **PASS 6/6** ยืนยัน ACK, ค่าที่สะท้อนกลับ และผลอ่าน `/latest` ของแต่ละคำสั่ง |
| อ่านประวัติ Google Sheets TEST, คำสั่งที่ interlock จำลองปฏิเสธ และการทิ้งคำสั่งหมดอายุหรือจาก connection เดิม | **PASS 3/3** |
| รวม Software Verification บน Google TEST Version 3 | **15/15 PASS (100%) · FAIL 0** |
| Hardware Verification | **NOT TESTED** ไม่มีบอร์ด ESP32 |

ทดสอบกับ Version 3 เดิมและยืนยันการลบไฟล์ DPAPI หลังงานสำเร็จ ไม่มีการ Deploy ซ้ำ สร้าง Token ใหม่ หรือส่งคำสั่งไป Production

ใช้ Version 3 และ credentials เดิมโดยรันจากเครื่อง Web

```powershell
Set-Location -LiteralPath 'D:\Oxygen EEM12\OxyCloud-TypeScript\eeem12-web'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-google-command-test.ps1 -PrepareOnly
```

คำสั่งนี้ไม่มี `-UpdateTestSource` ระบบจะไม่ให้เปิดขั้นตอนแก้ deployment หลังกรอกครบให้ตอบ `Ready` โดยไม่ส่งรหัสในแชต หากต้องการรันเต็มโดยอัตโนมัติหลังเตรียมข้อมูล ให้ละ `-PrepareOnly` เท่านั้น ไม่มีการเปลี่ยนโค้ด Apps Script, firmware, Token หรือ Production ในการแก้ตัวรันรอบนี้
