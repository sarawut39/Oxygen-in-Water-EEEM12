import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const [referenceArg, outputArg] = process.argv.slice(2);
if (!referenceArg || !outputArg) throw new Error("Usage: node scripts/prepare-reference-firmware.mjs REFERENCE NEW_DIRECTORY");
const reference = resolve(referenceArg);
const output = resolve(outputArg);
const fromReference = relative(reference, output);
if (existsSync(output) || !fromReference || (!isAbsolute(fromReference) && !fromReference.startsWith(`..${sep}`))) {
  throw new Error("The output must be a new directory outside the reference checkout");
}
const firmware = fileURLToPath(new URL("../firmware/", import.meta.url));
const read = (file) => readFileSync(resolve(reference, file), "utf8").replaceAll("\r\n", "\n");
const replace = (text, from, to) => {
  const first = text.indexOf(from);
  if (first < 0 || text.indexOf(from, first + from.length) >= 0) throw new Error("Reference source does not match reviewed anchor");
  return text.slice(0, first) + to + text.slice(first + from.length);
};
const reviewed = {
  "src/main.cpp": "a3de9b741fcd1bc26e919e38f52fa9a434524da9776b529bf5ca0df66e830da4",
  "lib/IoT/BlynkManager.cpp": "47a812407c5f90b6785aebfebde238e9dd9e878d93bfefb0cf48c5c7ad8ddd26",
  "lib/IoT/BlynkManager.h": "1fbc4b5e79842a7e6f0290ce9d6ba56b13bfa34cb22134722c956398a98dcf3c",
};
for (const [file, expected] of Object.entries(reviewed)) {
  const bytes = readFileSync(resolve(reference, file));
  const sha = (data) => createHash("sha256").update(data).digest("hex");
  const text = bytes.toString().replaceAll("\r\n", "\n");
  if (![sha(bytes), sha(text), sha(text.replaceAll("\n", "\r\n"))].includes(expected)) {
    throw new Error(`Unsupported reference revision for ${file}`);
  }
}

let source = read("src/main.cpp");
const handlers = [];
function moveHandler(variable, input, name, type, after = "", before = "") {
  const from = `    ${type} ${variable};\n    if (blynkManager.${input}(${variable}))\n    {\n`;
  const start = source.indexOf(from);
  if (start < 0) throw new Error(`Missing handler ${name}`);
  const end = source.indexOf("\n    }", start + from.length);
  let body = source.slice(start + from.length, end).replace(/^    /gm, "");
  body = body.replaceAll("blynkManager.getCurrentFreq50State()", "freq50Selected")
    .replaceAll("blynkManager.getCurrentStartStopState()", "systemEnabled")
    .replaceAll("blynkManager.getCurrentManualRunState()", "manualRunSelected");
  handlers.push(`static void ${name}(${type} ${variable})\n{\n${before}${body}\n${after}}\n`);
  source = source.slice(0, start) + source.slice(end + "\n    }".length);
}
moveHandler("cmdIsAuto", "hasNewModeCommand", "applyMode", "bool");
moveHandler("newDOMin", "hasNewDOMin", "applyMinimum", "float");
moveHandler("newDOMax", "hasNewDOMax", "applyMaximum", "float");
moveHandler("newRun", "hasNewManualRun", "applyManual", "bool", "", "    manualRunSelected = newRun;\n");
moveHandler("newFreq50", "hasNewFreq50", "applyFrequency", "bool", "", "    freq50Selected = newFreq50;\n");
handlers[3] = `#if CONTROL_MODE == VFD_DIGITAL_CONTROL\n${handlers[3]}${handlers.pop()}#endif\n`;
source = replace(source, '#include "../lib/IoT/WebManager.h"',
  '#include "ReferenceIo.h"\n#include "Eeem12ControllerBridge.h"\n#include "Eeem12SiteConfig.h"\n#include <WiFi.h>\n#include <sys/time.h>');
