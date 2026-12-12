#include "Eeem12Https.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <math.h>
#include <sys/time.h>
#include <time.h>

namespace {
constexpr char deviceId[] = "eem12-01";
constexpr char endpointPrefix[] = "https://script.google.com/macros/s/";
constexpr char replyPrefix[] = "https://script.googleusercontent.com/";
constexpr uint32_t cadenceMs = 60000;
constexpr uint64_t firstValidEpochMs = 1704067200000ULL;
constexpr uint16_t timeoutMs = 12000;
constexpr uint32_t commandPollMs = 20000;
constexpr uint32_t commandLinkMs = 28000;

uint64_t epochMs() {
    timeval now{};
    gettimeofday(&now, nullptr);
    return static_cast<uint64_t>(now.tv_sec) * 1000 + now.tv_usec / 1000;
}

void randomId(char (&id)[17]) {
    const unsigned long first = esp_random();
    const unsigned long second = esp_random();
    snprintf(id, sizeof(id), "%08lx%08lx", first, second);
}

bool identifier(const char* text) {
    if (!text || !*text) return false;
    for (const char* next = text; *next; ++next) {
        const char c = *next;
        if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
              (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
    }
    return true;
}

bool validEndpoint(const char* text) {
    if (!text || strncmp(text, endpointPrefix, sizeof(endpointPrefix) - 1) != 0) return false;
    const String tail(text + sizeof(endpointPrefix) - 1);
    return tail.endsWith("/exec") && identifier(tail.substring(0, tail.length() - 5).c_str());
}

bool validDeviceToken(const char* value) {
    if (!value) return false;
    const size_t length = strlen(value);
    if (length < 32 || length > 128) return false;
    for (size_t i = 0; i < length; ++i) {
        const auto c = static_cast<unsigned char>(value[i]);
        if (c < 0x21 || c > 0x7e) return false;
    }
    return true;
}

void sensor(JsonObject row, const char* key, float value) {
    if (isfinite(value)) row[key] = value;
    else row[key] = nullptr;
}

void identity(JsonObject row, const char* bootId, uint64_t timestampMs) {
    row["device_id"] = deviceId;
    row["boot_id"] = bootId;
    row["timestamp_ms"] = timestampMs;
}

bool encode(const JsonDocument& document, char* payload, size_t size) {
    if (measureJson(document) >= size) return false;
    return serializeJson(document, payload, size) != 0;
}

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
}

bool Eeem12Https::begin(const char* execUrl, const char* deviceToken, const char* googleRootCaPem,
                       const Eeem12ControlHooks* control) {
    if (readings_ || !validEndpoint(execUrl) || !validDeviceToken(deviceToken) ||
        !googleRootCaPem || !*googleRootCaPem || (control && (!control->readState || !control->apply))) return false;
    wifi_event_id_t disconnectWatcher = 0;
    readings_ = xQueueCreate(1, sizeof(Event));
    alarms_ = xQueueCreate(4, sizeof(Event));
    if (readings_ && alarms_) {
        url_ = execUrl;
        token_ = deviceToken;
        ca_ = googleRootCaPem;
        randomId(bootId_);
        if (control) {
            control_ = *control;
            randomId(connectionId_);
            disconnectWatcher = WiFi.onEvent([this](WiFiEvent_t, WiFiEventInfo_t) { generation_.fetch_add(1); },
                                             ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
        }
        if (xTaskCreate(taskEntry, "eeem12-https", 12288, this, tskIDLE_PRIORITY + 1, nullptr) == pdPASS) return true;
    }
    if (control_.readState) WiFi.removeEvent(disconnectWatcher);
    control_ = {};
    if (readings_) vQueueDelete(readings_);
    if (alarms_) vQueueDelete(alarms_);
    readings_ = alarms_ = nullptr;
    url_ = token_ = ca_ = nullptr;
    return false;
}

bool Eeem12Https::offerReading(const Eeem12Reading& reading) {
    if (!readings_ || reading.timestampMs < firstValidEpochMs ||
        (reading.frequencySelectionHz != 50 && reading.frequencySelectionHz != 60) ||
        !isfinite(reading.doMinMgL) || !isfinite(reading.doMaxMgL) ||
        reading.doMinMgL < 0 || reading.doMinMgL >= reading.doMaxMgL || reading.doMaxMgL > 20) return false;
    const uint32_t now = millis();
    if (hasQueued_ && now - lastQueuedMs_ < cadenceMs) return false;

    Event event{};
    const uint32_t number = sequence_++;
    snprintf(event.recordId, sizeof(event.recordId), "%s-t-%lu", bootId_, (unsigned long)number);
    JsonDocument document;
    document["action"] = "device-telemetry";
    document["device_token"] = token_;
    document["record_id"] = event.recordId;
    JsonObject row = document["data"].to<JsonObject>();
    identity(row, bootId_, reading.timestampMs);
    row["protocol_version"] = 1;
    row["seq"] = number;
    sensor(row, "do_mg_l", reading.doMgL);
    sensor(row, "ph", reading.ph);
    sensor(row, "temperature_c", reading.temperatureC);
    sensor(row, "pressure_bar", reading.pressureBar);
    sensor(row, "voltage_v", reading.voltageV);
    sensor(row, "current_a", reading.currentA);
    sensor(row, "power_w", reading.powerW);
    sensor(row, "energy_kwh", reading.energyKwh);
    sensor(row, "line_frequency_hz", reading.lineFrequencyHz);
    sensor(row, "power_factor", reading.powerFactor);
    sensor(row, "vfd_frequency_hz", reading.vfdFrequencyHz);
    row["system_enabled"] = reading.systemEnabled;
    row["motor_running"] = reading.motorRunning;
    row["valve_open"] = reading.valveOpen;
    row["mode_auto"] = reading.modeAuto;
    row["vfd_manual"] = reading.vfdManual;
    row["freq_select"] = reading.frequencySelectionHz;
    row["do_min"] = reading.doMinMgL;
    row["do_max"] = reading.doMaxMgL;
    if (!encode(document, event.payload, sizeof(event.payload)) ||
        xQueueOverwrite(readings_, &event) != pdPASS) return false;
    lastQueuedMs_ = now;
    hasQueued_ = true;
    return true;
}

bool Eeem12Https::offerAlarm(uint64_t timestampMs, const char* code, const char* message, bool active) {
    if (!alarms_ || timestampMs < firstValidEpochMs || !identifier(code) || strlen(code) > 80 ||
        !message || strlen(message) > 500) return false;
    Event event{};
    snprintf(event.recordId, sizeof(event.recordId), "%s-a-%lu", bootId_, (unsigned long)alarmSequence_++);
    JsonDocument document;
    document["action"] = "device-alarm";
    document["device_token"] = token_;
    document["record_id"] = event.recordId;
    JsonObject row = document["data"].to<JsonObject>();
    identity(row, bootId_, timestampMs);
    row["alarm_code"] = code;
    row["message"] = message;
    row["active"] = active;
    return encode(document, event.payload, sizeof(event.payload)) && xQueueSend(alarms_, &event, 0) == pdPASS;
}

void Eeem12Https::taskEntry(void* argument) {
    static_cast<Eeem12Https*>(argument)->run();
}

void Eeem12Https::run() {
    Event event{};
    bool holding = false;
    uint32_t retry = 0, retrySince = 0;
    for (;;) {
        if (WiFi.status() != WL_CONNECTED || time(nullptr) < static_cast<time_t>(firstValidEpochMs / 1000)) {
            vTaskDelay(pdMS_TO_TICKS(5000));
            continue;
        }
        if (control_.readState && (!hasPolled_ || millis() - lastPollMs_ >= commandPollMs)) pollCommands();
        if (!holding) {
            holding = xQueueReceive(alarms_, &event, 0) == pdPASS ||
                xQueueReceive(readings_, &event, pdMS_TO_TICKS(250)) == pdPASS;
            retry = 0;
        }
        if (!holding) continue;
        if (retry && millis() - retrySince < (5000UL << (retry - 1))) {
            vTaskDelay(pdMS_TO_TICKS(250));
            continue;
        }
        // Retain the identical telemetry body and record ID between retries.
        const Delivery delivered = deliver(event);
        if (delivered == Delivery::Retry && control_.readState && hasContact_) resetControlLink();
        if (delivered == Delivery::Retry && ++retry < 4) {
            retrySince = millis();
        } else {
            holding = false;
            memset(&event, 0, sizeof(event));
        }
    }
}

Eeem12Https::Delivery Eeem12Https::deliver(const Event& event) {
    String response;
    const Delivery transport = exchange(event.payload, response);
    if (transport != Delivery::Acknowledged) return transport;
    JsonDocument reply;
    if (deserializeJson(reply, response) != DeserializationError::Ok) return Delivery::Retry;
    const char* record = reply["record_id"] | "";
    if (reply["ok"] == true && strcmp(event.recordId, record) == 0) return Delivery::Acknowledged;
    const char* error = reply["error"] | "";
    return !strcmp(error, "BUSY") || !strcmp(error, "INTERNAL") ? Delivery::Retry : Delivery::Invalid;
}

Eeem12Https::Delivery Eeem12Https::exchange(const char* payload, String& reply) {
    if (WiFi.status() != WL_CONNECTED) return Delivery::Retry;
    WiFiClientSecure tls;
    tls.setCACert(ca_);
    tls.setHandshakeTimeout(8);
    HTTPClient request;
    request.setTimeout(timeoutMs);
    request.setConnectTimeout(timeoutMs);
    request.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    if (!request.begin(tls, url_)) return Delivery::Retry;
    const char* names[] = { "Location" };
    request.collectHeaders(names, 1);
    request.addHeader("Content-Type", "text/plain;charset=UTF-8");
    int status = request.POST(String(payload));
    if (status == 302 || status == 303) {
        const String next = request.header("Location");
        request.end();
        if (!next.startsWith(replyPrefix)) return Delivery::Invalid;
        if (!request.begin(tls, next)) return Delivery::Retry;
        status = request.GET();
    }
    const bool bounded = status == 200 && request.getSize() <= 4096;
    if (bounded) reply = request.getString();
    request.end();
    if (status != 200) return status <= 0 || status == 429 || status >= 500 ? Delivery::Retry : Delivery::Invalid;
    return bounded && reply.length() <= 4096 ? Delivery::Acknowledged : Delivery::Invalid;
}

void Eeem12Https::resetControlLink() {
    linkedGeneration_ = generation_.fetch_add(1) + 1;
    randomId(connectionId_);
    pollSequence_ = 0;
    hasContact_ = false;
}

bool Eeem12Https::mayApply(const Eeem12Command& command) const {
    const auto now = epochMs();
    return command.generation == generation_.load() && WiFi.status() == WL_CONNECTED &&
        now >= firstValidEpochMs && now < command.executeBeforeMs &&
        millis() - command.receivedAtMs < command.startWindowMs;
}

void Eeem12Https::pollCommands() {
    const uint32_t sentAtMs = millis();
    if (linkedGeneration_ != generation_.load() || (hasContact_ && sentAtMs - lastContactMs_ >= commandLinkMs)) {
        resetControlLink();
    }
    lastPollMs_ = sentAtMs;
    hasPolled_ = true;
    Eeem12Reading state{};
    if (!control_.readState(state)) {
        resetControlLink();
        return;
    }
    JsonDocument poll;
    poll["action"] = "device-command-poll";
    poll["command_protocol_version"] = 1;
    poll["device_token"] = token_;
    poll["connection_id"] = connectionId_;
    const uint32_t seq = pollSequence_++;
    poll["poll_seq"] = seq;
    identity(poll.as<JsonObject>(), bootId_, epochMs());
    controlState(poll["state"].to<JsonObject>(), state);
    String body, response;
    serializeJson(poll, body);
    const bool contacted = exchange(body.c_str(), response) == Delivery::Acknowledged;
    body = "";
    JsonDocument reply;
    if (!contacted || deserializeJson(reply, response) != DeserializationError::Ok ||
        !reply["ok"].is<bool>() || !reply["ok"].as<bool>() ||
        !reply["poll_seq"].is<uint32_t>() || reply["poll_seq"].as<uint32_t>() != seq ||
        linkedGeneration_ != generation_.load() ||
        (hasContact_ && millis() - lastContactMs_ >= commandLinkMs)) {
        resetControlLink();
        return;
    }
    hasContact_ = true;
    lastContactMs_ = sentAtMs;
    const JsonObjectConst payload = reply["command"].as<JsonObjectConst>();
    if (payload.isNull()) return;
    const char* id = payload["command_id"] | "";
    const char* boot = payload["boot_id"] | "";
    const char* connection = payload["connection_id"] | "";
    Eeem12Command command{};
    command.generation = linkedGeneration_;
    command.executeBeforeMs = payload["execute_before_ms"] | uint64_t{0};
    command.ackDeadlineMs = payload["ack_deadline_ms"] | uint64_t{0};
    const uint64_t receivedAt = epochMs();
    if (strlen(id) != 46 || !identifier(id) || !strcmp(id, lastCommand_) ||
        strcmp(boot, bootId_) || strcmp(connection, connectionId_) ||
        command.executeBeforeMs <= receivedAt || command.executeBeforeMs - receivedAt > 13000 ||
        command.ackDeadlineMs < command.executeBeforeMs || command.ackDeadlineMs - receivedAt > 45000 ||
        !commandValues(payload, command)) return;
    snprintf(command.id, sizeof(command.id), "%s", id);
    command.receivedAtMs = millis();
    // Bound by both wall clock and elapsed time, including if NTP adjusts the clock backwards.
    const auto remaining = command.executeBeforeMs - receivedAt;
    command.startWindowMs = remaining < 8000 ? remaining : 8000;
    if (!mayApply(command) || !control_.readState(state)) return;
    snprintf(lastCommand_, sizeof(lastCommand_), "%s", id);
    const bool applicable = fabs(confirmedSetting(command.field, state) - command.expected) <= 1e-5 &&
        (command.field != Eeem12Command::Field::DoMin || command.value < state.doMaxMgL) &&
        (command.field != Eeem12Command::Field::DoMax || command.value > state.doMinMgL);
    const Eeem12CommandResult result = applicable && mayApply(command)
        ? control_.apply(command, *this) : Eeem12CommandResult{false, epochMs()};
    if (!result.decisionAtMs || result.decisionAtMs >= command.executeBeforeMs ||
        epochMs() >= command.ackDeadlineMs || command.generation != generation_.load() ||
        !control_.readState(state) || (result.applied &&
        !(fabs(confirmedSetting(command.field, state) - command.value) <= 1e-5))) return;

    JsonDocument ack;
    ack["action"] = "device-command-ack";
    ack["command_protocol_version"] = 1;
    ack["device_token"] = token_;
    ack["connection_id"] = connectionId_;
    ack["command_id"] = command.id;
    ack["status"] = result.applied ? "applied" : "rejected";
    ack["executed_at_ms"] = result.decisionAtMs;
    identity(ack.as<JsonObject>(), bootId_, epochMs());
    controlState(ack["state"].to<JsonObject>(), state);
    serializeJson(ack, body);
    for (uint8_t attempt = 0; attempt < 2; ++attempt) {
        if (epochMs() >= command.ackDeadlineMs || command.generation != generation_.load() ||
            WiFi.status() != WL_CONNECTED) break;
        const Delivery transport = exchange(body.c_str(), response);
        if (transport == Delivery::Retry) continue;
        if (transport == Delivery::Acknowledged) {
            JsonDocument receipt;
            if (deserializeJson(receipt, response) != DeserializationError::Ok) continue;
            if (receipt["ok"] == true && !strcmp(receipt["command_id"] | "", command.id)) return;
            const char* error = receipt["error"] | "";
            if (!strcmp(error, "BUSY") || !strcmp(error, "INTERNAL")) continue;
        }
        break;
    }
    resetControlLink();
}
