import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = json.loads((ROOT / "shared/protocol/opup_spec.json").read_text(encoding="utf-8"))


def _hex(val: str) -> int:
    return int(val, 16)


def _parse_cpp_enum(text: str) -> dict[str, int]:
    m = re.search(r"enum\s+OpupCmd\s*:\s*uint8_t\s*\{([^}]*)\}", text, re.S)
    assert m, "enum OpupCmd not found in OPUP.h"
    return {
        name: int(num, 16)
        for name, num in re.findall(r"\b([A-Z0-9_]+)\s*=\s*(0x[0-9A-Fa-f]+)", m.group(1))
    }


def _parse_cpp_defines(text: str, prefix: str) -> dict[str, int]:
    return {
        name: int(num, 16)
        for name, num in re.findall(rf"#define\s+({prefix}[A-Z0-9_]+)\s+(0x[0-9A-Fa-f]+)", text)
    }


def _parse_ts_enum(text: str) -> dict[str, int]:
    m = re.search(r"export\s+enum\s+OpupCmd\s*\{([^}]*)\}", text, re.S)
    assert m, "export enum OpupCmd not found in opup.ts"
    return {
        name: int(num, 16)
        for name, num in re.findall(r"\b([A-Z0-9_]+)\s*=\s*(0x[0-9A-Fa-f]+)", m.group(1))
    }


def _parse_py_class(text: str) -> dict[str, int]:
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line.strip() == "class OpupCmd:"), None)
    assert start is not None, "class OpupCmd not found in opup_client.py"
    block = []
    for line in lines[start + 1 :]:
        if line.strip() and not line[0].isspace():
            break
        block.append(line)
    return {
        name: int(num, 16)
        for name, num in re.findall(r"\b([A-Z0-9_]+)\s*=\s*(0x[0-9A-Fa-f]+)", "\n".join(block))
    }


def _parse_protocol_md(text: str) -> dict[str, int]:
    return {
        name: int(num, 16)
        for num, name in re.findall(r"^###\s+(0x[0-9A-Fa-f]+):\s+([A-Z0-9_]+)\b", text, re.M)
    }


class TestProtocolSync(unittest.TestCase):
    def test_firmware_matches_spec(self):
        text = (ROOT / "firmware/src/protocol/OPUP.h").read_text(encoding="utf-8")
        expected_cmds = {k: _hex(v) for k, v in SPEC["commands"].items()}
        expected_errs = {k: _hex(v) for k, v in SPEC["errors"].items()}
        expected_flags = {k: _hex(v) for k, v in SPEC["flags"].items()}

        self.assertEqual(_parse_cpp_enum(text), expected_cmds)
        self.assertEqual(_parse_cpp_defines(text, "OPUP_ERR_"), expected_errs)
        self.assertEqual(_parse_cpp_defines(text, "OPUP_FLAG_"), expected_flags)

    def test_web_matches_spec(self):
        text = (ROOT / "web-client/src/lib/opup.ts").read_text(encoding="utf-8")
        expected_cmds = {k: _hex(v) for k, v in SPEC["commands"].items()}
        self.assertEqual(_parse_ts_enum(text), expected_cmds)

    def test_cli_matches_spec(self):
        text = (ROOT / "cli/opup_client.py").read_text(encoding="utf-8")
        expected_cmds = {k: _hex(v) for k, v in SPEC["commands"].items()}
        self.assertEqual(_parse_py_class(text), expected_cmds)

    def test_protocol_md_documents_all_commands(self):
        text = (ROOT / "protocol.md").read_text(encoding="utf-8")
        md_cmds = _parse_protocol_md(text)
        expected_cmds = {k: _hex(v) for k, v in SPEC["commands"].items()}
        for name, code in expected_cmds.items():
            self.assertIn(name, md_cmds, f"Missing {name} (0x{code:02X}) in protocol.md")
            self.assertEqual(md_cmds[name], code, f"Mismatch for {name} in protocol.md")


if __name__ == "__main__":
    unittest.main()
