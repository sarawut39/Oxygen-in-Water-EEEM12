#pragma once

#include <ArduinoJson.h>
#include "Eeem12Https.h"

namespace Eeem12CommandWire {
constexpr char deviceId[] = "eem12-01";
constexpr unsigned version = 1;
void poll(JsonObject body, const char* token, const char* boot, const char* link,
          uint64_t timestamp, uint32_t seq, const Eeem12Reading& reading);
void ack(JsonObject body, const char* token, const char* boot, const char* link,
         uint64_t timestamp, const Eeem12Command& command, const Eeem12CommandResult& result,
         const Eeem12Reading& reading);
bool decode(JsonObjectConst input, const char* boot, const char* link, const char* lastId,
            uint64_t now, Eeem12Command& output);
double confirmedSetting(Eeem12Command::Field field, const Eeem12Reading& reading);
}
