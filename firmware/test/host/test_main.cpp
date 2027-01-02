// Host-side unit tests for OPUP protocol core and drivers (no hardware).
#include "fakes.h"
#include "../../src/Board.h"
#include "../../src/flash_bus.h"
#include "../../src/i2c_driver.h"
#include "../../src/isp_driver.h"
#include "../../src/led_driver.h"
#include "../../src/ota_manager.h"
#include "../../src/qspi_driver.h"
#include "../../src/qspi_pio_unpack.h"
#include "../../src/spi_driver.h"
#include "../../src/swd_driver.h"
#include "../../src/util/sha256.h"
#include "../../src/protocol/OPUP.h"
#include "../../src/protocol/drivers/OPUP_I2C.h"
#include "../../src/protocol/drivers/OPUP_ISP.h"
#include "../../src/protocol/drivers/OPUP_OTA.h"
#include "../../src/protocol/drivers/OPUP_QSPI.h"
#include "../../src/protocol/drivers/OPUP_SPI.h"
#include "../../src/protocol/drivers/OPUP_SWD.h"
#include "../../src/protocol/drivers/OPUP_System.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

uint32_t g_millis = 0;
uint8_t g_pinMode[32] = {};
uint8_t g_pinVal[32] = {};
bool g_spiActive = false;
HostSPIClass SPI;
HostSerial Serial;
HostRP2040 rp2040;

static int g_pass = 0;
static int g_fail = 0;

#define CHECK(cond)                                                            \
  do {                                                                         \
    if (cond) {                                                                \
      g_pass++;                                                                \
    } else {                                                                   \
      g_fail++;                                                                \
      std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);     \
    }                                                                          \
  } while (0)

// Independent reference IEEE 802.3 CRC32
static uint32_t ref_crc32(const uint8_t *data, size_t len) {
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) {
      if (crc & 1u)
        crc = (crc >> 1) ^ 0xEDB88320u;
      else
        crc >>= 1;
    }
  }
  return crc ^ 0xFFFFFFFFu;
}

static std::vector<uint8_t> build_frame(uint8_t seq, uint8_t cmd,
                                        const std::vector<uint8_t> &payload,
                                        uint8_t flags = 0x00,
                                        uint32_t crc_xor = 0) {
  std::vector<uint8_t> f;
  f.push_back(OPUP_SOF);
  f.push_back(seq);
  f.push_back(cmd);
  f.push_back(flags);
  f.push_back((uint8_t)(payload.size() & 0xFF));
  f.push_back((uint8_t)((payload.size() >> 8) & 0xFF));
  f.insert(f.end(), payload.begin(), payload.end());
  uint32_t crc = ref_crc32(f.data(), f.size()) ^ crc_xor;
  f.push_back((uint8_t)(crc & 0xFF));
  f.push_back((uint8_t)((crc >> 8) & 0xFF));
  f.push_back((uint8_t)((crc >> 16) & 0xFF));
  f.push_back((uint8_t)((crc >> 24) & 0xFF));
  return f;
}

struct ParsedFrame {
  uint8_t seq = 0;
  uint8_t cmd = 0;
  uint8_t flags = 0;
  std::vector<uint8_t> payload;
  bool crc_ok = false;
};

static std::vector<ParsedFrame> parse_frames(const std::vector<uint8_t> &buf) {
  std::vector<ParsedFrame> out;
  size_t i = 0;
  while (i + 10 <= buf.size()) {
    if (buf[i] != OPUP_SOF) {
      i++;
      continue;
    }
    uint16_t len = (uint16_t)(buf[i + 4] | (buf[i + 5] << 8));
    if (i + 6 + len + 4 > buf.size())
      break;
    ParsedFrame pf;
    pf.seq = buf[i + 1];
    pf.cmd = buf[i + 2];
    pf.flags = buf[i + 3];
    pf.payload.assign(buf.begin() + i + 6, buf.begin() + i + 6 + len);
    uint32_t rx_crc = (uint32_t)buf[i + 6 + len] |
                      ((uint32_t)buf[i + 6 + len + 1] << 8) |
                      ((uint32_t)buf[i + 6 + len + 2] << 16) |
                      ((uint32_t)buf[i + 6 + len + 3] << 24);
    uint32_t calc = ref_crc32(buf.data() + i, 6 + len);
    pf.crc_ok = (rx_crc == calc);
    out.push_back(pf);
    i += 6 + len + 4;
  }
  return out;
}

