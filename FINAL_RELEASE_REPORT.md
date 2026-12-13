# FINAL RELEASE REPORT — Oxygen in Water EEEM12

13 ธันวาคม 2026 · Asia/Bangkok

ชุด HTTPS Bidirectional Control อยู่บน `https-bidirectional-control` เพื่อให้เจ้าของตรวจและอนุมัติก่อนเผยแพร่ Production ปัจจุบันยังเป็น Apps Script Version 4 กับ GitHub Pages ที่ SHA `a1d98e5eec0f1bf17768a5afa8647d78d6540f6e` ซึ่งเป็นจุดย้อนกลับของ Web รอบนี้ [Pages Workflow #8](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/actions/runs/49003770721)

## Software Verification

| หลักฐาน | ผล |
| --- | --- |
| Google Apps Script และ Google Sheets TEST Version 3 | **15/15 PASS (100%) · FAIL 0** ยืนยัน TEST workbook, Website Password/Session, Device Token และ routes ที่ปฏิเสธผู้ไม่มีสิทธิ์ ทดสอบคำสั่งด้วย Firmware SIL ครบ Start/Stop, Auto/Manual, VFD Manual, 50/60 Hz, DO Min และ DO Max พร้อม ACK และอ่าน snapshot ทั้งหกจาก Sheets จริง ผ่านกรณี rejected, expired และ connection เปลี่ยน [บันทึกการรัน](archive/google-command-sil-20261213T162234241Z.log) |
| ESP32 HTTPS Firmware ของเจ้าของ | **80/80 PASS (100%) · FAIL 0** ตามผลที่เจ้าของรายงานสำหรับ `0524e3f681914710357090361a27eea63a5440ee` [ซอร์สที่อ้างอิง](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/tree/0524e3f681914710357090361a27eea63a5440ee) |
| ความเข้ากันได้กับ Firmware | **PASS** ตรวจ JSON Contract เทียบกับ `0524e3f` แล้วต่างเฉพาะเอกสาร `response_fields` ข้อมูลบนสาย v1 เดิม รวมทั้ง Telemetry Contract, header ของ ESP32, Website Login, UI และ public config ตรงกับ baseline Native C++ SIL ผ่านการทดสอบหกคำสั่ง, ACK ซ้ำ, หมดอายุ, stale state, link mismatch, interlock จำลอง และทิ้งคำสั่งเมื่อยกเลิก [Command Contract](HTTPS_COMMAND_CONTRACT.md) · [JSON](https-command-contract-v1.json) |
| Web และ API ในเครื่อง | **PASS** Typecheck, 39/39 Unit/API/Integration, Native C++ SIL และ Build |
| Browser ในเครื่อง | **16/16 PASS · FAIL 0** ครอบคลุม Desktop/Mobile, Login, กราฟ, สถานะหลัง ACK, offline, reconnect และจำลอง Blynk หมดโควตา |
| GitHub CI | ตรวจผลของ SHA ที่จะเผยแพร่จาก `build` โดยกำหนดให้ `deploy` เป็น `skipped` สำหรับ push [Actions ของ Branch](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/actions/workflows/pages.yml?query=branch%3Ahttps-bidirectional-control) |
| Secret Scan | **PASS** Source, Tracked และ Dist รวมบันทึก TEST ที่คัดไว้สำหรับ Release ไฟล์ build ผ่านการตรวจรูปแบบ public config และปลายทางที่เลิกใช้งาน |
| Telemetry, กราฟ 30 วันและ Retention | **PASS** Google TEST Version 2 เดิม 24/24 และเจ้าของยืนยัน Retention จริงลบแท็บละ 1 แถว เหลือ eligible 0 โดยแถวล่าสุดกับหัวตารางคงอยู่ Code.gs ตรงกับรุ่นที่ใช้เทียบ โดย Regression ปัจจุบันครอบคลุม Telemetry, Alarm และ Retention [รายงาน Web](WEB_FINAL_VERIFICATION.md) |
| Baseline Production | **11/13 PASS · FAIL 0 · NOT TESTED 2** ตามผล Read-only เดิม Owner ยืนยัน Login บน Pages และ Device Token ตรงกับ verifier ใน Production ผลนี้ใช้กับ baseline และเก็บแยกจากผล TEST Version 3 |

ผล Google TEST รอบนี้อ้างอิงการรัน Version 3 ที่ผ่านแล้วโดยใช้ deployment เดิม ตรวจบันทึกยืนยันการลบไฟล์ DPAPI TEST ชั่วคราวหลังรัน และตรวจ SHA-256 ของไฟล์ Apps Script ที่ส่งมอบ

- `google-apps-script/Code.gs` — `2d877becb2f1464da310670805f08a4982bffaaba093f072346adf53f281a2fc`
- `google-apps-script/Commands.gs` — `cd75f759349d71c85ea94b3faa913661386245d2560f0d335858d38166daa100`
- `Commands.gs` เทียบกับก่อน Google TEST Version 3 ต่างเพียงการเขียน logical assignment ให้ Apps Script parse ได้ การตรวจ ES2019 และ Regression ครอบคลุมเส้นทางนี้ [รายละเอียดการทดสอบ](FINAL_VERIFICATION.md)

## Hardware Verification

**NOT TESTED** เพราะยังไม่มีบอร์ด ESP32 สำหรับตรวจ cross-network TLS/SNTP, sensor feedback, interlock จริง, ลำดับ Start/Stop, Motor/Valve/VFD, การยืนยันค่าทั้งหก, STOP ที่เครื่อง, การหลุดแล้วกลับมา online, การ sync กับ Blynk Cloud และการรับ HTTPS ต่อเมื่อ Blynk หมดโควตา การวัด Google usage 24 ชั่วโมงบนอุปกรณ์และเครือข่ายจริงคงเป็น **NOT TESTED** ผลกลุ่มนี้อยู่นอกคะแนน Software

## งบ Google สำหรับการใช้งานตามต้องการ

ประมาณการหนึ่ง ESP32 เปิด 24 ชั่วโมงและหนึ่งแท็บ Dashboard ที่มองเห็น บัญชีผู้รัน Apps Script แบบบุคคลมี 50,000 Properties reads/writes ต่อวัน [Google Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)

| โหมด | เว็บปิด | เว็บเปิด 1 ชม./วัน | เว็บเปิด 2 ชม./วัน |
| --- | ---: | ---: | ---: |
| Safety Gate ปิด และ Firmware ยังปิด command hooks | 5,760 (11.52%) | 6,360 (12.72%) | 6,960 (13.92%) |
| Safety Gate ปิด แต่ Firmware เปิด hooks แล้ว | 14,400 (28.80%) | 15,000 (30.00%) | 15,600 (31.20%) |
| เปิด Gate หลังผ่าน Hardware · คำสั่งปกติ 0 ครั้ง | 18,720 (37.44%) | 19,320 (38.64%) | 19,920 (39.84%) |
| เปิด Gate หลังผ่าน Hardware · เผื่อ 60 คำสั่ง/วัน | — | 22,920 (45.84%) | 23,520 (47.04%) |

Telemetry ทุก 60 วินาทีคิด 1,440 × 4 operations/วัน วิธีคำนวณ command poll ใช้ 4,320 รอบ/วัน × 3 reads ขณะ idle และ × 2 reads เมื่อปิด Gate แต่ยัง poll เว็บใช้ latest ทุก 30 วินาทีและ history/alarm ทุก 60 วินาที รวมประมาณ 600 operations ต่อชั่วโมงที่แท็บมองเห็น เผื่อ 60 operations ต่อคำสั่งสำหรับ submit, dispatch, ACK และการติดตามผล Alarm, retry, Login, retention และ Apps Script อื่นของบัญชีเจ้าของมีงบแยกจากตัวเลขประมาณการนี้ ติดตาม failed executions และระยะเวลา Retention จริงหลัง cutover [Apps Script Dashboard](https://script.google.com/home/executions)

## ขั้นตอนที่เจ้าของทำเมื่ออนุมัติ

### 1. เครื่อง Web · PowerShell · เลือก SHA ที่ผ่าน CI

นำ Full SHA จากรายงานส่งมอบมาใส่ใน prompt คำสั่งตรวจ SHA ของ Branch และ CI ก่อนสั่งใช้งานไฟล์

```powershell
Set-Location 'D:/Oxygen EEM12/OxyCloud-TypeScript/eeem12-web'
$git = 'C:/Program Files/Git/cmd/git.exe'
$gh = 'C:/Program Files/GitHub CLI/gh.exe'
$repo = 'sarawut39/Oxygen-in-Water-EEEM12'
$release = Read-Host 'Full release SHA'
if ($release -cnotmatch '^[0-9a-f]{40}$') { throw 'Expected full Git SHA' }
& $git fetch origin
if ($LASTEXITCODE -ne 0) { throw 'Git fetch failed' }
if ((& $git rev-parse refs/remotes/origin/https-bidirectional-control) -cne $release) {
  throw 'Remote branch SHA differs from the reviewed release'
}
$run = & $gh run list --repo $repo --workflow pages.yml --commit $release --event push --limit 1 --json databaseId,conclusion,headSha | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $run.headSha -cne $release -or $run.conclusion -cne 'success') {
  throw 'Release CI has not passed'
}
$jobs = (& $gh run view $run.databaseId --repo $repo --json jobs | ConvertFrom-Json).jobs
if (($jobs | Where-Object name -eq 'build').conclusion -cne 'success' -or
    ($jobs | Where-Object name -eq 'deploy').conclusion -cne 'skipped') {
  throw 'Expected build=success and deploy=skipped'
}
& $git switch https-bidirectional-control
if ($LASTEXITCODE -ne 0 -or (& $git rev-parse HEAD) -cne $release) {
  throw 'Local checkout must match the reviewed release'
}
Get-FileHash -Algorithm SHA256 google-apps-script/Code.gs,google-apps-script/Commands.gs
```

ผลที่ต้องได้ `build=success`, `deploy=skipped` และ SHA-256 สองไฟล์ตรงกับรายการในรายงาน

### 2. บัญชีเจ้าของ Google · Apps Script ใน Browser · อัปเดต Production เดิม

1. เปิด Apps Script Production เดิมเทียบกับ TEST Version 3 จาก `Manage deployments` ให้ชัดเจน บันทึกว่า deployment เดิมชี้ Version 4 ก่อนแก้ เปิด `Project Settings → Script Properties` และคง `WEBSITE_PASSWORD_VERIFIER`, `DEVICE_TOKEN_HASH` และ `SPREADSHEET_ID` เดิม ให้ `COMMAND_CONTROL_ENABLED` เป็น `false` และไม่มี `VERIFICATION_SPREADSHEET_ID` ใน Production
2. คัดลอก `Code.gs` จาก PowerShell แล้วแทนเนื้อหาในไฟล์ชื่อเดียวกัน กด Save จากนั้นทำเช่นเดียวกันสำหรับ `Commands.gs` ถ้ายังไม่มีไฟล์ให้สร้างชื่อ `Commands` คง `PasswordKdf.gs` และ Runtime V8 เดิม
3. หลังอนุมัติให้เลือก `Deploy → Manage deployments → Production เดิม → Edit → New version` ระบุคำอธิบาย `EEEM12 HTTPS release — control disabled` แล้ว Deploy โดยคง `Execute as` และ `Who has access` ตามเดิม ผลที่ต้องได้คือ Version ใหม่และ `/exec` เดิม
4. ใน `Triggers` ยืนยันว่ามี `pruneHistoryEEEM12` รายวันหนึ่งรายการ ช่วง 03:00–04:00 Asia/Bangkok ใน Production เดิม ตรวจ `Executions` หลังรอบถัดไป หากต้องตรวจรายการที่จะลบก่อน ให้เลือกและ Run `previewRetentionEEEM12` เพื่อ dry-run

```powershell
# Run one line at a time and paste into the matching Apps Script file.
Get-Content -Raw -Encoding utf8 -LiteralPath 'google-apps-script/Code.gs' | Set-Clipboard
Get-Content -Raw -Encoding utf8 -LiteralPath 'google-apps-script/Commands.gs' | Set-Clipboard
```

หลัง deploy ให้ตรวจ binding ด้วยเครื่อง Web ใช้ `/exec` เดิมจาก Manage deployments และกรอก `SPREADSHEET_ID`, Device Token เดิม และ `DEVICE_TOKEN_HASH` ในช่องปิดบังของ PowerShell ผลที่ต้องได้คือ PASS คู่ Production URL/Sheet/Token และ HTTPS revision

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-production-release.ps1 -VerifyBindings -RequireHttpsRevision
```

### 3. เครื่อง Web · GitHub CLI และ Browser · เผยแพร่ Pages เมื่ออนุมัติ

ใช้ PowerShell หน้าต่างเดียวกับข้อ 1 หลังตรวจ Production API และ Gate แล้ว Promote reviewed SHA ขึ้น `main` แบบ fast-forward หาก GitHub ป้องกัน branch ให้ใช้ Pull Request ตามกฎของ repository แล้วตรวจ SHA และ CI ของ `main` ก่อนสั่ง Pages

```powershell
& $git switch main
if ($LASTEXITCODE -ne 0) { throw 'Cannot switch to main' }
& $git merge --ff-only origin/main
if ($LASTEXITCODE -ne 0 -or (& $git rev-parse HEAD) -cne (& $git rev-parse origin/main)) {
  throw 'Local main differs from origin/main'
}
& $git merge --ff-only $release
if ($LASTEXITCODE -ne 0 -or (& $git rev-parse HEAD) -cne $release) { throw 'Unexpected main SHA' }
& $git push origin main
if ($LASTEXITCODE -ne 0) { throw 'Push to main failed' }
```

การ Push ขึ้น `main` รัน CI โดย job `deploy` จะเป็น `skipped` เมื่อ CI ผ่านและเจ้าของอนุมัติ Pages ให้รันชุดนี้แยกต่างหาก

```powershell
$mainRun = & $gh run list --repo $repo --workflow pages.yml --branch main --event push --commit $release --limit 1 --json conclusion,headSha | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $mainRun.conclusion -cne 'success' -or $mainRun.headSha -cne $release) {
  throw 'Wait for main CI success or verify the approved promotion SHA'
}
& $gh workflow run pages.yml --repo $repo --ref main
if ($LASTEXITCODE -ne 0) { throw 'Pages dispatch failed' }
& $gh run list --repo $repo --workflow pages.yml --branch main --event workflow_dispatch --commit $release --limit 1
```

เปิด Actions และตรวจ `build=success` กับ `deploy=success` สำหรับ SHA ที่อนุมัติ เปิด Website เดิมจาก Desktop และ Mobile ยืนยัน Login ด้วยรหัสเดิม, History/Alarm, กราฟ 30 วัน และปุ่มทั้งหกยังปิดเมื่อ Gate ปิด เมื่อไม่มีข้อมูลปัจจุบัน Dashboard แสดง Offline, stale หรือ No data ตามข้อมูลที่มี [Production website](https://sarawut39.github.io/Oxygen-in-Water-EEEM12/)

### 4. เครื่อง Firmware · VS Code / PlatformIO · เมื่อมีฮาร์ดแวร์

ใช้ Firmware ที่ผ่าน 80/80 และ Contract v1 ที่ตรงกับ Release ตรวจไฟล์ตั้งค่า HTTPS ของเครื่อง Firmware หากใช้ reference candidate ให้ตรวจ `include/Eeem12SiteConfig.h` ช่อง `execUrl` ใช้ URL เดิม, `token` ใช้ Device Token เดิม, `googleCa` ใช้ trust anchor ที่เครื่องนั้นตรวจสอบแล้ว และ `control=false` สำหรับ telemetry-only ระหว่างรอ Hardware Acceptance ใช้ค่าของ TEST เดิมในรอบ bench ที่ได้รับอนุมัติ แล้วให้เจ้าของอนุมัติการ Flash และการเปลี่ยน Gate แยกต่างหาก

เปิด Terminal ของ PlatformIO ที่โฟลเดอร์ Firmware ที่ผ่านการทดสอบ แล้วใช้ environment เดิมจาก `platformio.ini` ผลที่ต้องได้คือ `SUCCESS` จากการ Compile/Link

```powershell
$firmwareEnv = Read-Host 'PlatformIO environment from the verified Firmware build'
pio run -e $firmwareEnv
```

Hardware Acceptance ต้องยืนยันค่าจริงและ feedback เทียบกับ Web/Blynk, interlock และ STOP ของเครื่องตามกระบวนการหน้างาน รวมถึง Offline/Timeout/Reconnect และยืนยันว่าไม่มีการทำคำสั่งเก่าเมื่อกลับมา online หลังผล Hardware ผ่านและเจ้าของอนุมัติ จึงเปิด command hooks ของ Firmware และเปลี่ยน `COMMAND_CONTROL_ENABLED` เป็น `true` ใน Production

### ย้อนกลับ

ปิด `COMMAND_CONTROL_ENABLED` ก่อนหากเคยเปิดไว้ คืน Apps Script deployment เดิมไปยัง Version 4 และตรวจ `/exec` เดิม สำหรับ Pages ใช้ Web tree ของ `a1d98e5eec0f1bf17768a5afa8647d78d6540f6e` ผ่าน rollback commit บน `main` ตรวจ CI และให้เจ้าของ dispatch Pages อีกครั้งหลังอนุมัติ [Web baseline](https://github.com/sarawut39/Oxygen-in-Water-EEEM12/commit/a1d98e5eec0f1bf17768a5afa8647d78d6540f6e)
