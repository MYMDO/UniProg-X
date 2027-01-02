#include "qspi_driver.h"
#include "Board.h"
#include "Logger.h"
#include "qspi_pio_unpack.h"

// Define Trace Tag
#define TAG "QSPI"

#include <Arduino.h>
#include <SPI.h>
#include <hardware/gpio.h>
#ifdef ARDUINO_ARCH_RP2040
#include <hardware/dma.h>
#include <hardware/pio.h>
#include <hardware/pio_instructions.h>
#include <hardware/spi.h>
#endif
#include <hardware/sync.h>

// Inline delay for clock timing (can be adjusted for speed)
#define QSPI_CLOCK_DELAY() delayMicroseconds(0)

QSPIDriver::QSPIDriver(FlashBus &bus)
    : _bus(bus), _mode(QSPIMode::STANDARD), csPin(Board::PIN_SPI_CS),
      clkPin(Board::PIN_SPI_SCK), mosiPin(Board::PIN_SPI_MOSI),
      misoPin(Board::PIN_SPI_MISO) {}

void QSPIDriver::begin() {
  LOG_INFO(TAG, "Initializing QSPI Driver");
  _mode = QSPIMode::STANDARD;
  // Bus pins are initialized by FlashBus::begin() in setup()
}

void QSPIDriver::setMode(QSPIMode mode) {
  _mode = mode;

  if (mode == QSPIMode::STANDARD) {
    setStandardMode();
  } else if (mode == QSPIMode::DUAL_OUT || mode == QSPIMode::DUAL_IO) {
    _bus.acquire(BusMode::GPIO_2BIT);
  } else {
    setQuadMode();
  }
}

void QSPIDriver::setStandardMode() { _bus.acquire(BusMode::GPIO_1BIT); }

void QSPIDriver::setQuadMode() { _bus.acquire(BusMode::GPIO_4BIT); }

void QSPIDriver::setIOsOutput() {
  _bus.acquire(BusMode::GPIO_4BIT);
  _bus.setDataDirection(true);
}

void QSPIDriver::setIOsInput() {
  _bus.acquire(BusMode::GPIO_4BIT);
  _bus.setDataDirection(false);
}

void QSPIDriver::setIO01Output() {
  _bus.acquire(BusMode::GPIO_2BIT);
  _bus.setDataDirection(true);
}

void QSPIDriver::setIO01Input() {
  _bus.acquire(BusMode::GPIO_2BIT);
  _bus.setDataDirection(false);
}

void QSPIDriver::csLow() {
  switch (_mode) {
  case QSPIMode::STANDARD:
    _bus.acquire(BusMode::GPIO_1BIT);
    break;
  case QSPIMode::DUAL_OUT:
  case QSPIMode::DUAL_IO:
    _bus.acquire(BusMode::GPIO_2BIT);
    break;
  case QSPIMode::QUAD_OUT:
  case QSPIMode::QUAD_IO:
  case QSPIMode::QPI:
    _bus.acquire(BusMode::GPIO_4BIT);
    break;
  }

  digitalWrite(QSPI_PIN_CS, LOW);
}

void QSPIDriver::csHigh() { digitalWrite(QSPI_PIN_CS, HIGH); }

void QSPIDriver::clockPulse() {
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, HIGH);
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, LOW);
}

// ============== STANDARD SPI (1-bit) ==============

void QSPIDriver::writeBitStandard(uint8_t bit) {
  digitalWrite(QSPI_PIN_IO0, bit ? HIGH : LOW);
  clockPulse();
}

uint8_t QSPIDriver::readBitStandard() {
  uint8_t bit;
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, HIGH);
  bit = digitalRead(QSPI_PIN_IO1);
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, LOW);
  return bit;
}

void QSPIDriver::writeByteStandard(uint8_t byte) {
  pinMode(QSPI_PIN_IO0, OUTPUT);
  for (int i = 7; i >= 0; i--) {
    writeBitStandard((byte >> i) & 1);
  }
}

uint8_t QSPIDriver::readByteStandard() {
  uint8_t byte = 0;
  for (int i = 7; i >= 0; i--) {
    byte |= (readBitStandard() << i);
  }
  return byte;
}

// ============== DUAL SPI (2-bit) ==============