struct TestEnv {
  FlashBus bus;
  I2CDriver i2c;
  SPIDriver spi{bus};
  QSPIDriver qspi{bus};
  ISPDriver isp;
  SWDDriver swd;
  OtaManager ota;
  OPUP opup;
  OPUP_System opup_sys;
  OPUP_I2C opup_i2c{i2c};
  OPUP_SPI opup_spi{spi};
  OPUP_QSPI opup_qspi{qspi};
  OPUP_ISP opup_isp{isp};
  OPUP_SWD opup_swd{swd};
  OPUP_OTA opup_ota{ota};

  TestEnv() {
    g_millis = 0;
    memset(g_pinMode, 0, sizeof(g_pinMode));
    memset(g_pinVal, 0, sizeof(g_pinVal));
    g_spiActive = false;
    Serial.rx.clear();
    Serial.tx.clear();
    g_log.clear();
    bus.begin();
    ota.begin();
    opup.registerDriver(0x00, 0x0F, &opup_sys);
    opup.registerDriver(0x10, 0x1F, &opup_i2c);
    opup.registerDriver(0x20, 0x24, &opup_spi);
    opup.registerDriver(0x25, 0x2F, &opup_qspi);
    opup.registerDriver(0x30, 0x3F, &opup_isp);
    opup.registerDriver(0x40, 0x4F, &opup_swd);
    opup.registerDriver(0x50, 0x5F, &opup_ota);
    opup.begin();
  }
};

static void test_crc32_vector() {
  const char *s = "123456789";
  uint32_t c = ref_crc32((const uint8_t *)s, 9);
  CHECK(c == 0xCBF43926u);

  // Verify firmware produces matching CRC32 on a known frame (SYS_PING)
  TestEnv env;
  Serial.push(build_frame(0x42, OpupCmd::SYS_PING, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
  }
}

static void test_ping() {
  TestEnv env;
  Serial.push(build_frame(0x07, OpupCmd::SYS_PING, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x07);
    CHECK(frames[0].cmd == OpupCmd::SYS_PING);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 2);
    CHECK(frames[0].payload[0] == 0xCA && frames[0].payload[1] == 0xFE);
  }
}

static void test_unknown_cmd() {
  TestEnv env;
  Serial.push(build_frame(0x11, 0x7E, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x11);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1);
    CHECK(frames[0].payload[0] == 0x01);
  }
}

static void test_byte_by_byte() {
  TestEnv env;
  auto frame = build_frame(0x21, OpupCmd::SYS_PING, {});
  for (uint8_t b : frame) {
    Serial.rx.push_back(b);
    g_millis += 10; // well within 100ms inter-byte timeout
    env.opup.update();
  }
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x21);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 2 && frames[0].payload[0] == 0xCA &&
          frames[0].payload[1] == 0xFE);
  }
}

static void test_garbage_before_sof() {
  TestEnv env;
  Serial.push({0x00, 0xFF, 0x12, 0x34, 0x55});
  Serial.push(build_frame(0x22, OpupCmd::SYS_PING, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x22);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
  }
}

static void test_bad_crc_then_good_frame() {
  TestEnv env;
  // Back-to-back: corrupted frame followed immediately by a valid PING.
  Serial.push(build_frame(0x30, OpupCmd::SYS_PING, {}, 0x00, 0xDEADBEEFu));
  Serial.push(build_frame(0x31, OpupCmd::SYS_PING, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 2);
  if (frames.size() == 2) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x30);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1 && frames[0].payload[0] == 0x02);

    CHECK(frames[1].crc_ok);
    CHECK(frames[1].seq == 0x31);
    CHECK(frames[1].flags == OPUP_FLAG_RESP);
    CHECK(frames[1].payload.size() == 2 && frames[1].payload[0] == 0xCA &&
          frames[1].payload[1] == 0xFE);
  }
}