source = replace(source, "BlynkManager blynkManager;\nWebManager webManager;",
  "static ReferenceIo blynkIo;\nstatic Eeem12Https https;\nstatic Eeem12ControllerBridge controllerBridge;\nstatic bool manualRunSelected = false;\nstatic bool freq50Selected = false;");
source = source.replace(/static String processedWebCommandIds\[8\];[\s\S]*?(?=static int64_t currentEpochMs)/, "");
source = source.replaceAll("blynkManager.getCurrentFreq50State()", "freq50Selected")
  .replaceAll("blynkManager.getCurrentManualRunState()", "manualRunSelected");
source = replace(source, "    blynkManager.setConfirmedStartStopState(systemEnabled);\n", "");
const control = `
static uint64_t utcMs()
{
    timeval now{};
    gettimeofday(&now, nullptr);
    return now.tv_sec >= 1704067200 ? static_cast<uint64_t>(now.tv_sec) * 1000 + now.tv_usec / 1000 : 0;
}

static Eeem12Reading observe()
{
    return {utcMs(), doSensor.getDO(), phSensor.getPH(), doSensor.getProbeTemperature(), pressureSensor.getPressure(),
        pzemManager.getVoltage(), pzemManager.getCurrent(), pzemManager.getPower(), pzemManager.getEnergy(),
        pzemManager.getFrequency(), pzemManager.getPowerFactor(), pumpController.getCurrentFrequencyHz(),
        systemEnabled, pumpController.isMotorRunning(), pumpController.isValveOpen(),
        pumpController.getOperationMode() == MODE_AUTO, manualRunSelected,
        static_cast<uint8_t>(freq50Selected ? 50 : 60), doMinThresholdMgl, doMaxThresholdMgl};
}

static bool applyHttps(const Eeem12Command& command)
{
    using Field = Eeem12Command::Field;
    switch (command.field) {
        case Field::SystemEnabled:
            applyStartStop(command.value != 0, "HTTPS", phase5a::Source::Website);
            return systemEnabled == (command.value != 0);
        case Field::ModeAuto: applyMode(command.value != 0); return true;
        case Field::DoMin: applyMinimum(command.value); return fabsf(doMinThresholdMgl - command.value) < 1e-5;
        case Field::DoMax: applyMaximum(command.value); return fabsf(doMaxThresholdMgl - command.value) < 1e-5;
#if CONTROL_MODE == VFD_DIGITAL_CONTROL
        case Field::VfdManual: applyManual(command.value != 0); return true;
        case Field::Frequency: applyFrequency(command.value == 50); return true;
#else
        case Field::VfdManual: case Field::Frequency: return false;
#endif
    }
    return false;
}

static Eeem12CommandResult queueHttps(const Eeem12Command& command, const Eeem12Https& transport)
{
    if (!controllerBridge.queue(command)) return {false, utcMs()};
    Eeem12CommandResult result{};
    while (transport.mayApply(command)) {
        if (controllerBridge.result(result)) return result;
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    if (controllerBridge.result(result)) return result;
    controllerBridge.abandon();
    return {false, 0};
}

static const Eeem12ControlHooks httpsHooks{
    [](Eeem12Reading& reading) { return controllerBridge.read(reading); }, queueHttps
};
`;
source = replace(source, "void setup()\n{", `${handlers.join("\n")}\n${control}\nvoid setup()\n{`);
source = replace(source, `    blynkManager.begin(ConfigIoT::WIFI_SSID, ConfigIoT::WIFI_PASSWORD,
                       ConfigIoT::BLYNK_AUTH_TOKEN, ConfigIoT::BLYNK_SERVER, ConfigIoT::BLYNK_PORT);
    webManager.begin();`, `    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    if (*ConfigIoT::WIFI_SSID) WiFi.begin(ConfigIoT::WIFI_SSID, ConfigIoT::WIFI_PASSWORD);
    blynkIo.begin(ConfigIoT::BLYNK_AUTH_TOKEN, ConfigIoT::BLYNK_SERVER, ConfigIoT::BLYNK_PORT);
    https.begin(Eeem12Site::execUrl, Eeem12Site::token, Eeem12Site::googleCa,
        Eeem12Site::control && !phase5a::shadowBuild ? &httpsHooks : nullptr);`);