void QSPIDriver::writeBitsDual(uint8_t bits) {
  // bits: 2 bits, IO0=b0, IO1=b1
  digitalWrite(QSPI_PIN_IO0, (bits & 0x01) ? HIGH : LOW);
  digitalWrite(QSPI_PIN_IO1, (bits & 0x02) ? HIGH : LOW);
  clockPulse();
}

uint8_t QSPIDriver::readBitsDual() {
  uint8_t bits;
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, HIGH);
  bits = (digitalRead(QSPI_PIN_IO0) ? 0x01 : 0) |
         (digitalRead(QSPI_PIN_IO1) ? 0x02 : 0);
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, LOW);
  return bits;
}

void QSPIDriver::writeByteDual(uint8_t byte) {
  // Send MSB first, 2 bits per clock
  setIO01Output();
  writeBitsDual((byte >> 6) & 0x03);
  writeBitsDual((byte >> 4) & 0x03);
  writeBitsDual((byte >> 2) & 0x03);
  writeBitsDual(byte & 0x03);
}

uint8_t QSPIDriver::readByteDual() {
  uint8_t byte = 0;
  setIO01Input();
  byte |= (readBitsDual() << 6);
  byte |= (readBitsDual() << 4);
  byte |= (readBitsDual() << 2);
  byte |= readBitsDual();
  return byte;
}

// ============== QUAD SPI (4-bit) ==============

void QSPIDriver::writeNibbleQuad(uint8_t nibble) {
  // nibble: 4 bits, IO0=b0, IO1=b1, IO2=b2, IO3=b3
  digitalWrite(QSPI_PIN_IO0, (nibble & 0x01) ? HIGH : LOW);
  digitalWrite(QSPI_PIN_IO1, (nibble & 0x02) ? HIGH : LOW);
  digitalWrite(QSPI_PIN_IO2, (nibble & 0x04) ? HIGH : LOW);
  digitalWrite(QSPI_PIN_IO3, (nibble & 0x08) ? HIGH : LOW);
  clockPulse();
}

uint8_t QSPIDriver::readNibbleQuad() {
  uint8_t nibble;
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, HIGH);
  nibble = (digitalRead(QSPI_PIN_IO0) ? 0x01 : 0) |
           (digitalRead(QSPI_PIN_IO1) ? 0x02 : 0) |
           (digitalRead(QSPI_PIN_IO2) ? 0x04 : 0) |
           (digitalRead(QSPI_PIN_IO3) ? 0x08 : 0);
  QSPI_CLOCK_DELAY();
  digitalWrite(QSPI_PIN_CLK, LOW);
  return nibble;
}

void QSPIDriver::writeByteQuad(uint8_t byte) {
  // Send MSB nibble first
  setIOsOutput();
  writeNibbleQuad((byte >> 4) & 0x0F);
  writeNibbleQuad(byte & 0x0F);
}

uint8_t QSPIDriver::readByteQuad() {
  uint8_t byte = 0;
  setIOsInput();
  byte |= (readNibbleQuad() << 4);
  byte |= readNibbleQuad();
  return byte;
}

// ============== HIGH-LEVEL API ==============

void QSPIDriver::sendCommand(uint8_t cmd) {
  if (_mode == QSPIMode::QPI) {
    // In QPI mode, command is sent on 4 wires
    writeByteQuad(cmd);
  } else {
    // All other modes: command on single wire
    writeByteStandard(cmd);
  }
}

void QSPIDriver::sendAddress(uint32_t addr, uint8_t len) {
  switch (_mode) {
  case QSPIMode::STANDARD:
  case QSPIMode::DUAL_OUT:
  case QSPIMode::QUAD_OUT:
    // Address on single wire
    if (len >= 4)
      writeByteStandard((addr >> 24) & 0xFF);
    writeByteStandard((addr >> 16) & 0xFF);
    writeByteStandard((addr >> 8) & 0xFF);
    writeByteStandard(addr & 0xFF);
    break;

  case QSPIMode::DUAL_IO:
    // Address on 2 wires
    if (len >= 4)
      writeByteDual((addr >> 24) & 0xFF);
    writeByteDual((addr >> 16) & 0xFF);
    writeByteDual((addr >> 8) & 0xFF);
    writeByteDual(addr & 0xFF);
    break;

  case QSPIMode::QUAD_IO:
  case QSPIMode::QPI:
    // Address on 4 wires
    if (len >= 4)
      writeByteQuad((addr >> 24) & 0xFF);
    writeByteQuad((addr >> 16) & 0xFF);
    writeByteQuad((addr >> 8) & 0xFF);
    writeByteQuad(addr & 0xFF);
    break;
  }
}

