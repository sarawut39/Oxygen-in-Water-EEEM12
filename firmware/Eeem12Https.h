#pragma once

#include <Arduino.h>

// Fill once from the same local acquisition snapshot used by Blynk.
struct Eeem12Reading {
    uint64_t timestampMs;
    float doMgL, ph, temperatureC, pressureBar;
    float voltageV, currentA, powerW, energyKwh, lineFrequencyHz, powerFactor, vfdFrequencyHz;
    bool systemEnabled, motorRunning, valveOpen, modeAuto, vfdManual;
    uint8_t frequencySelectionHz;
    float doMinMgL, doMaxMgL;
};

class Eeem12Https {
public:
    // Own this object and its configuration strings for the lifetime of the firmware.
    bool begin(const char* execUrl, const char* deviceToken, const char* googleRootCaPem);
    bool offerReading(const Eeem12Reading& reading);
    bool offerAlarm(uint64_t timestampMs, const char* code, const char* message, bool active);

private:
    struct Event {
        char recordId[64];
        char payload[3072];
    };
    enum class Delivery { Acknowledged, Retry, Invalid };
    static void taskEntry(void* argument);
    void run();
    Delivery deliver(const Event& event);
    Delivery readReply(class HTTPClient& request, int status, const Event& event);
    const char* url_ = nullptr;
    const char* token_ = nullptr;
    const char* ca_ = nullptr;
    QueueHandle_t readings_ = nullptr;
    QueueHandle_t alarms_ = nullptr;
    char bootId_[17]{};
    uint32_t sequence_ = 0;
    uint32_t alarmSequence_ = 0;
    uint32_t lastQueuedMs_ = 0;
    bool hasQueued_ = false;
};