static void test_rx_timeout_resync() {
  TestEnv env;
  // Truncated frame header claiming 10 bytes of payload.
  Serial.push({OPUP_SOF, 0x40, OpupCmd::SYS_PING, 0x00, 0x0A, 0x00, 0x01});
  env.opup.update();
  CHECK(Serial.tx.empty());

  // Advance clock past OPUP_RX_TIMEOUT_MS (100ms), then send a valid PING.
  g_millis += 150;
  Serial.push(build_frame(0x41, OpupCmd::SYS_PING, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x41);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
  }
}

static void test_payload_too_large() {
  TestEnv env;
  // Header with LEN = 5000 (> OPUP_MAX_PAYLOAD)
  Serial.push({OPUP_SOF, 0x50, OpupCmd::SPI_XFER, 0x00,
               (uint8_t)(5000 & 0xFF), (uint8_t)((5000 >> 8) & 0xFF)});
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x50);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1 && frames[0].payload[0] == 0x06);
  }

  // Next valid frame still works cleanly.
  Serial.tx.clear();
  Serial.push(build_frame(0x51, OpupCmd::SYS_PING, {}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x51);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
  }
}

static void test_qspi_bounds() {
  TestEnv env;

  // Short payload for QSPI_READ (len=7 with addrLen=3 needs 8 bytes)
  Serial.push(build_frame(0x60, OpupCmd::QSPI_READ, {0x03, 3, 0, 0, 0, 0, 4}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1 &&
          frames[0].payload[0] == OPUP_ERR_CMD_FAILED);
  }
  CHECK(g_log.calls.empty());

  // Invalid addrLen=7 for QSPI_READ
  Serial.tx.clear();
  g_log.clear();
  Serial.push(
      build_frame(0x61, OpupCmd::QSPI_READ, {0x03, 7, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
  }
  CHECK(g_log.calls.empty());

  // QSPI_WRITE with len < 2 + addrLen (would underflow uint16_t)
  Serial.tx.clear();
  g_log.clear();
  Serial.push(build_frame(0x62, OpupCmd::QSPI_WRITE, {0x02, 4, 0, 0}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
  }
  CHECK(g_log.calls.empty());

  // QSPI_READ requesting > OPUP_MAX_PAYLOAD
  Serial.tx.clear();
  g_log.clear();
  Serial.push(
      build_frame(0x63, OpupCmd::QSPI_READ, {0x03, 3, 0, 0, 0, 0, 0x01, 0x10}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
  }
  CHECK(g_log.calls.empty());
}

static void test_send_error_long_msg() {
  TestEnv env;
  std::string longMsg(120, 'E');
  env.opup.sendError(0x70, 0x05, longMsg.c_str());
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x70);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() == 63); // 1 error byte + max 62 msg bytes
    CHECK(frames[0].payload[0] == 0x05);
  }
}

static void test_qspi_4byte_addr() {
  TestEnv env;

  // FAST_READ len=4 -> 3-byte addr, opcode 0x0B (11), dummy 8
  Serial.push(build_frame(0x80, OpupCmd::QSPI_FAST_READ, {0x00, 0x10, 0x00, 1}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 256);
  }
  CHECK(g_log.has("cmd:11"));
  CHECK(g_log.has("addr:4096:3"));
  CHECK(g_log.has("dummy:8"));
  CHECK(g_log.has("hw_read:256"));
  CHECK(g_pinMode[Board::PIN_QSPI_IO2] == OUTPUT &&
        g_pinVal[Board::PIN_QSPI_IO2] == HIGH);
  CHECK(g_pinMode[Board::PIN_QSPI_IO3] == OUTPUT &&
        g_pinVal[Board::PIN_QSPI_IO3] == HIGH);

  // FAST_READ len=5 -> 4-byte addr, opcode 0x0C (12), dummy 8
  Serial.tx.clear();
  g_log.clear();
  Serial.push(
      build_frame(0x81, OpupCmd::QSPI_FAST_READ, {0x34, 0x12, 0x00, 0x01, 1}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 256);
  }
  CHECK(g_log.has("cmd:12"));
  CHECK(g_log.has("addr:16781876:4"));
  CHECK(g_log.has("dummy:8"));
  CHECK(g_log.has("hw_read:256"));

  // FAST_READ 4-byte in QPI mode -> rejected
  Serial.tx.clear();
  g_log.clear();
  env.qspi.setMode(QSPIMode::QPI);
  Serial.push(
      build_frame(0x82, OpupCmd::QSPI_FAST_READ, {0x00, 0x00, 0x00, 0x01, 1}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
  }
  CHECK(g_log.calls.empty());
  env.qspi.setMode(QSPIMode::STANDARD);

  // QSPI_READ with addrLen=4 -> sends 4-byte address and cmd 0x13 (19)
  Serial.tx.clear();
  g_log.clear();
  Serial.push(build_frame(0x83, OpupCmd::QSPI_READ,
                          {0x13, 4, 0x00, 0x00, 0x00, 0x02, 0, 16, 0}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 16);
  }
  CHECK(g_log.has("cmd:19"));
  CHECK(g_log.has("addr:33554432:4"));
  CHECK(g_log.has("dummy:0"));
}

static void test_sys_get_status() {
  TestEnv env;
  g_millis = 123456;
  rp2040.freeHeap = 198765;
  Serial.push(build_frame(0x90, OpupCmd::SYS_GET_STATUS, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].seq == 0x90);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 9);
    if (frames[0].payload.size() == 9) {
      CHECK(frames[0].payload[0] == 0);
      uint32_t uptime = 0, freeRam = 0;
      memcpy(&uptime, &frames[0].payload[1], 4);
      memcpy(&freeRam, &frames[0].payload[5], 4);
      CHECK(uptime == 123456u);
      CHECK(freeRam == 198765u);
    }
  }
}