void QSPIDriver::sendDummyCycles(uint8_t cycles) {
  if (cycles == 0)
    return;

  switch (_mode) {
  case QSPIMode::STANDARD:
    // Keep IO2 (/WP) and IO3 (/HOLD) driven HIGH in 1-bit mode
    _bus.setDataDirection(false);
    break;
  case QSPIMode::DUAL_OUT:
  case QSPIMode::DUAL_IO:
    // Keep IO2 (/WP) and IO3 (/HOLD) driven HIGH in 2-bit mode
    setIO01Input();
    break;
  case QSPIMode::QUAD_OUT:
  case QSPIMode::QUAD_IO:
  case QSPIMode::QPI:
    setIOsInput(); // Tri-state all 4 IOs during dummy cycles
    break;
  }

  for (uint8_t i = 0; i < cycles; i++) {
    clockPulse();
  }
}

void QSPIDriver::sendModeAndDummyCycles(uint8_t dummyCycles) {
  if (_mode == QSPIMode::DUAL_IO && dummyCycles >= 4) {
    // 0xFF in Dual mode = 4 clocks (non-continuous-read-mode byte)
    writeByteDual(0xFF);
    sendDummyCycles((uint8_t)(dummyCycles - 4));
  } else if (_mode == QSPIMode::QUAD_IO && dummyCycles >= 2) {
    // 0xFF in Quad mode = 2 clocks (non-continuous-read-mode byte)
    writeByteQuad(0xFF);
    sendDummyCycles((uint8_t)(dummyCycles - 2));
  } else {
    sendDummyCycles(dummyCycles);
  }
}

void QSPIDriver::writeData(const uint8_t *data, uint32_t len) {
  switch (_mode) {
  case QSPIMode::STANDARD:
    for (uint32_t i = 0; i < len; i++) {
      writeByteStandard(data[i]);
    }
    break;

  case QSPIMode::DUAL_OUT:
  case QSPIMode::DUAL_IO:
    for (uint32_t i = 0; i < len; i++) {
      writeByteDual(data[i]);
    }
    break;

  case QSPIMode::QUAD_OUT:
  case QSPIMode::QUAD_IO:
  case QSPIMode::QPI:
    for (uint32_t i = 0; i < len; i++) {
      writeByteQuad(data[i]);
    }
    break;
  }
}

void QSPIDriver::readStandardHw(uint8_t cmd, uint32_t addr, uint8_t addrLen,
                                uint8_t dummyCycles, uint8_t *data,
                                uint32_t len) {
  _bus.acquire(BusMode::SPI0_HW);
  SPI.beginTransaction(SPISettings(24000000, MSBFIRST, SPI_MODE0));
  digitalWrite(Board::PIN_SPI_CS, LOW);

  // Build [cmd][addr BE (3-4 bytes)][dummy bytes]
  uint8_t hdr[1 + 4 + 4];
  size_t hdrLen = 0;
  hdr[hdrLen++] = cmd;
  for (int i = (int)addrLen - 1; i >= 0; i--) {
    hdr[hdrLen++] = (uint8_t)((addr >> (i * 8)) & 0xFF);
  }
  uint8_t dummyBytes = dummyCycles / 8;
  for (uint8_t i = 0; i < dummyBytes && hdrLen < sizeof(hdr); i++) {
    hdr[hdrLen++] = 0x00;
  }

  SPI.transfer(hdr, nullptr, hdrLen);
  if (len > 0 && data != nullptr) {
    SPI.transfer(nullptr, data, len);
  }

  digitalWrite(Board::PIN_SPI_CS, HIGH);
  SPI.endTransaction();
}

