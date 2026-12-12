# Final Verification — Oxygen in Water EEEM12 HTTPS

อัปเดตวันที่ 12 ธันวาคม 2026 (Asia/Bangkok) · Git baseline `e5abe37` · Web ใช้ Vite + Chromium · Firmware module ใช้ PlatformIO `esp32dev`

**ผลรวม 36/38 PASS (94.74%) · FAIL 0 · NOT TESTED 2** Software ในเครื่อง **34/34 PASS (100%)** Google TEST จริงผ่าน **24/24 จุดตรวจ** ในกรณี 35 และ Retention ของ TEST ผ่านตามผลจากเจ้าของในกรณี 36 นับสองกรณีนี้ใน checklist เดิม

## ขอบเขตและหลักฐาน

- Web อ่านเฉพาะ Apps Script HTTPS ด้วย session ของ Website Password ผ่าน GitHub Pages ข้อมูลมาจาก local acquisition ของ ESP32, เก็บใน Sheets เดิมและไม่ต้องอ่าน Blynk Cloud การทดสอบ Browser ดักทุกปลายทางภายนอกและเรียก Apps Script source จริงใน Node VM
- `index.html`, `src/style.css` และ `src/dashboard-view.ts` ตรงกับ baseline ทุกไบต์ ทดสอบ Chrome/Chromium หน้าจอ 1440×900 และ 375×812 ปุ่มและ sliders อยู่ในตำแหน่งเดิมและ disabled ตลอด ทั้ง Browser และ API ไม่มีทางส่งคำสั่งควบคุม
- Public Config คง Apps Script URL เดิม มีเพียง `deviceId` และ `appsScriptUrl` Build ไม่รวม credentials, fixtures หรือ transport เดิม Workflow ทำ build/test บน push/PR และเผยแพร่เฉพาะเมื่อเจ้าของสั่ง Run workflow บน main
- ซอร์สอ้างอิง ESP32 ใน `phase06d5a-integration/development/src/main.cpp` ยืนยันว่าค่า DO, pH, Temperature, Pressure, PZEM, VFD และสถานะอุปกรณ์มาจาก snapshot เดียวกับที่ส่งให้ Blynk โมดูล HTTPS และ [จุดเชื่อมกับซอร์สอ้างอิง](firmware/EEEM12_HOOKS.md) อยู่ในโครงการ อุปกรณ์ที่จะ Flash และ source ของไบนารีล่าสุดยังต้องได้รับการยืนยันก่อนติดตั้งจริง
- ผลเดิมของ Google TEST และ Retention ใน revision ก่อนเก็บไว้ใน archive ของ workspace ผล Cloud สำหรับ API `latest` ของ revision HTTPS อ้างอิงการรัน TEST Version 2 ด้านล่าง

## เผยแพร่ Contract ให้เครื่อง ESP32

ตรวจ [HTTPS_API_CONTRACT.md](HTTPS_API_CONTRACT.md) และ [https-contract-v1.json](https-contract-v1.json) แล้ว เอกสารมีเพียงตัวอย่าง endpoint แบบ placeholder และชื่อ credential fields ส่วน JSON มีข้อมูลสังเคราะห์และไม่มีค่า credential ใน payload

เผยแพร่ทั้งสองไฟล์ใน commit `d4dfc16aca2ae9b168a4d0ab04f37e528d2cc2a4` บน branch `https-contract` ของ `sarawut39/Oxygen-in-Water-EEEM12` เครื่อง ESP32 ใช้ SHA นี้เพื่ออ่าน Contract เวอร์ชันเดียวกัน GitHub ยืนยันว่า commit มีสองไฟล์ตามขอบเขตและ `main` ยังอยู่ที่ `e5abe37eab097a0758c420db430e5adfbd2ebd96` ก่อนและหลัง Push การตรวจ GitHub Actions หลัง Push ไม่พบ workflow run บน branch นี้ [Contract ที่ตรึงด้วย SHA](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/tree/d4dfc16aca2ae9b168a4d0ab04f37e528d2cc2a4)

เจ้าของยืนยันว่าเครื่อง ESP32 ใช้ Contract ที่ SHA นี้และรายงาน **Final Integration 29/29 PASS (100%), FAIL 0, Build PASS** เก็บผลชุดนี้แยกจากคะแนน Web กรณี 37 ยังรอผลรายกรณีที่ยืนยัน snapshot และสถานะจริงขณะที่โควตา Blynk จริงหมด

## กรณีทดสอบ

