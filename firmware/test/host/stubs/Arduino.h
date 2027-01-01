// Minimal Arduino stub for host-side unit tests of the OPUP protocol core.
#pragma once
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <vector>

#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define MSBFIRST 1
#define SPI_MODE0 0
#define SPI_MODE1 1
#define SPI_MODE2 2
#define SPI_MODE3 3

// Controllable clock and pin state tracker
extern uint32_t g_millis;
extern uint8_t g_pinMode[32];
extern uint8_t g_pinVal[32];
extern bool g_spiActive;
inline uint32_t millis() { return g_millis; }
inline void delay(uint32_t) {}
inline void delayMicroseconds(uint32_t) {}
inline void pinMode(uint8_t p, uint8_t m) {
  if (p < 32)
    g_pinMode[p] = m;
}
inline void digitalWrite(uint8_t p, uint8_t v) {
  if (p < 32)
    g_pinVal[p] = v ? HIGH : LOW;
}
inline int digitalRead(uint8_t p) { return (p < 32) ? g_pinVal[p] : 1; }

// Serial stub: rx queue (host -> device), tx log (device -> host)
struct HostSerial {
  std::deque<uint8_t> rx;
  std::vector<uint8_t> tx;
  int available() { return (int)rx.size(); }
  int read() {
    if (rx.empty())
      return -1;
    uint8_t b = rx.front();
    rx.pop_front();
    return b;
  }
  size_t write(const uint8_t *d, size_t n) {
    tx.insert(tx.end(), d, d + n);
    return n;
  }
  size_t write(uint8_t b) {
    tx.push_back(b);
    return 1;
  }
  void push(const std::vector<uint8_t> &v) { rx.insert(rx.end(), v.begin(), v.end()); }
};
extern HostSerial Serial;

struct SPISettings {
  SPISettings() {}
  SPISettings(uint32_t, uint8_t, uint8_t) {}
};

struct HostRP2040 {
  uint32_t freeHeap = 200000;
  uint32_t getFreeHeap() const { return freeHeap; }
};
extern HostRP2040 rp2040;