static void test_swd_not_implemented() {
  TestEnv env;
  for (uint8_t cmd :
       {OpupCmd::SWD_INIT, OpupCmd::SWD_READ, OpupCmd::SWD_WRITE}) {
    Serial.tx.clear();
    Serial.push(build_frame(0xA0, cmd, {}));
    env.opup.update();
    auto frames = parse_frames(Serial.tx);
    CHECK(frames.size() == 1);
    if (frames.size() == 1) {
      CHECK(frames[0].crc_ok);
      CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
      CHECK(frames[0].payload.size() > 1);
      CHECK(frames[0].payload[0] == OPUP_ERR_NOT_IMPL);
      std::string msg(frames[0].payload.begin() + 1, frames[0].payload.end());
      CHECK(msg == "Not implemented");
    }
  }
}

static void test_flash_bus_wp_hold() {
  TestEnv env;

  auto check_wp_hold_high = [&]() {
    CHECK(g_pinMode[Board::PIN_QSPI_IO2] == OUTPUT);
    CHECK(g_pinVal[Board::PIN_QSPI_IO2] == HIGH);
    CHECK(g_pinMode[Board::PIN_QSPI_IO3] == OUTPUT);
    CHECK(g_pinVal[Board::PIN_QSPI_IO3] == HIGH);
  };

  // Initial safe state
  check_wp_hold_high();
  CHECK(!g_spiActive);

  // SPI0_HW mode
  env.bus.acquire(BusMode::SPI0_HW);
  CHECK(g_spiActive);
  check_wp_hold_high();

  // Transition SPI0_HW -> GPIO_1BIT (must disable SPI0 and keep WP/HOLD HIGH)
  env.bus.acquire(BusMode::GPIO_1BIT);
  CHECK(!g_spiActive);
  check_wp_hold_high();
  CHECK(g_pinMode[Board::PIN_QSPI_IO1] == INPUT_PULLUP);

  // Dummy cycles in STANDARD (1-bit) keep WP/HOLD HIGH
  env.qspi.setMode(QSPIMode::STANDARD);
  env.qspi.sendDummyCycles(8);
  check_wp_hold_high();

  // Dummy cycles in DUAL_OUT / DUAL_IO keep WP/HOLD HIGH
  env.qspi.setMode(QSPIMode::DUAL_OUT);
  env.qspi.sendDummyCycles(8);
  check_wp_hold_high();
  env.qspi.setMode(QSPIMode::DUAL_IO);
  env.qspi.sendDummyCycles(4);
  check_wp_hold_high();

  // Switch GPIO_4BIT (dummy cycles tri-state all 4 IOs) -> back to GPIO_1BIT
  env.qspi.setMode(QSPIMode::QUAD_OUT);
  env.qspi.sendDummyCycles(8);
  CHECK(g_pinMode[Board::PIN_QSPI_IO2] == INPUT);
  CHECK(g_pinMode[Board::PIN_QSPI_IO3] == INPUT);
  env.qspi.setMode(QSPIMode::STANDARD);
  check_wp_hold_high();

  // Switch back to SPI0_HW
  env.bus.acquire(BusMode::SPI0_HW);
  CHECK(g_spiActive);
  check_wp_hold_high();
}