| ID | กรณี | ผล |
| --- | --- | --- |
| 01 | Setup idempotent, schema เดิม, health HTTPS, login rate limit, session expiry และ revocation | PASS |
| 02 | Website Password แยกจาก Device Token และค่าตั้ง transport เดิม รองรับการตรวจความยาว Unicode | PASS |
| 03 | API ไม่มี command หรือ signing-key แม้มี legacy properties เปิดอยู่ | PASS |
| 04 | Device token, schema, duplicate, conflict และป้องกันสูตรที่ฝังใน Alarm | PASS |
| 05 | 30 วัน, downsample, device scope, retention และ trigger idempotent | PASS |
| 06 | Latest ปฏิเสธ unauthenticated reads คืน sensor และสถานะครบ และ Logout เพิกถอนสิทธิ์ | PASS |
| 07 | Device retry ไม่แก้เวลา receive และประวัติที่ backfill หรือ seq ที่ย้อนกลับไม่แทนล่าสุด | PASS |
| 08 | เริ่มจากข้อมูลเก่าใน Sheets ได้ และกู้ index เมื่อ retry หลังเขียนแถวค้าง | PASS |
| 09 | Preview ไม่ลบจริง Retention ลบ record และ snapshot ที่เกินกำหนด | PASS |
| 10 | TEST attestation ตรวจ workbook และคืนแค่ fingerprint | PASS |
| 11 | 2,880 latest calls ใช้ 8,640 Properties reads และไม่เปิด Sheet เมื่อ index พร้อม | PASS |
| 12 | Alarm token, device scope, duplicate/conflict และ active/clear transition | PASS |
| 13 | ปฏิเสธ JSON ผิด, request เกินขนาด และ POST ไม่มี body | PASS |
| 14 | History/Alarm cache ลดการเปิด Sheets ซ้ำ | PASS |
| 15 | Website session เขียน telemetry ไม่ได้ | PASS |
| 16 | JSON fixture ถูกตรวจโดย parser จริงทั้ง telemetry และ latest | PASS |
| 17 | ปฏิเสธ device ผิด, field หาย, ค่าไม่ finite, switch ผิดชนิด และ threshold ผิด | PASS |
| 18 | ปฏิเสธ server/receive timestamp ที่ผิด และ empty payload ที่ไม่สอดคล้อง | PASS |
| 19 | Live → Stale → Offline ตามเวลาโดยไม่แสดงค่าทดแทน | PASS |
| 20 | Reconnect ไม่รีเซ็ตอายุ sample เดิมและกู้เมื่อ sample ใหม่เข้า | PASS |
| 21 | ข้อมูลเก่า, response ย้อนเวลา และ boot ก่อนหน้าไม่แทนค่าปัจจุบัน | PASS |
| 22 | ล้มเหลวครั้งแรกเป็น Offline และ recovery ที่ยังไม่มีข้อมูลแสดง Waiting | PASS |
| 23 | Browser Desktop/Mobile โหลด shell และ Login layout เดิม | PASS |
| 24 | Reject URL นอก Apps Script ก่อนส่ง credential | PASS |
| 25 | Login รหัสสั้น/ผิด, Login ถูก, credential ไม่ค้างใน storage และ Logout revokes API | PASS |
| 26 | Browser Mobile/Desktop แสดง sensor และสถานะครบ ปุ่มครบและกดแล้วไม่มีคำสั่งออก | PASS |
| 27 | Blynk quota exhaustion แบบจำลองไม่หยุดเส้นทาง HTTPS ถึง Dashboard | PASS |
| 28 | ไม่แสดง empty/stale sample และกู้หลัง network failure | PASS |
| 29 | แยก ESP32 หยุดส่งจากปัญหา HTTPS | PASS |
| 30 | Request จริงใน Chromium timeout แล้วกู้เมื่อ HTTPS กลับมา | PASS |
| 31 | แท็บซ่อนหยุด poll และอ่านทันทีเมื่อกลับมา | PASS |
| 32 | Session หมดอายุซ่อน Dashboard ล้างรหัสและไม่เก็บใน Web Storage | PASS |
| 33 | Browser กราฟ 30 วันจาก 43,200 แถวและ Alarm แสดงข้อความโดยไม่รัน HTML | PASS |
| 34 | Browser ปิด Login หาก health check ชี้ไป revision เดิมซึ่งยังไม่ประกาศ HTTPS telemetry | PASS |
| 35 | Apps Script/Sheets TEST จริงของ HTTPS revision ผ่าน 24/24 จุดตรวจ ครบ latest ทุกฟิลด์, Auth, Session, Device Token, Alarm, duplicate/conflict, ประวัติและกราฟ 30 วันใน Chromium | PASS |
| 36 | Retention จริงบน TEST หลัง Deploy Version 2 ลบแถวหมดอายุแท็บละ 1 เหลือ eligible=0 และรักษาแถวล่าสุดกับหัวตาราง ตามผลรันของเจ้าของ | PASS |
| 37 | ESP32 จริงส่ง snapshot เดียวกับ Blynk เมื่อ Blynk หมดโควตา พร้อมตรวจสถานะจากอุปกรณ์ เจ้าของรายงาน Final Integration 29/29 PASS และผลรายกรณีสำหรับโควตาจริงยังไม่มา | NOT TESTED |
| 38 | Usage ของบัญชี Google จริงตลอด 24 ชั่วโมงและ runtime ของ retention บน workbook จริง | NOT TESTED |

