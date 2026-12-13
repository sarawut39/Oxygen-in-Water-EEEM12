#include "Eeem12CommandWire.h"
#include "Eeem12ControllerBridge.h"
#include "reference/ReferencePublish.h"
#include <iostream>

struct BlynkWidgetFixture {
    JsonObject state;
    unsigned writes = 0;
    void setConfirmedStartStopState(bool value) { state["system_enabled"] = value; ++writes; }
    void sendConfirmedManual(bool value, bool freq50) {
        state["vfd_manual"] = value; state["freq_select"] = freq50 ? 50 : 60; writes += 2;
    }
    void sendOperationMode(bool value) { state["mode_auto"] = value; ++writes; }
    void sendDOThresholds(float min, float max) { state["do_min"] = min; state["do_max"] = max; writes += 2; }
    void sendPumpStatus(bool value) { state["motor_running"] = value; ++writes; }
    void sendValveStatus(bool value) { state["valve_open"] = value; ++writes; }
    void sendDO(float) { ++writes; }
    void sendPH(float) { ++writes; }
    void sendTemperature(float) { ++writes; }
    void sendPressure(float) { ++writes; }
    void sendVoltage(float) { ++writes; }
    void sendCurrent(float) { ++writes; }
    void sendPower(float) { ++writes; }
    void sendEnergy(float) { ++writes; }
    void sendFrequency(float) { ++writes; }
    void sendPowerFactor(float) { ++writes; }
    void sendVFDFrequency(float) { ++writes; }
    void sendSetpoint(float) { ++writes; }
    void sendTunings(float, float, float) { writes += 3; }
    void sendTime(const char*) { ++writes; }
};

int main() {
    JsonDocument input, output;
    if (deserializeJson(input, std::cin)) return 2;
    const JsonObjectConst s = input["state"].as<JsonObjectConst>();
    Eeem12Reading state{};
    state.systemEnabled = s["system_enabled"];
    state.modeAuto = s["mode_auto"];
    state.vfdManual = s["vfd_manual"];
    state.motorRunning = s["motor_running"];
    state.valveOpen = s["valve_open"];
    state.frequencySelectionHz = s["freq_select"];
    state.doMinMgL = s["do_min"];
    state.doMaxMgL = s["do_max"];
    const char* token = input["token"] | "";
    const char* boot = input["boot"] | "";
    const char* link = input["link"] | "";
    const uint64_t now = input["now"];
    if (input["op"] == "poll") {
        Eeem12CommandWire::poll(output.to<JsonObject>(), token, boot, link, now,
                               input["seq"].as<uint32_t>(), state);
    } else {
        Eeem12Command command{};
        const bool valid = Eeem12CommandWire::decode(input["delivery"].as<JsonObjectConst>(), boot, link,
            input["last"].as<const char*>() ? input["last"].as<const char*>() : "", now, command);
        output["decoded"] = valid;
        if (valid) {
            Eeem12ControllerBridge bridge;
            bridge.publish(state);
            if (!bridge.queue(command) || bridge.queue(command)) return 3;
            if (input["abandon"] == true) bridge.abandon();
            unsigned calls = 0;
            auto apply = [&](const Eeem12Command& cmd) {
                ++calls;
                using Field = Eeem12Command::Field;
                switch (cmd.field) {
                    case Field::SystemEnabled: state.systemEnabled = cmd.value; break;
                    case Field::ModeAuto: state.modeAuto = cmd.value; break;
                    case Field::VfdManual: state.vfdManual = cmd.value; break;
                    case Field::Frequency: state.frequencySelectionHz = cmd.value; break;
                    case Field::DoMin: state.doMinMgL = cmd.value; break;
                    case Field::DoMax: state.doMaxMgL = cmd.value; break;
                }
                return true;
            };
            auto tick = [&]() {
                bridge.service([&]() { return now + (input["delay_ms"] | 0); },
                    [&](const Eeem12Command&) { return input["permit"].as<bool>(); }, apply, [&]() { return state; });
            };
            tick();
            tick();
            output["calls"] = calls;
            Eeem12CommandResult result{};
            Eeem12Reading confirmed{};
            if (!bridge.read(confirmed)) return 4;
            if (bridge.result(result)) {
                if (bridge.result(result)) return 5;
                Eeem12CommandWire::ack(output["ack"].to<JsonObject>(), token, boot, link,
                    result.decisionAtMs, command, result, confirmed);
                BlynkWidgetFixture blynk{output["mirror"].to<JsonObject>()};
                ReferenceSnapshot snapshot{confirmed, 0, 0, 0, 0, "fixture"};
                for (unsigned group = 0; group < 4; ++group) {
                    const unsigned before = blynk.writes;
                    sendReferenceBlynkGroup(blynk, snapshot, group);
                    if (blynk.writes - before > 6) return 6;
                }
            }
        }
    }
    serializeJson(output, std::cout);
}
