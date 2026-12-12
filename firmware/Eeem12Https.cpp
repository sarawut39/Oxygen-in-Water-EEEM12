#include "Eeem12Https.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <math.h>
#include <time.h>

namespace {
constexpr char deviceId[] = "eem12-01";
constexpr char endpointPrefix[] = "https://script.google.com/macros/s/";
constexpr char replyPrefix[] = "https://script.googleusercontent.com/";
constexpr uint32_t cadenceMs = 60000;
constexpr uint64_t firstValidEpochMs = 1704067200000ULL;
constexpr uint16_t timeoutMs = 12000;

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
}

bool Eeem12Https::begin(const char* execUrl, const char* deviceToken, const char* googleRootCaPem) {
    if (readings_ || !validEndpoint(execUrl) || !validDeviceToken(deviceToken) ||
        !googleRootCaPem || !*googleRootCaPem) return false;
    readings_ = xQueueCreate(1, sizeof(Event));
    alarms_ = xQueueCreate(4, sizeof(Event));
    if (readings_ && alarms_) {
        url_ = execUrl;
        token_ = deviceToken;
        ca_ = googleRootCaPem;
        const unsigned long first = esp_random();
        const unsigned long second = esp_random();
        snprintf(bootId_, sizeof(bootId_), "%08lx%08lx", first, second);
        if (xTaskCreate(taskEntry, "eeem12-https", 12288, this, tskIDLE_PRIORITY + 1, nullptr) == pdPASS) return true;
    }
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
    for (;;) {
        if (WiFi.status() != WL_CONNECTED || time(nullptr) < static_cast<time_t>(firstValidEpochMs / 1000)) {
            vTaskDelay(pdMS_TO_TICKS(5000));
            continue;
        }
        if (xQueueReceive(alarms_, &event, 0) != pdPASS &&
            xQueueReceive(readings_, &event, pdMS_TO_TICKS(1000)) != pdPASS) continue;

        // Retry the identical body and record ID if the response was lost after commit.
        for (uint32_t retry = 0; retry < 4; ++retry) {
            if (deliver(event) != Delivery::Retry) break;
            vTaskDelay(pdMS_TO_TICKS(5000UL << retry));
        }
        memset(&event, 0, sizeof(event));
    }
}

Eeem12Https::Delivery Eeem12Https::deliver(const Event& event) {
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
    const int status = request.POST(String(event.payload));
    if (status != 302 && status != 303) {
        const Delivery result = readReply(request, status, event);
        request.end();
        return result;
    }
    const String next = request.header("Location");
    request.end();
    if (!next.startsWith(replyPrefix)) return Delivery::Invalid;
    // Apps Script ContentService returns the result through a new GET. This GET carries no token.
    if (!request.begin(tls, next)) return Delivery::Retry;
    const Delivery result = readReply(request, request.GET(), event);
    request.end();
    return result;
}

Eeem12Https::Delivery Eeem12Https::readReply(HTTPClient& request, int status, const Event& event) {
    if (status != 200) return status <= 0 || status == 429 || status >= 500 ? Delivery::Retry : Delivery::Invalid;
    if (request.getSize() > 4096) return Delivery::Invalid;
    JsonDocument response;
    if (deserializeJson(response, request.getString()) != DeserializationError::Ok) return Delivery::Retry;
    const char* record = response["record_id"] | "";
    if (response["ok"] == true && strcmp(event.recordId, record) == 0) return Delivery::Acknowledged;
    const char* error = response["error"] | "";
    if (!strcmp(error, "BUSY") || !strcmp(error, "INTERNAL")) return Delivery::Retry;
    return Delivery::Invalid;
}