const beginIo = source.indexOf("    blynkManager.run();");
const extras = source.indexOf("    float newSetpoint;", beginIo);
if (beginIo < 0 || extras < 0) throw new Error("Missing reference IoT loop");
source = source.slice(0, beginIo) + `    alarmManager.setWiFiDisconnect(!blynkIo.connected());
    ReferenceIntents inputs{};
    const bool newBlynk = blynkIo.receive(inputs);
    if (newBlynk && inputs.startNew) applyStartStop(inputs.start, "Blynk V12", phase5a::Source::V12);
    if (newBlynk && inputs.modeNew) applyMode(inputs.autoMode);

` + source.slice(extras);
source = replace(source, "    float newSetpoint;\n    if (blynkManager.hasNewSetpoint(newSetpoint))", "    const float newSetpoint = inputs.setpoint;\n    if (newBlynk && inputs.setpointNew)");
source = replace(source, "    float newKp, newKi, newKd;\n    if (blynkManager.hasNewTunings(newKp, newKi, newKd))", "    const float newKp = inputs.kp, newKi = inputs.ki, newKd = inputs.kd;\n    if (newBlynk && inputs.tuningsNew)");
const obsolete = source.indexOf("    // เกณฑ์ใหม่จาก V23/V24");
const localControl = source.indexOf("    // 3) CONTROL LAYER", obsolete);
if (obsolete < 0 || localControl < 0) throw new Error("Missing reference settings loop");
source = source.slice(0, obsolete) + `    if (newBlynk && inputs.minNew) applyMinimum(inputs.minimum);
    if (newBlynk && inputs.maxNew) applyMaximum(inputs.maximum);
#if CONTROL_MODE == VFD_DIGITAL_CONTROL
    if (newBlynk && inputs.manualNew) applyManual(inputs.manual);
    if (newBlynk && inputs.freqNew) applyFrequency(inputs.freq50);
#endif
    const bool blynkStop = newBlynk && inputs.startNew && !inputs.start;
    controllerBridge.service(utcMs, [blynkStop](const Eeem12Command& command) {
        return !blynkStop && phase5a::allowLegacyStart(phase5a::Source::Website) && https.mayApply(command);
    }, applyHttps, observe);

` + source.slice(localControl);
source = replace(source, `            blynkManager.sendAlarm(alarmMsg);
            bool valid = false;
            int64_t at = currentEpochMs(valid);
            webManager.queueAlarm(alarmMsg, at, valid);`, "            blynkIo.alarm(alarmMsg);");
