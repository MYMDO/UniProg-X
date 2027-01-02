# OPUP (OpenProg Universal Protocol) Specification v1.0

## 1. Overview

OPUP is a modern binary communication protocol designed for hardware programming devices. It provides robust error handling, CRC32 checksums, sequence tracking, and a modular driver architecture.

**Key Features:**
- CRC32 integrity checking
- Sequence number tracking for request/response matching
- Type, error, and async flags
- Little-endian byte order
- Modular and extensible command structure

## 2. Physical Layer

- **Interface**: USB Serial (CDC)
- **Baud Rate**: 115200 (virtual, actual speed is USB Full-Speed ~12 Mbps)
- **Endianness**: Little Endian
- **Flow Control**: None

## 3. Packet Structure

All communication uses the following frame format:

| Offset | Field   | Size | Description                          |
|--------|---------|------|--------------------------------------|
| 0      | SOF     | 1    | Start of Frame = `0xA5`              |
| 1      | SEQ     | 1    | Sequence Number (0-255, rolls over)  |
| 2      | CMD     | 1    | Command ID                           |
| 3      | FLAGS   | 1    | Status Flags (see below)             |
| 4-5    | LEN     | 2    | Payload Length (uint16, LE)          |
| 6      | DATA    | N    | Payload Data                         |
| 6+N    | CRC     | 4    | CRC32 (Poly: 0x04C11DB7, LE)         |

### 3.1 FLAGS Byte

| Bit | Name    | Description                      |
|-----|---------|----------------------------------|
| 0   | TYPE    | 0=Request, 1=Response            |
| 1   | ERROR   | 0=Success, 1=Error               |
| 2   | ASYNC   | 0=Sync, 1=Async Event            |
| 3-7 | Reserved| Must be 0                        |

**Common FLAG Values:**
- `0x00` = Request (client to device)
- `0x01` = Response, success (device to client)
- `0x03` = Response, error (device to client)

## 4. Command Structure

Commands are organized by functional groups:

| Range       | Group          | Description                    |
|-------------|----------------|--------------------------------|
| 0x01-0x0F   | System         | System-level commands          |
| 0x10-0x1F   | I2C            | I2C EEPROM operations          |
| 0x20-0x24   | SPI            | Standard SPI Flash operations  |
| 0x25-0x2F   | QSPI           | Extended Dual/Quad SPI Flash   |
| 0x30-0x3F   | AVR ISP        | AVR microcontroller programming|
| 0x40-0x4F   | SWD            | STM32 SWD operations           |
| 0x50        | Bootloader     | Bootloader entry (reserved)    |

## 5. System Commands (0x01 - 0x0F)

### 0x01: SYS_PING
- **Request**: Empty payload
- **Response**: `[0xCA, 0xFE]` (Pong magic bytes)
- **Description**: Connection health check / keep-alive

### 0x02: SYS_GET_CAPS
- **Request**: Empty payload
- **Response**: JSON string describing device capabilities
  - Format: `{"proto":"opup","ver":"2.0","caps":["i2c","spi","isp","swd"]}`
- **Description**: Query device capabilities and protocol version

### 0x03: SYS_GET_STATUS
- **Request**: Empty payload
- **Response**:
  - `[0]`: Status Code (0=Idle, 1=Busy, 2=Error)
  - `[1-4]`: Uptime (ms, uint32, LE)
  - `[5-8]`: Free RAM (bytes, uint32, LE)
- **Description**: Get device runtime status

### 0x04: SYS_RESET
- **Request**: `[0xDE, 0xAD]` (safety confirmation bytes)
- **Response**: Reserved (not currently implemented in firmware; returns `0x07 CMD_FAILED`)
- **Description**: Perform soft reset

### 0x05: SYS_GPIO_TEST
- **Request**: Empty payload
- **Response**: `[CS:1][SCK:1][MOSI:1][MISO:1][IO2:1][IO3:1]` (GP17, GP18, GP19, GP16, GP21, GP22)
- **Description**: Read SPI/QSPI GPIO logic states without changing pin modes

### 0x50: BOOTLOADER
- **Request**: Empty payload
- **Response**: Empty ACK (currently a stub in firmware; does not trigger reboot yet)
- **Description**: Enter RP2040 USB bootloader mode (reserved)

## 6. I2C Commands (0x10 - 0x1F)

### 0x10: I2C_SCAN
- **Request**: Empty payload
- **Response**: `[Count:1][Addr1][Addr2]...`
  - `Count`: Number of devices found (0-127)
  - `Addr1...`: I2C addresses of detected devices
- **Description**: Scan I2C bus for connected devices

