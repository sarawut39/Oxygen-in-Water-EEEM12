# EEEM12 Web Final Test Report

วันที่ 11 ธันวาคม 2026 เวลา Asia/Bangkok

## ผลตามหลักฐาน

| ขอบเขต | ผล | หลักฐาน |
| --- | --- | --- |
| Software | **PASS** | TypeScript strict check, Vite production build ที่ subpath ของ Pages, ทดสอบเอกสาร Html fallback และ asset routing |
| Mock protocol/backend | **PASS** | 7 Node tests สำหรับ MQTT v1, ลำดับและ boot ID, HMAC/SHA-256 เทียบ Web Crypto กับ Node, VFD/threshold gates, Google request/schema/session/throttle, write deduplication, formula escaping, downsampling และ retention แยก |
| Mock browser | **PASS** | 4 scenarios ใน Microsoft Edge Chromium จาก production build ที่ขนาด 1440×900 และ 375×812 ครอบคลุม Login/Logout, credential และ SUBACK rejection, read-only, Chart DO, ACK correlation, STOP priority, timeout, stale, offline, clean reconnect และ browser storage |
| Broker WebSocket | **PASS เฉพาะ transport** | TLS WebSocket upgrade ไปยัง broker ที่กำหนด พอร์ต 8884 path `/mqtt` ตอบรับ subprotocol `mqtt` โดยไม่มี MQTT credentials |
| Broker account/ACL/quota | **BLOCKED** | ไม่มี MQTT credentials หรือหลักฐานจาก console ของ cluster ให้ยืนยัน plan, permissions และ usage จริง release ตั้ง `syncEnabled` และ `remoteControlEnabled` เป็น `false` |
| Live Apps Script | **BLOCKED** | GET ของ URL เดิมแสดง Google Sign-in (HTTP 200, text/html) ส่วน POST แบบ simple request ที่ไม่มี session ได้ HTTP 401 จริง เมื่อใช้ Edge ส่ง POST จาก origin เป้าหมายผ่านหน้า probe ใน browser ผลเป็น `TypeError: Failed to fetch` จึงต้อง deploy เวอร์ชันใหม่และทดสอบด้วย credentials ของผู้ใช้ |
| Live Sheets | **BLOCKED** | ยังไม่มีการยืนยัน read/write, deduplication หรือ retention trigger กับ Spreadsheet จริง การเขียนและการลบแถวทดสอบในหน่วยความจำแยกจากข้อมูลจริง |
| Hardware | **BLOCKED** | ไม่พบ MQTT v1 และ HTTPS ingestion contract นี้ในซอร์ส ESP32 ที่ตรวจ ไม่มีการทดสอบกับอุปกรณ์จริงหรือยืนยัน calibration command ต้องยืนยัน TLS, topic/JSON, HMAC, ESP32 ACK, Blynk/local interlocks และ STOP priority หน้างานก่อนเปิด remote control |
| GitHub Pages | **BLOCKED** | GitHub CLI รายงานว่าไม่มีบัญชีที่ลงชื่อเข้าใช้ Public repository API และ URL เป้าหมายตอบ HTTP 404 เมื่อทดสอบแบบไม่ลงชื่อเข้าใช้ ยังไม่มี push หรือ Actions deployment ที่ยืนยันได้ |

ไฟล์ CSS และโครง dashboard/login ใช้จาก website baseline เดิม เพิ่มตัวเลือก 7 วัน, รายการ alarm, สถานะ MQTT และผลตอบกลับคำสั่งเพื่อแสดงข้อมูลที่ผู้ใช้ต้องใช้ ผลบนเบราว์เซอร์เป็นการทดสอบกับ packet/HTTP fixtures ข้อมูลแสดงที่ใช้งานจริงมาจาก ESP32 และแหล่ง history ที่ผ่านการตรวจสิทธิ์

## คำสั่งและขอบเขต

- `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:browser`
- `npm run scan` ผ่าน 28 ไฟล์ release source และ `npm run scan -- --dist` ผ่าน 6 ไฟล์ production output ตรวจรูปแบบ private keys, tokens, JWTs, URL credentials, secret literals และ mock markers ทดสอบเปิด MQTT debug ผ่าน browser storage พร้อมยืนยันว่า test credential ไม่ปรากฏใน Console
- `npm run scan -- --tracked` ตรวจชุดไฟล์ที่จะเผยแพร่ผ่าน workflow และระหว่างเตรียม Git commit
- `npm audit --omit=dev --audit-level=high` รายงาน 0 vulnerabilities ระหว่างทดสอบ
- ทดสอบด้วย Node.js 24.22.0 และ Microsoft Edge ที่ติดตั้งใน Windows ส่วน workflow ใช้ Node 22 และ Chromium ของ Playwright
- เก็บ `EEEM12_BASELINE_ROLLBACK_LOCAL.zip` ไว้ในเครื่อง โดยไม่รวมไฟล์ `.env`, dependency cache และ ZIP เดิม ตรวจว่า archive มี `src/main.ts`, `public/index.html` และ `package.json` ของ baseline ค่า SHA-256 คือ `2ED79185EB34B49B661732F44EB14D8AF33469FD265120859A1A7FE5FDE426AF`

## ประมาณการ MQTT ต่อ 30 วัน

สมมุติ packet telemetry 600 B ต่อ broker leg และ sync 100 B ต่อ leg รวม MQTT/topic โดยประมาณ ยังต้องวัด TLS/WebSocket framing, retransmission, keepalive, availability, state, ACK, alarm และ traffic อื่นจาก console จริง หน่วย GB ใช้ฐาน 10

