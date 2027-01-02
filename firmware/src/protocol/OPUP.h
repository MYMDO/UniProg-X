#ifndef OPUP_H
#define OPUP_H

#include "OPUPRegistry.h"
#include <Arduino.h>
#include <cstdint>
#include <vector>

// Protocol Constants
#define OPUP_SOF 0xA5
#define OPUP_MAX_PAYLOAD 4096
#define OPUP_RX_TIMEOUT_MS 100

// Flags
#define OPUP_FLAG_RESP 0x01
#define OPUP_FLAG_ERROR 0x02
#define OPUP_FLAG_ASYNC 0x04

// Error codes
#define OPUP_ERR_UNKNOWN 0x00
#define OPUP_ERR_INVALID_CMD 0x01
#define OPUP_ERR_CRC 0x02
#define OPUP_ERR_TIMEOUT 0x03
#define OPUP_ERR_NACK 0x04
#define OPUP_ERR_BUSY 0x05
#define OPUP_ERR_INVALID_LEN 0x06
#define OPUP_ERR_CMD_FAILED 0x07
#define OPUP_ERR_NOT_IMPL 0x08

// Result codes passed to the status hook
#define OPUP_RESULT_SUCCESS 0
#define OPUP_RESULT_ERROR 1

// Commands
enum OpupCmd : uint8_t {
  SYS_PING = 0x01,
  SYS_GET_CAPS = 0x02,
  SYS_GET_STATUS = 0x03,
  SYS_RESET = 0x04,
  SYS_GPIO_TEST = 0x05, // Debug: Read GPIO states

  I2C_SCAN = 0x10,
  I2C_READ = 0x11,
  I2C_WRITE = 0x12,

  SPI_SCAN = 0x20,
  SPI_CONFIG = 0x21,
  SPI_XFER = 0x22,

  // QSPI Commands (Quad SPI modes)
  QSPI_SET_MODE = 0x25,  // Set QSPI mode (0-5)
  QSPI_READ = 0x26,      // Read with current mode
  QSPI_WRITE = 0x27,     // Write with current mode
  QSPI_FAST_READ = 0x28,   // Fast page read
  QSPI_CMD = 0x29,         // Raw command execution
  QSPI_STREAM_READ = 0x2A, // Streaming HW SPI0 DMA read (multi-frame)
  QSPI_BULK_WRITE = 0x2B,  // Bulk HW SPI0 page write (WREN + PP + WIP poll)

  ISP_ENTER = 0x30,
  ISP_XFER = 0x31,
  ISP_EXIT = 0x32,

  SWD_INIT = 0x40,
  SWD_READ = 0x41,
  SWD_WRITE = 0x42,

  BOOTLOADER = 0x50,
  OTA_INFO = 0x51,     // JSON: version, gitSha, board, state, hasBackup, fsFree
  OTA_BEGIN = 0x52,    // [TotalSize:4 LE][Sha256:32][VerLen:1][Ver:N]
  OTA_CHUNK = 0x53,    // [Offset:4 LE][Data:N] -> [NextOffset:4 LE]
  OTA_FINISH = 0x54,   // Verify /ota/new.bin SHA-256 + RP2040 vectors -> [Sha256:32]
  OTA_APPLY = 0x55,    // Backup current FW, commit PicoOTA, deferred reboot
  OTA_CONFIRM = 0x56,  // Confirm boot, disarm watchdog, delete /ota/new.bin
  OTA_ROLLBACK = 0x57  // Schedule PicoOTA rollback to /ota/backup.bin
};

struct OpupPacket {
  uint8_t seq;
  uint8_t cmd;
  uint8_t flags;
  uint16_t len;
  uint8_t *data;
};

struct OPUPTransport {
  int (*available)();
  int (*read)();
  size_t (*write)(const uint8_t *buf, size_t len);
};

class OPUP {
public:
  OPUP();
  void begin();
  void update();

  // Optional transport override (default nullptr -> Arduino Serial).
  void setTransport(const OPUPTransport *transport);

  // Optional callbacks (LED feedback); default: none
  void setHooks(void (*activity)(bool), void (*status)(uint8_t));

  // Send a response packet
  void sendResponse(uint8_t cmd, uint8_t seq, const uint8_t *data, uint16_t len,
                    bool error = false);
  void sendError(uint8_t seq, uint8_t errorCode, const char *msg = nullptr);

  // Registry
  void registerDriver(uint8_t startCmd, uint8_t endCmd, OPUPDriver *driver);

private:
  // Parsing state
  enum State { WAIT_SOF, WAIT_HEADER, WAIT_DATA, WAIT_CRC };

  State state;
  uint8_t rxBuffer[OPUP_MAX_PAYLOAD + 16]; // + header/crc
  uint8_t txBuf[OPUP_MAX_PAYLOAD];         // static response buffer (off stack)
  uint16_t rxIndex;
  uint16_t payloadLen;
  uint32_t lastRxTime;

  // Header fields
  uint8_t currentSeq;
  uint8_t currentCmd;
  uint8_t currentFlags;

  OPUPRegistry registry;
  const OPUPTransport *_transport;
  void (*hookActivity)(bool);
  void (*hookStatus)(uint8_t);

  bool feedByte(uint8_t byte);
  void resyncFromBuffer(size_t startOffset, size_t totalLen);
  void processPacket();
  uint32_t crc32Update(uint32_t crc, const uint8_t *data, size_t len);
  uint32_t calculateCRC32(const uint8_t *data, size_t len);
};

#endif
