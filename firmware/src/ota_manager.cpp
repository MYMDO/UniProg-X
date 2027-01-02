#include "ota_manager.h"
#include "util/sha256.h"

#include <Arduino.h>
#include <cstdio>
#include <cstring>

#ifdef ARDUINO_ARCH_RP2040
#include <LittleFS.h>
#include <PicoOTA.h>
#include <hardware/watchdog.h>
#include <pico/platform.h>

extern "C" char __flash_binary_end;

static const char *kOtaDir = "/ota";
static const char *kNewBinPath = "/ota/new.bin";
static const char *kBackupBinPath = "/ota/backup.bin";
static const char *kStatePath = "/ota/state.bin";
#endif

static constexpr uint32_t kMaxFirmwareSize = 2u * 1024u * 1024u;
static constexpr uint32_t kConfirmWindowMs = 30000u;
static constexpr uint32_t kDeferredActionDelayMs = 80u;
static constexpr uint8_t kMaxPendingBootAttempts = 2;

static uint32_t calcCrc32Bytes(const uint8_t *data, size_t len) {
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) {
      if (crc & 1u) {
        crc = (crc >> 1) ^ 0xEDB88320u;
      } else {
        crc >>= 1;
      }
    }
  }
  return ~crc;
}

uint32_t OtaManager::stateCrc32(const OtaStateRecord &rec) {
  return calcCrc32Bytes(reinterpret_cast<const uint8_t *>(&rec),
                        offsetof(OtaStateRecord, crc32));
}

bool OtaManager::validateRp2040VectorTable(const uint8_t *img, size_t len) {
  // RP2040 vector table begins right after the 256-byte stage2 boot block.
  if (img == nullptr || len < 512) {
    return false;
  }
  auto readU32 = [&](size_t off) -> uint32_t {
    return (uint32_t)img[off] | ((uint32_t)img[off + 1] << 8) |
           ((uint32_t)img[off + 2] << 16) | ((uint32_t)img[off + 3] << 24);
  };
  uint32_t initialSp = readU32(0x100);
  uint32_t resetVec = readU32(0x104);
  bool spOk = (initialSp >= 0x20000000u && initialSp <= 0x20042000u);
  bool resetOk = (resetVec >= 0x10000000u && resetVec <= 0x10FFFFFFu) &&
                 ((resetVec & 1u) == 1u);
  return spOk && resetOk;
}

void OtaManager::initDefaultState() {
  memset(&_state, 0, sizeof(_state));
  memcpy(_state.magic, "UPXOTA01", 8);
  _state.state = static_cast<uint8_t>(OtaBootState::CONFIRMED);
  _state.bootAttempts = 0;
  strncpy(_state.activeVersion, FIRMWARE_VERSION,
          sizeof(_state.activeVersion) - 1);
  _state.crc32 = stateCrc32(_state);
}

#ifdef ARDUINO_ARCH_RP2040

bool OtaManager::loadState() {
  if (!_fsReady || !LittleFS.exists(kStatePath)) {
    initDefaultState();
    return false;
  }
  File f = LittleFS.open(kStatePath, "r");
  if (!f || f.size() != sizeof(OtaStateRecord)) {
    if (f)
      f.close();
    initDefaultState();
    return false;
  }
  OtaStateRecord rec;
  size_t n = f.read(reinterpret_cast<uint8_t *>(&rec), sizeof(rec));
  f.close();
  if (n != sizeof(rec) || memcmp(rec.magic, "UPXOTA01", 8) != 0 ||
      rec.crc32 != stateCrc32(rec)) {
    initDefaultState();
    return false;
  }
  _state = rec;
  return true;
}

bool OtaManager::saveState() {
  if (!_fsReady)
    return false;
  _state.crc32 = stateCrc32(_state);
  File f = LittleFS.open(kStatePath, "w");
  if (!f)
    return false;
  size_t n = f.write(reinterpret_cast<const uint8_t *>(&_state), sizeof(_state));
  f.close();
  return n == sizeof(_state);
}

bool OtaManager::verifyFileOnFlash(const char *path, uint8_t outSha256[32],
                                   uint32_t *outSize) {
  if (!_fsReady || !LittleFS.exists(path)) {
    return false;
  }
  File f = LittleFS.open(path, "r");
  if (!f) {
    return false;
  }
  uint32_t sz = (uint32_t)f.size();
  if (sz < 512 || sz > kMaxFirmwareSize) {
    f.close();
    return false;
  }
  uint8_t buf[512];
  size_t first = f.read(buf, sizeof(buf));
  if (first < 512 || !validateRp2040VectorTable(buf, first)) {
    f.close();
    return false;
  }
  Sha256 sha;
  sha.update(buf, first);
  while (f.available()) {
    size_t n = f.read(buf, sizeof(buf));
    if (n == 0)
      break;
    sha.update(buf, n);
  }
  f.close();
  sha.final(outSha256);
  if (outSize)
    *outSize = sz;
  return true;
}