เวลาทั้งหมด `T = 2,592,000` วินาที หากมีผู้ชม `n` คนพร้อมกันเป็นสัดส่วน `f` ของเวลา ค่า telemetry/sync โดยประมาณคือ `600 × T × [(1-f)/30 + f × (1+n)] + 2 × 100 × T × f × n/15` ไบต์ Device publish หนึ่งชุดต่อวินาทีในช่วงมีผู้ชม และ broker ส่งสำเนาให้ผู้ชมแต่ละแท็บ

| ผู้ชมพร้อมกัน | ช่วงดูต่อวัน | Telemetry และ Sync โดยประมาณ |
| --- | --- | --- |
| 0 | Idle ตลอด ส่ง 86,400 ตัวอย่าง/เดือน | 0.052 GB |
| 1 | 8 ชั่วโมง | 1.083 GB |
| 1 | 24 ชั่วโมง | 3.145 GB |
| 3 | 24 ชั่วโมง | 6.324 GB |
| 5 | 24 ชั่วโมง | 9.504 GB |
| 10 | 24 ชั่วโมง | 17.453 GB |

เอกสาร HiveMQ ระบุ Serverless Free เดิมรองรับ 100 sessions และ 10 GB/เดือน ผู้ชมพร้อมกัน 5 คนตลอดวันเข้าใกล้เพดานแม้ยังไม่รวม overhead วันที่ **31 ธันวาคม 2026** เป็นวันสิ้นสุด Serverless ทั้ง Free และ Pay As You Go จึงต้องยืนยันแผนของ cluster และทางย้าย broker หากใช้ Serverless และต้องการบริการต่อเนื่อง. [HiveMQ Cloud data sheet](https://www.hivemq.com/static/data-sheets/hivemq-cloud-data-sheet.pdf) [HiveMQ Serverless retirement](https://docs.hivemq.com/hivemq-cloud/serverless-end-of-life.html)

## ประมาณการ Apps Script และ Sheets

- Device logging 60 วินาที ได้ 1,440 writes/วัน และ 43,200 แถว/30 วัน ข้อมูล Sensor 26 คอลัมน์ใช้ 1,123,200 cells รวม header เป็น 1,123,226 cells ก่อนบวก alarm, ขนาด grid ที่จัดสรร และชีตอื่น เพดาน Google Sheets คือ 10 ล้าน cells ต่อไฟล์. [Google Apps Script best practices](https://developers.google.com/apps-script/guides/support/best-practices)
- ใช้ Script Properties โดยประมาณ 2 ครั้งต่อ sensor write หรือ 2,880 ครั้ง/วัน เมื่อเขียนทุกนาที การดูตลอด 24 ชั่วโมงใช้ 2,880 requests/วันต่อผู้ชมสำหรับ history และ session check บวก 1,440 requests/วันหากเปิด alarm ค้างไว้ และเพิ่มอีกหนึ่ง property read ต่อ cache miss การดู 8 ชั่วโมงอยู่ที่ประมาณ 960 requests สำหรับ history และ session check ก่อนเพิ่ม alarm และ cache misses
- หากดูตลอด 24 ชั่วโมง 10 คน จะมีอย่างน้อย 31,680 property ops/วันรวม device write เมื่อพิจารณา history และ session และอย่างน้อย 46,080 เมื่อเปิด alarm ทั้งหมด ค่าเหล่านี้ยังไม่รวม cache miss, alarm writes, login/logout หรือ retries จึงอาจเข้าใกล้เพดาน consumer 50,000 property operations/วัน ที่เพดาน consumer แยกอีกชุด Apps Script ให้ 30 concurrent executions/ผู้ใช้, 6 นาที/ครั้ง และ trigger runtime รวม 90 นาที/วัน การยิง POST จาก ESP32 เข้าหาเว็บแอปโดยตรงไม่ใช้โควตา `UrlFetchApp` ขาออก. [Google Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
- History cache 45 วินาทีต่อช่วงเวลา และ alarm cache 30 วินาทีหลังยืนยัน session เพื่อแชร์ผลอ่าน Spreadsheet ช่วง 30 วันคืนอย่างมาก 480 จุด สคริปต์ retention เป็นรายวันและลบเฉพาะแถวที่ timestamp เก่ากว่า 30 วันสำหรับ `eem12-01`

## Final Review

- คู่มือตั้ง `COMMAND_SIGNING_KEY` เป็น Operator Access Code ต้นฉบับ Firmware ทำ SHA-256 ภายในหนึ่งครั้ง ส่วน `ACCESS_CODE_VERIFIER` ใช้เฉพาะ Apps Script
- [MQTT interoperability fixtures](tests/mqtt-interop/v1.json) ใช้ร่วมกับ ESP32 ได้ ครอบคลุม Availability (online และ Last Will), Telemetry, State, ACK และ command envelope สำหรับตรวจ HMAC การทดสอบบน Web ตรวจว่า HMAC ตรงกันเมื่อใช้ Access Code ต้นฉบับ และลายเซ็นต่างกันเมื่อป้อนค่า SHA-256 ล่วงหน้าทั้งแบบไบต์ดิบและ hex
- TypeScript, production build, Node tests 8 รายการ, Edge browser tests 4 รายการ และ release scans ผ่าน ตรวจ fixture บน Web แล้ว ส่วน ESP32 hardware acceptance ยังรอทดสอบกับ firmware
