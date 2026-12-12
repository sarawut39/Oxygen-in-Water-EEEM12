# ติดตั้ง Oxygen in Water EEEM12 ผ่าน HTTPS

## Google Apps Script และ Google Sheets

ใช้ Apps Script โปรเจกต์เดิม, deployment `/exec` เดิม และ Sheets workbook **TEST เดิม** เปิดไฟล์ในเครื่อง Web ด้วย PowerShell

```powershell
Set-Location -LiteralPath 'D:\Oxygen EEM12\OxyCloud-TypeScript\eeem12-web'
notepad.exe .\google-apps-script\Code.gs
notepad.exe .\tests\retention-google-test.gs
```

1. **Save** วางไฟล์แรกทับ `Code.gs` ใน Apps Script Editor ของ TEST และวางไฟล์ที่สองใน `RetentionTest.gs` ของโปรเจกต์เดียวกัน แล้วกด Save คง `PasswordKdf.gs` กับ `appsscript.json` เดิม คง Script Properties `WEBSITE_PASSWORD_VERIFIER` และ `DEVICE_TOKEN_HASH` ด้วยรหัสเดิม
2. **เลือกชีต TEST** ใน Project Settings ตรวจ `SPREADSHEET_ID` ว่าชี้ไป workbook TEST เดิม แล้วตั้ง `VERIFICATION_SPREADSHEET_ID` เป็น ID เดียวกัน ชุดตรวจเทียบ digest กับ workbook ที่ Apps Script เปิดจริงก่อนส่งข้อมูล คงหัวตารางของ `Sensor_History` และ `Alarm_History` หากต้องตรวจ trigger เดิม ฟังก์ชัน `installRetentionTriggerEEEM12` คง trigger เดียวเวลา 03:00 Asia/Bangkok
3. **Deploy TEST** เลือก **Deploy → Manage deployments → TEST เดิม → Edit → New version → Deploy** คง URL `/exec`, Execute as และการเข้าถึงของ deployment TEST เดิม Health check ต้องคืน `transport="https-telemetry"` กับ `protocol_version=1` [Google Apps Script Versions](https://developers.google.com/apps-script/guides/versions)
4. **Retention** ใน Apps Script Editor ของ TEST เลือก `verifyRetentionOnTestSheetEEEM12` แล้วกด Run หนึ่งครั้ง ส่ง JSON สรุปบรรทัดสุดท้ายจาก Execution log หรือข้อความข้อผิดพลาด หากพบแถวหมดอายุอื่นใน TEST ฟังก์ชันจะหยุดก่อน Prune เพื่อเก็บข้อมูลเดิมไว้
5. **Secure Prompt** จาก PowerShell เดิมบนเครื่อง Web ให้รันคำสั่งด้านล่าง ป้อน URL `/exec`, ID ของชีต TEST, Website Password และ Device Token ตาม prompt รหัสสองรายการถูกปิดบังและเก็บชั่วคราวด้วย Windows DPAPI จากนั้นตอบ `Ready` พร้อมผล Retention โดยไม่ส่งรหัสผ่านแชต

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\prepare-google-test.ps1
```

หลังได้รับ `Ready` ให้ใช้ [run-google-test.ps1](scripts/run-google-test.ps1) ภายใต้ Windows User คนเดิม ชุดตรวจอ่าน `$env:TEMP\eeem12-test-api.json` ถอดรหัสในหน่วยความจำ ยืนยัน scope TEST ก่อนเขียน รัน API และ Chromium กับ TEST โดยตรง และลบไฟล์ชั่วคราวเมื่อจบ ใช้ browser build จาก `npm.cmd run build` ที่เตรียมไว้แล้ว

Runtime ใหม่ไม่อ่าน property สำหรับ broker หรือคำสั่ง หาก Production ยังใช้ revision เดิมเพื่อ rollback ให้ผู้ดูแลเก็บสำรองค่าเดิมในช่องทางลับและจัดการหลังยืนยัน cutover สำเร็จ

## ESP32

ใช้ [โมดูล Eeem12Https และจุดต่อเข้ากับ acquisition](firmware/EEEM12_HOOKS.md) กับซอร์สที่จะติดตั้ง ตั้ง HTTPS `/exec`, Google trust roots และ Device Token ผ่านช่องทาง provision เดิมของอุปกรณ์ เรียกส่งข้อมูลจาก local snapshot เดียวกับ Blynk ก่อนจุดที่เรียกเครือข่าย Blynk และอย่าผูกการส่งกับสถานะ Blynk น้ำหนักงาน HTTPS อยู่ใน FreeRTOS task แยกจาก control loop

## GitHub Pages

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run scan
npm.cmd run scan -- --dist
npm.cmd run test:browser
```

`public/config.json` มีเพียง `deviceId` และ `appsScriptUrl` ใช้ URL Production เดิมหลังอนุมัติให้อัปเดต Apps Script Production แล้ว หน้าเว็บจะเปิดปุ่ม Login หลัง health check ยืนยัน HTTPS revision เท่านั้น สำหรับการทดสอบในสภาพแวดล้อมแยกให้ใช้สำเนา config ที่ชี้ไป TEST ตาม [API contract](HTTPS_API_CONTRACT.md) ห้าม Commit รหัส, Device Token, session หรือ config ชั่วคราว Workflow บน push/PR ทำเฉพาะ build/test เจ้าของต้องกด Run workflow บน main เพื่อเผยแพร่ GitHub Pages เอง

## Production release

ใช้ผล TEST Version 2 ที่ยืนยันแล้ว และให้เจ้าของเป็นผู้ดำเนินการทุกขั้นตอนที่เปลี่ยน Production เตรียมช่วง cutover ให้ใกล้กัน เพราะ Pages รุ่นเดิมอาจใช้ Login response เก่า ส่วน Pages รุ่นใหม่จะเปิด Login หลัง `/exec` ประกาศ HTTPS telemetry revision แล้ว

### 1. ตรวจ binding และเตรียมไฟล์

ใน Apps Script Production ให้บันทึกหมายเลข version ของ deployment เดิม เปิด workbook Production เดิมและตรวจ ID จาก URL ใน Browser ให้ตรงกับ `SPREADSHEET_ID` ใน Project Settings ตรวจ `WEBSITE_PASSWORD_VERIFIER` และ `DEVICE_TOKEN_HASH` ให้คงค่าของ Production เดิม ส่วน `VERIFICATION_SPREADSHEET_ID` มีไว้สำหรับ TEST ให้ตรวจว่าฝั่ง Production ไม่มีค่านี้

```powershell
Set-Location -LiteralPath 'D:\Oxygen EEM12\OxyCloud-TypeScript\eeem12-web'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-production-release.ps1 -VerifyBindings
if ($LASTEXITCODE) { throw 'Production binding check failed' }
notepad.exe .\google-apps-script\Code.gs
```

[ตัวตรวจ Production](scripts/check-production-release.ps1) เทียบ URL ที่คัดลอกจาก **Manage deployments** กับ `public/config.json` จากนั้นเปิด Secure Prompt ให้ป้อน `SPREADSHEET_ID` จาก Project Settings, **Device Token ต้นฉบับที่ provision บน ESP32 Production** และ **`DEVICE_TOKEN_HASH` จาก Apps Script Production** โปรแกรมเทียบ SHA-256 ในเครื่อง แสดงเฉพาะผลผ่านหรือข้อผิดพลาด และส่งเพียง public GET health check ผ่านเครือข่าย ให้หยุด cutover หาก binding ตัวใดไม่ตรง

### 2. เตรียม release commit และให้ GitHub ตรวจ

ใช้ repository เดิม `sarawut39/Oxygen-in-Water-EEEM12` และตรวจ **Settings → Pages** ให้ Source เป็น **GitHub Actions** จด SHA ของ Pages ที่เผยแพร่อยู่จาก Actions เพื่อใช้หากต้องย้อนกลับ ขั้นตอนก่อน dispatch จะ Push ซอร์สที่ผู้ดูแลตรวจแล้วขึ้น `main` โดยเงื่อนไข deploy ของ workflow รุ่นนี้ใช้เฉพาะ `workflow_dispatch` [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

```powershell
$git = 'C:\Program Files\Git\cmd\git.exe'
$gh = 'C:\Program Files\GitHub CLI\gh.exe'
$repo = 'sarawut39/Oxygen-in-Water-EEEM12'
$env:Path = "$(Split-Path -Parent $git);$(Split-Path -Parent $gh);$env:Path"
& $git fetch origin main
if ($LASTEXITCODE -or (& $git branch --show-current) -ne 'main' -or
    (& $git rev-parse HEAD) -ne (& $git rev-parse origin/main)) {
    throw 'Review local and remote main before staging the release'
}
if (@(& $git diff --cached --name-only).Count) { throw 'Review existing staged files first' }
npm.cmd run build
if ($LASTEXITCODE) { throw 'Build failed' }
npm.cmd run scan
if ($LASTEXITCODE) { throw 'Source Scan failed' }
npm.cmd run scan -- --dist
if ($LASTEXITCODE) { throw 'Dist Scan failed' }

# Stage tracked updates and removals, followed by the reviewed new files.
$tracked = @('.github/workflows/pages.yml', '.gitignore', 'GITHUB_PAGES_INSTALLATION.md',
  'GOOGLE_SHEETS_INSTALLATION.md', 'MQTT_PROTOCOL_V1.md', 'WEB_FINAL_TEST_REPORT.md',
  'google-apps-script', 'package.json', 'package-lock.json', 'public/config.json',
  'scripts', 'src', 'tests', 'vite.config.ts')
& $git add -u -- @tracked
if ($LASTEXITCODE) { throw 'Could not stage the tracked release paths' }
$new = @('HTTPS_API_CONTRACT.md', 'HTTPS_INSTALLATION.md', 'WEB_FINAL_VERIFICATION.md',
  'https-contract-v1.json', 'firmware/Eeem12Https.cpp', 'firmware/Eeem12Https.h',
  'firmware/EEEM12_HOOKS.md', 'scripts/check-production-release.ps1',
  'scripts/prepare-google-test.ps1', 'scripts/run-google-test.ps1',
  'tests/private-cloud-google.mjs', 'tests/retention-google-test.gs')
& $git add -- @new
if ($LASTEXITCODE) { throw 'Could not stage the new release paths' }
npm.cmd run scan -- --tracked
if ($LASTEXITCODE) { throw 'Tracked Source Scan failed' }
& $git diff --cached --check
if ($LASTEXITCODE) { throw 'Staged diff check failed' }
& $git diff --cached --name-status
& $git diff --cached -- .github/workflows/pages.yml
```

ตรวจรายการ staged และ diff ของ workflow ก่อนใช้คำสั่งถัดไป โฟลเดอร์ archive ในเครื่อง, ไฟล์ debug, `dist` และ credentials ชั่วคราวอยู่นอกชุดที่จะ Push

```powershell
& $git commit -m 'Release EEEM12 HTTPS read-only production'
if ($LASTEXITCODE) { throw 'Commit failed' }
$releaseSha = & $git rev-parse HEAD
& $git push origin HEAD:refs/heads/main
if ($LASTEXITCODE) { throw 'Push failed' }
Write-Output "Approved release commit $releaseSha"
& $gh run list --repo $repo --workflow pages.yml --branch main --commit $releaseSha --event push
```

ตรวจว่า CI ของ release SHA ผ่านก่อนเริ่มสลับ Production หาก `main` ต้องผ่าน PR ตามการตั้งค่าของ repository ให้ใช้กระบวนการ merge เดิมและใช้ SHA บน `main` หลัง merge

### 3. อัปเดต Apps Script และยืนยัน Retention

1. ใน Editor ของ **Production เดิม** วางซอร์ส [Code.gs](google-apps-script/Code.gs) จาก workspace แล้ว Save คง `PasswordKdf.gs`, manifest, Website Password, `DEVICE_TOKEN_HASH`, `SPREADSHEET_ID` และหัวตารางเดิม ใช้ helper Retention สำหรับ TEST เฉพาะในโปรเจกต์ TEST
2. เปิด **Triggers** ด้วยบัญชีเจ้าของ trigger ตรวจว่ามี `pruneHistoryEEEM12` เพียงหนึ่งรายการ เป็น Time-driven → Day timer ในช่วง 03:00–04:00 **Asia/Bangkok** ให้กด Run `previewRetentionEEEM12` จาก Editor ของ Production เพื่อยืนยันว่าอ่านแท็บเดิมได้และ `dry_run=true` ถ้าไม่มี trigger ให้ Run `installRetentionTriggerEEEM12` หนึ่งครั้งจากบัญชีที่จะเป็นเจ้าของแล้วตรวจหน้า Triggers อีกครั้ง ถ้ามี trigger อยู่แล้วแต่เวลาผิด ให้แก้รายการเดิมใน UI `atHour(3)` ระบุช่วงชั่วโมงที่ Google ใช้รัน trigger [Google Apps Script Installable Triggers](https://developers.google.com/apps-script/guides/triggers/installable)
3. เลือก **Deploy → Manage deployments → Production เดิม → Edit → New version → Deploy** คง Execute as, access และ URL `/exec` เดิม [Google Apps Script Versions](https://developers.google.com/apps-script/guides/versions)
4. รัน health gate นี้หลัง Deploy Apps Script และก่อนสั่ง GitHub Pages คำสั่งจะจบด้วย error หาก revision ใหม่ยังไม่ active

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-production-release.ps1 -RequireHttpsRevision
```

### 4. สลับ ESP32 และเผยแพร่ Pages

| ค่า ESP32 | ค่าที่ใช้ |
| --- | --- |
| Endpoint | `appsScriptUrl` จาก `public/config.json` ของ release นี้ ตรงกับ URL Production `/exec` เดิม ใช้ HTTPS ตามปกติบนพอร์ต 443 |
| Device และ transport | `device_id=eem12-01`, `protocol_version=1`, POST `text/plain;charset=UTF-8` ใช้ `device-telemetry` และ `device-alarm` |
| Credential | Device Token **ต้นฉบับของ Production** ที่ตรวจแล้วว่า SHA-256 ตรงกับ `DEVICE_TOKEN_HASH` เก็บใน provision เดิมของเครื่อง |
| TLS และเวลา | ใช้ trust roots สำหรับ `script.google.com` และ `script.googleusercontent.com`, ตรวจ certificate/hostname และรอ SNTP UTC ก่อนส่ง ตามขั้นตอนของโมดูล HTTPS |
| การอ่านข้อมูล | ใช้ local snapshot เดียวกับที่ส่งให้ Blynk ส่ง sample ทุก 60 วินาที และ retry ด้วย Record ID เดิม คง Blynk และ Logic ควบคุมเดิม การย้ายครั้งนี้เปลี่ยนเฉพาะ transport เว็บไซต์ |

ยืนยัน ESP32 Production เริ่มส่ง **ข้อมูลจริง** เข้า `Sensor_History` ของ workbook ที่ตรวจแล้ว เมื่อ endpoint และ CI พร้อม ให้เจ้าของส่ง manual workflow เพียงครั้งเดียว

```powershell
if ($releaseSha -cnotmatch '^[0-9a-f]{40}$') { throw 'Set the reviewed production release SHA' }
$mainRef = & $git ls-remote --exit-code origin refs/heads/main
if ($LASTEXITCODE -or (($mainRef -split '\s+')[0] -cne $releaseSha)) {
    throw 'Remote main is not the reviewed production release'
}
& $gh workflow run pages.yml --repo $repo --ref main
if ($LASTEXITCODE) { throw 'Manual workflow dispatch failed' }
& $gh run list --repo $repo --workflow pages.yml --branch main --commit $releaseSha --event workflow_dispatch --limit 1
# ใช้แทน <run-id> ด้วย ID จากบรรทัดที่ได้ แล้วดูผลจนจบ
# gh run watch <run-id> --repo sarawut39/Oxygen-in-Water-EEEM12 --exit-status
```

หรือเปิด **Actions → EEEM12 GitHub Pages → Run workflow → main** หลัง Deploy ให้เปิด Pages ตรวจ Login ด้วยรหัสเดิม, Live telemetry และกราฟ 30 วันจาก Production เดิม การยืนยันหลังสลับประเมินปลายทางจริงและใช้เฉพาะข้อมูลจาก ESP32 เพื่อให้ rollback กลับได้ตรงชุด ให้เก็บ Apps Script version และ Pages SHA เดิม รวมถึงค่าตั้ง transport เดิมของเครื่องในช่องทางของผู้ดูแล

## งบโควตาบัญชีฟรี

ค่าเริ่มต้นสำหรับ ESP32 หนึ่งตัวคือ Telemetry 1 รายการต่อนาที หรือประมาณ 1,440 ครั้ง/วัน ส่วน Browser ที่มองเห็นได้อ่าน latest ไม่เกินหนึ่งครั้งต่อ 30 วินาทีต่อหน้าต่าง อ่าน history และ alarms ตามรอบประมาณ 60 วินาทีเมื่อเชื่อมต่อปกติ และหยุดเมื่อแท็บถูกซ่อนหรือออกจากระบบ Retry ของ ESP32 ใช้ 5/10/20/40 วินาที และ Browser ใช้ backoff สูงสุด 120 วินาที

| รายการ | ประมาณการเมื่อเปิดตลอด 24 ชม. |
| --- | ---: |
| Latest ต่อหน้าต่าง | 2,880 calls/วัน × 3 Properties reads = 8,640 |
| History + alarms ต่อหน้าต่าง | 2,880 calls/วัน × ไม่เกิน 2 Properties reads เมื่อ cache miss = 5,760 |
| Device Telemetry 1 ตัว | 1,440 writes/วัน × 4 Properties reads/writes = 5,760 |
| 1 อุปกรณ์ + 1 หน้าต่าง | ประมาณ 20,160 Properties operations/วัน ก่อน Alarm, Login และการกดช่วงเวลาบนกราฟ |
| 1 อุปกรณ์ + 2 หน้าต่าง | ประมาณ 34,560 Properties operations/วัน ก่อนค่าเผื่ออื่น |
| Sensor history 30 วัน | 43,200 แถว × 26 คอลัมน์ = 1,123,200 ช่องข้อมูล |

ทดสอบ local ว่า latest 2,880 คำขอต่อเนื่องใช้ Properties reads 8,640 ครั้ง และไม่เปิด Sheets เมื่อ index พร้อม 1–2 หน้าต่างต่ออุปกรณ์เป็นจุดเริ่มต้นที่มีพื้นที่เผื่อจาก quota Properties 50,000 reads/writes ต่อวันของบัญชีทั่วไป ส่วนการใช้ 3 หน้าต่างตลอดวันเข้าใกล้เพดาน ค่าประมาณยังไม่รวมผู้ใช้โครงการอื่นที่ใช้ quota ของเจ้าของคนเดียวกันหรือการทำงานหน่วงบน Google จริง Apps Script ไม่เรียก `UrlFetchApp` ในระบบนี้ จึงไม่ใช้ quota ของ `UrlFetchApp` จาก request ที่ Browser/ESP32 ส่งเข้า ให้ติดตาม My Executions และขนาด workbook หลังทดสอบใช้งานจริง [Google Apps Script Quotas](https://developers.google.com/apps-script/guides/services/quotas)