bool OtaManager::backupCurrentFirmware() {
  uintptr_t endAddr = reinterpret_cast<uintptr_t>(&__flash_binary_end);
  if (endAddr <= XIP_BASE) {
    return false;
  }
  uint32_t fwSize = (uint32_t)(endAddr - XIP_BASE);
  if (fwSize < 512 || fwSize > kMaxFirmwareSize) {
    return false;
  }

  File f = LittleFS.open(kBackupBinPath, "w");
  if (!f) {
    return false;
  }
  const uint8_t *xipPtr = reinterpret_cast<const uint8_t *>(XIP_BASE);
  uint32_t written = 0;
  while (written < fwSize) {
    uint32_t n = fwSize - written;
    if (n > 1024)
      n = 1024;
    if (f.write(xipPtr + written, n) != n) {
      f.close();
      return false;
    }
    written += n;
  }
  f.close();
  _hasBackup = true;
  return true;
}

void OtaManager::begin() {
  initDefaultState();
  _fsReady = LittleFS.begin();
  if (!_fsReady) {
    return;
  }
  if (!LittleFS.exists(kOtaDir)) {
    LittleFS.mkdir(kOtaDir);
  }
  _hasBackup = LittleFS.exists(kBackupBinPath);
  loadState();

  if (getBootState() == OtaBootState::PENDING_CONFIRM) {
    _state.bootAttempts++;
    saveState();

    if (_state.bootAttempts >= kMaxPendingBootAttempts && _hasBackup) {
      uint8_t digest[32];
      uint32_t bkSize = 0;
      if (verifyFileOnFlash(kBackupBinPath, digest, &bkSize)) {
        _state.state = static_cast<uint8_t>(OtaBootState::ROLLED_BACK);
        strncpy(_state.activeVersion, _state.prevVersion,
                sizeof(_state.activeVersion) - 1);
        _state.bootAttempts = 0;
        saveState();
        picoOTA.begin();
        if (picoOTA.addFile(kBackupBinPath, 0, XIP_BASE, bkSize) &&
            picoOTA.commit()) {
          delay(50);
          rp2040.reboot();
        }
      }
    } else {
      watchdog_enable(8000, true);
      _watchdogArmed = true;
      _confirmDeadlineMs = millis() + kConfirmWindowMs;
    }
  }
}

void OtaManager::update() {
  uint32_t now = millis();
  if (_pendingBootloader &&
      (int32_t)(now - _actionAtMs) >= 0) {
    _pendingBootloader = false;
    Serial.flush();
    delay(20);
    rp2040.rebootToBootloader();
  }
  if (_pendingReboot && (int32_t)(now - _actionAtMs) >= 0) {
    _pendingReboot = false;
    Serial.flush();
    delay(20);
    rp2040.reboot();
  }
  if (_watchdogArmed) {
    if ((int32_t)(now - _confirmDeadlineMs) < 0) {
      watchdog_update();
    } else {
      // Unconfirmed OTA expired: trigger reboot so next boot auto-rolls back.
      _watchdogArmed = false;
      rp2040.reboot();
    }
  }
}

size_t OtaManager::getInfoJson(char *buf, size_t cap) const {
  const char *stateStr = "CONFIRMED";
  if (getBootState() == OtaBootState::PENDING_CONFIRM)
    stateStr = "PENDING_CONFIRM";
  else if (getBootState() == OtaBootState::ROLLED_BACK)
    stateStr = "ROLLED_BACK";

  uint32_t fsFree = 0;
  if (_fsReady) {
    FSInfo info;
    if (LittleFS.info(info)) {
      fsFree = (uint32_t)(info.totalBytes - info.usedBytes);
    }
  }

  int n = snprintf(
      buf, cap,
      "{\"version\":\"%s\",\"gitSha\":\"%s\",\"board\":\"%s\",\"state\":\"%s\","
      "\"bootAttempts\":%u,\"hasBackup\":%s,\"fsReady\":%s,\"fsFree\":%lu}",
      FIRMWARE_VERSION, FIRMWARE_GIT_SHA, FIRMWARE_BOARD, stateStr,
      (unsigned)_state.bootAttempts, _hasBackup ? "true" : "false",
      _fsReady ? "true" : "false", (unsigned long)fsFree);
  return n > 0 ? (size_t)n : 0;
}