source = replace(source, "    // 6) IoT LAYER\n", `    static bool reported[ALARM_COUNT]{};
    static const char* const codes[ALARM_COUNT] = {"DO_LOW", "DO_HIGH", "PRESSURE_LOW", "PRESSURE_HIGH",
        "SENSOR_DISCONNECT", "PZEM_ERROR", "VFD_ERROR", "WIFI_DISCONNECT"};
    const auto reading = observe();
    controllerBridge.publish(reading);
    for (unsigned int i = 0; i < ALARM_COUNT; ++i) {
        const bool active = alarmManager.isAlarmActive(static_cast<AlarmType>(i));
        if (active != reported[i] && https.offerAlarm(reading.timestampMs, codes[i], codes[i], active)) reported[i] = active;
    }

    // 6) IoT LAYER
`);
const capture = source.indexOf("        TelemetrySnapshot snapshot{};");
const debug = source.indexOf("    // 7) DEBUG LAYER", capture);
if (capture < 0 || debug < 0) throw new Error("Missing reference telemetry loop");
source = source.slice(0, capture) + `        ReferenceSnapshot snapshot{reading, pidController.getSetpoint(), pidController.getKp(),
            pidController.getKi(), pidController.getKd(), {}};
        String timeStr;
        if (getThaiTimeString(timeStr)) timeStr.toCharArray(snapshot.localTime, sizeof(snapshot.localTime));
        blynkIo.publish(snapshot);
        https.offerReading(reading);
    }

` + source.slice(debug);
source = source.replace(/static int64_t currentEpochMs\(bool &valid\)[\s\S]*?(?=#include "V2IntegrationGate.h")/, "");

let blynk = read("lib/IoT/BlynkManager.cpp");
blynk = replace(blynk, "#include <BlynkSimpleEsp32.h>", "#include <BlynkSimpleEsp32_SSL.h>");
blynk = blynk.replace(/BLYNK_CONNECTED\(\)[\s\S]*$/, "");
blynk += `
void BlynkManager::configureWorker(const char* auth, const char* host, uint16_t port)
{
    Blynk.config(auth, host, port);
}
void BlynkManager::connectWorker() { _connected = Blynk.connect(1000); }
void BlynkManager::disconnectWorker() { Blynk.disconnect(); _connected = false; }
void BlynkManager::sendConfirmedManual(bool manual, bool freq50)
{
    if (_connected) {
        Blynk.virtualWrite(ConfigIoT::VPIN_MANUAL_RUN, manual ? 1 : 0);
        Blynk.virtualWrite(ConfigIoT::VPIN_FREQ_SELECT, freq50 ? 1 : 0);
    }
}
`;
const blynkHeader = replace(read("lib/IoT/BlynkManager.h"), "    BlynkManager();", `    BlynkManager();
    void configureWorker(const char* auth, const char* host, uint16_t port);
    void connectWorker();
    void disconnectWorker();
    void sendConfirmedManual(bool manual, bool freq50);`);

mkdirSync(output, { recursive: true });
for (const directory of ["include", "src", "lib"]) {
  cpSync(resolve(reference, directory), resolve(output, directory), {
    recursive: true, filter: (file) => !/[\\/](?:Config\.h|WebManager\.(?:cpp|h))$/i.test(file),
  });
}
const write = (file, contents) => writeFileSync(resolve(output, file), contents);
write("src/main.cpp", source);
write("lib/IoT/BlynkManager.cpp", blynk);
write("lib/IoT/BlynkManager.h", blynkHeader);
// This candidate contains no live account credentials from the reference.
write("include/Config.h", read("include/Config.h").replace(
  /(\b(?:WIFI_SSID|WIFI_PASSWORD|BLYNK_AUTH_TOKEN|BLYNK_SERVER|DEVICE_TOKEN)\s*=\s*)"(?:\\.|[^"\n])*"/g, '$1""')
  .replace(/(\bBLYNK_PORT\s*=\s*)80\b/, (_, prefix) => prefix + "443"));
write("include/Eeem12SiteConfig.h", `#pragma once
namespace Eeem12Site {
constexpr char execUrl[] = "", token[] = "", googleCa[] = "";
constexpr bool control = false;
}
`);
write("platformio.ini", read("platformio.ini").replace(/^(?:cache_dir|packages_dir)\s*=.*\n/gm, ""));
for (const name of ["Eeem12Https.h", "Eeem12Https.cpp", "Eeem12ControllerBridge.h", "Eeem12ControllerBridge.cpp",
  "Eeem12CommandWire.h", "Eeem12CommandWire.cpp",
  "reference/ReferenceIo.h", "reference/ReferenceIo.cpp", "reference/ReferencePublish.h"]) {
  cpSync(resolve(firmware, name), resolve(output, "src", name.split("/").pop()));
}
console.log("Prepared isolated EEEM12 reference firmware candidate (control disabled, no live credentials)");
