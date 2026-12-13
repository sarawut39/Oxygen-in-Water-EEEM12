#pragma once

#include <mutex>
#include "Eeem12Https.h"

// Only the local controller loop may service this mailbox. Other tasks never
// call the controller or read its mutable fields directly.
class Eeem12ControllerBridge {
public:
    void publish(const Eeem12Reading& reading) {
        std::lock_guard<std::mutex> lock(mutex_);
        snapshot_ = reading;
        ready_ = true;
    }

    bool read(Eeem12Reading& reading) {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!ready_) return false;
        reading = snapshot_;
        return true;
    }

    bool queue(const Eeem12Command& command) {
        std::lock_guard<std::mutex> lock(mutex_);
        if (phase_ != Phase::Idle) return false;
        command_ = command;
        phase_ = Phase::Queued;
        return true;
    }

    template<class TakeTime, class Permit, class Apply, class Observe>
    void service(TakeTime decisionTime, Permit permit, Apply apply, Observe observe) {
        Eeem12Command command;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (phase_ != Phase::Queued) return;
            phase_ = Phase::Executing;
            command = command_;
        }
        const auto before = observe();
        const auto at = decisionTime();
        const bool applied = at > 0 && at < command.executeBeforeMs && matches(command, before) &&
            permit(command) && apply(command);
        const auto after = observe();
        std::lock_guard<std::mutex> lock(mutex_);
        snapshot_ = after;
        ready_ = true;
        result_ = { applied, at };
        phase_ = abandoned_ ? Phase::Idle : Phase::Done;
        abandoned_ = false;
    }

    bool result(Eeem12CommandResult& result) {
        std::lock_guard<std::mutex> lock(mutex_);
        if (phase_ != Phase::Done) return false;
        result = result_;
        phase_ = Phase::Idle;
        return true;
    }

    void abandon() {
        std::lock_guard<std::mutex> lock(mutex_);
        if (phase_ == Phase::Executing) abandoned_ = true;
        else phase_ = Phase::Idle;
    }

private:
    static bool matches(const Eeem12Command& command, const Eeem12Reading& reading);
    enum class Phase { Idle, Queued, Executing, Done };
    std::mutex mutex_;
    Phase phase_ = Phase::Idle;
    bool abandoned_ = false, ready_ = false;
    Eeem12Reading snapshot_{};
    Eeem12Command command_{};
    Eeem12CommandResult result_{};
};
