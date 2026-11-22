#include <ArduinoBLE.h>

// ZR v1 field trial: kind 5 is the source, kind 6 is the phone's relay.
// Android strips the two manufacturer ID bytes before delivering the payload.
const uint8_t attempts = 30;
const uint32_t periodMs = 3000, burstMs = 1200;
uint32_t sessionId, nextStart, burstEnd;
uint8_t sequence, started;
bool ready, onAir, finished;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  if (!BLE.begin()) { Serial.println("ble_init_failed"); return; }
  // Per-boot trial label, not a device identifier or security credential.
  for (unsigned i = 0; i < 32; ++i) {
    sessionId = (sessionId << 1) ^ micros() ^ analogRead(A0);
  }
  BLE.setConnectable(false);
  BLE.setAdvertisingInterval(64);
  nextStart = millis() + 10000;
  ready = true;
}

void loop() {
  if (!ready || finished) return;
  BLE.poll();
  const uint32_t now = millis();
  if (onAir && int32_t(now - burstEnd) >= 0) {
    BLE.stopAdvertise();
    onAir = false;
    digitalWrite(LED_BUILTIN, LOW);
  }
  if (sequence == attempts) {
    if (!onAir) {
      Serial.print("done session="); Serial.print(sessionId, HEX);
      Serial.print(" attempts="); Serial.print(attempts);
      Serial.print(" adverts_started="); Serial.println(started);
      finished = true;
    }
    return;
  }
  if (int32_t(now - nextStart) < 0) return;
  uint8_t frame[] = {0xff, 0xff, 'Z', 'R', 1, 5,
                     uint8_t(sessionId), uint8_t(sessionId >> 8),
                     uint8_t(sessionId >> 16), uint8_t(sessionId >> 24),
                     sequence, uint8_t(sequence & 1)};
  BLEAdvertisingData ad;
  ad.setFlags(BLEFlagsGeneralDiscoverable | BLEFlagsBREDRNotSupported);
  if (ad.setManufacturerData(frame, sizeof frame)) {
    BLE.setAdvertisingData(ad);
    onAir = BLE.advertise();
  }
  if (onAir) { ++started; digitalWrite(LED_BUILTIN, HIGH); }
  Serial.print("session="); Serial.print(sessionId, HEX);
  Serial.print(" seq="); Serial.print(sequence);
  Serial.print(" value="); Serial.print(sequence & 1);
  Serial.print(" advert="); Serial.println(onAir ? "ok" : "failed");
  ++sequence;
  nextStart = now + periodMs;
  burstEnd = now + burstMs;
}