bool QSPIDriver::streamReadHw(uint8_t cmd, uint32_t addr, uint8_t addrLen,
                              uint8_t dummyCycles, uint32_t totalLen,
                              StreamChunkCallback onChunk, void *ctx) {
  if (totalLen == 0 || onChunk == nullptr) {
    return false;
  }

  static uint8_t dmaBuf[2][4096];
  _bus.acquire(BusMode::SPI0_HW);
  SPI.beginTransaction(SPISettings(24000000, MSBFIRST, SPI_MODE0));
  digitalWrite(Board::PIN_SPI_CS, LOW);

  // Build [cmd][addr BE (3-4 bytes)][dummy bytes]
  uint8_t hdr[1 + 4 + 4];
  size_t hdrLen = 0;
  hdr[hdrLen++] = cmd;
  for (int i = (int)addrLen - 1; i >= 0; i--) {
    hdr[hdrLen++] = (uint8_t)((addr >> (i * 8)) & 0xFF);
  }
  uint8_t dummyBytes = dummyCycles / 8;
  for (uint8_t i = 0; i < dummyBytes && hdrLen < sizeof(hdr); i++) {
    hdr[hdrLen++] = 0x00;
  }
  SPI.transfer(hdr, nullptr, hdrLen);

  bool ok = true;
#ifdef ARDUINO_ARCH_RP2040
  // Explicitly enable SPI0 DMA requests, drain stale RX bytes, clear overrun.
  spi_get_hw(spi0)->dmacr =
      SPI_SSPDMACR_TXDMAE_BITS | SPI_SSPDMACR_RXDMAE_BITS;
  while (spi_is_readable(spi0)) {
    (void)spi_get_hw(spi0)->dr;
  }
  spi_get_hw(spi0)->icr = SPI_SSPICR_RORIC_BITS;

  int txChan = dma_claim_unused_channel(true);
  int rxChan = dma_claim_unused_channel(true);
  // Keep dummy byte in SRAM (non-const) to avoid XIP contention.
  static uint8_t dummyTx = 0xFF;

  dma_channel_config txCfg = dma_channel_get_default_config(txChan);
  channel_config_set_transfer_data_size(&txCfg, DMA_SIZE_8);
  channel_config_set_read_increment(&txCfg, false);
  channel_config_set_write_increment(&txCfg, false);
  channel_config_set_dreq(&txCfg, DREQ_SPI0_TX);
  channel_config_set_high_priority(&txCfg, false);

  dma_channel_config rxCfg = dma_channel_get_default_config(rxChan);
  channel_config_set_transfer_data_size(&rxCfg, DMA_SIZE_8);
  channel_config_set_read_increment(&rxCfg, false);
  channel_config_set_write_increment(&rxCfg, true);
  channel_config_set_dreq(&rxCfg, DREQ_SPI0_RX);
  channel_config_set_high_priority(&rxCfg, true);

  auto startDmaChunk = [&](uint8_t *dst, uint32_t count) {
    dma_channel_configure(rxChan, &rxCfg, dst, &spi_get_hw(spi0)->dr, count,
                          false);
    dma_channel_configure(txChan, &txCfg, &spi_get_hw(spi0)->dr, &dummyTx,
                          count, false);
    dma_start_channel_mask((1u << txChan) | (1u << rxChan));
  };

  auto waitDmaDone = [&](uint32_t timeoutUs) -> bool {
    uint32_t startUs = micros();
    while (dma_channel_is_busy(rxChan) || dma_channel_is_busy(txChan)) {
      if ((uint32_t)(micros() - startUs) >= timeoutUs) {
        dma_channel_abort(txChan);
        dma_channel_abort(rxChan);
        return false;
      }
      tight_loop_contents();
    }
    while (spi_get_hw(spi0)->sr & SPI_SSPSR_BSY_BITS) {
      if ((uint32_t)(micros() - startUs) >= timeoutUs) {
        return false;
      }
      tight_loop_contents();
    }
    if ((spi_get_hw(spi0)->ris & SPI_SSPRIS_RORRIS_BITS) != 0) {
      spi_get_hw(spi0)->icr = SPI_SSPICR_RORIC_BITS;
      return false;
    }
    return true;
  };

  // Prime first buffer
  uint32_t remaining = totalLen;
  int cur = 0;
  uint32_t curLen = remaining > 4096 ? 4096 : remaining;
  remaining -= curLen;
  startDmaChunk(dmaBuf[cur], curLen);
  if (!waitDmaDone(500000)) {
    ok = false;
  }

  // Pipeline: DMA fills alternate buffer while USB CDC + CRC32 sends current
  while (ok && remaining > 0) {
    int next = 1 - cur;
    uint32_t nextLen = remaining > 4096 ? 4096 : remaining;
    remaining -= nextLen;
    startDmaChunk(dmaBuf[next], nextLen);

    onChunk(dmaBuf[cur], (uint16_t)curLen, ctx);

    if (!waitDmaDone(500000)) {
      ok = false;
      break;
    }
    cur = next;
    curLen = nextLen;
  }

  if (ok) {
    onChunk(dmaBuf[cur], (uint16_t)curLen, ctx);
  }

  dma_channel_unclaim(rxChan);
  dma_channel_unclaim(txChan);
#else
  uint32_t remaining = totalLen;
  while (remaining > 0) {
    uint32_t n = remaining > 4096 ? 4096 : remaining;
    SPI.transfer(nullptr, dmaBuf[0], n);
    onChunk(dmaBuf[0], (uint16_t)n, ctx);
    remaining -= n;
  }
#endif

  digitalWrite(Board::PIN_SPI_CS, HIGH);
  SPI.endTransaction();
  return ok;
}

