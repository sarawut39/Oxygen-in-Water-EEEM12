# ติดตั้ง EEEM12 บน GitHub Pages

ชุดเผยแพร่แยกอยู่ใน `eeem12-web` ใช้บัญชี `sarawut39` และ repository `Oxygen-in-Water-EEEM12` โดยตั้ง Vite base เป็น `/Oxygen-in-Water-EEEM12/` ไฟล์ `dist` ใช้กับ GitHub Pages และโหลด `config.json` จาก subpath เดียวกัน. [GitHub Pages เป้าหมาย](https://sarawut39.github.io/Oxygen-in-Water-EEEM12/)

## ตรวจสอบและสร้างชุดเผยแพร่

ใช้ Git, GitHub CLI และ Node.js 22.12 ขึ้นไปที่เรียกได้จาก PATH เปิด PowerShell ใน `eeem12-web` จากนั้นรัน

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run scan
npm.cmd run build
npm.cmd run scan -- --dist
npx.cmd playwright install chromium
npm.cmd run test:browser
```

ให้ Git ติดตามเฉพาะไฟล์ที่ระบุในรายการด้านล่าง เก็บ ZIP แยกไว้ในเครื่อง เปิดกฎ Pages ผ่าน GitHub Actions คลังแบบ Public ใช้ GitHub Free ได้. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## ยืนยันบัญชีและเผยแพร่

```powershell
gh auth status
# หากยังไม่ได้ลงชื่อเข้าใช้
gh auth login --hostname github.com --web --git-protocol https
gh api user --jq .login
gh repo view sarawut39/Oxygen-in-Water-EEEM12 --json nameWithOwner,visibility,defaultBranchRef
```

ยืนยันว่า `gh api user` แสดง `sarawut39` หากยังไม่มี repository ให้ทำจากโฟลเดอร์ release โดยใช้คำสั่งต่อไปนี้ ตัวอย่างใช้ GitHub noreply email เพื่อเก็บอีเมลส่วนตัวในบัญชี

```powershell
git init -b main
git config --local user.name sarawut39
$pagesAuthorId = gh api user --jq .id
git config --local user.email "$pagesAuthorId+sarawut39@users.noreply.github.com"
git add -- .github .gitignore google-apps-script public scripts src tests index.html package.json package-lock.json tsconfig.json vite.config.ts MQTT_PROTOCOL_V1.md GITHUB_PAGES_INSTALLATION.md GOOGLE_SHEETS_INSTALLATION.md WEB_FINAL_TEST_REPORT.md
npm.cmd run scan -- --tracked
git diff --cached --name-only
git commit -m "Build EEEM12 MQTT dashboard for GitHub Pages"
gh repo create sarawut39/Oxygen-in-Water-EEEM12 --public --source=. --remote=origin --push
```

หากมี repository อยู่แล้ว ให้ตรวจ owner, visibility, branch และประวัติทุก ref ก่อนเผยแพร่ ใช้ repository ที่ตรวจแล้วว่าเป็นของงานนี้และไม่มีข้อมูลลับ หากมี commit อยู่แล้ว ให้ clone ลงโฟลเดอร์ใหม่ นำเฉพาะไฟล์ตามรายการ `git add` ไปใส่ สแกนทั้งประวัติที่เผยแพร่และไฟล์ที่จะ commit แล้วใช้ push ปกติ หาก repository ว่าง ให้สร้าง commit แบบข้างต้น ตั้ง `origin` เป็น `https://github.com/sarawut39/Oxygen-in-Water-EEEM12.git` แล้วใช้ `git push -u origin main` ขั้นตอนนี้ใช้ประวัติใหม่ของชุด release เท่านั้น

เปิด **Settings → Pages → Build and deployment → Source → GitHub Actions** จากนั้นสั่ง `gh workflow run pages.yml --ref main` ถ้า push รอบแรกเกิดก่อนตั้ง Pages source ให้ตรวจผลจริงด้วยคำสั่งนี้

```powershell
gh run list --workflow pages.yml --branch main --limit 3
gh run watch
gh api repos/sarawut39/Oxygen-in-Water-EEEM12/pages --jq '.html_url'
curl.exe -fL https://sarawut39.github.io/Oxygen-in-Water-EEEM12/
```

เปิด URL ในเบราว์เซอร์ ตรวจว่า Login และไฟล์ CSS/JS/config โหลดภายใต้ subpath ดังกล่าว บันทึกหมายเลข workflow run และผล job `deploy` ก่อนระบุว่าเผยแพร่สำเร็จ

## Public config และเปิดใช้งานจริง

`public/config.json` กำหนด `brokerHost`, `mqttWssUrl`, `deviceId`, `operatorUsername`, `appsScriptUrl`, `syncEnabled` และ `remoteControlEnabled` รุ่นนี้ใช้ `BLE_Client` และปิดทั้ง sync และ remote control ผู้ใช้กรอก **Password** ของเว็บไซต์ช่องเดียว Apps Script ส่งรหัส MQTT ผ่าน HTTPS หลัง Login สำเร็จ หน้าเว็บถือรหัส MQTT ในหน่วยความจำของแท็บเพื่อ reconnect และล้างเมื่อ Logout ตั้ง Script Properties และอัปเดต Apps Script deployment เดิมก่อนเผยแพร่หน้า Login รุ่นนี้. [คู่มือ Google Sheets](GOOGLE_SHEETS_INSTALLATION.md)

ชุดนี้เผยแพร่เป็นหน้า Login ได้ก่อนเตรียม credentials โดยมี operator username ว่างและปิดทั้ง sync และ remote control เมื่อมี operator แบบ read-only ที่ผ่านการตรวจสิทธิ์แล้ว สามารถเปิดดู dashboard โดยคง flags ไว้เป็น `false` การเปิด sync ต้องยืนยันสิทธิ์ publish เฉพาะ topic ตาม protocol ก่อน การเปิด remote control ต้องได้ผลผ่านจริงจาก ACL, firmware protocol และ Hardware Safety Acceptance

### เตรียม build สำหรับ Remote Control

```powershell
npm.cmd run build:remote-control
npm.cmd run scan -- --dist-remote-control
```

ผลลัพธ์อยู่ที่ `dist-remote-control` โดยใช้บัญชีและ endpoints จาก `public/config.json` และตั้ง `remoteControlEnabled` กับ `syncEnabled` เป็น `true` ในไฟล์ config ของ build นี้เท่านั้น Workflow ของ Pages ยังเผยแพร่ `dist` จาก `npm run build` ซึ่งเป็นแบบ read-only การเตรียม build เป็นงานในเครื่อง ส่วนการอนุญาตควบคุมต้องผ่าน App Script session, `REMOTE_CONTROL_ENABLED`, `REMOTE_CONTROL_SAFETY_ACCEPTED`, MQTT ACL และ interlocks ของอุปกรณ์จริง

ทดสอบปุ่มต่าง ๆ ใน Simulator ก่อน โดยรัน `npm.cmd run simulator` และใช้รหัสชั่วคราวที่แสดงใน Terminal. [วิธีรันและ MQTT topics ของ Simulator](MQTT_PROTOCOL_V1.md#local-bidirectional-simulator)

หากต้อง rollback หน้า Pages ให้ deploy commit ของ shell ที่ปิด flags ผ่าน Actions หรือ revert commit ที่เปิดสิทธิ์และตรวจ workflow ใหม่ กรณีต้องปิดคำสั่งทันทีให้ถอดสิทธิ์ที่ broker และตัด connection ตามขั้นตอนหน้างานด้วย เก็บ ZIP baseline ในเครื่องสำหรับกลับไปรันระบบเดิม โดยใช้ตัวแปรลับเดิมจากแหล่งเก็บส่วนตัว
