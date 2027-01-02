#include "fakes.h"
#include "../../src/i2c_driver.h"
#include "../../src/isp_driver.h"
#include "../../src/qspi_driver.h"
#include "../../src/spi_driver.h"
#include "../../src/swd_driver.h"

CallLog g_log;

// ---- QSPI ----
QSPIDriver::QSPIDriver(FlashBus &bus) : _bus(bus), _mode(QSPIMode::STANDARD) {}
void QSPIDriver::begin() {}
void QSPIDriver::setMode(QSPIMode m) {
  _mode = m;
  if (m == QSPIMode::STANDARD)
    _bus.acquire(BusMode::GPIO_1BIT);
  else if (m == QSPIMode::DUAL_OUT || m == QSPIMode::DUAL_IO)
    _bus.acquire(BusMode::GPIO_2BIT);
  else
    _bus.acquire(BusMode::GPIO_4BIT);
}
void QSPIDriver::sendCommand(uint8_t c) { g_log.add("cmd:" + std::to_string(c)); }
void QSPIDriver::sendAddress(uint32_t a, uint8_t l) {
  g_log.add("addr:" + std::to_string(a) + ":" + std::to_string(l));
}
void QSPIDriver::sendDummyCycles(uint8_t c) {
  g_log.add("dummy:" + std::to_string(c));
  if (c == 0)
    return;
  if (_mode == QSPIMode::STANDARD) {
    _bus.setDataDirection(false);
  } else if (_mode == QSPIMode::DUAL_OUT || _mode == QSPIMode::DUAL_IO) {
    _bus.acquire(BusMode::GPIO_2BIT);
    _bus.setDataDirection(false);
  } else {
    _bus.acquire(BusMode::GPIO_4BIT);
    _bus.setDataDirection(false);
  }
}
void QSPIDriver::sendModeAndDummyCycles(uint8_t dummyCycles) {
  g_log.add("mode_dummy:" + std::to_string(dummyCycles));
  if (_mode == QSPIMode::DUAL_IO && dummyCycles >= 4) {
    sendDummyCycles((uint8_t)(dummyCycles - 4));
  } else if (_mode == QSPIMode::QUAD_IO && dummyCycles >= 2) {
    sendDummyCycles((uint8_t)(dummyCycles - 2));
  } else {
    sendDummyCycles(dummyCycles);
  }
}
void QSPIDriver::writeData(const uint8_t *, uint32_t n) { g_log.add("write:" + std::to_string(n)); }
void QSPIDriver::readStandardHw(uint8_t c, uint32_t a, uint8_t l, uint8_t d,
                                uint8_t *data, uint32_t n) {
  _bus.acquire(BusMode::SPI0_HW);
  g_log.add("cmd:" + std::to_string(c));
  g_log.add("addr:" + std::to_string(a) + ":" + std::to_string(l));
  g_log.add("dummy:" + std::to_string(d));
  g_log.add("hw_read:" + std::to_string(n));
  for (uint32_t i = 0; i < n; i++)
    data[i] = (uint8_t)i;
}
bool QSPIDriver::streamReadHw(uint8_t c, uint32_t a, uint8_t l, uint8_t d,
                              uint32_t totalLen, StreamChunkCallback onChunk,
                              void *ctx) {
  if (totalLen == 0 || onChunk == nullptr) {
    return false;
  }
  _bus.acquire(BusMode::SPI0_HW);
  g_log.add("cmd:" + std::to_string(c));
  g_log.add("addr:" + std::to_string(a) + ":" + std::to_string(l));
  g_log.add("dummy:" + std::to_string(d));
  g_log.add("stream:" + std::to_string(totalLen));
  uint8_t buf[4096];
  uint32_t rem = totalLen;
  uint32_t off = 0;
  while (rem > 0) {
    uint16_t n = (uint16_t)(rem > 4096 ? 4096 : rem);
    for (uint16_t i = 0; i < n; i++)
      buf[i] = (uint8_t)((off + i) & 0xFF);
    onChunk(buf, n, ctx);
    off += n;
    rem -= n;
  }
  return true;
}
bool QSPIDriver::streamReadPio(uint8_t c, uint32_t a, uint8_t l, uint8_t d,
                               uint32_t totalLen, StreamChunkCallback onChunk,
                               void *ctx) {
  if (totalLen == 0 || onChunk == nullptr) {
    return false;
  }
  const bool isDual =
      (_mode == QSPIMode::DUAL_OUT || _mode == QSPIMode::DUAL_IO);
  const bool isQuad =
      (_mode == QSPIMode::QUAD_OUT || _mode == QSPIMode::QUAD_IO);
  if (!isDual && !isQuad) {
    return false;
  }
  if (isDual) {
    _bus.acquire(BusMode::GPIO_2BIT);
    _bus.setDataDirection(false);
  } else {
    _bus.acquire(BusMode::GPIO_4BIT);
    _bus.setDataDirection(false);
  }
  g_log.add("cmd:" + std::to_string(c));
  g_log.add("addr:" + std::to_string(a) + ":" + std::to_string(l));
  g_log.add("mode_dummy:" + std::to_string(d));
  g_log.add("pio_stream:" + std::to_string(totalLen));
  uint8_t buf[4096];
  uint32_t rem = totalLen;
  uint32_t off = 0;
  while (rem > 0) {
    uint16_t n = (uint16_t)(rem > 4096 ? 4096 : rem);
    for (uint16_t i = 0; i < n; i++)
      buf[i] = (uint8_t)((off + i) & 0xFF);
    onChunk(buf, n, ctx);
    off += n;
    rem -= n;
  }
  return true;
}
bool QSPIDriver::bulkWriteHw(uint8_t c, uint32_t a, uint8_t l,
                             uint16_t pageSize, uint8_t flags,
                             const uint8_t *data, uint16_t len,
                             uint16_t &programmedPages) {
  programmedPages = 0;
  if (len == 0 || data == nullptr || pageSize == 0 || pageSize > 4096 ||
      (l != 3 && l != 4)) {
    return false;
  }
  _bus.acquire(BusMode::SPI0_HW);
  const bool skipAllFf = (flags & 0x01) != 0;
  uint32_t curAddr = a;
  uint16_t rem = len;
  const uint8_t *ptr = data;
  while (rem > 0) {
    uint16_t space = pageSize - (uint16_t)(curAddr % pageSize);
    uint16_t chunk = rem < space ? rem : space;
    bool blank = false;
    if (skipAllFf) {
      blank = true;
      for (uint16_t i = 0; i < chunk; i++) {
        if (ptr[i] != 0xFF) {
          blank = false;
          break;
        }
      }
    }
    if (!blank) {
      programmedPages++;
    }
    curAddr += chunk;
    ptr += chunk;
    rem -= chunk;
  }
  g_log.add("cmd:" + std::to_string(c));
  g_log.add("bulk_write:" + std::to_string(len) + ":" +
            std::to_string(programmedPages));
  return true;
}
void QSPIDriver::readData(uint8_t *d, uint32_t n) {
  g_log.add("read:" + std::to_string(n));
  for (uint32_t i = 0; i < n; i++)
    d[i] = (uint8_t)i;
}
void QSPIDriver::transfer(const uint8_t *tx, uint8_t *rx, uint16_t n) {
  g_log.add("xfer:" + std::to_string(n));
  for (uint16_t i = 0; i < n; i++)
    rx[i] = tx[i];
}
void QSPIDriver::csLow() { g_log.add("cs:0"); }
void QSPIDriver::csHigh() { g_log.add("cs:1"); }

