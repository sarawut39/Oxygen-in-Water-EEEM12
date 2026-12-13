#include "ReferenceIo.h"
#include "../lib/IoT/BlynkManager.h"
#include <WiFi.h>
#include <cmath>

namespace {
struct AlarmMessage { char text[256]; };
}

bool ReferenceIo::begin(const char* blynkToken, const char* blynkServer, uint16_t port) {
    if (outgoing_) return false;
    token_ = blynkToken;
    server_ = blynkServer;
    port_ = port;
    outgoing_ = xQueueCreate(1, sizeof(ReferenceSnapshot));
    alarms_ = xQueueCreate(4, sizeof(AlarmMessage));
    if (outgoing_ && alarms_ &&
        xTaskCreate(start, "eeem12-blynk", 6144, this, tskIDLE_PRIORITY + 1, nullptr) == pdPASS) return true;
    if (outgoing_) vQueueDelete(outgoing_);
    if (alarms_) vQueueDelete(alarms_);
    outgoing_ = alarms_ = nullptr;
    return false;
}

void ReferenceIo::start(void* value) { static_cast<ReferenceIo*>(value)->run(); }

bool ReferenceIo::receive(ReferenceIntents& values) {
    std::lock_guard<std::mutex> lock(inboxMutex_);
    if (!hasInput_) return false;
    values = inbox_;
    hasInput_ = false;
    return connected_.load() && values.generation == generation_.load() && millis() - values.receivedAt < 3000;
}

void ReferenceIo::publish(const ReferenceSnapshot& value) {
    if (outgoing_) xQueueOverwrite(outgoing_, &value);
}

void ReferenceIo::alarm(const String& text) {
    if (!alarms_ || !connected()) return;
    AlarmMessage message{};
    text.toCharArray(message.text, sizeof(message.text));
    xQueueSend(alarms_, &message, 0);
}

void ReferenceIo::run() {
    BlynkManager blynk;
    blynk.configureWorker(token_, server_, port_);
    uint32_t lastConnect = millis() - 15000;
    ReferenceSnapshot snapshot{}, sending{};
    bool hasSnapshot = false, dirty = false, publishedControl = false;
    unsigned group = 4;
    uint32_t lastPublish = millis() - 1000;
    for (;;) {
        if (xQueueReceive(outgoing_, &snapshot, 0) == pdPASS) hasSnapshot = dirty = true;
        const bool wasConnected = connected_.load();
        if (WiFi.status() != WL_CONNECTED) {
            if (blynk.isConnected()) blynk.disconnectWorker();
        }
        else if (blynk.isConnected()) blynk.run();
        else if (millis() - lastConnect >= 15000) {
            lastConnect = millis();
            blynk.connectWorker();
        }
        const bool live = blynk.isConnected();
        if (!live) publishedControl = false;
        if (wasConnected && !live) generation_.fetch_add(1);
        connected_.store(live);
        ReferenceIntents intents{};
        // Drain callback flags even on failure so reconnect does not replay them.
        intents.startNew = blynk.hasNewStartStopCommand(intents.start);
        intents.modeNew = blynk.hasNewModeCommand(intents.autoMode);
        intents.setpointNew = blynk.hasNewSetpoint(intents.setpoint);
        intents.tuningsNew = blynk.hasNewTunings(intents.kp, intents.ki, intents.kd);
        intents.minNew = blynk.hasNewDOMin(intents.minimum);
        intents.maxNew = blynk.hasNewDOMax(intents.maximum);
        intents.manualNew = blynk.hasNewManualRun(intents.manual);
        intents.freqNew = blynk.hasNewFreq50(intents.freq50);
        if (live && wasConnected && publishedControl && (intents.startNew || intents.modeNew || intents.setpointNew || intents.tuningsNew ||
                    intents.minNew || intents.maxNew || intents.manualNew || intents.freqNew)) {
            intents.receivedAt = millis();
            intents.generation = generation_.load();
            std::lock_guard<std::mutex> lock(inboxMutex_);
            if (!hasInput_ || inbox_.generation != intents.generation || intents.receivedAt - inbox_.receivedAt >= 3000) {
                inbox_ = intents;
                hasInput_ = true;
            } else {
                if (intents.startNew) { inbox_.startNew = true; inbox_.start = intents.start; }
                if (intents.modeNew) { inbox_.modeNew = true; inbox_.autoMode = intents.autoMode; }
                if (intents.manualNew) { inbox_.manualNew = true; inbox_.manual = intents.manual; }
                if (intents.freqNew) { inbox_.freqNew = true; inbox_.freq50 = intents.freq50; }
                if (intents.minNew) { inbox_.minNew = true; inbox_.minimum = intents.minimum; }
                if (intents.maxNew) { inbox_.maxNew = true; inbox_.maximum = intents.maximum; }
                if (intents.setpointNew) { inbox_.setpointNew = true; inbox_.setpoint = intents.setpoint; }
                if (intents.tuningsNew) {
                    if (!inbox_.tuningsNew) inbox_.kp = inbox_.ki = inbox_.kd = NAN;
                    inbox_.tuningsNew = true;
                    if (!std::isnan(intents.kp)) inbox_.kp = intents.kp;
                    if (!std::isnan(intents.ki)) inbox_.ki = intents.ki;
                    if (!std::isnan(intents.kd)) inbox_.kd = intents.kd;
                }
            }
        }
        if (live && !wasConnected) { dirty = true; group = 4; }
        if (millis() - lastPublish >= 1000) {
            lastPublish = millis();
            if (live && hasSnapshot && group == 4 && dirty) { sending = snapshot; group = 0; dirty = false; }
            if (live && group < 4) {
                sendReferenceBlynkGroup(blynk, sending, group);
                if (group++ == 0) publishedControl = true;
            }
            AlarmMessage alarm{};
            if (xQueueReceive(alarms_, &alarm, 0) == pdPASS && live) blynk.sendAlarm(alarm.text);
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}