bool QSPIDriver::streamReadPio(uint8_t cmd, uint32_t addr, uint8_t addrLen,
                               uint8_t dummyCycles, uint32_t totalLen,
                               StreamChunkCallback onChunk, void *ctx) {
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

  csLow();
  sendCommand(cmd);
  sendAddress(addr, addrLen);
  sendModeAndDummyCycles(dummyCycles);

  if (isDual) {
    // Keeps IO2 (/WP) and IO3 (/HOLD) actively driven HIGH
    setIO01Input();
  } else {
    setIOsInput();
  }

  bool ok = true;
#ifdef ARDUINO_ARCH_RP2040
  static uint8_t dualLut[256];
  static uint8_t quadLut[256];
  static bool lutsReady = false;
  if (!lutsReady) {
    qspiPioBuildDualLut(dualLut);
    qspiPioBuildQuadLut(quadLut);
    lutsReady = true;
  }

  static uint32_t pioRawBuf[2][2048];
  static uint8_t pioOutBuf[4096];

  const uint8_t *lut = isQuad ? quadLut : dualLut;
  const uint pinCount = isQuad ? 8u : 4u;
  const uint32_t evenLen = totalLen & ~1u;

  if (evenLen > 0) {
    int sm = pio_claim_unused_sm(pio0, false);
    int dmaChan = dma_claim_unused_channel(false);

    if (sm < 0 || dmaChan < 0) {
      if (sm >= 0) {
        pio_sm_unclaim(pio0, (uint)sm);
      }
      if (dmaChan >= 0) {
        dma_channel_unclaim((uint)dmaChan);
      }
      csHigh();
      return false;
    }

    // 5-instruction counted RX program with 1-bit sideset on GP18 (SCK).
    // clkdiv = 2.0f -> ~16.6 MHz SCK (4 PIO cycles/bit), sample mid-HIGH pulse.
    const uint16_t insns[5] = {
        (uint16_t)(pio_encode_pull(false, true) | pio_encode_sideset(1, 0)),
        (uint16_t)(pio_encode_mov(pio_x, pio_osr) | pio_encode_sideset(1, 0)),
        (uint16_t)(pio_encode_nop() | pio_encode_sideset(1, 1) |
                   pio_encode_delay(1)),
        (uint16_t)(pio_encode_in(pio_pins, pinCount) |
                   pio_encode_sideset(1, 0)),
        (uint16_t)(pio_encode_jmp_x_dec(2) | pio_encode_sideset(1, 0)),
    };
    const pio_program_t prog = {
        .instructions = insns,
        .length = 5,
        .origin = -1,
    };

    if (!pio_can_add_program(pio0, &prog)) {
      dma_channel_unclaim((uint)dmaChan);
      pio_sm_unclaim(pio0, (uint)sm);
      csHigh();
      return false;
    }

    uint offset = pio_add_program(pio0, &prog);
    pio_sm_config cfg = pio_get_default_sm_config();
    sm_config_set_wrap(&cfg, offset + 0, offset + 4);
    sm_config_set_sideset(&cfg, 1, false, false);
    sm_config_set_sideset_pins(&cfg, Board::PIN_SPI_SCK);
    sm_config_set_in_pins(&cfg, Board::PIN_SPI_MISO); // GP16
    sm_config_set_in_shift(&cfg, false, true, 32);    // shift left, autopush 32
    sm_config_set_fifo_join(&cfg, PIO_FIFO_JOIN_NONE);
    sm_config_set_clkdiv(&cfg, 2.0f);

    pio_gpio_init(pio0, Board::PIN_SPI_SCK);
    pio_sm_set_consecutive_pindirs(pio0, (uint)sm, Board::PIN_SPI_SCK, 1, true);
    pio_sm_init(pio0, (uint)sm, offset, &cfg);
    pio_sm_clear_fifos(pio0, (uint)sm);
    pio_sm_set_enabled(pio0, (uint)sm, true);

    dma_channel_config dmaCfg = dma_channel_get_default_config((uint)dmaChan);
    channel_config_set_transfer_data_size(&dmaCfg, DMA_SIZE_32);
    channel_config_set_read_increment(&dmaCfg, false);
    channel_config_set_write_increment(&dmaCfg, true);
    channel_config_set_dreq(&dmaCfg, pio_get_dreq(pio0, (uint)sm, false));

    auto startPioChunk = [&](uint32_t *dst, uint32_t byteLen) {
      const uint32_t wordCount = byteLen / 2u;
      const uint32_t samples = isQuad ? (byteLen * 2u) : (byteLen * 4u);
      dma_channel_configure((uint)dmaChan, &dmaCfg, dst, &pio0->rxf[sm],
                            wordCount, true);
      pio_sm_put_blocking(pio0, (uint)sm, samples - 1u);
    };

    auto waitDmaDone = [&](uint32_t timeoutUs) -> bool {
      uint32_t startUs = micros();
      while (dma_channel_is_busy((uint)dmaChan)) {
        if ((uint32_t)(micros() - startUs) >= timeoutUs) {
          dma_channel_abort((uint)dmaChan);
          return false;
        }
        tight_loop_contents();
      }
      return true;
    };

    uint32_t remaining = evenLen;
    int cur = 0;
    uint32_t curLen = remaining > 4096u ? 4096u : remaining;
    remaining -= curLen;
    startPioChunk(pioRawBuf[cur], curLen);
    if (!waitDmaDone(500000)) {
      ok = false;
    }

    while (ok && remaining > 0) {
      int next = 1 - cur;
      uint32_t nextLen = remaining > 4096u ? 4096u : remaining;
      remaining -= nextLen;
      startPioChunk(pioRawBuf[next], nextLen);

      qspiPioUnpackWords(pioRawBuf[cur], curLen / 2u, lut, pioOutBuf);
      onChunk(pioOutBuf, (uint16_t)curLen, ctx);

      if (!waitDmaDone(500000)) {
        ok = false;
        break;
      }
      cur = next;
      curLen = nextLen;
    }

    if (ok) {
      qspiPioUnpackWords(pioRawBuf[cur], curLen / 2u, lut, pioOutBuf);
      onChunk(pioOutBuf, (uint16_t)curLen, ctx);
    }

    // Always restore PIO, DMA, and GP18 (SCK) to SIO GPIO output LOW.
    pio_sm_set_enabled(pio0, (uint)sm, false);
    pio_remove_program(pio0, &prog, offset);
    pio_sm_unclaim(pio0, (uint)sm);
    dma_channel_unclaim((uint)dmaChan);
    gpio_init(Board::PIN_SPI_SCK);
    gpio_set_dir(Board::PIN_SPI_SCK, GPIO_OUT);
    gpio_put(Board::PIN_SPI_SCK, 0);
  }

  if (ok && (totalLen & 1u)) {
    uint8_t tailByte = 0;
    readData(&tailByte, 1);
    onChunk(&tailByte, 1, ctx);
  }
#else
  uint8_t chunkBuf[4096];
  uint32_t remaining = totalLen;
  while (remaining > 0) {
    uint32_t n = remaining > 4096u ? 4096u : remaining;
    readData(chunkBuf, n);
    onChunk(chunkBuf, (uint16_t)n, ctx);
    remaining -= n;
  }
#endif

  csHigh();
  return ok;
}

