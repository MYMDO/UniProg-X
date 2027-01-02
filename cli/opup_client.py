#!/usr/bin/env python3
"""OPUP v2 binary protocol client and low-level transport helpers."""

import hashlib
import json
import struct
import time
import zlib
from typing import List, Optional, Tuple

import serial

from flash_addr import (
    AddressingPlan,
    build_bulk_write_payload,
    build_stream_read_payload,
)

# OPUP Protocol Constants
OPUP_SOF = 0xA5
OPUP_FLAG_RESP = 0x01
OPUP_FLAG_ERROR = 0x02

# OPUP Commands
class OpupCmd:
    SYS_PING = 0x01
    SYS_GET_CAPS = 0x02
    SYS_GET_STATUS = 0x03
    SYS_RESET = 0x04
    SYS_GPIO_TEST = 0x05  # Debug: Read GPIO states
    
    I2C_SCAN = 0x10
    I2C_READ = 0x11
    I2C_WRITE = 0x12
    
    SPI_SCAN = 0x20
    SPI_CONFIG = 0x21
    SPI_XFER = 0x22
    
    QSPI_SET_MODE = 0x25
    QSPI_READ = 0x26
    QSPI_WRITE = 0x27
    QSPI_FAST_READ = 0x28
    QSPI_CMD = 0x29
    QSPI_STREAM_READ = 0x2A
    QSPI_BULK_WRITE = 0x2B
    
    ISP_ENTER = 0x30
    ISP_XFER = 0x31
    ISP_EXIT = 0x32
    
    SWD_INIT = 0x40
    SWD_READ = 0x41
    SWD_WRITE = 0x42

    BOOTLOADER = 0x50
    OTA_INFO = 0x51
    OTA_BEGIN = 0x52
    OTA_CHUNK = 0x53
    OTA_FINISH = 0x54
    OTA_APPLY = 0x55
    OTA_CONFIRM = 0x56
    OTA_ROLLBACK = 0x57

def init_crc32_table():
    """Kept for backwards compatibility; calculate_crc32 now uses zlib.crc32."""
    return None

def calculate_crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF

