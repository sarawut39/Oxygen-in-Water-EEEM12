#include "Eeem12ControllerBridge.h"
#include <cmath>

bool Eeem12ControllerBridge::matches(const Eeem12Command& command, const Eeem12Reading& reading) {
    using Field = Eeem12Command::Field;
    switch (command.field) {
        case Field::SystemEnabled: return command.expected == reading.systemEnabled;
        case Field::ModeAuto: return command.expected == reading.modeAuto;
        case Field::VfdManual: return command.expected == reading.vfdManual;
        case Field::Frequency: return command.expected == reading.frequencySelectionHz;
        case Field::DoMin:
            return std::abs(command.expected - reading.doMinMgL) <= 1e-5 && command.value < reading.doMaxMgL;
        case Field::DoMax:
            return std::abs(command.expected - reading.doMaxMgL) <= 1e-5 && command.value > reading.doMinMgL;
    }
    return false;
}
