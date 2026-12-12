#pragma once

#include <Arduino.h>
#include <atomic>

// Fill once from the same local acquisition snapshot used by Blynk.
struct Eeem12Reading {
    uint64_t timestampMs;
    float doMgL, ph, temperatureC, pressureBar;
    float voltageV, currentA, powerW, energyKwh, lineFrequencyHz, powerFactor, vfdFrequencyHz;
    bool systemEnabled, motorRunning, valveOpen, modeAuto, vfdManual;
    uint8_t frequencySelectionHz;
    float doMinMgL, doMaxMgL;
};

class Eeem12Https;

struct Eeem12Command {
    enum class Field { SystemEnabled, ModeAuto, VfdManual, Frequency, DoMin, DoMax };
    Field field;
    double value, expected;
    uint64_t executeBeforeMs, ackDeadlineMs;
    uint32_t generation, receivedAtMs, startWindowMs;
    char id[47];
};

struct Eeem12CommandResult {
    bool applied;
    uint64_t decisionAtMs;
};

struct Eeem12ControlHooks {
    bool (*readState)(Eeem12Reading&);
    Eeem12CommandResult (*apply)(const Eeem12Command&, const Eeem12Https&);
};

class Eeem12Https {
public:
    // Own this object and its configuration strings for the lifetime of the firmware.
    bool begin(const char* execUrl, const char* deviceToken, const char* googleRootCaPem,
               const Eeem12ControlHooks* control = nullptr);
    bool offerReading(const Eeem12Reading& reading);
    bool offerAlarm(uint64_t timestampMs, const char* code, const char* message, bool active);
    // The local controller calls this again immediately before accepting a command.
    bool mayApply(const Eeem12Command& command) const;

private:
    struct Event {
        char recordId[64];
        char payload[3072];
    };
    enum class Delivery { Acknowledged, Retry, Invalid };
    static void taskEntry(void* argument);
    void run();
    Delivery deliver(const Event& event);
    Delivery exchange(const char* payload, String& reply);
    void pollCommands();
    void resetControlLink();
    const char* url_ = nullptr;
    const char* token_ = nullptr;
    const char* ca_ = nullptr;
    QueueHandle_t readings_ = nullptr;
    QueueHandle_t alarms_ = nullptr;
    char bootId_[17]{};
    char connectionId_[17]{};
    char lastCommand_[47]{};
    std::atomic<uint32_t> generation_{0};
    Eeem12ControlHooks control_{};
    uint32_t linkedGeneration_ = 0;
    uint32_t lastPollMs_ = 0, lastContactMs_ = 0, pollSequence_ = 0;
    bool hasPolled_ = false, hasContact_ = false;
    uint32_t sequence_ = 0;
    uint32_t alarmSequence_ = 0;
    uint32_t lastQueuedMs_ = 0;
    bool hasQueued_ = false;
};