static void test_qspi_stream_read() {
  TestEnv env;

  // 10000 bytes -> 3 frames: 4096, 4096, 1808
  Serial.push(build_frame(
      0xB0, OpupCmd::QSPI_STREAM_READ,
      {0x03, 3, 0x00, 0x10, 0x00, 0, 0x10, 0x27, 0x00, 0x00}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 3);
  if (frames.size() == 3) {
    CHECK(frames[0].crc_ok && frames[0].seq == 0xB0 &&
          frames[0].cmd == OpupCmd::QSPI_STREAM_READ &&
          frames[0].flags == OPUP_FLAG_RESP && frames[0].payload.size() == 4096);
    CHECK(frames[1].crc_ok && frames[1].seq == 0xB0 &&
          frames[1].payload.size() == 4096);
    CHECK(frames[2].crc_ok && frames[2].seq == 0xB0 &&
          frames[2].payload.size() == 1808);
  }
  CHECK(g_log.has("stream:10000"));
  CHECK(g_pinMode[Board::PIN_QSPI_IO2] == OUTPUT &&
        g_pinVal[Board::PIN_QSPI_IO2] == HIGH);
  CHECK(g_pinMode[Board::PIN_QSPI_IO3] == OUTPUT &&
        g_pinVal[Board::PIN_QSPI_IO3] == HIGH);

  // Invalid totalLen == 0 -> error 0x07
  Serial.tx.clear();
  g_log.clear();
  Serial.push(build_frame(
      0xB1, OpupCmd::QSPI_STREAM_READ,
      {0x03, 3, 0, 0, 0, 0, 0, 0, 0, 0}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1 &&
          frames[0].payload[0] == OPUP_ERR_CMD_FAILED);
  }
  CHECK(g_log.calls.empty());
}

static void test_qspi_bulk_write() {
  TestEnv env;

  // 2 pages (512 B): page 0 has data, page 1 is all 0xFF -> flags=0x01 skips page 1
  std::vector<uint8_t> payload = {0x02, 3, 0x00, 0x10, 0x00, 0x00, 0x01, 0x01};
  for (int i = 0; i < 256; i++)
    payload.push_back((uint8_t)i);
  for (int i = 0; i < 256; i++)
    payload.push_back(0xFF);

  Serial.push(build_frame(0xC0, OpupCmd::QSPI_BULK_WRITE, payload));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].cmd == OpupCmd::QSPI_BULK_WRITE);
    CHECK(frames[0].flags == OPUP_FLAG_RESP);
    CHECK(frames[0].payload.size() == 4);
    uint16_t dlen = frames[0].payload[0] | (frames[0].payload[1] << 8);
    uint16_t pages = frames[0].payload[2] | (frames[0].payload[3] << 8);
    CHECK(dlen == 512);
    CHECK(pages == 1);
  }
  CHECK(g_log.has("bulk_write:512:1"));

  // Invalid pageSize=0 -> error 0x07
  Serial.tx.clear();
  g_log.clear();
  Serial.push(build_frame(0xC1, OpupCmd::QSPI_BULK_WRITE,
                          {0x02, 3, 0, 0, 0, 0x00, 0x00, 0x01, 0xAA}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok);
    CHECK(frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
    CHECK(frames[0].payload.size() >= 1 &&
          frames[0].payload[0] == OPUP_ERR_CMD_FAILED);
  }
  CHECK(g_log.calls.empty());
}