bool OtaManager::beginUpload(uint32_t totalSize,
                             const uint8_t expectedSha256[32],
                             const char *version, const char **errMsg) {
  if (!_fsReady) {
    *errMsg = "LittleFS not mounted";
    return false;
  }
  if (totalSize < 512 || totalSize > kMaxFirmwareSize) {
    *errMsg = "Invalid firmware size";
    return false;
  }
  if (LittleFS.exists(kNewBinPath)) {
    LittleFS.remove(kNewBinPath);
  }
  File f = LittleFS.open(kNewBinPath, "w");
  if (!f) {
    *errMsg = "Cannot open /ota/new.bin";
    return false;
  }
  f.close();

  _uploading = true;
  _uploadVerified = false;
  _uploadTotal = totalSize;
  _uploadOffset = 0;
  memcpy(_uploadExpectedSha256, expectedSha256, 32);
  memset(_uploadVersion, 0, sizeof(_uploadVersion));
  if (version) {
    strncpy(_uploadVersion, version, sizeof(_uploadVersion) - 1);
  }
  return true;
}

bool OtaManager::writeChunk(uint32_t offset, const uint8_t *data, uint16_t len,
                            uint32_t &nextOffset, const char **errMsg) {
  if (!_fsReady || !_uploading) {
    *errMsg = "No active upload";
    return false;
  }
  if (offset != _uploadOffset) {
    *errMsg = "Offset mismatch";
    return false;
  }
  if (len == 0 || offset + len > _uploadTotal) {
    *errMsg = "Chunk out of bounds";
    return false;
  }
  File f = LittleFS.open(kNewBinPath, "a");
  if (!f) {
    *errMsg = "Cannot append /ota/new.bin";
    return false;
  }
  size_t written = f.write(data, len);
  f.close();
  if (written != len) {
    *errMsg = "Flash write failed";
    return false;
  }
  _uploadOffset += len;
  nextOffset = _uploadOffset;
  return true;
}

bool OtaManager::finishUpload(uint8_t outSha256[32], const char **errMsg) {
  if (!_fsReady || !_uploading) {
    *errMsg = "No active upload";
    return false;
  }
  if (_uploadOffset != _uploadTotal) {
    *errMsg = "Incomplete upload";
    return false;
  }
  uint32_t sz = 0;
  if (!verifyFileOnFlash(kNewBinPath, outSha256, &sz) || sz != _uploadTotal) {
    LittleFS.remove(kNewBinPath);
    _uploading = false;
    *errMsg = "Invalid RP2040 image";
    return false;
  }
  if (memcmp(outSha256, _uploadExpectedSha256, 32) != 0) {
    LittleFS.remove(kNewBinPath);
    _uploading = false;
    *errMsg = "SHA-256 mismatch";
    return false;
  }
  _uploading = false;
  _uploadVerified = true;
  return true;
}

bool OtaManager::applyUpdate(const char **errMsg) {
  if (!_fsReady || !_uploadVerified) {
    *errMsg = "Upload not verified";
    return false;
  }
  if (!backupCurrentFirmware()) {
    *errMsg = "Backup failed";
    return false;
  }

  // Persist PENDING_CONFIRM state before scheduling PicoOTA copy.
  strncpy(_state.prevVersion, FIRMWARE_VERSION, sizeof(_state.prevVersion) - 1);
  if (_uploadVersion[0] != '\0') {
    strncpy(_state.activeVersion, _uploadVersion,
            sizeof(_state.activeVersion) - 1);
  }
  _state.state = static_cast<uint8_t>(OtaBootState::PENDING_CONFIRM);
  _state.bootAttempts = 0;
  memcpy(_state.expectedSha256, _uploadExpectedSha256, 32);
  if (!saveState()) {
    *errMsg = "Cannot save OTA state";
    return false;
  }

  picoOTA.begin();
  if (!picoOTA.addFile(kNewBinPath, 0, XIP_BASE, _uploadTotal) ||
      !picoOTA.commit()) {
    _state.state = static_cast<uint8_t>(OtaBootState::CONFIRMED);
    saveState();
    *errMsg = "PicoOTA commit failed";
    return false;
  }

  _pendingReboot = true;
  _actionAtMs = millis() + kDeferredActionDelayMs;
  return true;
}

bool OtaManager::confirmBoot(const char **errMsg) {
  if (!_fsReady) {
    *errMsg = "LittleFS not mounted";
    return false;
  }
  _watchdogArmed = false;
  _state.state = static_cast<uint8_t>(OtaBootState::CONFIRMED);
  _state.bootAttempts = 0;
  strncpy(_state.activeVersion, FIRMWARE_VERSION,
          sizeof(_state.activeVersion) - 1);
  if (!saveState()) {
    *errMsg = "Cannot save state";
    return false;
  }
  if (LittleFS.exists(kNewBinPath)) {
    LittleFS.remove(kNewBinPath);
  }
  return true;
}