## ผลรันและเกณฑ์ส่งมอบ

| คำสั่งหรือหลักฐาน | ผล |
| --- | --- |
| `npm.cmd run typecheck` | PASS |
| `npm.cmd test` | PASS 22/22 (API/Integration 15, Protocol/Unit 7) รันซ้ำในรอบ Google HTTPS Verification |
| `npm.cmd run test:browser` | PASS 12/12 ในรอบยืนยันซ้ำ |
| `npm.cmd run build` | PASS |
| `npm.cmd run scan` และ `npm.cmd run scan -- --dist` | PASS |
| PlatformIO `esp32dev`, Arduino-ESP32 2.0.17, ArduinoJson 7.4.3 | PASS compile/link ของโมดูลใน build แยก ไม่มีการ Flash |
| ตรวจ diff ของ UI/Styles และ Production URL | PASS |

Browser รอบแรกพบ timeout ตอนกด Login ในกรณีตรวจทุกฟิลด์บน Mobile/Desktop รันกรณีเดิมแยกแล้วผ่าน จากนั้นรัน Browser ทั้งชุดใหม่ผ่าน 12/12 โดยใช้โค้ด Website เดิม การตรวจ diff ยืนยันว่า HTML, CSS และโค้ดจัดวาง Dashboard ตรงกับ baseline

## ผล Google Apps Script และ Google Sheets TEST จริง

เจ้าของยืนยัน Deploy **TEST Version 2** ใช้ `/exec` และ workbook TEST เดิม ชุดตรวจยืนยัน `transport=https-telemetry`, scope `environment=test` และ SHA-256 ของ workbook ที่ deployment เปิดจริงตรงกับข้อมูล TEST จาก Secure Prompt ก่อนส่ง POST ปลายทางและ workbook ต่างจาก Production ทั้งคู่

| จุดตรวจ | หลักฐานผลจริง |
| --- | --- |
| Authentication และ Session | รหัสผิดคืน `AUTH_INVALID` Login คืนเฉพาะ metadata ของ session อายุ 8 ชั่วโมง `session` คืน expiry ตรงกัน และหลัง Logout `latest` คืน `SESSION_INVALID` |
| Device Token และ Security | Device Token ผิดสำหรับ Telemetry/Alarm ถูกปฏิเสธ คำขอ `latest` ที่ไม่มี session ถูกปฏิเสธ และ `command-key` คืน `BAD_ACTION` |
| Telemetry | บันทึก 3 แถวบน TEST และเทียบ `latest.reading` ครบทั้ง 24 ฟิลด์ ผล `history` อ่านกลับสองแถวเก่าในช่วง 30 วันและแถวล่าสุดในช่วง Live ได้ |
| Alarm และ Retention cutoff | บันทึก Alarm แล้วอ่านกลับตรงกับ fixture และยืนยันว่า Telemetry/Alarm อายุเกิน 30 วันถูกปฏิเสธ |
| Duplicate และ Conflict | ส่งซ้ำทั้งสองประเภทผ่านและอ่านกลับเพียงครั้งเดียว เปลี่ยน payload ด้วย ID เดิมได้ `RECORD_CONFLICT` ทั้งสองประเภท เวลารับ `received_at_ms` คงเดิมหลัง retry |
| Chromium กับ TEST โดยตรง | Login เปิด Dashboard แสดงข้อมูลล่าสุด กราฟ 30 วันและ Alarm จาก `/exec` จริง ปุ่มควบคุม disabled และ Logout สำเร็จ |
| Retention จริง | เจ้าของรัน helper บน TEST และรายงานลบแถวหมดอายุ 1 แถวต่อแท็บใน `Sensor_History` และ `Alarm_History` เหลือเข้าเกณฑ์ 0 ทั้งสองแท็บ แถวล่าสุดกับหัวตารางยังอยู่ |

Fixture รอบนี้ใช้ prefix `verify-https-87ae7f639bc78d08` ชุดตรวจจบด้วย exit code 0 และลบไฟล์ DPAPI ชั่วคราวหลังทดสอบ พร้อมตรวจยืนยันว่าไฟล์ไม่อยู่แล้ว ผลรันครั้งนี้ผ่านครบโดยใช้โค้ดแอปเดิม

