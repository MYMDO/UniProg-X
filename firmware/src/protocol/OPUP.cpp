#include "OPUP.h"
#include <cstring>

// Serial is a global from Arduino framework
// LED feedback is injected via setHooks()

OPUP::OPUP() {
  _transport = nullptr;
  hookActivity = nullptr;
  hookStatus = nullptr;
  state = WAIT_SOF;
  rxIndex = 0;
  payloadLen = 0;
  lastRxTime = 0;
  currentSeq = 0;
  currentCmd = 0;
  currentFlags = 0;
}

void OPUP::setTransport(const OPUPTransport *transport) {
  _transport = transport;
}

void OPUP::setHooks(void (*activity)(bool), void (*status)(uint8_t)) {
  hookActivity = activity;
  hookStatus = status;
}

void OPUP::begin() {
  // Serial is initialized in main setup
  registry.beginAll();
}

void OPUP::registerDriver(uint8_t startCmd, uint8_t endCmd,
                          OPUPDriver *driver) {
  registry.registerDriver(startCmd, endCmd, driver);
}

void OPUP::update() {
  if (state != WAIT_SOF && (uint32_t)(millis() - lastRxTime) > OPUP_RX_TIMEOUT_MS) {
    state = WAIT_SOF;
    rxIndex = 0;
  }

  while (_transport ? _transport->available() : Serial.available()) {
    uint8_t byte = (uint8_t)(_transport ? _transport->read() : Serial.read());
    lastRxTime = millis();
    if (feedByte(byte)) {
      resyncFromBuffer(1, rxIndex);
    }
  }
}

void OPUP::resyncFromBuffer(size_t startOffset, size_t totalLen) {
  // Search for next SOF inside the rejected frame and replay trailing bytes
  // in-place from rxBuffer (no stack buffer, no recursion).
  size_t pos = startOffset;
  while (pos < totalLen) {
    size_t sofPos = totalLen;
    for (size_t i = pos; i < totalLen; i++) {
      if (rxBuffer[i] == OPUP_SOF) {
        sofPos = i;
        break;
      }
    }

    state = WAIT_SOF;
    rxIndex = 0;

    if (sofPos >= totalLen) {
      return;
    }

    // Shift remaining bytes to the start of rxBuffer.
    size_t rem = totalLen - sofPos;
    memmove(rxBuffer, &rxBuffer[sofPos], rem);
    totalLen = rem;
    pos = 0;

    bool crcError = false;
    for (size_t i = 0; i < totalLen; i++) {
      if (feedByte(rxBuffer[i])) {
        // Restart scan from index 1 of the newly rejected frame.
        totalLen = rxIndex;
        pos = 1;
        crcError = true;
        break;
      }
    }
    if (!crcError) {
      return;
    }
  }
}

bool OPUP::feedByte(uint8_t byte) {
  switch (state) {
  case WAIT_SOF:
    if (byte == OPUP_SOF) {
      state = WAIT_HEADER;
      rxIndex = 0;
      rxBuffer[rxIndex++] = byte; // Store SOF
    }
    break;

  case WAIT_HEADER:
    rxBuffer[rxIndex++] = byte;
    if (rxIndex >= 6) { // SOF(1) + SEQ(1) + CMD(1) + FLAGS(1) + LEN(2)
      // Parse Header
      currentSeq = rxBuffer[1];
      currentCmd = rxBuffer[2];
      currentFlags = rxBuffer[3];
      payloadLen = rxBuffer[4] | (rxBuffer[5] << 8);

      if (payloadLen > OPUP_MAX_PAYLOAD) {
        sendError(currentSeq, 0x06, "Payload too large");
        state = WAIT_SOF;
        rxIndex = 0;
      } else if (payloadLen == 0) {
        state = WAIT_CRC;
      } else {
        state = WAIT_DATA;
      }
    }
    break;

  case WAIT_DATA:
    rxBuffer[rxIndex++] = byte;
    if (rxIndex >= 6 + payloadLen) {
      state = WAIT_CRC;
    }
    break;

  case WAIT_CRC:
    rxBuffer[rxIndex++] = byte;
    if (rxIndex >= 6 + payloadLen + 4) {
      size_t frameLen = rxIndex;
      // Full packet received - verify CRC32
      uint32_t receivedCRC = (uint32_t)rxBuffer[6 + payloadLen] |
                             ((uint32_t)rxBuffer[6 + payloadLen + 1] << 8) |
                             ((uint32_t)rxBuffer[6 + payloadLen + 2] << 16) |
                             ((uint32_t)rxBuffer[6 + payloadLen + 3] << 24);

      uint32_t calculatedCRC = calculateCRC32(rxBuffer, 6 + payloadLen);

      if (receivedCRC == calculatedCRC) {
        processPacket();
        state = WAIT_SOF;
        rxIndex = 0;
        return false;
      } else {
        sendError(currentSeq, 0x02, "CRC Error");
        rxIndex = (uint16_t)frameLen;
        return true;
      }
    }
    break;
  }
  return false;
}

