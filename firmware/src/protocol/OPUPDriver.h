#pragma once
#include <stddef.h>
#include <stdint.h>

/**
 * @brief Abstract Base Class for all OPUP Protocol Drivers.
 *
 * Each subsystem (I2C, SPI, ISP, etc.) must implement this interface.
 * The OPUP Core will route commands to the appropriate driver based on the
 * Command ID.
 */
class OPUPDriver {
public:
  virtual ~OPUPDriver() {}

  /**
   * @brief Initialize the driver (hardware setup, etc.)
   */
  virtual void begin() = 0;

  /**
   * @brief Handle an incoming OPUP command.
   *
   * @param cmd The specific command ID (e.g., I2C_SCAN).
   * @param payload Pointer to the command payload data.
   * @param len Length of the payload.
   * @param respData Pointer to buffer where response data should be written.
   * @param respLen Reference to variable where response length should be
   * written.
   * @return true if command was handled successfully (ACK), false if error
   * (NAK).
   */
  virtual bool handleCommand(uint8_t cmd, uint8_t *payload, uint16_t len,
                             uint8_t *respData, uint16_t &respLen) = 0;

  using StreamSender = void (*)(uint8_t cmd, uint8_t seq, const uint8_t *data,
                                uint16_t len, void *ctx);

  void setStreamContext(StreamSender sender, void *ctx, uint8_t seq) {
    _streamSender = sender;
    _streamCtx = ctx;
    _currentSeq = seq;
    _responseSent = false;
  }

  bool responseSent() const { return _responseSent; }

  void resetError() {
    _lastErrorCode = 0x07; // OPUP_ERR_CMD_FAILED
    _lastErrorMsg = nullptr;
    _responseSent = false;
  }

  void setError(uint8_t code, const char *msg = nullptr) {
    _lastErrorCode = code;
    _lastErrorMsg = msg;
  }

  uint8_t getLastErrorCode() const { return _lastErrorCode; }
  const char *getLastErrorMsg() const { return _lastErrorMsg; }

protected:
  void sendStreamChunk(uint8_t cmd, const uint8_t *data, uint16_t len) {
    if (_streamSender) {
      _streamSender(cmd, _currentSeq, data, len, _streamCtx);
      _responseSent = true;
    }
  }

  uint8_t _lastErrorCode = 0x07;
  const char *_lastErrorMsg = nullptr;
  StreamSender _streamSender = nullptr;
  void *_streamCtx = nullptr;
  uint8_t _currentSeq = 0;
  bool _responseSent = false;
};