bool OtaManager::triggerRollback(const char **errMsg) {
  if (!_fsReady || !LittleFS.exists(kBackupBinPath)) {
    *errMsg = "No backup firmware";
    return false;
  }
  uint8_t digest[32];
  uint32_t bkSize = 0;
  if (!verifyFileOnFlash(kBackupBinPath, digest, &bkSize)) {
    *errMsg = "Backup image corrupt";
    return false;
  }
  _state.state = static_cast<uint8_t>(OtaBootState::ROLLED_BACK);
  _state.bootAttempts = 0;
  saveState();

  picoOTA.begin();
  if (!picoOTA.addFile(kBackupBinPath, 0, XIP_BASE, bkSize) ||
      !picoOTA.commit()) {
    *errMsg = "PicoOTA rollback failed";
    return false;
  }
  _pendingReboot = true;
  _actionAtMs = millis() + kDeferredActionDelayMs;
  return true;
}

void OtaManager::triggerBootloader() {
  _pendingBootloader = true;
  _actionAtMs = millis() + kDeferredActionDelayMs;
}

#else
// Host-test implementation (no LittleFS / PicoOTA / watchdog)
bool OtaManager::loadState() {
  initDefaultState();
  return true;
}
bool OtaManager::saveState() { return true; }
bool OtaManager::backupCurrentFirmware() {
  _hasBackup = true;
  return true;
}
bool OtaManager::verifyFileOnFlash(const char *, uint8_t[32], uint32_t *) {
  return false;
}

void OtaManager::begin() {
  initDefaultState();
  _fsReady = true;
}
void OtaManager::update() {}
size_t OtaManager::getInfoJson(char *buf, size_t cap) const {
  int n = snprintf(
      buf, cap,
      "{\"version\":\"%s\",\"gitSha\":\"%s\",\"board\":\"%s\",\"state\":"
      "\"CONFIRMED\",\"bootAttempts\":0,\"hasBackup\":%s,\"fsReady\":true,"
      "\"fsFree\":4194304}",
      FIRMWARE_VERSION, FIRMWARE_GIT_SHA, FIRMWARE_BOARD,
      _hasBackup ? "true" : "false");
  return n > 0 ? (size_t)n : 0;
}
bool OtaManager::beginUpload(uint32_t totalSize,
                             const uint8_t expectedSha256[32],
                             const char *version, const char **errMsg) {
  if (totalSize < 512 || totalSize > kMaxFirmwareSize) {
    *errMsg = "Invalid firmware size";
    return false;
  }
  _uploading = true;
  _uploadVerified = false;
  _uploadTotal = totalSize;
  _uploadOffset = 0;
  memcpy(_uploadExpectedSha256, expectedSha256, 32);
  memset(_uploadVersion, 0, sizeof(_uploadVersion));
  if (version)
    strncpy(_uploadVersion, version, sizeof(_uploadVersion) - 1);
  return true;
}
bool OtaManager::writeChunk(uint32_t offset, const uint8_t *, uint16_t len,
                            uint32_t &nextOffset, const char **errMsg) {
  if (!_uploading) {
    *errMsg = "No active upload";
    return false;
  }
  if (offset != _uploadOffset || len == 0 || offset + len > _uploadTotal) {
    *errMsg = "Chunk out of bounds";
    return false;
  }
  _uploadOffset += len;
  nextOffset = _uploadOffset;
  return true;
}
bool OtaManager::finishUpload(uint8_t outSha256[32], const char **errMsg) {
  if (!_uploading || _uploadOffset != _uploadTotal) {
    *errMsg = "Incomplete upload";
    return false;
  }
  memcpy(outSha256, _uploadExpectedSha256, 32);
  _uploading = false;
  _uploadVerified = true;
  return true;
}
bool OtaManager::applyUpdate(const char **errMsg) {
  if (!_uploadVerified) {
    *errMsg = "Upload not verified";
    return false;
  }
  _pendingReboot = true;
  return true;
}
bool OtaManager::confirmBoot(const char **) {
  _state.state = static_cast<uint8_t>(OtaBootState::CONFIRMED);
  _state.bootAttempts = 0;
  return true;
}
bool OtaManager::triggerRollback(const char **errMsg) {
  if (!_hasBackup) {
    *errMsg = "No backup firmware";
    return false;
  }
  _pendingReboot = true;
  return true;
}
void OtaManager::triggerBootloader() { _pendingBootloader = true; }
#endif