static void test_sha256_and_ota() {
  // NIST SHA-256 vectors: "" and "abc"
  uint8_t dig[32];
  char hex[65];
  Sha256 s;
  s.final(dig);
  Sha256::toHex(dig, hex);
  CHECK(std::strcmp(hex, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855") == 0);

  s.init();
  s.update(reinterpret_cast<const uint8_t *>("abc"), 3);
  s.final(dig);
  Sha256::toHex(dig, hex);
  CHECK(std::strcmp(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") == 0);

  // RP2040 vector table validation
  std::vector<uint8_t> img(512, 0);
  // Initial SP = 0x20041000, Reset = 0x100001F5 (Thumb bit set)
  img[0x100] = 0x00; img[0x101] = 0x10; img[0x102] = 0x04; img[0x103] = 0x20;
  img[0x104] = 0xF5; img[0x105] = 0x01; img[0x106] = 0x00; img[0x107] = 0x10;
  CHECK(OtaManager::validateRp2040VectorTable(img.data(), img.size()));
  img[0x103] = 0x00; // invalid SP
  CHECK(!OtaManager::validateRp2040VectorTable(img.data(), img.size()));
  img[0x103] = 0x20;
  img[0x104] = 0xF4; // missing Thumb bit
  CHECK(!OtaManager::validateRp2040VectorTable(img.data(), img.size()));

  // OPUP OTA flow: INFO -> BEGIN -> CHUNK -> FINISH -> APPLY -> CONFIRM
  TestEnv env;
  Serial.push(build_frame(0xD0, OpupCmd::OTA_INFO, {}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].crc_ok && frames[0].cmd == OpupCmd::OTA_INFO);

  // OTA_BEGIN with short payload -> 0x06 INVALID_LEN
  Serial.tx.clear();
  Serial.push(build_frame(0xD1, OpupCmd::OTA_BEGIN, {1, 2, 3}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR) &&
        frames[0].payload[0] == OPUP_ERR_INVALID_LEN);

  // Valid OTA_BEGIN (totalSize=512, sha=dig, ver="2.1.1")
  std::vector<uint8_t> beginPayload = {0x00, 0x02, 0x00, 0x00};
  beginPayload.insert(beginPayload.end(), dig, dig + 32);
  beginPayload.push_back(5);
  const char *ver = "2.1.1";
  beginPayload.insert(beginPayload.end(), ver, ver + 5);
  Serial.tx.clear();
  Serial.push(build_frame(0xD2, OpupCmd::OTA_BEGIN, beginPayload));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == OPUP_FLAG_RESP);

  // OTA_CHUNK (offset=0, 512 bytes)
  std::vector<uint8_t> chunkPayload = {0, 0, 0, 0};
  chunkPayload.insert(chunkPayload.end(), img.begin(), img.end());
  Serial.tx.clear();
  Serial.push(build_frame(0xD3, OpupCmd::OTA_CHUNK, chunkPayload));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == OPUP_FLAG_RESP && frames[0].payload.size() == 4);

  // OTA_FINISH
  Serial.tx.clear();
  Serial.push(build_frame(0xD4, OpupCmd::OTA_FINISH, {}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == OPUP_FLAG_RESP && frames[0].payload.size() == 32);

  // OTA_APPLY
  Serial.tx.clear();
  Serial.push(build_frame(0xD5, OpupCmd::OTA_APPLY, {}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == OPUP_FLAG_RESP);

  // OTA_CONFIRM
  Serial.tx.clear();
  Serial.push(build_frame(0xD6, OpupCmd::OTA_CONFIRM, {}));
  env.opup.update();
  frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 && frames[0].flags == OPUP_FLAG_RESP);
}

static void test_qspi_pio_unpack() {
  uint8_t dualLut[256];
  uint8_t quadLut[256];
  qspiPioBuildDualLut(dualLut);
  qspiPioBuildQuadLut(quadLut);

  // Verify every pair of bytes 0x00..0xFF packs and unpacks cleanly even with
  // injected noise on unrelated pins GP17 (bit1), GP18 (bit2), GP20 (bit4),
  // and GP23 (bit7).
  for (uint32_t b = 0; b < 256; b++) {
    uint8_t b0 = (uint8_t)b;
    uint8_t b1 = (uint8_t)(255 - b);

    // Dual: IO0=GP19(bit3), IO1=GP16(bit0); inject noise on GP17,18,20,21,22,23
    auto packDualNibble = [](uint8_t nib, uint8_t noise) -> uint8_t {
      uint8_t hi = (uint8_t)((((nib >> 3) & 1u) << 0) | (((nib >> 2) & 1u) << 3));
      uint8_t lo = (uint8_t)((((nib >> 1) & 1u) << 0) | (((nib >> 0) & 1u) << 3));
      uint8_t n4_hi = (uint8_t)(hi | ((noise & 0x06u)));
      uint8_t n4_lo = (uint8_t)(lo | (((noise >> 3) & 0x06u)));
      return (uint8_t)((n4_hi << 4) | n4_lo);
    };
    uint32_t dualWord =
        ((uint32_t)packDualNibble((uint8_t)(b0 >> 4), 0xA5u) << 24) |
        ((uint32_t)packDualNibble((uint8_t)(b0 & 0x0Fu), 0x5Au) << 16) |
        ((uint32_t)packDualNibble((uint8_t)(b1 >> 4), 0x3Cu) << 8) |
        ((uint32_t)packDualNibble((uint8_t)(b1 & 0x0Fu), 0xC3u));
    uint8_t dualOut[2] = {0, 0};
    qspiPioUnpackWords(&dualWord, 1, dualLut, dualOut);
    CHECK(dualOut[0] == b0);
    CHECK(dualOut[1] == b1);

    // Quad: IO3=GP22(bit6), IO2=GP21(bit5), IO1=GP16(bit0), IO0=GP19(bit3)
    // Inject noise on GP17(bit1), GP18(bit2), GP20(bit4), GP23(bit7)
    auto packQuadNibble = [](uint8_t nib, uint8_t noise) -> uint8_t {
      uint8_t v = (uint8_t)((((nib >> 3) & 1u) << 6) |
                            (((nib >> 2) & 1u) << 5) |
                            (((nib >> 1) & 1u) << 0) |
                            (((nib >> 0) & 1u) << 3));
      return (uint8_t)(v | (noise & 0x96u));
    };
    uint32_t quadWord =
        ((uint32_t)packQuadNibble((uint8_t)(b0 >> 4), 0x96u) << 24) |
        ((uint32_t)packQuadNibble((uint8_t)(b0 & 0x0Fu), 0x12u) << 16) |
        ((uint32_t)packQuadNibble((uint8_t)(b1 >> 4), 0x84u) << 8) |
        ((uint32_t)packQuadNibble((uint8_t)(b1 & 0x0Fu), 0xFFu));
    uint8_t quadOut[2] = {0, 0};
    qspiPioUnpackWords(&quadWord, 1, quadLut, quadOut);
    CHECK(quadOut[0] == b0);
    CHECK(quadOut[1] == b1);
  }
}

static void test_qspi_stream_read_pio() {
  struct Case {
    QSPIMode mode;
    uint8_t cmd;
    uint8_t dummy;
    bool expectWpHoldHigh;
  };
  const Case cases[] = {
      {QSPIMode::DUAL_OUT, 0x3B, 8, true},
      {QSPIMode::DUAL_IO, 0xBB, 4, true},
      {QSPIMode::QUAD_OUT, 0x6B, 8, false},
      {QSPIMode::QUAD_IO, 0xEB, 6, false},
  };

  for (const auto &c : cases) {
    TestEnv env;
    env.qspi.setMode(c.mode);
    g_log.clear();
    Serial.tx.clear();
    Serial.push(build_frame(
        0xB5, OpupCmd::QSPI_STREAM_READ,
        {c.cmd, 3, 0x00, 0x00, 0x00, c.dummy, 0x00, 0x10, 0x00, 0x00}));
    env.opup.update();
    auto frames = parse_frames(Serial.tx);
    CHECK(frames.size() == 1);
    if (frames.size() == 1) {
      CHECK(frames[0].crc_ok && frames[0].flags == OPUP_FLAG_RESP &&
            frames[0].payload.size() == 4096);
    }
    CHECK(g_log.has("pio_stream:4096"));
    CHECK(g_log.has("cmd:" + std::to_string(c.cmd)));
    CHECK(g_log.has("mode_dummy:" + std::to_string(c.dummy)));
    if (c.expectWpHoldHigh) {
      CHECK(g_pinMode[Board::PIN_QSPI_IO2] == OUTPUT &&
            g_pinVal[Board::PIN_QSPI_IO2] == HIGH);
      CHECK(g_pinMode[Board::PIN_QSPI_IO3] == OUTPUT &&
            g_pinVal[Board::PIN_QSPI_IO3] == HIGH);
    }
  }

  // QPI mode must reject QSPI_STREAM_READ
  TestEnv env;
  env.qspi.setMode(QSPIMode::QPI);
  g_log.clear();
  Serial.tx.clear();
  Serial.push(build_frame(
      0xB6, OpupCmd::QSPI_STREAM_READ,
      {0xEB, 3, 0x00, 0x00, 0x00, 6, 0x00, 0x01, 0x00, 0x00}));
  env.opup.update();
  auto frames = parse_frames(Serial.tx);
  CHECK(frames.size() == 1 &&
        frames[0].flags == (OPUP_FLAG_RESP | OPUP_FLAG_ERROR));
  CHECK(g_log.calls.empty());
}

static std::vector<uint8_t> g_tRx;
static size_t g_tRxPos = 0;
static std::vector<uint8_t> g_tTx;
static size_t g_tWriteCalls = 0;
static int t_available() { return (int)(g_tRx.size() - g_tRxPos); }
static int t_read() { return g_tRxPos < g_tRx.size() ? g_tRx[g_tRxPos++] : -1; }
static size_t t_write(const uint8_t *buf, size_t len) {
  g_tWriteCalls++;
  g_tTx.insert(g_tTx.end(), buf, buf + len);
  return len;
}

static void test_custom_transport() {
  TestEnv env;
  g_tRx = build_frame(0x77, OpupCmd::SYS_PING, {});
  g_tRxPos = 0;
  g_tTx.clear();
  g_tWriteCalls = 0;
  Serial.tx.clear();

  static const OPUPTransport tr = {t_available, t_read, t_write};
  env.opup.setTransport(&tr);
  env.opup.update();

  CHECK(Serial.tx.empty());
  CHECK(g_tWriteCalls == 1);
  auto frames = parse_frames(g_tTx);
  CHECK(frames.size() == 1);
  if (frames.size() == 1) {
    CHECK(frames[0].crc_ok && frames[0].seq == 0x77 &&
          frames[0].cmd == OpupCmd::SYS_PING &&
          frames[0].flags == OPUP_FLAG_RESP);
  }
}

int main() {
  test_crc32_vector();
  test_ping();
  test_custom_transport();
  test_unknown_cmd();
  test_byte_by_byte();
  test_garbage_before_sof();
  test_bad_crc_then_good_frame();
  test_rx_timeout_resync();
  test_payload_too_large();
  test_qspi_bounds();
  test_send_error_long_msg();
  test_qspi_4byte_addr();
  test_sys_get_status();
  test_swd_not_implemented();
  test_flash_bus_wp_hold();
  test_qspi_stream_read();
  test_qspi_pio_unpack();
  test_qspi_stream_read_pio();
  test_qspi_bulk_write();
  test_sha256_and_ota();
  std::printf("OPUP host tests: %d passed, %d failed\n", g_pass, g_fail);
  return g_fail ? 1 : 0;
}
