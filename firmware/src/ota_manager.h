#pragma once

#include <cstddef>
#include <cstdint>

#ifndef FIRMWARE_VERSION
#define FIRMWARE_VERSION "2.1.0"
#endif

#ifndef FIRMWARE_BOARD
#define FIRMWARE_BOARD "vccgnd_yd_rp2040"
#endif

#ifndef FIRMWARE_GIT_SHA
#define FIRMWARE_GIT_SHA "dev"
#endif

enum class OtaBootState : uint8_t {
  CONFIRMED = 0,
  PENDING_CONFIRM = 1,
  ROLLED_BACK = 2,
};

struct OtaStateRecord {
  uint8_t magic[8]; // "UPXOTA01"
  uint8_t state;    // OtaBootState
  uint8_t bootAttempts;
  uint8_t reserved[2];
  char activeVersion[24];
  char prevVersion[24];
  uint8_t expectedSha256[32];
  uint32_t crc32;
};

class OtaManager {
public:
  OtaManager() = default;

  void begin();
  void update();

  size_t getInfoJson(char *buf, size_t cap) const;
  bool beginUpload(uint32_t totalSize, const uint8_t expectedSha256[32],
                   const char *version, const char **errMsg);
  bool writeChunk(uint32_t offset, const uint8_t *data, uint16_t len,
                  uint32_t &nextOffset, const char **errMsg);
  bool finishUpload(uint8_t outSha256[32], const char **errMsg);
  bool applyUpdate(const char **errMsg);
  bool confirmBoot(const char **errMsg);
  bool triggerRollback(const char **errMsg);
  void triggerBootloader();

  OtaBootState getBootState() const { return static_cast<OtaBootState>(_state.state); }
  bool isUploadVerified() const { return _uploadVerified; }
  uint32_t getUploadOffset() const { return _uploadOffset; }

  static bool validateRp2040VectorTable(const uint8_t *img, size_t len);
  static uint32_t stateCrc32(const OtaStateRecord &rec);

private:
  bool _fsReady = false;
  bool _uploading = false;
  bool _uploadVerified = false;
  bool _hasBackup = false;
  bool _watchdogArmed = false;
  bool _pendingReboot = false;
  bool _pendingBootloader = false;
  uint32_t _actionAtMs = 0;
  uint32_t _confirmDeadlineMs = 0;
  uint32_t _uploadTotal = 0;
  uint32_t _uploadOffset = 0;
  uint8_t _uploadExpectedSha256[32] = {};
  char _uploadVersion[24] = {};
  OtaStateRecord _state = {};

  bool loadState();
  bool saveState();
  bool backupCurrentFirmware();
  bool verifyFileOnFlash(const char *path, uint8_t outSha256[32],
                         uint32_t *outSize = nullptr);
  void initDefaultState();
};
