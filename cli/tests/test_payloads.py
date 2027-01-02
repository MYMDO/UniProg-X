import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from flash_addr import (  # noqa: E402
    align_addr,
    build_bulk_write_payload,
    build_erase_cmd,
    build_pp_payload,
    build_read_payload,
    build_stream_read_payload,
    choose_addressing,
)


class TestPayloads(unittest.TestCase):
    def test_16mb_payloads_byte_exact(self):
        plan = choose_addressing(16 * 1024 * 1024, None, 0xEF)
        self.assertEqual(plan.mode, "3B")
        self.assertEqual(plan.addr_len, 3)

        # READ 0x03, addr=0x123456 (LE), dummy=0, len=256 (LE)
        self.assertEqual(
            build_read_payload(plan, 0x123456, 256),
            bytes([0x03, 3, 0x56, 0x34, 0x12, 0, 0x00, 0x01]),
        )

        # PP 0x02, addr=0x123456 (LE), data
        self.assertEqual(
            build_pp_payload(plan, 0x123456, b"\xDE\xAD\xBE\xEF"),
            bytes([0x02, 3, 0x56, 0x34, 0x12, 0xDE, 0xAD, 0xBE, 0xEF]),
        )

        # SE 0x20, addr aligned to 4KB (BE)
        cmd, addr_bytes = build_erase_cmd(plan, 0x123456, "sector")
        self.assertEqual(cmd, 0x20)
        self.assertEqual(addr_bytes, bytes([0x12, 0x30, 0x00]))

    def test_32mb_payloads_4byte_opcodes(self):
        plan = choose_addressing(32 * 1024 * 1024, None, 0xEF)
        self.assertEqual(plan.mode, "4B_OPCODES")
        self.assertEqual(plan.addr_len, 4)

        # READ 0x13, addr=0x01234567 (LE), dummy=0, len=512 (LE)
        self.assertEqual(
            build_read_payload(plan, 0x01234567, 512),
            bytes([0x13, 4, 0x67, 0x45, 0x23, 0x01, 0, 0x00, 0x02]),
        )

        # PP 0x12, addr=0x01234567 (LE), data
        self.assertEqual(
            build_pp_payload(plan, 0x01234567, b"\xCA\xFE"),
            bytes([0x12, 4, 0x67, 0x45, 0x23, 0x01, 0xCA, 0xFE]),
        )

        # SE 0x21, addr=0x01234567 aligned to 4KB -> 0x01234000 (BE)
        cmd, addr_bytes = build_erase_cmd(plan, 0x01234567, "sector")
        self.assertEqual(cmd, 0x21)
        self.assertEqual(addr_bytes, bytes([0x01, 0x23, 0x40, 0x00]))

        # align_addr preserves bits above bit 23
        self.assertEqual(align_addr(0x01234567, 4096), 0x01234000)
        self.assertEqual(align_addr(0x0123FFFF, 32768), 0x01238000)
        self.assertEqual(align_addr(0x0123FFFF, 65536), 0x01230000)

    def test_stream_read_payload(self):
        plan3 = choose_addressing(16 * 1024 * 1024, None, 0xEF)
        self.assertEqual(
            build_stream_read_payload(plan3, 0x001000, 10000),
            bytes([0x03, 3, 0x00, 0x10, 0x00, 0, 0x10, 0x27, 0x00, 0x00]),
        )
        plan4 = choose_addressing(32 * 1024 * 1024, None, 0xEF)
        self.assertEqual(
            build_stream_read_payload(plan4, 0x01234567, 0x100000),
            bytes([0x13, 4, 0x67, 0x45, 0x23, 0x01, 0, 0x00, 0x00, 0x10, 0x00]),
        )

    def test_bulk_write_payload(self):
        plan3 = choose_addressing(16 * 1024 * 1024, None, 0xEF)
        self.assertEqual(
            build_bulk_write_payload(plan3, 0x001000, b"\xAA\x55", page_size=256, skip_ff=True),
            bytes([0x02, 3, 0x00, 0x10, 0x00, 0x00, 0x01, 0x01, 0xAA, 0x55]),
        )
        plan4 = choose_addressing(32 * 1024 * 1024, None, 0xEF)
        self.assertEqual(
            build_bulk_write_payload(plan4, 0x01234567, b"\xDE\xAD", page_size=512, skip_ff=False),
            bytes([0x12, 4, 0x67, 0x45, 0x23, 0x01, 0x00, 0x02, 0x00, 0xDE, 0xAD]),
        )


if __name__ == "__main__":
    unittest.main()
