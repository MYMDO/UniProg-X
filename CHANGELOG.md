# UniProg-X Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]
### Added
- **Board Target:** Switched PlatformIO environment to `yd_rp2040` (`vccgnd_yd_rp2040`, 16 MB flash), pinned `platform-raspberrypi` commit, eliminated `USB_MANUFACTURER`/`USB_PRODUCT` redefinition warnings.
- **Single Bus Owner (`FlashBus`):** Centralized GP16..GP22 pin ownership across `SPIDriver` and `QSPIDriver` (`SPI0_HW`, `GPIO_1BIT`, `GPIO_2BIT`, `GPIO_4BIT`) with `/WP` and `/HOLD` held HIGH in 1-bit/2-bit modes.
- **4-Byte Addressing (>16 MB SPI NOR):** Added 4-byte address support in firmware `QSPI_FAST_READ`, CLI (`cli/flash_addr.py` with JEDEC/SFDP JESD216 detection, `flash-info`, `flash-dump`), and web client (`web-client/src/lib/flash/addressing.ts`).
- **Tests & CI:** Added OPUP host tests (165 checks), CLI unit tests (13 tests), web `vitest` tests (3 tests), and `.github/workflows/ci.yml` for `dev` and PRs.

### Changed
- **SPI Read Speedup (5.24×):** Hardware `SPI0` block reads (24 MHz) for 1-bit `QSPI_READ`/`QSPI_FAST_READ`, `zlib.crc32` and quiet logging in CLI `flash-dump`. Full 16 MiB W25Q128 dump improved from `198.37 s (82.6 KiB/s)` to `37.85 s (432.9 KiB/s)` with matching `sha256`.
- **Protocol Alignment:** `SYS_GET_STATUS` now returns 9 bytes (including `rp2040.getFreeHeap()`), distinct driver error codes (`0x07 CMD_FAILED`, `0x08 NOT_IMPLEMENTED`), `SWD_*` stubs explicitly return `0x08`, `protocol.md` updated (SPI IDs, CRC32 §13 example, `0x04/0x05/0x50`, `ISP_ENTER`, `SYS_GET_CAPS`, 4000 ms timeout).
- **CLI Default Timeout:** Aligned default timeout to `4.0 s`.

### Fixed
- **OPUP Core Stability:** Moved 4 KB response buffer off stack, replaced per-packet `new`/`delete` CRC buffer with streaming CRC32, added 100 ms RX inter-byte timeout, in-place `SOF` resync on bad CRC, `sendError` length clamping (`strnlen(..., 62)`), and driver payload bounds checks.
- **SPI/QSPI Pin Mux & `/HOLD`:** Fixed bus lockup when switching between `SPIDriver` and `QSPIDriver` and prevented `sendDummyCycles()` from floating `/WP` and `/HOLD` in 1-bit/2-bit modes.
- **Repository Hygiene:** Added root `.gitignore` and untracked `node_modules/`, `dist/`, and build logs.

## [v0.9.5] - 2025-12-05
### Added
- **Professional LED Status System (GP23 WS2812):**
  - Implemented hardware-level brightness clamping (1% min - 25% max) for eye comfort.
  - Designed smooth "breathing" animations for `SUCCESS` (Green) and `ERROR` (Red) states.
  - Added visible `STARTUP` state (Cyan breathing) and `BUSY` indication (Yellow).
  - Eliminated strobing artifacts during high-speed packet transfers.
  - Added automatic LED output clearing on driver initialization to prevent startup glitches.
- **Autonomous Build System:**
  - Created `firmware/build.sh` to automate PlatformIO compilation with robust environment detection.
  - Added GitHub Actions/Agent workflow compatibility.

### Fixed
- **QSPI Driver Stability:**
  - Resolved `Write Enable Latch (WEL)` failure during page programming by auditing pin direction management (`pinMode`).
  - Verified reliability of all 6 QSPI modes (1-1-1, 1-1-2, 1-2-2, 1-1-4, 1-4-4).
- **Codebase Hygiene:**
  - Centralized pin definitions and removed legacy heartbeat logic from `main.cpp`.
  - Cleaned up `led_driver.cpp` logic for reliable state transitions.

### Added (Earlier)
  - CRC32 checksums for data integrity
  - Sequence number tracking for request/response matching
  - Modular driver architecture
  - Support for I2C, SPI, ISP, SWD protocols
- **QSPI/QPI Support (2025-12-04)**: Full Quad SPI implementation with all 6 modes
  - GPIO21 = IO2 (/WP), GPIO22 = IO3 (/HOLD)
  - Modes: Standard (1-1-1), Dual Out (1-1-2), Dual I/O (1-2-2), Quad Out (1-1-4), Quad I/O (1-4-4), QPI (4-4-4)
  - OPUP commands: 0x25-0x29 (QSPI_SET_MODE, READ, WRITE, FAST_READ, CMD)
  - Fixed write/read interference bug (IO0 direction issue)
- **CLI Tool (2025-12-04)**: Python command-line interface (`cli/uniprog.py`)
  - Commands: ping, status, gpio-test, i2c-scan, spi-scan, spi-raw
  - QSPI commands: qspi-mode, qspi-read, qspi-fast-read, qspi-cmd, qspi-test
  - Flash commands: flash-read, flash-write, flash-benchmark
  - Status commands: qspi-status, qspi-quad-enable
  - Manufacturer-aware Quad Enable (Winbond, Macronix, GigaDevice)
- **Web Client**: Modern React-based interface with TypeScript
  - `OPUPClient` class for protocol handling
  - `WebSerialTransport` for Web Serial API integration
  - Virtualized hex editor, AVR fuse editor, STM32 option bytes viewer

### Verified Hardware (2025-12-04)
- **Winbond W25Q80** (0xEF 0x4014) - 1MB - All modes ✅
- **Winbond W25Q64** (0xEF 0x4017) - 8MB - All modes ✅
- **Winbond W25Q128** (0xEF 0x4018) - 16MB - All modes ✅
- **Macronix MX25L3206E** (0xC2 0x2016) - 4MB - Standard/Dual only (no Quad HW)

### Fixed
- **SPI Flash Detection (2025-12-04)**: Bit-bang SPI for RP2040 compatibility
- **GPIO Config**: IO2/IO3 set HIGH at init to disable /WP and /HOLD
- **GPIO Test**: No longer destroys SPI pin configuration when reading
- **SPI_XFER CS Pin**: Fixed parameter (was 0, now 17)
- **MISO Input**: Added INPUT_PULLUP for reliable reading
- **I2C_SCAN Response**: Firmware returns count as first byte
- **OPUPClient**: Single instance via useState lazy initializer

## [1.0.0] - 2025-01-15

### Initial Release
- Basic I2C EEPROM support (24CXX series)
- Basic SPI Flash support (W25QXX series)  
- AVR ISP programming (ATmega328P, ATtiny85)
- STM32 SWD support (STM32F103)
- Web-based interface
- RP2040 firmware with PlatformIO build system

---

## Version Numbering

- **Major**: Breaking protocol or API changes
- **Minor**: New features, backward compatible
- **Patch**: Bug fixes, documentation updates
