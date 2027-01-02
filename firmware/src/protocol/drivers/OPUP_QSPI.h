#pragma once
#include "../../qspi_driver.h"
#include "../OPUP.h"
#include "../OPUPDriver.h"

/**
 * @brief OPUP QSPI Driver
 * Handles Quad SPI commands for Serial Flash (W25Qxx, etc.)
 * Supports Standard, Dual, Quad and QPI modes
 */
class OPUP_QSPI : public OPUPDriver {
private:
  QSPIDriver &qspi;

public:
  OPUP_QSPI(QSPIDriver &driver) : qspi(driver) {}

  void begin() override { qspi.begin(); }

  bool handleCommand(uint8_t cmd, uint8_t *payload, uint16_t len,
                     uint8_t *respData, uint16_t &respLen) override {
    switch (cmd) {

    // ============================================
    // 0x25: QSPI_SET_MODE
    // Request: [Mode:1]
    // Response: [CurrentMode:1]
    // ============================================
    case OpupCmd::QSPI_SET_MODE: {
      if (len < 1) {
        respLen = 0;
        return false;
      }

      uint8_t mode = payload[0];
      if (mode > 5) {
        respLen = 0;
        return false; // Invalid mode
      }

      qspi.setMode(static_cast<QSPIMode>(mode));
      respData[0] = static_cast<uint8_t>(qspi.getMode());
      respLen = 1;
      return true;
    }

    // ============================================
    // 0x26: QSPI_READ
    // Request: [Cmd:1][AddrLen:1][Addr:3-4][DummyCycles:1][ReadLen:2]
    // Response: [Data:N]
    // ============================================
    case OpupCmd::QSPI_READ: {
      if (len < 2) {
        respLen = 0;
        return false;
      }

      uint8_t flashCmd = payload[0];
      uint8_t addrLen = payload[1];
      if ((addrLen != 3 && addrLen != 4) || len < (uint16_t)(2 + addrLen + 3)) {
        respLen = 0;
        return false;
      }

      uint32_t addr = 0;
      // Build address (little-endian in payload)
      for (uint8_t i = 0; i < addrLen; i++) {
        addr |= ((uint32_t)payload[2 + i] << (i * 8));
      }

      uint8_t dummyCycles = payload[2 + addrLen];
      uint16_t readLen =
          (uint16_t)(payload[3 + addrLen] | (payload[4 + addrLen] << 8));

      // Reject reads larger than the response buffer
      if (readLen > OPUP_MAX_PAYLOAD) {
        respLen = 0;
        return false;
      }

      // Execute read sequence (use hardware SPI0 block read in 1-bit mode)
      if (qspi.getMode() == QSPIMode::STANDARD && (dummyCycles % 8) == 0 &&
          (dummyCycles / 8) <= 4) {
        qspi.readStandardHw(flashCmd, addr, addrLen, dummyCycles, respData,
                            readLen);
      } else {
        qspi.csLow();
        qspi.sendCommand(flashCmd);
        qspi.sendAddress(addr, addrLen);
        qspi.sendDummyCycles(dummyCycles);
        qspi.readData(respData, readLen);
        qspi.csHigh();
      }

      respLen = readLen;
      return true;
    }

    // ============================================
    // 0x27: QSPI_WRITE
    // Request: [Cmd:1][AddrLen:1][Addr:3-4][Data:N]
    // Response: Empty on success
    // ============================================
    case OpupCmd::QSPI_WRITE: {
      if (len < 2) {
        respLen = 0;
        return false;
      }

      uint8_t flashCmd = payload[0];
      uint8_t addrLen = payload[1];
      if ((addrLen != 3 && addrLen != 4) || len < (uint16_t)(2 + addrLen)) {
        respLen = 0;
        return false;
      }

      uint32_t addr = 0;
      // Build address
      for (uint8_t i = 0; i < addrLen; i++) {
        addr |= ((uint32_t)payload[2 + i] << (i * 8));
      }

      uint16_t dataOffset = (uint16_t)(2 + addrLen);
      uint16_t dataLen = (uint16_t)(len - dataOffset);

      // Execute write sequence
      qspi.csLow();
      qspi.sendCommand(flashCmd);
      qspi.sendAddress(addr, addrLen);
      qspi.writeData(&payload[dataOffset], dataLen);
      qspi.csHigh();

      respLen = 0;
      return true;
    }

    // ============================================
    // 0x28: QSPI_FAST_READ (Optimized page read)
    // Request (3B addr): [Addr:3 LE][PageCount:1]
    // Request (4B addr): [Addr:4 LE][PageCount:1]
    // Response: [Data:256*PageCount]
    // ============================================
    case OpupCmd::QSPI_FAST_READ: {
      if (len < 4) {
        respLen = 0;
        return false;
      }

      uint8_t addrLen;
      uint32_t addr;
      uint8_t pageCount;

      if (len == 4) {
        addrLen = 3;
        addr = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) |
               ((uint32_t)payload[2] << 16);
        pageCount = payload[3];
      } else {
        addrLen = 4;
        addr = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) |
               ((uint32_t)payload[2] << 16) | ((uint32_t)payload[3] << 24);
        pageCount = payload[4];
      }

      if (pageCount > 16)
        pageCount = 16; // Max 4KB

      uint16_t totalLen = (uint16_t)pageCount * 256;

      // Use appropriate fast read command based on mode and address length
      uint8_t fastReadCmd;
      uint8_t dummyCycles;

      if (addrLen == 4) {
        switch (qspi.getMode()) {
        case QSPIMode::STANDARD:
          fastReadCmd = 0x0C; // Fast Read 4-Byte Address
          dummyCycles = 8;
          break;
        case QSPIMode::DUAL_OUT:
          fastReadCmd = 0x3C; // Fast Read Dual Output 4-Byte Address
          dummyCycles = 8;
          break;
        case QSPIMode::DUAL_IO:
          fastReadCmd = 0xBC; // Fast Read Dual I/O 4-Byte Address
          dummyCycles = 4;
          break;
        case QSPIMode::QUAD_OUT:
          fastReadCmd = 0x6C; // Fast Read Quad Output 4-Byte Address
          dummyCycles = 8;
          break;
        case QSPIMode::QUAD_IO:
          fastReadCmd = 0xEC; // Fast Read Quad I/O 4-Byte Address
          dummyCycles = 6;
          break;
        case QSPIMode::QPI:
        default:
          respLen = 0;
          return false; // 4-byte opcodes are not supported in QPI mode
        }
      } else {
        switch (qspi.getMode()) {
        case QSPIMode::STANDARD:
          fastReadCmd = 0x0B; // Fast Read
          dummyCycles = 8;
          break;
        case QSPIMode::DUAL_OUT:
          fastReadCmd = 0x3B; // Fast Read Dual Output
          dummyCycles = 8;
          break;
        case QSPIMode::DUAL_IO:
          fastReadCmd = 0xBB; // Fast Read Dual I/O
          dummyCycles = 4;
          break;
        case QSPIMode::QUAD_OUT:
          fastReadCmd = 0x6B; // Fast Read Quad Output
          dummyCycles = 8;
          break;
        case QSPIMode::QUAD_IO:
          fastReadCmd = 0xEB; // Fast Read Quad I/O
          dummyCycles = 6;
          break;
        case QSPIMode::QPI:
          fastReadCmd = 0xEB; // Fast Read in QPI
          dummyCycles = 6;
          break;
        default:
          fastReadCmd = 0x03; // Normal read
          dummyCycles = 0;
        }
      }

      if (qspi.getMode() == QSPIMode::STANDARD && (dummyCycles % 8) == 0 &&
          (dummyCycles / 8) <= 4) {
        qspi.readStandardHw(fastReadCmd, addr, addrLen, dummyCycles, respData,
                            totalLen);
      } else {
        qspi.csLow();
        qspi.sendCommand(fastReadCmd);
        qspi.sendAddress(addr, addrLen);
        qspi.sendModeAndDummyCycles(dummyCycles);
        qspi.readData(respData, totalLen);
        qspi.csHigh();
      }

      respLen = totalLen;
      return true;
    }