[รายละเอียดโควตา](HTTPS_INSTALLATION.md#งบโควตาบัญชีฟรี) ประเมินหนึ่ง ESP32 กับหนึ่งหน้าต่างต่อเนื่องใช้ 20,160 Properties operations/วัน (40.3%) และสองหน้าต่างใช้ 34,560 (69.1%) เทียบเพดาน 50,000/วันของบัญชีทั่วไป ก่อน Alarm, Login, การกดกราฟ และงานอื่นของบัญชีเดียวกัน สามหน้าต่างตลอดวันเข้าใกล้เพดาน ชุด local ทดสอบ 2,880 polls ด้วย 8,640 Properties reads โดยไม่เปิด Sheets เมื่อ index พร้อม ส่วนการใช้จริงครบ 24 ชั่วโมงยังเป็น NOT TESTED [Google Apps Script Quotas](https://developers.google.com/apps-script/guides/services/quotas)

## งานฝั่งเจ้าของที่จำเป็นต่อกรณีภายนอก

1. สำหรับกรณี 37 แนบผลรายกรณีจาก ESP32 Final Integration ที่แสดงการส่ง snapshot และสถานะจริงในช่วงโควตา Blynk หมด
2. สำหรับกรณี 38 เก็บ My Executions และการใช้ workbook บนบัญชีจริงครบ 24 ชั่วโมงตามแผนโควตา การอนุมัติ Production cutover อยู่ใน [คู่มือติดตั้ง](HTTPS_INSTALLATION.md)

ไม่มีการ Deploy Production, เปลี่ยน Script Properties จริง, Flash ESP32 หรือส่งข้อมูลจำลองเข้า Production

## Production release readiness

ตรวจวันที่ 12 ธันวาคม 2026 (Asia/Bangkok) หลัง Google TEST Version 2 ผ่าน ผลส่วนนี้เป็นหลักฐานเตรียม release สรุปกรณีทดสอบเดิมยังเป็น **36/38 PASS (94.74%) · FAIL 0 · NOT TESTED 2**

| จุดตรวจ Production | ผลและหลักฐาน |
| --- | --- |
| URL ที่ Dashboard ใช้ | **PASS** ค่า `appsScriptUrl` ตรงกับ Production baseline และ GET ปลายทางจริงคืน HTTP 200, `ok=true`, service ถูกต้อง และ Protocol v1 |
| Revision ที่ปลายทางกำลังให้บริการ | **PASS** เจ้าของยืนยัน Apps Script Production Version 4 และ GET health gate ยืนยัน `transport=https-telemetry` กับ Protocol v1 |
| HTTPS และเส้นทาง API ใน release source | **PASS** Dashboard อ่านข้อมูลด้วย Website session และเก็บ Login/Logout เดิม เส้นทางเขียนข้อมูลมีเฉพาะ Telemetry และ Alarm ที่ตรวจ Device Token ซอร์ส API ไม่มีเส้นทางควบคุมเครื่องและ runtime ใช้ HTTPS |
| UI และกราฟ 30 วัน | **PASS** HTML, CSS และโค้ดจัดวาง Dashboard ตรงกับ baseline คงผล Browser และกราฟจาก revision ที่ทดสอบแล้ว |
| Production Binding | **PASS ตามผลที่เจ้าของยืนยัน** การตรวจ binding ผ่านครบทั้ง 5 รายการ รวมถึง Spreadsheet ID และ Device Token ฝั่ง Production |
| Retention Trigger | **PASS ตามผลที่เจ้าของยืนยัน** Trigger Production รันทุกวันช่วง 03:00–04:00 Asia/Bangkok ตรงกับ schedule ในซอร์ส |
| Build และ Secret Scan | **PASS** `npm.cmd run build`, `npm.cmd run scan` และ `npm.cmd run scan -- --dist` ชุดที่คู่มือให้ stage ผ่าน tracked scan ใน Git checkout แยก เก็บเฉพาะ SHA-256 fingerprint ของ Production workbook ในตัวกันการรัน TEST ผิดชุด |
| การเผยแพร่ GitHub Pages | **PASS ใน workflow ที่เตรียมไว้** Push/PR รัน CI การเผยแพร่ต้องใช้ `workflow_dispatch` บน `main` |

SHA สำหรับย้อนกลับของ Pages คือ `e5abe37eab097a0758c420db430e5adfbd2ebd96` จาก [deployment เดิมที่สำเร็จ](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/actions/runs/48791073378) ให้เผยแพร่ Pages รุ่นใหม่หลังยืนยันข้อมูลจริงจาก ESP32 ตาม [คู่มือ Production release](HTTPS_INSTALLATION.md#production-release) การตรวจ Production ผ่านเครือข่ายรอบนี้ใช้ GET health เท่านั้น