static void opupStreamSender(uint8_t cmd, uint8_t seq, const uint8_t *data,
                             uint16_t len, void *ctx) {
  static_cast<OPUP *>(ctx)->sendResponse(cmd, seq, data, len, false);
}

void OPUP::processPacket() {
  // Activity LED on during command processing
  if (hookActivity)
    hookActivity(true);
  // Disabled per-packet BUSY status to prevent strobing/flashing

  // Find driver for this command
  OPUPDriver *driver = registry.getDriver(currentCmd);

  if (driver) {
    uint8_t *payload = &rxBuffer[6];
    uint16_t respLen = 0;

    driver->resetError();
    driver->setStreamContext(opupStreamSender, this, currentSeq);
    if (driver->handleCommand(currentCmd, payload, payloadLen, txBuf,
                              respLen)) {
      if (!driver->responseSent()) {
        sendResponse(currentCmd, currentSeq, txBuf, respLen);
      }
      if (hookStatus)
        hookStatus(OPUP_RESULT_SUCCESS);
    } else {
      const char *msg = driver->getLastErrorMsg();
      sendError(currentSeq, driver->getLastErrorCode(),
                msg ? msg : "Cmd Failed");
      if (hookStatus)
        hookStatus(OPUP_RESULT_ERROR);
    }
  } else {
    sendError(currentSeq, OPUP_ERR_INVALID_CMD, "Unknown CMD");
    if (hookStatus)
      hookStatus(OPUP_RESULT_ERROR);
  }

  // Activity LED off after processing
  if (hookActivity)
    hookActivity(false);
}

void OPUP::sendResponse(uint8_t cmd, uint8_t seq, const uint8_t *data,
                        uint16_t len, bool error) {
  uint8_t header[6];
  header[0] = OPUP_SOF;
  header[1] = seq;
  header[2] = cmd;
  header[3] = OPUP_FLAG_RESP | (error ? OPUP_FLAG_ERROR : 0);
  header[4] = len & 0xFF;
  header[5] = (len >> 8) & 0xFF;

  // Streaming CRC32 over header + payload (no heap allocation)
  uint32_t crc = 0xFFFFFFFF;
  crc = crc32Update(crc, header, 6);
  if (len > 0 && data != nullptr) {
    crc = crc32Update(crc, data, len);
  }
  crc ^= 0xFFFFFFFF;

  // CRC32 in little-endian
  uint8_t crcBytes[4];
  crcBytes[0] = crc & 0xFF;
  crcBytes[1] = (crc >> 8) & 0xFF;
  crcBytes[2] = (crc >> 16) & 0xFF;
  crcBytes[3] = (crc >> 24) & 0xFF;

  if (_transport != nullptr) {
    // Coalesce full OPUP frame so bridge sends it in a single parallel burst.
    static uint8_t frameBuf[OPUP_MAX_PAYLOAD + 10];
    memcpy(frameBuf, header, 6);
    if (len > 0 && data != nullptr) {
      memcpy(&frameBuf[6], data, len);
    }
    memcpy(&frameBuf[6 + len], crcBytes, 4);
    _transport->write(frameBuf, (size_t)(6 + len + 4));
    return;
  }

  // Send header + payload + CRC
  Serial.write(header, 6);
  if (len > 0 && data != nullptr) {
    Serial.write(data, len);
  }
  Serial.write(crcBytes, 4);
}