    // ============================================
    // 0x29: QSPI_CMD (Raw command execution)
    // Request: [Cmd:1][TxLen:1][TxData:N]
    // Response: [RxData:TxLen] (echoed RX during TX)
    // ============================================
    case OpupCmd::QSPI_CMD: {
      if (len < 2) {
        respLen = 0;
        return false;
      }

      uint8_t flashCmd = payload[0];
      uint8_t txLen = payload[1];

      if (txLen > 64) {
        respLen = 0;
        return false;
      }

      qspi.csLow();
      qspi.sendCommand(flashCmd);

      if (txLen > 0 && len >= (uint16_t)(2 + txLen)) {
        // Transfer data if provided
        qspi.transfer(&payload[2], respData, txLen);
        respLen = txLen;
      } else if (txLen > 0) {
        // Just read
        qspi.readData(respData, txLen);
        respLen = txLen;
      } else {
        respLen = 0;
      }

      qspi.csHigh();
      return true;
    }

    // ============================================
    // 0x2A: QSPI_STREAM_READ (HW SPI0 DMA in STANDARD; PIO0+DMA in Dual/Quad)
    // Request: [Cmd:1][AddrLen:1][Addr:3-4 LE][DummyCycles:1][TotalLen:4 LE]
    // Response: sequence of OPUP frames (max 4096 B each) totaling TotalLen
    // ============================================
    case OpupCmd::QSPI_STREAM_READ: {
      if (len < 2) {
        respLen = 0;
        return false;
      }

      uint8_t flashCmd = payload[0];
      uint8_t addrLen = payload[1];
      if ((addrLen != 3 && addrLen != 4) || len < (uint16_t)(2 + addrLen + 5)) {
        respLen = 0;
        return false;
      }

      uint32_t addr = 0;
      for (uint8_t i = 0; i < addrLen; i++) {
        addr |= ((uint32_t)payload[2 + i] << (i * 8));
      }

      uint8_t dummyCycles = payload[2 + addrLen];
      size_t lenOff = 3 + addrLen;
      uint32_t totalLen = (uint32_t)payload[lenOff] |
                          ((uint32_t)payload[lenOff + 1] << 8) |
                          ((uint32_t)payload[lenOff + 2] << 16) |
                          ((uint32_t)payload[lenOff + 3] << 24);
      if (totalLen == 0) {
        respLen = 0;
        return false;
      }

      struct StreamCtx {
        OPUP_QSPI *self;
      } sctx{this};

      bool ok = false;
      QSPIMode mode = qspi.getMode();
      if (mode == QSPIMode::STANDARD) {
        if ((dummyCycles % 8) != 0 || (dummyCycles / 8) > 4) {
          respLen = 0;
          return false;
        }
        ok = qspi.streamReadHw(
            flashCmd, addr, addrLen, dummyCycles, totalLen,
            [](const uint8_t *data, uint16_t chunkLen, void *ctx) {
              auto *s = static_cast<StreamCtx *>(ctx);
              s->self->sendStreamChunk(OpupCmd::QSPI_STREAM_READ, data,
                                       chunkLen);
            },
            &sctx);
      } else if (mode == QSPIMode::DUAL_OUT || mode == QSPIMode::DUAL_IO ||
                 mode == QSPIMode::QUAD_OUT || mode == QSPIMode::QUAD_IO) {
        if (dummyCycles > 32) {
          respLen = 0;
          return false;
        }
        ok = qspi.streamReadPio(
            flashCmd, addr, addrLen, dummyCycles, totalLen,
            [](const uint8_t *data, uint16_t chunkLen, void *ctx) {
              auto *s = static_cast<StreamCtx *>(ctx);
              s->self->sendStreamChunk(OpupCmd::QSPI_STREAM_READ, data,
                                       chunkLen);
            },
            &sctx);
      } else {
        respLen = 0;
        return false;
      }
      if (!ok) {
        setError(OPUP_ERR_CMD_FAILED, "SPI DMA error");
        respLen = 0;
        return false;
      }

      respLen = 0;
      return true;
    }

