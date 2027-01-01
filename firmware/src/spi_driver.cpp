#include "spi_driver.h"
#include "Board.h"

void SPIDriver::begin() {
  // Default settings: 1MHz, Mode 0 (CPOL=0, CPHA=0)
  _settings = SPISettings(1000000, MSBFIRST, SPI_MODE0);
  _bus.acquire(BusMode::SPI0_HW);
}

void SPIDriver::configure(uint32_t freq, uint8_t mode) {
  uint8_t dataMode = SPI_MODE0;
  if (mode == 1)
    dataMode = SPI_MODE1;
  else if (mode == 2)
    dataMode = SPI_MODE2;
  else if (mode == 3)
    dataMode = SPI_MODE3;

  _settings = SPISettings(freq, MSBFIRST, dataMode);
}

void SPIDriver::transfer(uint8_t cs_pin, uint8_t *data, uint16_t len) {
  if (cs_pin == 0) {
    cs_pin = Board::PIN_SPI_CS; // Default to GP17 if 0 is passed
  }

  _bus.acquire(BusMode::SPI0_HW);
  SPI.beginTransaction(_settings);

  pinMode(cs_pin, OUTPUT);
  digitalWrite(cs_pin, LOW);
  delayMicroseconds(5); // Give flash chip time to recognize CS

  for (uint16_t i = 0; i < len; i++) {
    data[i] = SPI.transfer(data[i]);
  }

  delayMicroseconds(1);
  digitalWrite(cs_pin, HIGH);
  SPI.endTransaction();
}

// Alternative bit-bang transfer for debugging / JEDEC scan
uint8_t SPIDriver::bitbangTransferByte(uint8_t txByte) {
  uint8_t rxByte = 0;

  for (int i = 7; i >= 0; i--) {
    digitalWrite(Board::PIN_SPI_MOSI, (txByte >> i) & 1);
    delayMicroseconds(1);

    digitalWrite(Board::PIN_SPI_SCK, HIGH);
    delayMicroseconds(1);

    rxByte |= (digitalRead(Board::PIN_SPI_MISO) << i);

    digitalWrite(Board::PIN_SPI_SCK, LOW);
    delayMicroseconds(1);
  }

  return rxByte;
}

void SPIDriver::bitbangTransfer(uint8_t cs_pin, uint8_t *data, uint16_t len) {
  if (cs_pin == 0) {
    cs_pin = Board::PIN_SPI_CS;
  }

  _bus.acquire(BusMode::GPIO_1BIT);
  pinMode(cs_pin, OUTPUT);

  digitalWrite(Board::PIN_SPI_SCK, LOW);
  digitalWrite(cs_pin, LOW);
  delayMicroseconds(5);

  for (uint16_t i = 0; i < len; i++) {
    data[i] = bitbangTransferByte(data[i]);
  }

  digitalWrite(cs_pin, HIGH);
}
