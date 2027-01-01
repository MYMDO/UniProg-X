import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from chipdb import load_spi_flash_db, lookup_spi_flash  # noqa: E402


class TestChipDb(unittest.TestCase):
    def test_loads_spi_flash_db(self):
        chips = load_spi_flash_db()
        self.assertEqual(len(chips), 97)

    def test_lookup_w25q128(self):
        chip = lookup_spi_flash(0xEF, 0x40, 0x18)
        self.assertIsNotNone(chip)
        self.assertIn("W25Q128", chip["name"])
        self.assertEqual(chip["size"], 16 * 1024 * 1024)
        self.assertEqual(chip["voltage"], 3300)

    def test_lookup_unknown_returns_none(self):
        self.assertIsNone(lookup_spi_flash(0x99, 0xAA, 0x18))


if __name__ == "__main__":
    unittest.main()