class OPUPTransportClient:
    def __init__(self, port: str, baudrate: int = 115200, timeout: float = 4.0,
                 verbose: bool = False):
        self.port = port
        self.baudrate = baudrate
        self.timeout = timeout
        self.verbose = verbose
        self.serial: Optional[serial.Serial] = None
        self.seq = 0
        self._addr_info: Optional[dict] = None
    
    def connect(self):
        """Connect to UniProg-X"""
        try:
            self.serial = serial.Serial(
                port=self.port,
                baudrate=self.baudrate,
                timeout=self.timeout
            )
            # Wait for device to initialize
            time.sleep(0.5)
            self.serial.reset_input_buffer()
            print(f"✓ Connected to {self.port}")
            return True
        except serial.SerialException as e:
            print(f"✗ Failed to connect: {e}")
            return False
    
    def disconnect(self):
        """Disconnect from UniProg-X"""
        if self.serial:
            self.serial.close()
            self.serial = None
    
    def send_command(self, cmd: int, payload: bytes = b'', quiet: bool = False) -> Tuple[bool, bytes]:
        """Send OPUP command and receive response"""
        if not self.serial:
            return False, b''
        
        self.seq = (self.seq + 1) & 0xFF
        
        # Build packet: SOF + SEQ + CMD + FLAGS + LEN_L + LEN_H + DATA + CRC32
        header = bytes([
            OPUP_SOF,
            self.seq,
            cmd,
            0,  # FLAGS = 0 for request
            len(payload) & 0xFF,
            (len(payload) >> 8) & 0xFF
        ])
        
        packet = header + payload
        crc = calculate_crc32(packet)
        packet += struct.pack('<I', crc)
        
        # Send
        self.serial.write(packet)
        if not quiet:
            print(f"TX: {packet.hex(' ')}")
        
        # Receive response
        try:
            # Read header (6 bytes)
            rx_header = self.serial.read(6)
            if len(rx_header) < 6:
                print(f"✗ Timeout waiting for response header")
                return False, b''
            
            if rx_header[0] != OPUP_SOF:
                print(f"✗ Invalid SOF: 0x{rx_header[0]:02x}")
                return False, b''
            
            rx_seq = rx_header[1]
            rx_cmd = rx_header[2]
            rx_flags = rx_header[3]
            rx_len = rx_header[4] | (rx_header[5] << 8)
            
            # Read payload
            rx_payload = self.serial.read(rx_len) if rx_len > 0 else b''
            
            # Read CRC
            rx_crc_bytes = self.serial.read(4)
            rx_crc = struct.unpack('<I', rx_crc_bytes)[0]
            
            # Verify CRC
            full_rx = rx_header + rx_payload
            calc_crc = calculate_crc32(full_rx)
            
            if not quiet:
                print(f"RX: {(rx_header + rx_payload + rx_crc_bytes).hex(' ')}")
            
            if rx_crc != calc_crc:
                print(f"✗ CRC mismatch: RX=0x{rx_crc:08x} CALC=0x{calc_crc:08x}")
                return False, b''
            
            if rx_flags & OPUP_FLAG_ERROR:
                print(f"✗ Error response: {rx_payload.hex(' ')}")
                return False, rx_payload
            
            return True, rx_payload
            
        except Exception as e:
            print(f"✗ Error receiving response: {e}")
            return False, b''
    
    # === High-Level Commands ===
    
    def ping(self) -> bool:
        """Test connection with PING command"""
        ok, payload = self.send_command(OpupCmd.SYS_PING)
        if ok and payload == bytes([0xCA, 0xFE]):
            print("✓ PING OK (CAFE)")
            return True
        print("✗ PING failed")
        return False
    
    def get_status(self):
        """Get device status"""
        ok, payload = self.send_command(OpupCmd.SYS_GET_STATUS)
        if ok and len(payload) >= 5:
            status = payload[0]
            uptime = struct.unpack('<I', payload[1:5])[0]
            status_str = ['Idle', 'Busy', 'Error'][status] if status < 3 else 'Unknown'
            print(f"Status: {status_str}")
            print(f"Uptime: {uptime}ms ({uptime/1000:.1f}s)")
            if len(payload) >= 9:
                free_ram = struct.unpack('<I', payload[5:9])[0]
                print(f"Free RAM: {free_ram} bytes")
            return True
        return False
    
    def gpio_test(self):
        """Read SPI GPIO states for debugging"""
        ok, payload = self.send_command(OpupCmd.SYS_GPIO_TEST)
        if ok and len(payload) >= 6:
            cs = payload[0]
            sck = payload[1]
            mosi = payload[2]
            miso = payload[3]
            io2 = payload[4]
            io3 = payload[5]
            print("SPI GPIO States:")
            print(f"  GP17 (CS)   = {cs} {'(HIGH)' if cs else '(LOW)'}")
            print(f"  GP18 (SCK)  = {sck}")
            print(f"  GP19 (MOSI) = {mosi}")
            print(f"  GP16 (MISO) = {miso} {'<-- Should be HIGH with pullup' if not miso else ''}")
            print(f"  GP21 (IO2)  = {io2}")
            print(f"  GP22 (IO3)  = {io3}")
            return True
        print("✗ GPIO test failed")
        return False
    
    def i2c_scan(self) -> List[int]:
        """Scan I2C bus for devices"""
        ok, payload = self.send_command(OpupCmd.I2C_SCAN)
        if ok and len(payload) >= 1:
            count = payload[0]
            addresses = list(payload[1:count+1]) if count > 0 else []
            if count > 0:
                print(f"✓ Found {count} I2C device(s): {[hex(a) for a in addresses]}")
            else:
                print("✓ No I2C devices found")
            return addresses
        print("✗ I2C scan failed")
        return []
    
    def spi_scan(self) -> Tuple[int, int, int]:
        """Scan SPI bus for flash chip (JEDEC ID)"""
        ok, payload = self.send_command(OpupCmd.SPI_SCAN)
        if ok and len(payload) >= 1:
            count = payload[0]
            if count > 0 and len(payload) >= 4:
                mfg = payload[1]
                dev_h = payload[2]
                dev_l = payload[3]
                dev_id = (dev_h << 8) | dev_l
                
                # Decode manufacturer
                mfg_names = {
                    0xEF: "Winbond",
                    0xC8: "GigaDevice",
                    0xC2: "Macronix",
                    0x01: "Spansion/Cypress",
                    0x20: "Micron/Numonyx",
                    0xBF: "SST/Microchip",
                }
                mfg_name = mfg_names.get(mfg, f"Unknown(0x{mfg:02x})")
                
                print(f"✓ SPI Flash detected:")
                print(f"  Manufacturer: {mfg_name} (0x{mfg:02X})")
                print(f"  Device ID: 0x{dev_id:04X}")
                db_chip = lookup_spi_flash(mfg, dev_h, dev_l)
                if db_chip:
                    v = db_chip.get("voltage")
                    v_str = f"{v/1000:.1f}V" if v else "unknown"
                    warn = " ⚠ NON-3.3V!" if v and v != 3300 else ""
                    print(f"  Chip DB: {db_chip['name']} ({db_chip['size'] // (1024*1024)} MiB, {v_str}){warn}")
                return mfg, dev_h, dev_l
            else:
                print("✓ No SPI flash detected")
                return 0, 0, 0
        print("✗ SPI scan failed")
        return 0, 0, 0
    
    def spi_transfer(self, data: bytes) -> bytes:
        """Raw SPI transfer"""
        ok, payload = self.send_command(OpupCmd.SPI_XFER, data)
        if ok:
            print(f"✓ SPI transfer: {data.hex(' ')} -> {payload.hex(' ')}")
            return payload
        print("✗ SPI transfer failed")
        return b''
    
    def spi_read_jedec(self) -> bytes:
        """Read JEDEC ID directly via SPI_XFER"""
        # 0x9F = Read JEDEC ID, followed by 3 dummy bytes
        return self.spi_transfer(bytes([0x9F, 0x00, 0x00, 0x00]))
    
    def qspi_set_mode(self, mode: int) -> bool:
        """Set QSPI mode (0-5)"""
        mode_names = {
            0: "Standard (1-1-1)",
            1: "Dual Output (1-1-2)",
            2: "Dual I/O (1-2-2)",
            3: "Quad Output (1-1-4)",
            4: "Quad I/O (1-4-4)",
            5: "QPI (4-4-4)",
        }
        ok, payload = self.send_command(OpupCmd.QSPI_SET_MODE, bytes([mode]))
        if ok and len(payload) >= 1:
            current = payload[0]
            print(f"✓ QSPI mode set to {mode}: {mode_names.get(mode, 'Unknown')}")
            return True
        print("✗ Failed to set QSPI mode")
        return False
    
    def qspi_read(self, cmd: int, addr: int, addr_len: int, dummy: int, read_len: int,
                  quiet: bool = False) -> bytes:
        """QSPI read operation"""
        # Build payload: [Cmd:1][AddrLen:1][Addr:3-4][DummyCycles:1][ReadLen:2]
        # Firmware expects address in Little-Endian
        payload = bytes([cmd, addr_len])
        # Add address bytes (Little-Endian)
        for i in range(addr_len):
            payload += bytes([(addr >> (i * 8)) & 0xFF])
        payload += bytes([dummy])
        payload += bytes([read_len & 0xFF, (read_len >> 8) & 0xFF])
        
        ok, data = self.send_command(OpupCmd.QSPI_READ, payload, quiet=quiet)
        if ok:
            if not quiet:
                print(f"✓ QSPI read {read_len} bytes from 0x{addr:06X}")
            return data
        print("✗ QSPI read failed")
        return b''
    
    def qspi_fast_read(self, addr: int, pages: int = 1) -> bytes:
        """Fast read pages using current QSPI mode"""
        # Payload: [Addr:3][PageCount:1]
        payload = bytes([
            addr & 0xFF,
            (addr >> 8) & 0xFF,
            (addr >> 16) & 0xFF,
            pages
        ])
        ok, data = self.send_command(OpupCmd.QSPI_FAST_READ, payload)
        if ok:
            print(f"✓ Fast read {pages} pages ({len(data)} bytes) from 0x{addr:06X}")
            return data
        print("✗ Fast read failed")
        return b''
    
    def qspi_cmd(self, cmd: int, tx_data: bytes = b'') -> bytes:
        """Execute raw QSPI command"""
        # Payload: [Cmd:1][TxLen:1][TxData:N]
        payload = bytes([cmd, len(tx_data)]) + tx_data
        ok, data = self.send_command(OpupCmd.QSPI_CMD, payload)
        if ok:
            print(f"✓ QSPI cmd 0x{cmd:02X}: TX {len(tx_data)} -> RX {len(data)}")
            return data
        print("✗ QSPI cmd failed")
        return b''
    
    def qspi_test_all_modes(self):
        """Test JEDEC ID read in all QSPI modes"""
        print("\n=== Testing All QSPI Modes ===")
        mode_names = [
            (0, "Standard (1-1-1)", 0x9F),      # JEDEC command
            (1, "Dual Output (1-1-2)", 0x9F),   # JEDEC still works
            (2, "Dual I/O (1-2-2)", 0x9F),      # JEDEC still works
            (3, "Quad Output (1-1-4)", 0x9F),   # JEDEC still works
            (4, "Quad I/O (1-4-4)", 0x9F),      # JEDEC still works
        ]
        
        results = []
        for mode, name, cmd in mode_names:
            print(f"\n--- Mode {mode}: {name} ---")
            self.qspi_set_mode(mode)
            # Read JEDEC ID using qspi_cmd
            data = self.qspi_cmd(cmd, b'\x00\x00\x00')
            if len(data) >= 3:
                mfg, dev_h, dev_l = data[0], data[1], data[2]
                dev_id = (dev_h << 8) | dev_l
                ok = mfg != 0x00 and mfg != 0xFF
                status = "✓" if ok else "✗"
                print(f"{status} JEDEC ID: Mfg=0x{mfg:02X} Dev=0x{dev_id:04X}")
                results.append((mode, name, ok, mfg, dev_id))
            else:
                print("✗ No data received")
                results.append((mode, name, False, 0, 0))
        
        # Reset to standard mode
        self.qspi_set_mode(0)
        
        print("\n=== Results Summary ===")
        for mode, name, ok, mfg, dev_id in results:
            status = "PASS" if ok else "FAIL"
            print(f"  Mode {mode}: {name} -> [{status}]")
        
        return results
    
    def qspi_read_status(self) -> Tuple[int, int]:
        """Read Status Register 1 and 2"""
        self.qspi_set_mode(0)  # Standard mode
        # Read SR1
        sr1_data = self.qspi_cmd(0x05, b'\x00')  # Read Status Register 1
        sr1 = sr1_data[0] if sr1_data else 0
        # Read SR2
        sr2_data = self.qspi_cmd(0x35, b'\x00')  # Read Status Register 2
        sr2 = sr2_data[0] if sr2_data else 0
        print(f"Status Registers: SR1=0x{sr1:02X} SR2=0x{sr2:02X}")
        print(f"  SR1 bits: BUSY={sr1&1} WEL={(sr1>>1)&1} BP0-2={(sr1>>2)&7} TB={(sr1>>5)&1} SEC={(sr1>>6)&1} SRP={(sr1>>7)&1}")
        print(f"  SR2 bits: SRL={(sr2>>0)&1} QE={(sr2>>1)&1} LB1-3={(sr2>>2)&7} CMP={(sr2>>6)&1} SUS={(sr2>>7)&1}")
        return sr1, sr2
    
    def qspi_quad_enable(self) -> bool:
        """Enable Quad mode on the flash chip by setting QE bit"""
        print("\n=== Enabling Quad Mode ===")
        self.qspi_set_mode(0)  # Standard mode
        
        # First detect chip to use correct method
        jedec = self.qspi_cmd(0x9F, b'\x00\x00\x00')
        if len(jedec) < 3:
            print("✗ Failed to read JEDEC ID")
            return False
        
        mfg = jedec[0]
        print(f"Detected Manufacturer: 0x{mfg:02X}")
        
        # Read current status
        sr1_data = self.qspi_cmd(0x05, b'\x00')
        sr2_data = self.qspi_cmd(0x35, b'\x00')
        sr1 = sr1_data[0] if sr1_data else 0
        sr2 = sr2_data[0] if sr2_data else 0
        print(f"Current SR1=0x{sr1:02X} SR2=0x{sr2:02X}")
        
        # Check if QE is already set (bit 1 of SR2 for most chips)
        qe_bit = (sr2 >> 1) & 1
        if qe_bit:
            print("✓ QE bit already set, Quad mode enabled")
            return True
        
        # Different methods for different manufacturers
        if mfg == 0xEF:  # Winbond
            print("Using Winbond method: Write SR2 with 0x31")
            # Write Enable
            self.qspi_cmd(0x06, b'')
            # Write SR2 (0x31) with QE bit set
            self.qspi_cmd(0x31, bytes([0x02]))  # Set QE bit (bit 1)
            
        elif mfg == 0xC2:  # Macronix
            print("Using Macronix method: Write SR1 with 0x01 + 0x40")
            # For Macronix, QE is bit 6 of SR1
            # Write Enable
            self.qspi_cmd(0x06, b'')
            # Write Status Register (0x01) with QE bit
            new_sr1 = sr1 | 0x40  # Set bit 6
            self.qspi_cmd(0x01, bytes([new_sr1]))
            
        elif mfg == 0xC8:  # GigaDevice  
            print("Using GigaDevice method: Write SR2 with 0x31")
            # Write Enable
            self.qspi_cmd(0x06, b'')
            # Write SR2 with QE bit
            self.qspi_cmd(0x31, bytes([0x02]))
            
        else:
            print(f"Unknown manufacturer 0x{mfg:02X}, trying Winbond method")
            self.qspi_cmd(0x06, b'')
            self.qspi_cmd(0x31, bytes([0x02]))
        
        # Wait for write to complete
        import time
        time.sleep(0.1)  # 100ms wait
        
        # Verify QE is set
        sr1_data = self.qspi_cmd(0x05, b'\x00')
        sr2_data = self.qspi_cmd(0x35, b'\x00')
        sr1 = sr1_data[0] if sr1_data else 0
        sr2 = sr2_data[0] if sr2_data else 0
        print(f"After: SR1=0x{sr1:02X} SR2=0x{sr2:02X}")
        
        # Check QE based on manufacturer
        if mfg == 0xC2:  # Macronix - QE is bit 6 of SR1
            qe_enabled = (sr1 >> 6) & 1
        else:  # Others - QE is bit 1 of SR2
            qe_enabled = (sr2 >> 1) & 1
        
        if qe_enabled:
            print("✓ QE bit successfully set! Quad mode enabled.")
            return True
        else:
            print("✗ Failed to set QE bit")
            return False
    

    def qspi_stream_read(self, plan: AddressingPlan, addr: int, total_len: int, on_chunk) -> int:
        """Issue one QSPI_STREAM_READ (0x2A) request and receive streamed OPUP frames."""
        if not self.serial:
            raise RuntimeError("Serial port not connected")

        self.seq = (self.seq + 1) & 0xFF
        req_seq = self.seq
        payload = build_stream_read_payload(plan, addr, total_len)
        header = bytes([
            OPUP_SOF,
            req_seq,
            OpupCmd.QSPI_STREAM_READ,
            0,
            len(payload) & 0xFF,
            (len(payload) >> 8) & 0xFF,
        ])
        packet = header + payload
        packet += struct.pack('<I', calculate_crc32(packet))
        self.serial.write(packet)

        received = 0
        while received < total_len:
            rx_header = self.serial.read(6)
            if len(rx_header) < 6:
                raise RuntimeError(f"Stream timeout waiting for header at +{received}/{total_len}")
            if rx_header[0] != OPUP_SOF:
                raise RuntimeError(f"Stream invalid SOF: 0x{rx_header[0]:02x}")
            rx_seq = rx_header[1]
            rx_flags = rx_header[3]
            rx_len = rx_header[4] | (rx_header[5] << 8)
            rx_payload = self.serial.read(rx_len) if rx_len > 0 else b''
            if len(rx_payload) != rx_len:
                raise RuntimeError(f"Stream short payload: got {len(rx_payload)}, expected {rx_len}")
            rx_crc_bytes = self.serial.read(4)
            if len(rx_crc_bytes) < 4:
                raise RuntimeError("Stream short CRC")
            rx_crc = struct.unpack('<I', rx_crc_bytes)[0]
            calc_crc = calculate_crc32(rx_header + rx_payload)
            if rx_crc != calc_crc:
                raise RuntimeError(f"Stream CRC mismatch: RX=0x{rx_crc:08x} CALC=0x{calc_crc:08x}")
            if rx_flags & OPUP_FLAG_ERROR:
                raise RuntimeError(f"Stream error response: {rx_payload.hex(' ')}")
            if rx_seq != req_seq:
                raise RuntimeError(f"Stream SEQ mismatch: RX={rx_seq} EXP={req_seq}")
            on_chunk(rx_payload)
            received += len(rx_payload)
        return received


    def qspi_bulk_write(
        self,
        plan: AddressingPlan,
        addr: int,
        data: bytes,
        page_size: int = 256,
        skip_ff: bool = True,
    ) -> Tuple[bool, int]:
        """Issue one QSPI_BULK_WRITE (0x2B) command. Returns (ok, programmed_pages)."""
        payload = build_bulk_write_payload(plan, addr, data, page_size=page_size, skip_ff=skip_ff)
        ok, resp = self.send_command(OpupCmd.QSPI_BULK_WRITE, payload, quiet=True)
        if not ok:
            return False, 0
        if len(resp) >= 4:
            pages = resp[2] | (resp[3] << 8)
            return True, pages
        return True, 0

    def isp_enter(self) -> bool:
        """Enter ISP programming mode"""
        ok, payload = self.send_command(OpupCmd.ISP_ENTER)
        if ok and len(payload) >= 1 and payload[0] == 1:
            print("✓ Entered ISP mode")
            return True
        print("✗ Failed to enter ISP mode")
        return False
    
    def isp_exit(self) -> bool:
        """Exit ISP programming mode"""
        ok, _ = self.send_command(OpupCmd.ISP_EXIT)
        if ok:
            print("✓ Exited ISP mode")
            return True
        print("✗ Failed to exit ISP mode")
        return False
    
    def isp_xfer(self, b0: int, b1: int, b2: int, b3: int) -> Tuple[int, int, int, int]:
        """Execute 4-byte ISP command"""
        ok, payload = self.send_command(OpupCmd.ISP_XFER, bytes([b0, b1, b2, b3]))
        if ok and len(payload) >= 4:
            return payload[0], payload[1], payload[2], payload[3]
        return 0, 0, 0, 0
    
    def avr_read_signature(self) -> Tuple[int, int, int]:
        """Read AVR device signature"""
        if self.isp_enter():
            # Read signature bytes
            _, _, _, s0 = self.isp_xfer(0x30, 0x00, 0x00, 0x00)
            _, _, _, s1 = self.isp_xfer(0x30, 0x00, 0x01, 0x00)
            _, _, _, s2 = self.isp_xfer(0x30, 0x00, 0x02, 0x00)
            print(f"✓ AVR Signature: 0x{s0:02X} 0x{s1:02X} 0x{s2:02X}")
            self.isp_exit()
            return s0, s1, s2
        return 0, 0, 0

    def ota_info(self) -> Optional[dict]:
        """Query firmware OTA info JSON (0x51)."""
        ok, payload = self.send_command(OpupCmd.OTA_INFO, quiet=True)
        if not ok:
            print("✗ OTA_INFO failed")
            return None
        info = json.loads(payload.decode("utf-8"))
        print(json.dumps(info, indent=2))
        return info

    def ota_update(self, bin_path: str, version: str = "cli") -> bool:
        """Upload, verify on-chip SHA-256 + RP2040 vectors, backup & apply OTA."""
        data = open(bin_path, "rb").read()
        if len(data) < 512:
            print("✗ Firmware image too small (< 512 B)")
            return False
        sp = struct.unpack_from("<I", data, 0x100)[0]
        rv = struct.unpack_from("<I", data, 0x104)[0]
        if not (0x20000000 <= sp <= 0x20042000 and 0x10000000 <= rv <= 0x10FFFFFF and (rv & 1)):
            print(f"✗ Invalid RP2040 vector table (SP=0x{sp:08X}, Reset=0x{rv:08X})")
            return False
        digest = hashlib.sha256(data).digest()
        ver_b = version.encode("utf-8")[:23]
        begin_payload = struct.pack("<I", len(data)) + digest + bytes([len(ver_b)]) + ver_b
        ok, _ = self.send_command(OpupCmd.OTA_BEGIN, begin_payload, quiet=True)
        if not ok:
            print("✗ OTA_BEGIN failed")
            return False
        chunk_size = 2048
        for off in range(0, len(data), chunk_size):
            chunk = data[off:off + chunk_size]
            ok, _ = self.send_command(OpupCmd.OTA_CHUNK, struct.pack("<I", off) + chunk, quiet=True)
            if not ok:
                print(f"✗ OTA_CHUNK failed at 0x{off:X}")
                return False
            pct = ((off + len(chunk)) * 100) // len(data)
            print(f"\r  Uploading: {pct}% ({off + len(chunk)}/{len(data)} B)", end="", flush=True)
        print()
        ok, fin = self.send_command(OpupCmd.OTA_FINISH, quiet=True)
        if not ok or fin != digest:
            print("✗ OTA_FINISH verification failed")
            return False
        print(f"✓ On-chip SHA-256 verified: {digest.hex()}")
        ok, _ = self.send_command(OpupCmd.OTA_APPLY, quiet=True)
        if not ok:
            print("✗ OTA_APPLY failed")
            return False
        print("✓ OTA applied — device rebooting. Reconnect and run 'ota-confirm'.")
        return True

    def ota_confirm(self) -> bool:
        ok, _ = self.send_command(OpupCmd.OTA_CONFIRM, quiet=True)
        print("✓ Boot confirmed (watchdog disarmed)" if ok else "✗ OTA_CONFIRM failed")
        return ok

    def ota_rollback(self) -> bool:
        ok, _ = self.send_command(OpupCmd.OTA_ROLLBACK, quiet=True)
        print("✓ Rollback scheduled — device rebooting" if ok else "✗ OTA_ROLLBACK failed")
        return ok

    def enter_bootloader(self) -> bool:
        ok, _ = self.send_command(OpupCmd.BOOTLOADER, quiet=True)
        print("✓ Entering RPI-RP2 BOOTSEL mode" if ok else "✗ BOOTLOADER failed")
        return ok