bool QSPIDriver::bulkWriteHw(uint8_t cmd, uint32_t addr, uint8_t addrLen,
                             uint16_t pageSize, uint8_t flags,
                             const uint8_t *data, uint16_t len,
                             uint16_t &programmedPages) {
  programmedPages = 0;
  if (len == 0 || data == nullptr || pageSize == 0 || pageSize > 4096 ||
      (addrLen != 3 && addrLen != 4)) {
    return false;
  }

  const bool skipAllFf = (flags & 0x01) != 0;
  _bus.acquire(BusMode::SPI0_HW);
  SPI.beginTransaction(SPISettings(24000000, MSBFIRST, SPI_MODE0));

  uint32_t curAddr = addr;
  uint16_t remaining = len;
  const uint8_t *ptr = data;
  bool ok = true;

  while (remaining > 0) {
    uint16_t pageOff = (uint16_t)(curAddr % pageSize);
    uint16_t space = pageSize - pageOff;
    uint16_t chunk = remaining < space ? remaining : space;

    bool isBlank = false;
    if (skipAllFf) {
      isBlank = true;
      for (uint16_t i = 0; i < chunk; i++) {
        if (ptr[i] != 0xFF) {
          isBlank = false;
          break;
        }
      }
    }

    if (!isBlank) {
      // WREN (0x06)
      digitalWrite(Board::PIN_SPI_CS, LOW);
      SPI.transfer(0x06);
      digitalWrite(Board::PIN_SPI_CS, HIGH);

      // Page Program: [cmd][addr BE][data]
      uint8_t hdr[1 + 4];
      size_t hdrLen = 0;
      hdr[hdrLen++] = cmd;
      for (int i = (int)addrLen - 1; i >= 0; i--) {
        hdr[hdrLen++] = (uint8_t)((curAddr >> (i * 8)) & 0xFF);
      }
      digitalWrite(Board::PIN_SPI_CS, LOW);
      SPI.transfer(hdr, nullptr, hdrLen);
      SPI.transfer(ptr, nullptr, chunk);
      digitalWrite(Board::PIN_SPI_CS, HIGH);

      // Poll RDSR1 (0x05) until WIP == 0 (timeout 500 ms)
      uint32_t startUs = micros();
      while (true) {
        digitalWrite(Board::PIN_SPI_CS, LOW);
        SPI.transfer(0x05);
        uint8_t sr = SPI.transfer(0x00);
        digitalWrite(Board::PIN_SPI_CS, HIGH);
        if ((sr & 0x01) == 0) {
          break;
        }
        if ((uint32_t)(micros() - startUs) >= 500000) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        break;
      }
      programmedPages++;
    }

    curAddr += chunk;
    ptr += chunk;
    remaining -= chunk;
  }

  digitalWrite(Board::PIN_SPI_CS, HIGH);
  SPI.endTransaction();
  return ok;
}

