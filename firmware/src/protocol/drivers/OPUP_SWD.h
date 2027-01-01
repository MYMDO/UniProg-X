#pragma once
#include "../../swd_driver.h"
#include "../OPUP.h"
#include "../OPUPDriver.h"

class OPUP_SWD : public OPUPDriver {
private:
  SWDDriver &swd;

public:
  OPUP_SWD(SWDDriver &driver) : swd(driver) {}

  void begin() override {
    // SWD initialized in main
  }

  bool handleCommand(uint8_t cmd, uint8_t *payload, uint16_t len,
                     uint8_t *respData, uint16_t &respLen) override {
    (void)payload;
    (void)len;
    (void)respData;
    respLen = 0;
    switch (cmd) {
    case OpupCmd::SWD_INIT:
    case OpupCmd::SWD_READ:
    case OpupCmd::SWD_WRITE:
      setError(OPUP_ERR_NOT_IMPL, "Not implemented");
      return false;
    default:
      return false;
    }
  }
};
