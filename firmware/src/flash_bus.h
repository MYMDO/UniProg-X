#pragma once
#include <Arduino.h>
#include <stdint.h>

/**
 * @brief Operating mode for the shared SPI/QSPI bus pins (GP16..GP22).
 */
enum class BusMode : uint8_t {
  NONE = 0,
  SPI0_HW,   // Hardware SPI0 (GP16=MISO, GP18=SCK, GP19=MOSI, GP17=CS GPIO)
  GPIO_1BIT, // Bit-bang 1-bit (IO0=OUT, IO1=INPUT_PULLUP, IO2/IO3=OUT HIGH)
  GPIO_2BIT, // Bit-bang 2-bit (IO0/IO1 switchable, IO2/IO3=OUT HIGH)
  GPIO_4BIT  // Bit-bang 4-bit (IO0..IO3 switchable)
};

/**
 * @brief Single owner of the shared flash bus pins (GP16..GP22).
 *
 * Ensures SPIDriver and QSPIDriver never fight over SPI0 vs GPIO pin mux
 * or leave /WP (IO2) and /HOLD (IO3) floating in 1-bit/2-bit modes.
 */
class FlashBus {
public:
  FlashBus() : _mode(BusMode::NONE) {}

  void begin();
  void acquire(BusMode mode);
  BusMode mode() const { return _mode; }

  // Switch data line direction for the current GPIO_* mode without disturbing
  // /WP (IO2) or /HOLD (IO3) in 1-bit/2-bit modes.
  void setDataDirection(bool output);

  // Explicitly drive /WP (IO2) and /HOLD (IO3) HIGH (inactive).
  void driveWpHoldHigh();

private:
  BusMode _mode;
};
