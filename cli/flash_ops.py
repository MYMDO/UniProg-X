#!/usr/bin/env python3
"""High-level SPI/QSPI flash operations mixin for OPUPClient."""

import hashlib
import time
from typing import Optional

from chipdb import lookup_spi_flash
from flash_addr import (
    AddressingPlan,
    SfdpInfo,
    align_addr,
    build_erase_cmd,
    build_pp_payload,
    capacity_from_jedec,
    choose_addressing,
    parse_jedec_id,
    parse_sfdp,
)
from opup_client import OpupCmd


class FlashOpsMixin:
    def flash_wait_busy(self, timeout_ms: int = 5000) -> bool:
        """Wait for flash to not be busy"""
        start = time.time()
        while (time.time() - start) * 1000 < timeout_ms:
            sr1_data = self.qspi_cmd(0x05, b'\x00')  # Read Status Register 1
            if sr1_data and (sr1_data[0] & 0x01) == 0:  # BUSY bit cleared
                return True
            time.sleep(0.001)  # 1ms
        print("✗ Flash timeout - busy too long")
        return False
    
    def flash_write_enable(self) -> bool:
        """Send Write Enable command"""
        self.qspi_cmd(0x06, b'')  # Write Enable
        sr1_data = self.qspi_cmd(0x05, b'\x00')  # Check WEL bit
        if sr1_data and (sr1_data[0] & 0x02):  # WEL = 1
            return True
        print("✗ Write Enable failed")
        return False
    
    def detect_addressing(self, force: bool = False) -> dict:
        """Detect JEDEC ID, capacity, SFDP info, and select addressing plan."""
        if self._addr_info is not None and not force:
            return self._addr_info

        self.qspi_set_mode(0)
        raw_jedec = self.qspi_cmd(0x9F, b'\x00' * 11)
        jedec_id = parse_jedec_id(raw_jedec) if raw_jedec else None
        if jedec_id is None:
            raise RuntimeError("No valid SPI flash JEDEC ID detected")

        bank = jedec_id.bank
        mfr, mem_type, cap_code = jedec_id.mfr, jedec_id.mem_type, jedec_id.cap_code
        jedec_cap = capacity_from_jedec(mfr, mem_type, cap_code)

        sfdp_blob = self.qspi_read(0x5A, 0, 3, 8, 256)
        sfdp_info: Optional[SfdpInfo] = parse_sfdp(sfdp_blob) if sfdp_blob else None

        if sfdp_info is not None and sfdp_info.density_bytes is not None:
            capacity = sfdp_info.density_bytes
            cap_source = "SFDP"
        elif jedec_cap is not None:
            capacity = jedec_cap
            cap_source = "JEDEC"
        else:
            capacity = None
            cap_source = "unknown"

        plan = choose_addressing(capacity, sfdp_info, mfr)
        info = {
            "bank": bank,
            "mfr": mfr,
            "mem_type": mem_type,
            "cap_code": cap_code,
            "capacity": capacity,
            "capacity_source": cap_source,
            "sfdp": sfdp_info,
            "plan": plan,
        }
        self._addr_info = info
        return info

    def _check_bounds(self, addr: int, length: int, info: dict):
        if addr < 0 or length < 0:
            raise ValueError(f"Negative address/length: addr={addr}, len={length}")
        capacity = info.get("capacity")
        if capacity is not None and (addr + length) > capacity:
            raise ValueError(
                f"Range 0x{addr:X}..0x{addr + length:X} exceeds flash capacity "
                f"0x{capacity:X} ({capacity // (1024 * 1024)} MiB)"
            )

    def _enter_b7_if_needed(self, plan: AddressingPlan):
        if plan.use_b7_wrap:
            self.qspi_cmd(0x06, b'')  # WREN
            self.qspi_cmd(0xB7, b'')  # Enter 4-Byte Address Mode

    def _exit_b7_if_needed(self, plan: AddressingPlan):
        if plan.use_b7_wrap:
            self.qspi_cmd(0xE9, b'')  # Exit 4-Byte Address Mode

    def flash_info(self) -> dict:
        """Read-only: print JEDEC ID, capacity, source, and selected addressing mode."""
        info = self.detect_addressing(force=True)
        cap = info["capacity"]
        cap_str = f"{cap // (1024 * 1024)} MiB ({cap} bytes)" if cap else "unknown"
        plan: AddressingPlan = info["plan"]
        print(
            f"JEDEC ID: Bank {info['bank']} 0x{info['mfr']:02X} 0x{info['mem_type']:02X} 0x{info['cap_code']:02X}"
        )
        db_chip = (
            lookup_spi_flash(info['mfr'], info['mem_type'], info['cap_code'])
            if info['bank'] == 1
            else None
        )
        if db_chip:
            v = db_chip.get("voltage")
            v_str = f"{v/1000:.1f}V" if v else "unknown"
            warn = " ⚠ NON-3.3V!" if v and v != 3300 else ""
            print(f"Chip DB:  {db_chip['name']} ({v_str}){warn}")
        print(f"Capacity: {cap_str} (source: {info['capacity_source']})")
        sfdp: Optional[SfdpInfo] = info['sfdp']
        if sfdp is not None:
            modes = [
                label
                for flag, label in (
                    (sfdp.supports_112, "1-1-2"),
                    (sfdp.supports_122, "1-2-2"),
                    (sfdp.supports_114, "1-1-4"),
                    (sfdp.supports_144, "1-4-4"),
                )
                if flag
            ]
            erase_sizes = sorted({s for s, _ in sfdp.erase_types})
            erase_str = "/".join(f"{s // 1024}K" if s >= 1024 else f"{s}B" for s in erase_sizes) or "n/a"
            print(
                f"SFDP:     v{sfdp.sfdp_rev or '?'} "
                f"(page={sfdp.page_size or '?'}B, erase={erase_str}, "
                f"modes={','.join(modes) or '1-1-1'}, 4BAIT={'yes' if sfdp.has_4bait else 'no'})"
            )
        else:
            print("SFDP:     no")
        print(f"Mode:     {plan.mode} (addr_len={plan.addr_len}, b7_wrap={plan.use_b7_wrap})")
        return info


    def flash_dump(self, addr: int, length: int, out_path: str) -> str:
        """Read-only: dump flash range via DMA streaming read (0x2A) and print sha256."""
        info = self.detect_addressing()
        self._check_bounds(addr, length, info)
        plan: AddressingPlan = info["plan"]

        h = hashlib.sha256()
        self.qspi_set_mode(0)
        self._enter_b7_if_needed(plan)
        try:
            with open(out_path, "wb") as f:
                def handle_chunk(chunk: bytes):
                    f.write(chunk)
                    h.update(chunk)

                self.qspi_stream_read(plan, addr, length, handle_chunk)
        finally:
            self._exit_b7_if_needed(plan)

        digest = h.hexdigest()
        print(f"✓ Dumped {length} bytes from 0x{addr:X} to {out_path}")
        print(f"SHA256: {digest}")
        return digest

    def flash_read(self, addr: int, length: int, show_data: bool = True) -> bytes:
        """Read data from flash using detected addressing mode"""
        info = self.detect_addressing()
        self._check_bounds(addr, length, info)
        plan: AddressingPlan = info["plan"]

        self.qspi_set_mode(0)  # Use standard mode for reliability
        self._enter_b7_if_needed(plan)
        try:
            data = self.qspi_read(plan.opcodes["read"], addr, plan.addr_len, 0, length)
        finally:
            self._exit_b7_if_needed(plan)

        if show_data and data:
            print(f"✓ Read {len(data)} bytes from 0x{addr:06X}")
            # Show hex dump (first 64 bytes)
            for i in range(0, min(len(data), 64), 16):
                hex_str = ' '.join(f'{b:02X}' for b in data[i:i+16])
                ascii_str = ''.join(chr(b) if 32 <= b < 127 else '.' for b in data[i:i+16])
                print(f"  {addr+i:06X}: {hex_str:<48} {ascii_str}")
            if len(data) > 64:
                print(f"  ... ({len(data) - 64} more bytes)")

        return data
    
    def flash_erase_sector(self, addr: int) -> bool:
        """Erase 4KB sector"""
        info = self.detect_addressing()
        sector_addr = align_addr(addr, 4096)
        self._check_bounds(sector_addr, 4096, info)
        plan: AddressingPlan = info["plan"]

        self.qspi_set_mode(0)  # Standard mode
        print(f"Erasing sector at 0x{sector_addr:06X} (4KB)...")

        if not self.flash_write_enable():
            return False

        cmd, addr_bytes = build_erase_cmd(plan, sector_addr, "sector")
        self._enter_b7_if_needed(plan)
        try:
            self.qspi_cmd(cmd, addr_bytes)
        finally:
            self._exit_b7_if_needed(plan)

        # Wait for erase to complete (typically 45-400ms)
        if self.flash_wait_busy(10000):  # 10 second timeout
            print(f"✓ Sector erased at 0x{sector_addr:06X}")
            return True
        return False
    
    def flash_erase_block(self, addr: int, size_kb: int = 64) -> bool:
        """Erase 32KB or 64KB block"""
        info = self.detect_addressing()
        erase_type = "block32" if size_kb == 32 else "block64"
        block_size = 32768 if size_kb == 32 else 65536
        block_addr = align_addr(addr, block_size)
        self._check_bounds(block_addr, block_size, info)
        plan: AddressingPlan = info["plan"]

        self.qspi_set_mode(0)
        print(f"Erasing {size_kb}KB block at 0x{block_addr:06X}...")

        if not self.flash_write_enable():
            return False

        cmd, addr_bytes = build_erase_cmd(plan, block_addr, erase_type)
        self._enter_b7_if_needed(plan)
        try:
            self.qspi_cmd(cmd, addr_bytes)
        finally:
            self._exit_b7_if_needed(plan)

        if self.flash_wait_busy(30000):  # 30 second timeout
            print(f"✓ {size_kb}KB block erased at 0x{block_addr:06X}")
            return True
        return False
    
    def flash_chip_erase(self) -> bool:
        """Erase entire chip (DANGEROUS!)"""
        self.qspi_set_mode(0)
        print("⚠ CHIP ERASE - This will take 40-200 seconds!")
        
        if not self.flash_write_enable():
            return False
        
        self.qspi_cmd(0xC7, b'')  # Chip Erase
        
        print("Erasing chip... (please wait)")
        if self.flash_wait_busy(300000):  # 5 minute timeout
            print("✓ Chip erased!")
            return True
        return False
    
    def flash_write_page(self, addr: int, data: bytes) -> bool:
        """Write up to 256 bytes (one page)"""
        info = self.detect_addressing()
        if len(data) > 256:
            data = data[:256]
        self._check_bounds(addr, len(data), info)
        plan: AddressingPlan = info["plan"]

        self.qspi_set_mode(0)  # Standard mode for write
        write_addr = addr

        if not self.flash_write_enable():
            return False

        # Format: [Cmd:1][AddrLen:1][Addr:3-4 (Little-Endian)][Data:N]
        payload = build_pp_payload(plan, write_addr, data)
        self._enter_b7_if_needed(plan)
        try:
            ok, _ = self.send_command(OpupCmd.QSPI_WRITE, payload)
        finally:
            self._exit_b7_if_needed(plan)

        if not ok:
            print("✗ QSPI_WRITE failed")
            return False

        if self.flash_wait_busy(5000):  # 5 second timeout (typ 0.4-3ms)
            print(f"✓ Wrote {len(data)} bytes at 0x{write_addr:06X}")
            return True
        return False
    
    def flash_write(self, addr: int, data: bytes, skip_ff: bool = True) -> bool:
        """Write data using QSPI_BULK_WRITE (0x2B) in 2048 B blocks."""
        info = self.detect_addressing()
        self._check_bounds(addr, len(data), info)
        plan: AddressingPlan = info["plan"]
        self.qspi_set_mode(0)

        total = len(data)
        if total == 0:
            return True
        written = 0
        prog_pages = 0
        block_size = 2048
        t0 = time.perf_counter()

        print(f"Writing {total} bytes starting at 0x{addr:06X} (bulk 0x2B)...")
        self._enter_b7_if_needed(plan)
        try:
            while written < total:
                chunk_size = min(block_size, total - written)
                chunk = data[written:written + chunk_size]
                ok, pages = self.qspi_bulk_write(
                    plan, addr + written, chunk, page_size=256, skip_ff=skip_ff
                )
                if not ok:
                    print(f"\n✗ Bulk write failed at 0x{addr + written:06X}")
                    return False
                written += chunk_size
                prog_pages += pages
                pct = (written * 100) // total
                print(f"\r  Progress: {pct}% ({written}/{total} bytes)", end='', flush=True)
        finally:
            self._exit_b7_if_needed(plan)

        dt = max(time.perf_counter() - t0, 1e-6)
        kibs = (total / 1024.0) / dt
        print()
        print(f"✓ Write complete: {written} bytes ({prog_pages} pages) in {dt:.2f}s ({kibs:.1f} KiB/s)")
        return True
    
    def flash_test_rw(self, addr: int = 0x100000):
        """Test read/write at a specific address"""
        print(f"\n=== Flash Read/Write Test at 0x{addr:06X} ===")
        
        # Read original data
        print("\n1. Reading original data...")
        original = self.flash_read(addr, 256, show_data=True)
        
        # Erase sector
        print("\n2. Erasing sector...")
        if not self.flash_erase_sector(addr):
            return False
        
        # Verify erase (should be all 0xFF)
        print("\n3. Verifying erase...")
        erased = self.flash_read(addr, 256, show_data=False)
        all_ff = all(b == 0xFF for b in erased)
        if all_ff:
            print("✓ Sector erased (all 0xFF)")
        else:
            print("✗ Erase verification failed!")
            return False
        
        # Write test pattern
        print("\n4. Writing test pattern...")
        test_data = bytes(range(256))  # 0x00-0xFF
        if not self.flash_write_page(addr, test_data):
            return False
        
        # Verify write
        print("\n5. Verifying write...")
        readback = self.flash_read(addr, 256, show_data=True)
        if readback == test_data:
            print("✓ Write verification PASSED!")
        else:
            print("✗ Write verification FAILED!")
            # Show differences
            for i, (expected, actual) in enumerate(zip(test_data, readback)):
                if expected != actual:
                    print(f"  Mismatch at offset {i}: expected 0x{expected:02X}, got 0x{actual:02X}")
            return False
        
        print("\n=== Read/Write Test PASSED! ===")
        return True
    
    def flash_benchmark(self, test_size_kb: int = 4, addr: int = 0x100000):
        """Benchmark read/write speed in all QSPI modes"""
        test_size = test_size_kb * 1024
        
        print(f"\n{'='*60}")
        print(f"  UniProg-X Flash Benchmark")
        print(f"  Chip: W25Q128 | Test Size: {test_size_kb}KB | Address: 0x{addr:06X}")
        print(f"{'='*60}")
        
        # First, detect chip
        print("\n📟 Detecting flash chip...")
        self.qspi_set_mode(0)
        jedec = self.qspi_cmd(0x9F, b'\x00\x00\x00')
        if len(jedec) >= 3:
            mfg, dev_h, dev_l = jedec[0], jedec[1], jedec[2]
            print(f"   Manufacturer: 0x{mfg:02X} | Device: 0x{dev_h:02X}{dev_l:02X}")
        
        # Prepare test data
        test_data = bytes(range(256)) * (test_size // 256)
        
        # Define modes to test
        modes = [
            (0, "Standard (1-1-1)", 0x03, 0),      # Read, no dummy
            (0, "Fast Read (1-1-1)", 0x0B, 8),    # Fast Read, 8 dummy
            (1, "Dual Output (1-1-2)", 0x3B, 8),  # Dual Out
            (2, "Dual I/O (1-2-2)", 0xBB, 4),     # Dual I/O
            (3, "Quad Output (1-1-4)", 0x6B, 8),  # Quad Out
            (4, "Quad I/O (1-4-4)", 0xEB, 6),     # Quad I/O
        ]
        
        results = []
        
        # Erase test area first
        print(f"\n🗑️  Erasing {test_size_kb}KB at 0x{addr:06X}...")
        sectors = (test_size + 4095) // 4096
        erase_start = time.time()
        for i in range(sectors):
            sector_addr = addr + (i * 4096)
            self.qspi_set_mode(0)
            if not self.flash_write_enable():
                print("   Erase failed!")
                return
            self.qspi_cmd(0x20, bytes([
                (sector_addr >> 16) & 0xFF,
                (sector_addr >> 8) & 0xFF,
                sector_addr & 0xFF
            ]))
            self.flash_wait_busy(10000)
        erase_time = time.time() - erase_start
        print(f"   Erase: {erase_time:.2f}s ({test_size_kb / erase_time:.1f} KB/s)")
        
        # Write test data (standard mode only for now)
        print(f"\n📝 Writing {test_size_kb}KB test pattern...")
        self.qspi_set_mode(0)
        write_start = time.time()
        pages = test_size // 256
        for i in range(pages):
            page_addr = addr + (i * 256)
            page_data = test_data[i*256:(i+1)*256]
            
            if not self.flash_write_enable():
                print("   Write failed (WREN)!")
                return
            
            # Use QSPI_WRITE for large payload (address Little-Endian for firmware)
            payload = bytes([
                0x02,  # Page Program
                3,     # AddrLen
                page_addr & 0xFF,          # LSB first
                (page_addr >> 8) & 0xFF,
                (page_addr >> 16) & 0xFF   # MSB last
            ]) + page_data
            
            self.send_command(OpupCmd.QSPI_WRITE, payload)
            self.flash_wait_busy(5000)
            
            # Progress
            pct = ((i + 1) * 100) // pages
            print(f"\r   Progress: {pct}%", end='', flush=True)
        
        write_time = time.time() - write_start
        write_speed = test_size / write_time / 1024
        print(f"\n   Write: {write_time:.2f}s ({write_speed:.1f} KB/s)")
        results.append(("Write (Standard)", write_time, write_speed))
        
        # Benchmark READ in each mode
        print(f"\n📖 Reading {test_size_kb}KB in each mode...")
        
        for mode, mode_name, read_cmd, dummy in modes:
            self.qspi_set_mode(mode)
            
            # Read data
            read_start = time.time()
            read_data = b''
            
            # Read in chunks (256 bytes per QSPI_READ)
            chunks = test_size // 256
            for i in range(chunks):
                chunk_addr = addr + (i * 256)
                # Build QSPI_READ payload (address Little-Endian for firmware)
                payload = bytes([
                    read_cmd,  # Command
                    3,         # AddrLen
                    chunk_addr & 0xFF,          # LSB first
                    (chunk_addr >> 8) & 0xFF,
                    (chunk_addr >> 16) & 0xFF,  # MSB last
                    dummy,     # Dummy cycles
                    0, 1       # ReadLen = 256 (little endian)
                ])
                ok, data = self.send_command(OpupCmd.QSPI_READ, payload)
                if ok:
                    read_data += data
            
            read_time = time.time() - read_start
            read_speed = test_size / read_time / 1024
            
            # Verify data
            verified = read_data == test_data
            status = "✓" if verified else "✗"
            
            print(f"   {mode_name:24} | {read_time:6.2f}s | {read_speed:6.1f} KB/s | {status}")
            results.append((f"Read {mode_name}", read_time, read_speed, verified))
        
        # Summary
        print(f"\n{'='*60}")
        print("  BENCHMARK SUMMARY")
        print(f"{'='*60}")
        print(f"  {'Operation':<30} {'Time':>8} {'Speed':>10}")
        print(f"  {'-'*50}")
        for r in results:
            name = r[0]
            t = r[1]
            speed = r[2]
            verified = r[3] if len(r) > 3 else True
            status = " ✓" if verified else " ✗"
            print(f"  {name:<30} {t:>7.2f}s {speed:>8.1f} KB/s{status}")
        print(f"{'='*60}")
        
        # Reset to standard mode
        self.qspi_set_mode(0)
        return results
    