### 0x11: I2C_READ
- **Request**: `[Addr:1][Len_L:1][Len_H:1]`
  - `Addr`: I2C device address
  - `Len`: Number of bytes to read (uint16, LE)
- **Response**: `[Data...]` (N bytes)
- **Description**: Read N bytes from I2C device

### 0x12: I2C_WRITE
- **Request**: `[Addr:1][Data...]`
  - `Addr`: I2C device address
  - `Data`: Bytes to write
- **Response**: Empty (success) or error
- **Description**: Write data to I2C device

## 7. SPI Commands (0x20 - 0x24)

### 0x20: SPI_SCAN
- **Request**: Empty payload
- **Response**: `[Count:1][Mfg:1][Dev_H:1][Dev_L:1]` (or `[0][Raw0][Raw1][Raw2][Raw3]` when no chip is found)
  - `Count`: Number of detected chips (0 or 1)
  - `Mfg`: Manufacturer ID (JEDEC)
  - `Dev_H`, `Dev_L`: Memory type and capacity bytes from `0x9F`
- **Description**: Scan for SPI Flash using JEDEC ID (0x9F)

### 0x21: SPI_CONFIG
- **Request**: `[Mode:1][Speed:4]`
  - `Mode`: SPI mode (0-3)
  - `Speed`: Clock frequency in Hz (uint32, LE)
- **Response**: `[Status:1]` (1=success, 0=invalid length)
- **Description**: Configure SPI bus parameters

### 0x22: SPI_XFER
- **Request**: `[Data...]`
  - `Data`: Bytes to transfer (max 4096)
- **Response**: `[Data...]` (same length as request)
- **Description**: Full-duplex SPI transfer

## 7.1 QSPI Commands (0x25 - 0x29)

UniProg-X supports advanced Quad SPI modes for high-speed Serial Flash programming.

### QSPI Mode Values

| Mode | Value | Name | Description |
|------|-------|------|-------------|
| Standard | 0 | 1-1-1 | Classic single-wire SPI |
| Dual Output | 1 | 1-1-2 | Data output on IO0+IO1 |
| Dual I/O | 2 | 1-2-2 | Address+Data on IO0+IO1 |
| Quad Output | 3 | 1-1-4 | Data on IO0-IO3 |
| Quad I/O | 4 | 1-4-4 | Address+Data on IO0-IO3 |
| QPI | 5 | 4-4-4 | Full 4-wire mode |

### 0x25: QSPI_SET_MODE
- **Request**: `[Mode:1]` (0-5, see table above)
- **Response**: `[CurrentMode:1]`
- **Description**: Set QSPI operating mode. Mode persists until changed.

### 0x26: QSPI_READ
- **Request**: `[Cmd:1][AddrLen:1][Addr:3-4][DummyCycles:1][ReadLen:2]`
  - `Cmd`: Flash read command (e.g., 0x03, 0x0B, 0x13, 0x0C, 0x3B, 0x6B, 0xEB)
  - `AddrLen`: Address length (3 or 4 bytes; other values are rejected)
  - `Addr`: Address (little-endian)
  - `DummyCycles`: Number of dummy clock cycles
  - `ReadLen`: Bytes to read (uint16, LE, max 4096)
- **Response**: `[Data:N]`
- **Description**: Read data using current QSPI mode

### 0x27: QSPI_WRITE
- **Request**: `[Cmd:1][AddrLen:1][Addr:3-4][Data:N]`
  - `Cmd`: Flash write command (e.g., 0x02, 0x32)
  - `AddrLen`: Address length (3 or 4 bytes)
  - `Addr`: Address (little-endian)
  - `Data`: Data to write
- **Response**: Empty (success) or error
- **Description**: Write data using current QSPI mode

### 0x28: QSPI_FAST_READ
- **Request (3-byte address, len=4)**: `[Addr:3][PageCount:1]`
  - `Addr`: 24-bit start address (little-endian)
  - `PageCount`: Number of 256-byte pages to read (max 16)
  - Opcodes by mode: Standard `0x0B` (dummy 8), Dual Out `0x3B` (8), Dual I/O `0xBB` (4), Quad Out `0x6B` (8), Quad I/O `0xEB` (6), QPI `0xEB` (6)
- **Request (4-byte address, len>=5)**: `[Addr:4][PageCount:1]`
  - `Addr`: 32-bit start address (little-endian)
  - `PageCount`: Number of 256-byte pages to read (max 16)
  - Opcodes by mode: Standard `0x0C` (dummy 8), Dual Out `0x3C` (8), Dual I/O `0xBC` (4), Quad Out `0x6C` (8), Quad I/O `0xEC` (6); QPI returns error
- **Response**: `[Data:256*PageCount]`
- **Description**: Optimized page read using mode-appropriate fast read command

