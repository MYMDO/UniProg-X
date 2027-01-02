#pragma once

#include "../../ota_manager.h"
#include "../OPUP.h"
#include "../OPUPDriver.h"

class OPUP_OTA : public OPUPDriver {
public:
  explicit OPUP_OTA(OtaManager &ota) : _ota(ota) {}

  void begin() override {}

  bool handleCommand(uint8_t cmd, uint8_t *payload, uint16_t len,
                     uint8_t *respData, uint16_t &respLen) override {
    const char *err = nullptr;
    switch (cmd) {
    case OpupCmd::BOOTLOADER:
      _ota.triggerBootloader();
      respLen = 0;
      return true;

    case OpupCmd::OTA_INFO:
      respLen = (uint16_t)_ota.getInfoJson(reinterpret_cast<char *>(respData),
                                           OPUP_MAX_PAYLOAD);
      return true;

    case OpupCmd::OTA_BEGIN: {
      if (len < 36) {
        setError(OPUP_ERR_INVALID_LEN, "OTA_BEGIN too short");
        return false;
      }
      uint32_t totalSize = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) |
                           ((uint32_t)payload[2] << 16) |
                           ((uint32_t)payload[3] << 24);
      const uint8_t *expectedSha = &payload[4];
      char ver[24] = {};
      if (len > 36) {
        uint8_t vlen = payload[36];
        if (len < (uint16_t)(37 + vlen)) {
          setError(OPUP_ERR_INVALID_LEN, "Bad version len");
          return false;
        }
        size_t copyLen = vlen < sizeof(ver) - 1 ? vlen : sizeof(ver) - 1;
        memcpy(ver, &payload[37], copyLen);
      }
      if (!_ota.beginUpload(totalSize, expectedSha, ver, &err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_BEGIN failed");
        return false;
      }
      respLen = 0;
      return true;
    }

    case OpupCmd::OTA_CHUNK: {
      if (len <= 4) {
        setError(OPUP_ERR_INVALID_LEN, "OTA_CHUNK too short");
        return false;
      }
      uint32_t offset = (uint32_t)payload[0] | ((uint32_t)payload[1] << 8) |
                        ((uint32_t)payload[2] << 16) |
                        ((uint32_t)payload[3] << 24);
      uint32_t nextOffset = 0;
      if (!_ota.writeChunk(offset, &payload[4], (uint16_t)(len - 4), nextOffset,
                           &err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_CHUNK failed");
        return false;
      }
      respData[0] = (uint8_t)(nextOffset & 0xFF);
      respData[1] = (uint8_t)((nextOffset >> 8) & 0xFF);
      respData[2] = (uint8_t)((nextOffset >> 16) & 0xFF);
      respData[3] = (uint8_t)((nextOffset >> 24) & 0xFF);
      respLen = 4;
      return true;
    }

    case OpupCmd::OTA_FINISH: {
      uint8_t digest[32] = {};
      if (!_ota.finishUpload(digest, &err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_FINISH failed");
        return false;
      }
      memcpy(respData, digest, 32);
      respLen = 32;
      return true;
    }

    case OpupCmd::OTA_APPLY:
      if (!_ota.applyUpdate(&err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_APPLY failed");
        return false;
      }
      respLen = 0;
      return true;

    case OpupCmd::OTA_CONFIRM:
      if (!_ota.confirmBoot(&err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_CONFIRM failed");
        return false;
      }
      respLen = 0;
      return true;

    case OpupCmd::OTA_ROLLBACK:
      if (!_ota.triggerRollback(&err)) {
        setError(OPUP_ERR_CMD_FAILED, err ? err : "OTA_ROLLBACK failed");
        return false;
      }
      respLen = 0;
      return true;

    default:
      return false;
    }
  }

private:
  OtaManager &_ota;
};