void QSPIDriver::readData(uint8_t *data, uint32_t len) {
  switch (_mode) {
  case QSPIMode::STANDARD:
    for (uint32_t i = 0; i < len; i++) {
      data[i] = readByteStandard();
    }
    break;

  case QSPIMode::DUAL_OUT:
  case QSPIMode::DUAL_IO:
    for (uint32_t i = 0; i < len; i++) {
      data[i] = readByteDual();
    }
    break;

  case QSPIMode::QUAD_OUT:
  case QSPIMode::QUAD_IO:
  case QSPIMode::QPI:
    for (uint32_t i = 0; i < len; i++) {
      data[i] = readByteQuad();
    }
    break;
  }
}

void QSPIDriver::transfer(const uint8_t *txData, uint8_t *rxData,
                          uint16_t len) {
  // Full-duplex transfer only in standard mode
  _bus.acquire(BusMode::GPIO_1BIT);

  for (uint16_t i = 0; i < len; i++) {
    uint8_t txByte = txData ? txData[i] : 0xFF;
    uint8_t rxByte = 0;

    for (int b = 7; b >= 0; b--) {
      digitalWrite(QSPI_PIN_IO0, (txByte >> b) & 1);
      QSPI_CLOCK_DELAY();
      digitalWrite(QSPI_PIN_CLK, HIGH);
      rxByte |= (digitalRead(QSPI_PIN_IO1) << b);
      QSPI_CLOCK_DELAY();
      digitalWrite(QSPI_PIN_CLK, LOW);
    }

    if (rxData) {
      rxData[i] = rxByte;
    }
  }
}

void QSPIDriver::enterQPI() {
  // Standard command to enter QPI mode (0x38)
  // Must be sent in standard SPI mode
  QSPIMode prevMode = _mode;
  setMode(QSPIMode::STANDARD);

  csLow();
  sendCommand(0x38); // Enter QPI command
  csHigh();

  // Now switch driver to QPI mode
  setMode(QSPIMode::QPI);
}

void QSPIDriver::exitQPI() {
  // Must be sent in QPI mode
  setMode(QSPIMode::QPI);

  csLow();
  sendCommand(0xFF); // Exit QPI command
  csHigh();

  // Switch back to standard mode
  setMode(QSPIMode::STANDARD);
}
