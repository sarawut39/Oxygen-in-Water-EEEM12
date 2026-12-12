# เชื่อม ESP32 กับ HTTPS โดยคง Blynk และ Control Loop เดิม

คัดลอก `Eeem12Https.h` และ `Eeem12Https.cpp` เข้าโปรเจกต์เฟิร์มแวร์ ใช้ Arduino-ESP32 กับ ArduinoJson 7 โมดูลคอมไพล์กับบอร์ด `esp32dev` ได้ใน build แยก การติดตั้งใน source ของรุ่นที่จะ Flash และการพิสูจน์บนอุปกรณ์จริงยังต้องทำกับอุปกรณ์ TEST

หน้านี้อธิบายการส่ง Telemetry และ Alarm สำหรับการรับคำสั่งเพิ่มเติมให้ผูก `Eeem12ControlHooks` กับ local controller ตาม [HTTPS Command Contract](../HTTPS_COMMAND_CONTRACT.md)

1. สร้าง `static Eeem12Https eeem12Https;` และเรียก `begin(execUrl, deviceToken, googleRootCaPem)` หนึ่งครั้งใน `setup()` ตัวชี้ค่าทั้งสามต้องมีอายุตลอดโปรแกรม ใช้ Loader/NVS ของอุปกรณ์และ trust roots ของ Google ที่ตรวจสอบได้ทั้ง `script.google.com` และ `script.googleusercontent.com` ตั้ง UTC ผ่าน SNTP เดิมและอย่าข้ามตรวจ certificate
2. ในซอร์สอ้างอิง `phase06d5a-integration/development/src/main.cpp` มี `TelemetrySnapshot snapshot` ที่สร้างก่อนส่ง Blynk ให้เรียกโค้ดนี้หลัง `snapshot.measuredAtEpochMs = currentEpochMs(snapshot.timeValid)` และก่อนเรียกเครือข่าย Blynk ใช้ snapshot เดียวกันและไม่มีการอ่าน Cloud ของ Blynk

```cpp
if (snapshot.timeValid && snapshot.measuredAtEpochMs > 0) {
    const Eeem12Reading reading{
        static_cast<uint64_t>(snapshot.measuredAtEpochMs),
        snapshot.dissolvedOxygenMgl, snapshot.ph,
        snapshot.temperatureC, snapshot.pressureBar,
        snapshot.voltageV, snapshot.currentA, snapshot.powerW,
        snapshot.energyKwh, snapshot.lineFrequencyHz, snapshot.powerFactor,
        snapshot.vfdFrequencyHz,
        snapshot.systemEnabled, snapshot.motorRunning, snapshot.valveOpen,
        snapshot.autoMode, blynkManager.getCurrentManualRunState(),
        static_cast<uint8_t>(blynkManager.getCurrentFreq50State() ? 50 : 60),
        snapshot.doMinMgl, snapshot.doMaxMgl
    };
    eeem12Https.offerReading(reading);
}
```

ใช้ enable state, VFD manual และ frequency selection ที่ local controller ใช้อยู่จริง ชื่อ accessor ในตัวอย่างตรงกับซอร์สอ้างอิง หากรุ่นที่จะ Flash นิยาม accessor ต่างกันให้ map จาก local state ของรุ่นนั้น `motorRunning`, `valveOpen` และ `vfdFrequencyHz` ต้องเป็น feedback/state ของระบบเดิมโดยไม่อ้างอิงว่ากดปุ่มใด ตรวจ validity ที่แหล่งข้อมูลด้วย ถ้าเซนเซอร์ระบุว่าอ่านไม่ได้ให้ส่งค่า NaN ใน struct เพื่อให้ transport แปลงเป็น JSON `null` อย่าเปลี่ยนค่าควบคุม

3. สำหรับ Alarm ให้เปรียบเทียบสถานะปัจจุบันของ `alarmManager.isAlarmActive(type)` กับสถานะล่าสุดที่เข้าคิวสำเร็จ ก่อนจุดส่งข้อความ Blynk ที่มีอยู่ ใช้ timestamp จริงและ code คงที่ต่อ alarm type เช่น `DO_LOW`, `DO_HIGH`, `PRESSURE_LOW`, `PRESSURE_HIGH`, `SENSOR_DISCONNECT`, `PZEM_ERROR`, `VFD_ERROR`, `WIFI_DISCONNECT` ส่งทั้ง active และ cleared ตาม state เดิม ห้ามสมมติว่ามี Alarm cleared เพียงเพราะ network หลุด

```cpp
static const char* const alarmCodes[ALARM_COUNT] = {
    "DO_LOW", "DO_HIGH", "PRESSURE_LOW", "PRESSURE_HIGH",
    "SENSOR_DISCONNECT", "PZEM_ERROR", "VFD_ERROR", "WIFI_DISCONNECT",
};
static bool lastQueued[ALARM_COUNT]{};
if (snapshot.timeValid && snapshot.measuredAtEpochMs > 0) {
    for (unsigned i = 0; i < ALARM_COUNT; ++i) {
        const bool active = alarmManager.isAlarmActive(static_cast<AlarmType>(i));
        if (active != lastQueued[i] &&
            eeem12Https.offerAlarm(static_cast<uint64_t>(snapshot.measuredAtEpochMs),
                                  alarmCodes[i], alarmCodes[i], active)) {
            lastQueued[i] = active;
        }
    }
}
```

4. ปิดเฉพาะ transport เว็บไซต์เดิมในเฟิร์มแวร์ที่ใช้กับ EEEM12 เวอร์ชันนี้ รวมเครือข่ายที่เคยรับคำสั่งเว็บไซต์ โดยคง Blynk, IO, ระบบควบคุมและ Safety Interlock การเรียก `Eeem12Https.begin()` แบบสาม arguments ให้บริการ Telemetry และ Alarm ตามเดิม
5. ทดสอบด้วย Device Token และ URL TEST ที่แยกจาก Production ให้ Dashboard แสดงสถานะจริงในขณะลดความพร้อมใช้งาน Blynk ด้วยวิธีที่ไม่กระทบการควบคุม และตรวจ HTTPS หลัง Wi-Fi หาย/กลับมา รวมเวลา SNTP, CA, TLS hostname และ redirect

Telemetry ถูกจำกัด 60 วินาทีต่อ sample มีคิวเก็บ snapshot ล่าสุดหนึ่งรายการและ Alarm สี่รายการใน RAM worker HTTPS แยกจาก control loop ตรวจ Wi-Fi และ UTC ก่อนส่ง เมื่อ timeout จะส่งซ้ำด้วย payload และ ID เดิมเพื่อกันแถวซ้ำ คิวไม่อยู่ข้าม reboot และไม่ได้ออกแบบให้เก็บทุกรายการในช่วงเครือข่ายหยุดนาน จึงอาจมีช่วงว่างในกราฟ ผล Compile ของโมดูลแยกไม่ยืนยัน heap ของเฟิร์มแวร์เต็ม หรือตัวแปรจริงบนบอร์ดที่จะติดตั้ง
