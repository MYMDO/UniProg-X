"""Lightweight loader for shared/chipdb JSON files (no external deps)."""

import json
from pathlib import Path
from typing import Dict, List, Optional

CHIPDB_DIR = Path(__file__).resolve().parents[1] / "shared" / "chipdb"

_SPI_CACHE: Optional[List[Dict]] = None


def load_spi_flash_db() -> List[Dict]:
    global _SPI_CACHE
    if _SPI_CACHE is None:
        path = CHIPDB_DIR / "spi_flash.json"
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            _SPI_CACHE = data.get("chips", [])
        else:
            _SPI_CACHE = []
    return _SPI_CACHE


def lookup_spi_flash(mfr: int, mem_type: int, cap_code: int) -> Optional[Dict]:
    """Find an SPI NOR flash entry by exact 3-byte JEDEC ID."""
    target = [f"{mfr:02X}", f"{mem_type:02X}", f"{cap_code:02X}"]
    for chip in load_spi_flash_db():
        jedec = [str(x).upper().zfill(2) for x in chip.get("jedec", [])]
        if jedec == target:
            return chip
    return None
