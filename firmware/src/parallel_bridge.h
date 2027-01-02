#pragma once
#include <stddef.h>
#include <stdint.h>

/**
 * @brief 8-bit parallel slave bridge on YD-RP2040 using PIO1 + DMA.
 *
 * Completely independent of PIO0 (QSPI) and Board.h (GP16..GP22, GP2..GP5):
 *   D0..D7 : GP6..GP13  <-> CH32V307 PE8..PE15 (P2-33..P2-40)
 *   CLK    : GP14       <-> CH32V307 PE7       (P2-32)
 *   DIR    : GP15       <-> CH32V307 PE6       (P2-11, 0=RX, 1=TX)
 *   RDY    : GP26       <-> CH32V307 PE5       (P2-10, 1=TX frame ready)
 */
class ParallelBridge {
public:
  static constexpr uint8_t PIN_D0 = 6;
  static constexpr uint8_t PIN_CLK = 14;
  static constexpr uint8_t PIN_DIR = 15;
  static constexpr uint8_t PIN_RDY = 26;

  void begin();
  int available();
  int read();
  size_t write(const uint8_t *buf, size_t len);
};