// ---- SPI ----
void SPIDriver::begin() {}
void SPIDriver::configure(uint32_t, uint8_t) {}
void SPIDriver::transfer(uint8_t, uint8_t *d, uint16_t n) {
  g_log.add("spi_xfer:" + std::to_string(n));
  (void)d;
}
void SPIDriver::bitbangTransfer(uint8_t, uint8_t *d, uint16_t n) {
  // Fake JEDEC answer: EF 40 18
  if (n >= 4) {
    d[1] = 0xEF;
    d[2] = 0x40;
    d[3] = 0x18;
  }
}
uint8_t SPIDriver::bitbangTransferByte(uint8_t b) { return b; }

// ---- I2C ----
void I2CDriver::begin() {}
void I2CDriver::scan(uint8_t *f, uint8_t &count) {
  count = 1;
  f[0] = 0x50;
}
bool I2CDriver::read(uint8_t, uint16_t n, uint8_t *d) {
  g_log.add("i2c_read:" + std::to_string(n));
  for (uint16_t i = 0; i < n; i++)
    d[i] = 0xAA;
  return true;
}
bool I2CDriver::write(uint8_t, uint8_t *, uint16_t n) {
  g_log.add("i2c_write:" + std::to_string(n));
  return true;
}

// ---- ISP ----
void ISPDriver::begin() {}
bool ISPDriver::enterProgrammingMode() { return true; }
void ISPDriver::endProgrammingMode() {}
uint8_t ISPDriver::transfer(uint8_t b) { return b; }
void ISPDriver::transferBlock(uint8_t *c, uint8_t *r) { memcpy(r, c, 4); }

// ---- SWD ----
void SWDDriver::begin() {}