### 0x29: QSPI_CMD
- **Request**: `[Cmd:1][TxLen:1][TxData:N]`
  - `Cmd`: Flash command to execute
  - `TxLen`: Data length (for read or both directions)
  - `TxData`: Optional data to send
- **Response**: `[RxData:TxLen]`
- **Description**: Execute raw flash command

### 0x2A: QSPI_STREAM_READ
- **Request**: `[Cmd:1][AddrLen:1][Addr:3-4 LE][DummyCycles:1][TotalLen:4 LE]`
  - `Cmd`: Flash read opcode (e.g. `0x03`, `0x13`)
  - `AddrLen`: Address length (`3` or `4` bytes)
  - `Addr`: Start address (little-endian)
  - `DummyCycles`: Multiple of 8 (max 32)
  - `TotalLen`: Total bytes to stream (uint32, LE, `> 0`)
- **Response**: Sequence of OPUP response frames (same `SEQ`, `CMD=0x2A`, `FLAGS=0x01`, up to `4096` B each) totaling `TotalLen` bytes
- **Description**: High-speed streaming read using RP2040 SPI0 DMA double-buffering (24 MHz)

### 0x2B: QSPI_BULK_WRITE
- **Request**: `[Cmd:1][AddrLen:1][Addr:3-4 LE][PageSize:2 LE][Flags:1][Data:N]`
  - `Cmd`: Flash page program opcode (e.g. `0x02`, `0x12`)
  - `AddrLen`: Address length (`3` or `4` bytes)
  - `Addr`: Start address (little-endian)
  - `PageSize`: Page size in bytes (`1..4096`, uint16, LE, typically `256`)
  - `Flags`: Bit 0 (`0x01`) = skip pages whose bytes are all `0xFF`
  - `Data`: Raw bytes to program (split on `PageSize` boundaries in firmware)
- **Response**: `[DataLen:2 LE][ProgrammedPages:2 LE]`
- **Description**: High-speed multi-page write using hardware SPI0 (24 MHz) with in-firmware `WREN (0x06)`, `PP`, and `RDSR1 (0x05)` WIP polling (500 ms timeout)

## 8. AVR ISP Commands (0x30 - 0x3F)

### 0x30: ISP_ENTER
- **Request**: Empty payload
- **Response**: Empty ACK on success, or error (`0x07 CMD_FAILED`) on failure
- **Description**: Enter AVR programming mode

### 0x31: ISP_XFER
- **Request**: `[B0][B1][B2][B3]` (4-byte ISP command)
- **Response**: `[B0][B1][B2][B3]` (4-byte ISP response)
- **Description**: Execute standard AVR ISP command

### 0x32: ISP_EXIT
- **Request**: Empty payload
- **Response**: Empty (success) or error
- **Description**: Exit AVR programming mode

## 9. SWD Commands (0x40 - 0x4F)

> **Status:** Not implemented in firmware. All commands below currently return error `0x08` (`NOT_IMPLEMENTED`) with message `"Not implemented"`.

### 0x40: SWD_INIT
- **Request**: Empty payload
- **Response**: Planned `[IDCODE:4]` (uint32, LE); currently returns `0x08 NOT_IMPLEMENTED`
- **Description**: Initialize SWD and read target IDCODE

### 0x41: SWD_READ
- **Request**: `[AP/DP:1][Addr:4]`
  - `AP/DP`: 0=DP, 1=AP
  - `Addr`: Register address (uint32, LE)
- **Response**: Planned `[Data:4]` (uint32, LE); currently returns `0x08 NOT_IMPLEMENTED`
- **Description**: Read SWD AP or DP register

### 0x42: SWD_WRITE
- **Request**: `[AP/DP:1][Addr:4][Data:4]`
  - `AP/DP`: 0=DP, 1=AP
  - `Addr`: Register address (uint32, LE)
  - `Data`: Data to write (uint32, LE)
- **Response**: Planned empty (success); currently returns `0x08 NOT_IMPLEMENTED`
- **Description**: Write SWD AP or DP register

## 9.1 Bootloader & OTA Commands (0x50 - 0x57)

### 0x50: BOOTLOADER
- **Request**: Empty payload
- **Response**: Empty ACK (reboots into `RPI-RP2` USB bootloader ~80 ms after flushing the response)
- **Description**: Enter RP2040 USB mass-storage recovery mode without pressing BOOT

### 0x51: OTA_INFO
- **Request**: Empty payload
- **Response**: UTF-8 JSON `{"version","gitSha","board","state","bootAttempts","hasBackup","fsReady","fsFree"}`
- **Description**: Query active firmware version, OTA boot state (`CONFIRMED`/`PENDING_CONFIRM`/`ROLLED_BACK`), backup presence, and free LittleFS bytes