    // ============================================
    // QSPI_BULK_WRITE (0x2B): Bulk HW SPI0 page write
    // Request: [Cmd:1][AddrLen:1][Addr:3-4 LE][PageSize:2 LE][Flags:1][Data:N]
    // Response: [DataLen:2 LE][ProgrammedPages:2 LE]
    // ============================================
    case OpupCmd::QSPI_BULK_WRITE: {
      if (len < 2) {
        respLen = 0;
        return false;
      }

      uint8_t flashCmd = payload[0];
      uint8_t addrLen = payload[1];
      uint16_t hdrSize = (uint16_t)(2 + addrLen + 3);
      if ((addrLen != 3 && addrLen != 4) || len <= hdrSize) {
        respLen = 0;
        return false;
      }

      uint32_t addr = 0;
      for (uint8_t i = 0; i < addrLen; i++) {
        addr |= ((uint32_t)payload[2 + i] << (i * 8));
      }

      size_t metaOff = 2 + addrLen;
      uint16_t pageSize = (uint16_t)payload[metaOff] |
                          ((uint16_t)payload[metaOff + 1] << 8);
      uint8_t flags = payload[metaOff + 2];
      if (pageSize == 0 || pageSize > 4096) {
        respLen = 0;
        return false;
      }

      const uint8_t *dataPtr = &payload[hdrSize];
      uint16_t dataLen = len - hdrSize;
      uint16_t programmedPages = 0;
      if (!qspi.bulkWriteHw(flashCmd, addr, addrLen, pageSize, flags, dataPtr,
                            dataLen, programmedPages)) {
        setError(OPUP_ERR_CMD_FAILED, "Bulk write failed");
        respLen = 0;
        return false;
      }

      respData[0] = dataLen & 0xFF;
      respData[1] = (dataLen >> 8) & 0xFF;
      respData[2] = programmedPages & 0xFF;
      respData[3] = (programmedPages >> 8) & 0xFF;
      respLen = 4;
      return true;
    }

    default:
      return false;
    }
  }
};
