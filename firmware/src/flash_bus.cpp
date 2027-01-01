#include "flash_bus.h"
#include "Board.h"
#include <SPI.h>

void FlashBus::driveWpHoldHigh() {
  pinMode(Board::PIN_QSPI_IO2, OUTPUT);
  pinMode(Board::PIN_QSPI_IO3, OUTPUT);
  digitalWrite(Board::PIN_QSPI_IO2, HIGH);
  digitalWrite(Board::PIN_QSPI_IO3, HIGH);
}

void FlashBus::begin() {
  pinMode(Board::PIN_SPI_CS, OUTPUT);
  digitalWrite(Board::PIN_SPI_CS, HIGH);

  pinMode(Board::PIN_SPI_SCK, OUTPUT);
  digitalWrite(Board::PIN_SPI_SCK, LOW);

  driveWpHoldHigh();
  _mode = BusMode::NONE;
}

void FlashBus::acquire(BusMode mode) {
  if (mode == BusMode::NONE) {
    return;
  }

  // Always keep /WP and /HOLD actively HIGH in SPI0/1-bit/2-bit modes
  if (mode != BusMode::GPIO_4BIT) {
    driveWpHoldHigh();
  }

  if (_mode == mode) {
    return;
  }

  const bool wasHwSpi = (_mode == BusMode::SPI0_HW);
  const bool wantHwSpi = (mode == BusMode::SPI0_HW);

  if (wasHwSpi && !wantHwSpi) {
    SPI.end();
  }

  if (wantHwSpi) {
    pinMode(Board::PIN_SPI_CS, OUTPUT);
    digitalWrite(Board::PIN_SPI_CS, HIGH);
    SPI.setRX(Board::PIN_SPI_MISO);
    SPI.setTX(Board::PIN_SPI_MOSI);
    SPI.setSCK(Board::PIN_SPI_SCK);
    SPI.begin();
    _mode = BusMode::SPI0_HW;
    return;
  }

  // GPIO bit-bang modes share CS (GP17) and CLK (GP18) as outputs
  pinMode(Board::PIN_SPI_CS, OUTPUT);
  pinMode(Board::PIN_SPI_SCK, OUTPUT);
  digitalWrite(Board::PIN_SPI_SCK, LOW);

  switch (mode) {
  case BusMode::GPIO_1BIT:
    pinMode(Board::PIN_QSPI_IO0, OUTPUT);
    pinMode(Board::PIN_QSPI_IO1, INPUT_PULLUP);
    break;
  case BusMode::GPIO_2BIT:
    pinMode(Board::PIN_QSPI_IO0, OUTPUT);
    pinMode(Board::PIN_QSPI_IO1, OUTPUT);
    break;
  case BusMode::GPIO_4BIT:
    pinMode(Board::PIN_QSPI_IO0, OUTPUT);
    pinMode(Board::PIN_QSPI_IO1, OUTPUT);
    pinMode(Board::PIN_QSPI_IO2, OUTPUT);
    pinMode(Board::PIN_QSPI_IO3, OUTPUT);
    break;
  default:
    break;
  }

  _mode = mode;
}

void FlashBus::setDataDirection(bool output) {
  switch (_mode) {
  case BusMode::GPIO_1BIT:
    pinMode(Board::PIN_QSPI_IO0, OUTPUT);
    pinMode(Board::PIN_QSPI_IO1, INPUT_PULLUP);
    break;
  case BusMode::GPIO_2BIT:
    pinMode(Board::PIN_QSPI_IO0, output ? OUTPUT : INPUT);
    pinMode(Board::PIN_QSPI_IO1, output ? OUTPUT : INPUT);
    break;
  case BusMode::GPIO_4BIT:
    pinMode(Board::PIN_QSPI_IO0, output ? OUTPUT : INPUT);
    pinMode(Board::PIN_QSPI_IO1, output ? OUTPUT : INPUT);
    pinMode(Board::PIN_QSPI_IO2, output ? OUTPUT : INPUT);
    pinMode(Board::PIN_QSPI_IO3, output ? OUTPUT : INPUT);
    break;
  default:
    break;
  }
}
