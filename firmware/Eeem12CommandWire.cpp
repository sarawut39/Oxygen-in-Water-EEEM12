#include "Eeem12CommandWire.h"
#include <math.h>
#include <string.h>

namespace Eeem12CommandWire {
namespace {
void controlState(JsonObject target, const Eeem12Reading& state) {
    target["system_enabled"] = state.systemEnabled;
    target["mode_auto"] = state.modeAuto;
    target["vfd_manual"] = state.vfdManual;
    target["motor_running"] = state.motorRunning;
    target["valve_open"] = state.valveOpen;
    target["freq_select"] = state.frequencySelectionHz;
    target["do_min"] = state.doMinMgL;
    target["do_max"] = state.doMaxMgL;
}

struct CommandField {
    const char* name;
    Eeem12Command::Field field;
    bool isSwitch;
};

constexpr CommandField commandFields[] = {
    {"system_enabled", Eeem12Command::Field::SystemEnabled, true}, {"mode_auto", Eeem12Command::Field::ModeAuto, true},
    {"vfd_manual", Eeem12Command::Field::VfdManual, true}, {"freq_select", Eeem12Command::Field::Frequency, false},
    {"do_min", Eeem12Command::Field::DoMin, false}, {"do_max", Eeem12Command::Field::DoMax, false},
};

bool commandValues(JsonObjectConst command, Eeem12Command& result) {
    const char* name = command["field"] | "";
    for (const auto& field : commandFields) {
        if (strcmp(field.name, name)) continue;
        result.field = field.field;
        if (field.isSwitch) {
            if (!command["value"].is<bool>() || !command["expected"].is<bool>()) return false;
            result.value = command["value"].as<bool>();
            result.expected = command["expected"].as<bool>();
            return true;
        }
        if (!command["value"].is<double>() || !command["expected"].is<double>()) return false;
        result.value = command["value"].as<double>();
        result.expected = command["expected"].as<double>();
        if (field.field == Eeem12Command::Field::Frequency) {
            return (result.value == 50 || result.value == 60) && (result.expected == 50 || result.expected == 60);
        }
        return isfinite(result.value) && isfinite(result.expected) && result.value >= 0 && result.value <= 20 &&
            result.expected >= 0 && result.expected <= 20 && fabs(result.value * 10 - round(result.value * 10)) < 1e-5;
    }
    return false;
}

}

double confirmedSetting(Eeem12Command::Field field, const Eeem12Reading& state) {
    switch (field) {
        case Eeem12Command::Field::SystemEnabled: return state.systemEnabled;
        case Eeem12Command::Field::ModeAuto: return state.modeAuto;
        case Eeem12Command::Field::VfdManual: return state.vfdManual;
        case Eeem12Command::Field::Frequency: return state.frequencySelectionHz;
        case Eeem12Command::Field::DoMin: return state.doMinMgL;
        case Eeem12Command::Field::DoMax: return state.doMaxMgL;
    }
    return NAN;
}

bool decode(JsonObjectConst input, const char* boot, const char* link, const char* lastId,
            uint64_t now, Eeem12Command& output) {
    const char* id = input["command_id"] | "";
    if (strlen(id) != 46 || !strcmp(id, lastId) || strcmp(input["boot_id"] | "", boot) ||
        strcmp(input["connection_id"] | "", link) || id[13] != '-') return false;
    for (unsigned i = 0; i < 46; ++i) {
        if (i == 13) continue;
        const bool digit = id[i] >= '0' && id[i] <= '9';
        if (!digit && !(i > 13 && id[i] >= 'a' && id[i] <= 'f')) return false;
    }
    if (!input["execute_before_ms"].is<uint64_t>() || !input["ack_deadline_ms"].is<uint64_t>()) return false;
    output.executeBeforeMs = input["execute_before_ms"].as<uint64_t>();
    output.ackDeadlineMs = input["ack_deadline_ms"].as<uint64_t>();
    if (output.executeBeforeMs <= now || output.executeBeforeMs - now > 13000 ||
        output.ackDeadlineMs < output.executeBeforeMs || output.ackDeadlineMs - now > 45000 ||
        !commandValues(input, output)) return false;
    memcpy(output.id, id, sizeof(output.id));
    return true;
}

static void envelope(JsonObject body, const char* action, const char* token, const char* boot,
                     const char* link, uint64_t timestamp, const Eeem12Reading& reading) {
    body["action"] = action;
    body["command_protocol_version"] = version;
    body["device_id"] = deviceId;
    body["device_token"] = token;
    body["boot_id"] = boot;
    body["connection_id"] = link;
    body["timestamp_ms"] = timestamp;
    controlState(body["state"].to<JsonObject>(), reading);
}

void poll(JsonObject body, const char* token, const char* boot, const char* link,
          uint64_t timestamp, uint32_t seq, const Eeem12Reading& reading) {
    envelope(body, "device-command-poll", token, boot, link, timestamp, reading);
    body["poll_seq"] = seq;
}

void ack(JsonObject body, const char* token, const char* boot, const char* link, uint64_t timestamp,
         const Eeem12Command& command, const Eeem12CommandResult& result, const Eeem12Reading& reading) {
    envelope(body, "device-command-ack", token, boot, link, timestamp, reading);
    body["command_id"] = command.id;
    body["status"] = result.applied ? "applied" : "rejected";
    body["executed_at_ms"] = result.decisionAtMs;
}
}
