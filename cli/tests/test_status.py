import io
import struct
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from uniprog import OPUPClient, calculate_crc32  # noqa: E402


class TestStatus(unittest.TestCase):
    def test_status_9_bytes(self):
        client = OPUPClient("/dev/null")
        payload = struct.pack("<BII", 0, 12345, 200000)
        buf = io.StringIO()
        with patch.object(client, "send_command", return_value=(True, payload)):
            with redirect_stdout(buf):
                ok = client.get_status()
        self.assertTrue(ok)
        out = buf.getvalue()
        self.assertIn("Idle", out)
        self.assertIn("12345ms", out)
        self.assertIn("200000 bytes", out)

    def test_status_5_bytes_fallback(self):
        client = OPUPClient("/dev/null")
        payload = struct.pack("<BI", 1, 5000)
        buf = io.StringIO()
        with patch.object(client, "send_command", return_value=(True, payload)):
            with redirect_stdout(buf):
                ok = client.get_status()
        self.assertTrue(ok)
        out = buf.getvalue()
        self.assertIn("Busy", out)
        self.assertIn("5000ms", out)
        self.assertNotIn("Free RAM", out)

    def test_status_short_fails(self):
        client = OPUPClient("/dev/null")
        with patch.object(client, "send_command", return_value=(True, b"\x00\x01")):
            self.assertFalse(client.get_status())

    def test_default_timeout_4s(self):
        client = OPUPClient("/dev/null")
        self.assertEqual(client.timeout, 4.0)

    def test_crc32_vector(self):
        self.assertEqual(calculate_crc32(b"123456789"), 0xCBF43926)


if __name__ == "__main__":
    unittest.main()
