import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from flash_addr import (  # noqa: E402
    SFDP_ID_4BAIT,
    SFDP_ID_BFPT,
    capacity_from_jedec,
    choose_addressing,
    parse_jedec_id,
    parse_sfdp,
)


def make_sfdp(tables):
    """Build a synthetic JESD216 SFDP blob from [(param_id, dwords), ...]."""
    hdr = bytearray()
    hdr += b"SFDP"
    hdr += bytes([0x06, 0x01, len(tables) - 1, 0xFF])

    ptr = 8 + len(tables) * 8
    body = bytearray()
    for param_id, dwords in tables:
        id_lsb = param_id & 0xFF
        id_msb = (param_id >> 8) & 0xFF
        hdr += bytes([
            id_lsb,
            0x00,
            0x01,
            len(dwords),
            ptr & 0xFF,
            (ptr >> 8) & 0xFF,
            (ptr >> 16) & 0xFF,
            id_msb,
        ])
        for dw in dwords:
            body += struct.pack("<I", dw)
        ptr += len(dwords) * 4
    return bytes(hdr + body)


class TestFlashAddr(unittest.TestCase):
    def test_capacity_from_jedec(self):
        self.assertEqual(capacity_from_jedec(0xEF, 0x40, 0x18), 16 * 1024 * 1024)
        self.assertEqual(capacity_from_jedec(0xEF, 0x40, 0x19), 32 * 1024 * 1024)
        self.assertEqual(capacity_from_jedec(0xEF, 0x40, 0x17), 8 * 1024 * 1024)
        self.assertIsNone(capacity_from_jedec(0xEF, 0x40, 0x00))
        self.assertIsNone(capacity_from_jedec(0xEF, 0x40, 0xFF))

    def test_parse_sfdp_3b_only(self):
        bfpt = [0] * 16
        bfpt[0] = 0 << 17  # 3B-only
        bfpt[1] = (16 * 1024 * 1024 * 8) - 1  # 128 Mbit = 16 MiB
        blob = make_sfdp([(SFDP_ID_BFPT, bfpt)])
        info = parse_sfdp(blob)
        self.assertIsNotNone(info)
        self.assertEqual(info.address_bytes, 3)
        self.assertEqual(info.address_mode_bits, 0)
        self.assertEqual(info.density_bytes, 16 * 1024 * 1024)
        self.assertFalse(info.has_4bait)
        self.assertFalse(info.enter_b7)

    def test_parse_sfdp_3or4_with_4bait(self):
        bfpt = [0] * 16
        bfpt[0] = 1 << 17  # 3- or 4-byte
        bfpt[1] = (32 * 1024 * 1024 * 8) - 1  # 256 Mbit = 32 MiB
        bait = [(1 << 0) | (1 << 6) | (1 << 9) | (1 << 10) | (1 << 11)]
        blob = make_sfdp([(SFDP_ID_BFPT, bfpt), (SFDP_ID_4BAIT, bait)])
        info = parse_sfdp(blob)
        self.assertIsNotNone(info)
        self.assertEqual(info.address_bytes, 4)
        self.assertEqual(info.density_bytes, 32 * 1024 * 1024)
        self.assertTrue(info.supports_all_4b_opcodes)

        plan = choose_addressing(32 * 1024 * 1024, info, 0x99)
        self.assertEqual(plan.mode, "4B_OPCODES")
        self.assertEqual(plan.addr_len, 4)
        self.assertEqual(plan.opcodes["read"], 0x13)
        self.assertEqual(plan.opcodes["pp"], 0x12)
        self.assertEqual(plan.opcodes["se4k"], 0x21)
        self.assertEqual(plan.opcodes["be64"], 0xDC)
        self.assertFalse(plan.use_b7_wrap)

    def test_parse_sfdp_4b_only_no_4bait_with_b7(self):
        bfpt = [0] * 16
        bfpt[0] = 2 << 17  # 4B-only
        bfpt[1] = (32 * 1024 * 1024 * 8) - 1
        bfpt[15] = 0x01 << 24  # B7h entry method
        blob = make_sfdp([(SFDP_ID_BFPT, bfpt)])
        info = parse_sfdp(blob)
        self.assertIsNotNone(info)
        self.assertEqual(info.address_bytes, 4)
        self.assertFalse(info.has_4bait)
        self.assertTrue(info.enter_b7)

        plan = choose_addressing(32 * 1024 * 1024, info, 0x99)
        self.assertEqual(plan.mode, "B7")
        self.assertEqual(plan.addr_len, 4)
        self.assertTrue(plan.use_b7_wrap)
        self.assertEqual(plan.opcodes["read"], 0x03)

    def test_gt_16mb_no_sfdp_known_mfr_uses_4b_opcodes(self):
        for mfr in (0xEF, 0xC8, 0xC2, 0x20, 0x01):
            plan = choose_addressing(32 * 1024 * 1024, None, mfr)
            self.assertEqual(plan.mode, "4B_OPCODES")
            self.assertEqual(plan.addr_len, 4)

    def test_gt_16mb_refuses_silent_3b_fallback(self):
        with self.assertRaises(ValueError):
            choose_addressing(32 * 1024 * 1024, None, 0x99)

        bfpt = [0] * 16
        bfpt[0] = 1 << 17
        bfpt[1] = (32 * 1024 * 1024 * 8) - 1
        info = parse_sfdp(make_sfdp([(SFDP_ID_BFPT, bfpt)]))
        with self.assertRaises(ValueError):
            choose_addressing(32 * 1024 * 1024, info, 0xEF)

    def test_parse_jedec_id_banks(self):
        # Bank 1 (no 0x7F prefix)
        j1 = parse_jedec_id(bytes([0xEF, 0x40, 0x18, 0x00]))
        self.assertIsNotNone(j1)
        self.assertEqual((j1.bank, j1.mfr, j1.mem_type, j1.cap_code), (1, 0xEF, 0x40, 0x18))

        # Bank 2 (single 0x7F prefix)
        j2 = parse_jedec_id(bytes([0x7F, 0x9D, 0x60, 0x18]))
        self.assertIsNotNone(j2)
        self.assertEqual((j2.bank, j2.mfr, j2.mem_type, j2.cap_code), (2, 0x9D, 0x60, 0x18))

        # Bank 9 (eight 0x7F prefixes)
        j9 = parse_jedec_id(bytes([0x7F] * 8 + [0x1C, 0x70, 0x17]))
        self.assertIsNotNone(j9)
        self.assertEqual((j9.bank, j9.mfr, j9.mem_type, j9.cap_code), (9, 0x1C, 0x70, 0x17))

        # Invalid responses
        self.assertIsNone(parse_jedec_id(b""))
        self.assertIsNone(parse_jedec_id(bytes([0x00, 0x00, 0x00])))
        self.assertIsNone(parse_jedec_id(bytes([0xFF, 0xFF, 0xFF])))
        self.assertIsNone(parse_jedec_id(bytes([0x7F] * 6)))

    def test_parse_sfdp_extended_fields(self):
        bfpt = [0] * 16
        bfpt[0] = (1 << 16) | (1 << 20) | (1 << 21) | (1 << 22)  # 1-1-2, 1-2-2, 1-4-4, 1-1-4
        bfpt[1] = (16 * 1024 * 1024 * 8) - 1
        bfpt[7] = (0x0C << 0) | (0x20 << 8) | (0x0F << 16) | (0x52 << 24)  # 4K/0x20, 32K/0x52
        bfpt[8] = (0x10 << 0) | (0xD8 << 8)  # 64K/0xD8
        bfpt[10] = 8 << 4  # 256B page size
        bfpt[14] = 2 << 20  # QE requirement = 2
        info = parse_sfdp(make_sfdp([(SFDP_ID_BFPT, bfpt)]))
        self.assertIsNotNone(info)
        self.assertEqual(info.sfdp_rev, "1.6")
        self.assertEqual(info.page_size, 256)
        self.assertEqual(info.erase_types, ((4096, 0x20), (32768, 0x52), (65536, 0xD8)))
        self.assertTrue(info.supports_112)
        self.assertTrue(info.supports_122)
        self.assertTrue(info.supports_114)
        self.assertTrue(info.supports_144)
        self.assertEqual(info.qe_requirement, 2)


if __name__ == "__main__":
    unittest.main()
