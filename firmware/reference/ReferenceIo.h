#pragma once

#include "ReferencePublish.h"
#include <atomic>
#include <mutex>

// A single receive slot preserves the latest Blynk value per widget for each run.
struct ReferenceIntents {
    bool startNew, start, modeNew, autoMode, manualNew, manual, freqNew, freq50;
    bool minNew, maxNew, setpointNew, tuningsNew;
    float minimum, maximum, setpoint, kp, ki, kd;
    uint32_t receivedAt, generation;
};

class ReferenceIo {
public:
    bool begin(const char* blynkToken, const char* blynkServer, uint16_t port);
    bool connected() const { return connected_.load(); }
    bool receive(ReferenceIntents& values);
    void publish(const ReferenceSnapshot& value);
    void alarm(const String& text);

private:
    static void start(void* value);
    void run();
    const char *token_ = nullptr, *server_ = nullptr;
    uint16_t port_ = 0;
    QueueHandle_t outgoing_ = nullptr, alarms_ = nullptr;
    std::mutex inboxMutex_;
    ReferenceIntents inbox_{};
    bool hasInput_ = false;
    std::atomic<bool> connected_{false};
    std::atomic<uint32_t> generation_{0};
};
