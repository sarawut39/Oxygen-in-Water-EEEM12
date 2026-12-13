#pragma once

#include "Eeem12Https.h"

struct ReferenceSnapshot {
    Eeem12Reading reading;
    float setpoint, kp, ki, kd;
    char localTime[32];
};

template<class BlynkSink>
void sendReferenceBlynkGroup(BlynkSink& blynk, const ReferenceSnapshot& value, unsigned group) {
    const auto& r = value.reading;
    switch (group) {
        case 0:
            blynk.setConfirmedStartStopState(r.systemEnabled);
            blynk.sendConfirmedManual(r.vfdManual, r.frequencySelectionHz == 50);
            blynk.sendOperationMode(r.modeAuto); blynk.sendDOThresholds(r.doMinMgL, r.doMaxMgL);
            break;
        case 1:
            blynk.sendDO(r.doMgL); blynk.sendPH(r.ph); blynk.sendTemperature(r.temperatureC);
            blynk.sendPressure(r.pressureBar); blynk.sendPumpStatus(r.motorRunning); blynk.sendValveStatus(r.valveOpen);
            break;
        case 2:
            blynk.sendVoltage(r.voltageV); blynk.sendCurrent(r.currentA); blynk.sendPower(r.powerW);
            blynk.sendEnergy(r.energyKwh); blynk.sendFrequency(r.lineFrequencyHz); blynk.sendPowerFactor(r.powerFactor);
            break;
        case 3:
            blynk.sendVFDFrequency(r.vfdFrequencyHz); blynk.sendSetpoint(value.setpoint);
            blynk.sendTunings(value.kp, value.ki, value.kd);
            if (*value.localTime) blynk.sendTime(value.localTime);
            break;
    }
}
