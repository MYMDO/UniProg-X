#pragma once
#include <stddef.h>
#include <stdint.h>

/**
 * @brief Platform-independent bit unpack helpers for RP2040 PIO QSPI RX.
 *
 * Fixed Board.h pinout (in_base = GP16):
 *   bit 0 = GP16 (IO1)
 *   bit 1 = GP17 (CS)
 *   bit 2 = GP18 (SCK)
 *   bit 3 = GP19 (IO0)
 *   bit 4 = GP20 (AVR_RESET)
 *   bit 5 = GP21 (IO2 / /WP)
 *   bit 6 = GP22 (IO3 / /HOLD)
 *   bit 7 = GP23 (WS2812)
 *
 * PIO shifts samples LEFT (MSB-first) into ISR with autopush = 32:
 *   - Dual (in pins, 4): 8 clocks per 32-bit word -> 2 output bytes
 *     Each byte in the 32-bit word holds 4 clocks (4x4 bits = 16 bits):
 *       even-clock pair (high byte of 16-bit pair) -> bits [7:4] of output byte
 *       odd-clock pair  (low byte of 16-bit pair)  -> bits [3:0] of output byte
 *   - Quad (in pins, 8): 4 clocks per 32-bit word -> 2 output bytes
 *     Each byte in the 32-bit word holds 1 clock (1 nibble of output byte):
 *       bits [31:24] -> high nibble of out[2*i]
 *       bits [23:16] -> low nibble of out[2*i]
 *       bits [15:8]  -> high nibble of out[2*i+1]
 *       bits [7:0]   -> low nibble of out[2*i+1]
 */

inline uint8_t qspiPioDualNibble(uint8_t x) {
  return (uint8_t)((((x >> 4) & 1u) << 3) | (((x >> 7) & 1u) << 2) |
                   (((x >> 0) & 1u) << 1) | (((x >> 3) & 1u) << 0));
}

inline uint8_t qspiPioQuadNibble(uint8_t x) {
  return (uint8_t)((((x >> 6) & 1u) << 3) | (((x >> 5) & 1u) << 2) |
                   (((x >> 0) & 1u) << 1) | (((x >> 3) & 1u) << 0));
}

inline void qspiPioBuildDualLut(uint8_t lut[256]) {
  for (uint32_t i = 0; i < 256; i++) {
    lut[i] = qspiPioDualNibble((uint8_t)i);
  }
}

inline void qspiPioBuildQuadLut(uint8_t lut[256]) {
  for (uint32_t i = 0; i < 256; i++) {
    lut[i] = qspiPioQuadNibble((uint8_t)i);
  }
}

inline void qspiPioUnpackWords(const uint32_t *words, size_t wordCount,
                                const uint8_t lut[256], uint8_t *out) {
  for (size_t i = 0; i < wordCount; i++) {
    const uint32_t w = words[i];
    out[2 * i] = (uint8_t)((lut[(w >> 24) & 0xFFu] << 4) |
                           lut[(w >> 16) & 0xFFu]);
    out[2 * i + 1] = (uint8_t)((lut[(w >> 8) & 0xFFu] << 4) |
                               lut[w & 0xFFu]);
  }
}
