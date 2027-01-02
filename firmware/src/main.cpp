#include "Board.h"
#include "Logger.h"

#include "flash_bus.h"
#include "i2c_driver.h"
#include "isp_driver.h"
#include "led_driver.h"
#include "ota_manager.h"
#include "parallel_bridge.h"
#include "qspi_driver.h"
#include "spi_driver.h"
#include "swd_driver.h"

#include "protocol/OPUP.h"
#include "protocol/drivers/OPUP_I2C.h"
#include "protocol/drivers/OPUP_ISP.h"
#include "protocol/drivers/OPUP_OTA.h"
#include "protocol/drivers/OPUP_QSPI.h"
#include "protocol/drivers/OPUP_SPI.h"
#include "protocol/drivers/OPUP_SWD.h"
#include "protocol/drivers/OPUP_System.h"

// Define Trace Tag
#define TAG "MAIN"

// Shared flash bus pin owner (GP16..GP22)
FlashBus flashBus;

// Global Hardware Drivers
I2CDriver i2c;
SPIDriver spi(flashBus);
QSPIDriver qspi(flashBus);
ISPDriver isp;
SWDDriver swd;
LEDDriver led;
OtaManager ota;

#ifdef UNIPROG_PARALLEL_BRIDGE
ParallelBridge parallelBridge;
static int bridgeAvailable() { return parallelBridge.available(); }
static int bridgeRead() { return parallelBridge.read(); }
static size_t bridgeWrite(const uint8_t *buf, size_t len) {
  return parallelBridge.write(buf, len);
}
static const OPUPTransport kBridgeTransport = {bridgeAvailable, bridgeRead,
                                               bridgeWrite};
#endif

// Protocol Handler
OPUP opup;

// Protocol Drivers
OPUP_System opup_sys;
OPUP_I2C opup_i2c(i2c);
OPUP_SPI opup_spi(spi);
OPUP_QSPI opup_qspi(qspi);
OPUP_ISP opup_isp(isp);
OPUP_SWD opup_swd(swd);
OPUP_OTA opup_ota(ota);

static void opupActivityHook(bool on) { led.setActivity(on); }
static void opupStatusHook(uint8_t result) {
  led.setStatus(result == OPUP_RESULT_SUCCESS ? STATUS_SUCCESS : STATUS_ERROR);
}

void setup() {
  // Initialize Logging (Serial)
  LOG_BEGIN(Board::SERIAL_BAUD);
  LOG_WAIT();

  LOG_INFO(TAG, "UniProg-X Booting...");

  // Initialize Board Hardware (Pins, Safe Defaults)
  Board::init();

  // Initialize Status LED subsystem first for visual feedback
  led.begin();
  ota.begin();
  LOG_INFO(TAG, "LED & OTA Subsystems Initialized");

  // Initialize Communication Drivers
  flashBus.begin();
  i2c.begin();
  spi.begin();
  qspi.begin();
  isp.begin();
  // SWD initialized on demand

  LOG_INFO(TAG, "Hardware Drivers Initialized");

  // Register Protocol Drivers
  // System: 0x00 - 0x0F
  opup.registerDriver(0x00, 0x0F, &opup_sys);

  // I2C: 0x10 - 0x1F
  opup.registerDriver(0x10, 0x1F, &opup_i2c);

  // SPI: 0x20 - 0x24 (Standard)
  opup.registerDriver(0x20, 0x24, &opup_spi);

  // QSPI: 0x25 - 0x2F (Extended)
  opup.registerDriver(0x25, 0x2F, &opup_qspi);

  // AVR ISP: 0x30 - 0x3F
  opup.registerDriver(0x30, 0x3F, &opup_isp);

  // STM32 SWD: 0x40 - 0x4F
  opup.registerDriver(0x40, 0x4F, &opup_swd);

  // Bootloader & OTA: 0x50 - 0x5F
  opup.registerDriver(0x50, 0x5F, &opup_ota);

  // LED feedback hooks
  opup.setHooks(opupActivityHook, opupStatusHook);

#ifdef UNIPROG_PARALLEL_BRIDGE
  parallelBridge.begin();
  opup.setTransport(&kBridgeTransport);
#endif

  // Start Protocol Handler
  opup.begin();
  LOG_INFO(TAG, "OPUP Protocol Started. Waiting for commands...");
}

void loop() {
  opup.update();
  led.update();
  ota.update();
}