### 0x52: OTA_BEGIN
- **Request**: `[TotalSize:4 LE][ExpectedSha256:32][VersionLen:1][Version:N]`
- **Response**: Empty ACK
- **Description**: Prepare `/ota/new.bin` in LittleFS and record expected size/SHA-256

### 0x53: OTA_CHUNK
- **Request**: `[Offset:4 LE][Data:N]`
- **Response**: `[NextOffset:4 LE]`
- **Description**: Append sequential firmware bytes to `/ota/new.bin`

### 0x54: OTA_FINISH
- **Request**: Empty payload
- **Response**: `[ComputedSha256:32]`
- **Description**: Re-read `/ota/new.bin` from Flash, validate RP2040 vector table (`SP` & `Reset`), and verify SHA-256 matches `OTA_BEGIN`

### 0x55: OTA_APPLY
- **Request**: Empty payload
- **Response**: Empty ACK
- **Description**: Back up running firmware to `/ota/backup.bin`, persist `PENDING_CONFIRM` state, commit `PicoOTA`, and schedule deferred reboot (~80 ms)

### 0x56: OTA_CONFIRM
- **Request**: Empty payload
- **Response**: Empty ACK
- **Description**: Confirm the new firmware boot, disarm watchdog auto-rollback, and remove `/ota/new.bin`

### 0x57: OTA_ROLLBACK
- **Request**: Empty payload
- **Response**: Empty ACK
- **Description**: Verify `/ota/backup.bin` and schedule `PicoOTA` rollback reboot

## 10. Error Handling

When an error occurs, the device responds with:
- **FLAGS**: `0x03` (Response + Error)
- **Payload**: `[ErrorCode:1]`

### Error Codes

| Code | Name          | Description                        |
|------|---------------|------------------------------------|
| 0x00 | UNKNOWN       | Unknown/unspecified error          |
| 0x01 | INVALID_CMD   | Unrecognized command ID            |
| 0x02 | CRC_ERROR     | CRC32 checksum mismatch            |  
| 0x03 | TIMEOUT       | Bus/device timeout                 |
| 0x04 | NACK          | I2C NACK received                  |
| 0x05 | BUSY          | Device is busy                     |
| 0x06 | INVALID_LEN   | Invalid payload length             |
| 0x07 | CMD_FAILED    | Command failed in driver           |
| 0x08 | NOT_IMPLEMENTED | Command is not implemented       |

## 11. CRC32 Calculation

OPUP uses standard IEEE 802.3 CRC-32 (LSB-first / reflected):
- Normal polynomial: `0x04C11DB7` (reflected: `0xEDB88320`)
- Initial value: `0xFFFFFFFF`
- Reflected input/output: yes
- XOR out: `0xFFFFFFFF`
- Computed over: SOF + SEQ + CMD + FLAGS + LEN + DATA
- Byte order: Little-endian (LSB first)

## 12. Sequence Numbers

- Each request increments the sequence number (0-255, rolls over)
- Response must use the same sequence number as the request
- Client uses sequence numbers to match responses to requests
- Command timeout: 4000ms (client-side)
- RX inter-byte timeout: 100ms (firmware parser resets to `WAIT_SOF` silently)

## 13. Example Packet

**Request (I2C_SCAN):**
```
A5 01 10 00 00 00 D1 5F 6A 95
│  │  │  │  └──┴─ LEN (0x0000)
│  │  │  └─────── FLAGS (0x00 = Request)
│  │  └────────── CMD (0x10 = I2C_SCAN)
│  └───────────── SEQ (0x01)
└──────────────── SOF (0xA5)
                 └──────────┘ CRC32
```

**Response (0 devices found):**
```
A5 01 10 01 01 00 00 C2 6A 3D 9A
│  │  │  │  └──┴─ LEN (0x0001)
│  │  │  └─────── FLAGS (0x01 = Response, success)
│  │  └────────── CMD (0x10 = I2C_SCAN)
│  └───────────── SEQ (0x01, matches request)
└──────────────── SOF (0xA5)
            │  └────────────┘ CRC32
            └─ PAYLOAD (count=0)
```

## 14. Implementation Notes

- **Firmware**: Modular driver architecture (`OPUPDriver` base class)
- **Client**: TypeScript implementation with `OPUPClient` and `WebSerialTransport`
- **Transport**: USB CDC (no special drivers required)
- **Debugging**: Console logs show TX/RX packets in hex format

## 15. Version History

- **v1.0** (2025-01-30): Initial OPUP specification
  - CRC32 integrity checking
  - Sequence number tracking
  - Modular command structure
  - Support for I2C, SPI, ISP, SWD protocols