void OPUP::sendError(uint8_t seq, uint8_t errorCode, const char *msg) {
  uint8_t payload[64];
  payload[0] = errorCode;
  uint16_t len = 1;
  if (msg) {
    size_t msgLen = strnlen(msg, 62);
    memcpy(&payload[1], msg, msgLen);
    len += (uint16_t)msgLen;
  }
  sendResponse(currentCmd, seq, payload, len, true);
}

// CRC32 Implementation (IEEE 802.3 reflected polynomial 0xEDB88320)
uint32_t OPUP::crc32Update(uint32_t crc, const uint8_t *data, size_t len) {
  static const uint32_t crc32_table[256] = {
      0x00000000, 0x77073096, 0xee0e612c, 0x990951ba, 0x076dc419, 0x706af48f,
      0xe963a535, 0x9e6495a3, 0x0edb8832, 0x79dcb8a4, 0xe0d5e91e, 0x97d2d988,
      0x09b64c2b, 0x7eb17cbd, 0xe7b82d07, 0x90bf1d91, 0x1db71064, 0x6ab020f2,
      0xf3b97148, 0x84be41de, 0x1adad47d, 0x6ddde4eb, 0xf4d4b551, 0x83d385c7,
      0x136c9856, 0x646ba8c0, 0xfd62f97a, 0x8a65c9ec, 0x14015c4f, 0x63066cd9,
      0xfa0f3d63, 0x8d080df5, 0x3b6e20c8, 0x4c69105e, 0xd56041e4, 0xa2677172,
      0x3c03e4d1, 0x4b04d447, 0xd20d85fd, 0xa50ab56b, 0x35b5a8fa, 0x42b2986c,
      0xdbbbc9d6, 0xacbcf940, 0x32d86ce3, 0x45df5c75, 0xdcd60dcf, 0xabd13d59,
      0x26d930ac, 0x51de003a, 0xc8d75180, 0xbfd06116, 0x21b4f4b5, 0x56b3c423,
      0xcfba9599, 0xb8bda50f, 0x2802b89e, 0x5f058808, 0xc60cd9b2, 0xb10be924,
      0x2f6f7c87, 0x58684c11, 0xc1611dab, 0xb6662d3d, 0x76dc4190, 0x01db7106,
      0x98d220bc, 0xefd5102a, 0x71b18589, 0x06b6b51f, 0x9fbfe4a5, 0xe8b8d433,
      0x7807c9a2, 0x0f00f934, 0x9609a88e, 0xe10e9818, 0x7f6a0dbb, 0x086d3d2d,
      0x91646c97, 0xe6635c01, 0x6b6b51f4, 0x1c6c6162, 0x856530d8, 0xf262004e,
      0x6c0695ed, 0x1b01a57b, 0x8208f4c1, 0xf50fc457, 0x65b0d9c6, 0x12b7e950,
      0x8bbeb8ea, 0xfcb9887c, 0x62dd1ddf, 0x15da2d49, 0x8cd37cf3, 0xfbd44c65,
      0x4db26158, 0x3ab551ce, 0xa3bc0074, 0xd4bb30e2, 0x4adfa541, 0x3dd895d7,
      0xa4d1c46d, 0xd3d6f4fb, 0x4369e96a, 0x346ed9fc, 0xad678846, 0xda60b8d0,
      0x44042d73, 0x33031de5, 0xaa0a4c5f, 0xdd0d7cc9, 0x5005713c, 0x270241aa,
      0xbe0b1010, 0xc90c2086, 0x5768b525, 0x206f85b3, 0xb966d409, 0xce61e49f,
      0x5edef90e, 0x29d9c998, 0xb0d09822, 0xc7d7a8b4, 0x59b33d17, 0x2eb40d81,
      0xb7bd5c3b, 0xc0ba6cad, 0xedb88320, 0x9abfb3b6, 0x03b6e20c, 0x74b1d29a,
      0xead54739, 0x9dd277af, 0x04db2615, 0x73dc1683, 0xe3630b12, 0x94643b84,
      0x0d6d6a3e, 0x7a6a5aa8, 0xe40ecf0b, 0x9309ff9d, 0x0a00ae27, 0x7d079eb1,
      0xf00f9344, 0x8708a3d2, 0x1e01f268, 0x6906c2fe, 0xf762575d, 0x806567cb,
      0x196c3671, 0x6e6b06e7, 0xfed41b76, 0x89d32be0, 0x10da7a5a, 0x67dd4acc,
      0xf9b9df6f, 0x8ebeeff9, 0x17b7be43, 0x60b08ed5, 0xd6d6a3e8, 0xa1d1937e,
      0x38d8c2c4, 0x4fdff252, 0xd1bb67f1, 0xa6bc5767, 0x3fb506dd, 0x48b2364b,
      0xd80d2bda, 0xaf0a1b4c, 0x36034af6, 0x41047a60, 0xdf60efc3, 0xa867df55,
      0x316e8eef, 0x4669be79, 0xcb61b38c, 0xbc66831a, 0x256fd2a0, 0x5268e236,
      0xcc0c7795, 0xbb0b4703, 0x220216b9, 0x5505262f, 0xc5ba3bbe, 0xb2bd0b28,
      0x2bb45a92, 0x5cb36a04, 0xc2d7ffa7, 0xb5d0cf31, 0x2cd99e8b, 0x5bdeae1d,
      0x9b64c2b0, 0xec63f226, 0x756aa39c, 0x026d930a, 0x9c0906a9, 0xeb0e363f,
      0x72076785, 0x05005713, 0x95bf4a82, 0xe2b87a14, 0x7bb12bae, 0x0cb61b38,
      0x92d28e9b, 0xe5d5be0d, 0x7cdcefb7, 0x0bdbdf21, 0x86d3d2d4, 0xf1d4e242,
      0x68ddb3f8, 0x1fda836e, 0x81be16cd, 0xf6b9265b, 0x6fb077e1, 0x18b74777,
      0x88085ae6, 0xff0f6a70, 0x66063bca, 0x11010b5c, 0x8f659eff, 0xf862ae69,
      0x616bffd3, 0x166ccf45, 0xa00ae278, 0xd70dd2ee, 0x4e048354, 0x3903b3c2,
      0xa7672661, 0xd06016f7, 0x4969474d, 0x3e6e77db, 0xaed16a4a, 0xd9d65adc,
      0x40df0b66, 0x37d83bf0, 0xa9bcae53, 0xdebb9ec5, 0x47b2cf7f, 0x30b5ffe9,
      0xbdbdf21c, 0xcabac28a, 0x53b39330, 0x24b4a3a6, 0xbad03605, 0xcdd70693,
      0x54de5729, 0x23d967bf, 0xb3667a2e, 0xc4614ab8, 0x5d681b02, 0x2a6f2b94,
      0xb40bbe37, 0xc30c8ea1, 0x5a05df1b, 0x2d02ef8d};

  for (size_t i = 0; i < len; i++) {
    uint8_t index = (crc ^ data[i]) & 0xFF;
    crc = (crc >> 8) ^ crc32_table[index];
  }
  return crc;
}

uint32_t OPUP::calculateCRC32(const uint8_t *data, size_t len) {
  return crc32Update(0xFFFFFFFF, data, len) ^ 0xFFFFFFFF;
}
