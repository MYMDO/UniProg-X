#pragma once
#include "Arduino.h"

struct HostSPIClass {
  void setRX(uint8_t) {}
  void setTX(uint8_t) {}
  void setSCK(uint8_t) {}
  void begin() { g_spiActive = true; }
  void end() { g_spiActive = false; }
  void beginTransaction(const SPISettings &) {}
  void endTransaction() {}
  uint8_t transfer(uint8_t b) { return b; }
  void transfer(void *buf, size_t count) {
    (void)buf;
    (void)count;
  }
  void transfer(const void *txbuf, void *rxbuf, size_t count) {
    (void)txbuf;
    if (rxbuf) {
      memset(rxbuf, 0, count);
    }
  }
};
extern HostSPIClass SPI;
