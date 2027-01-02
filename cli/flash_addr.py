"""Pure SPI NOR flash addressing helpers (JEDEC ID + SFDP JESD216).

No serial or hardware imports are used here so unit tests run standalone.
"""

from dataclasses import dataclass
from typing import Dict, Optional, Tuple

SIXTEEN_MIB = 16 * 1024 * 1024

# Manufacturers whose >16 MB parts widely support standard 4-byte opcodes
# (13h/12h/21h/5Ch/DCh) even when SFDP is unavailable.
KNOWN_4B_OPCODE_MFRS = {0xEF, 0xC8, 0xC2, 0x20, 0x01}

# JESD216 parameter table IDs (MSB:LSB -> 16-bit LE value in header).
SFDP_ID_BFPT = 0xFF00
SFDP_ID_4BAIT = 0xFF84

OPCODES_3B: Dict[str, int] = {
    "read": 0x03,
    "pp": 0x02,
    "se4k": 0x20,
    "be32": 0x52,
    "be64": 0xD8,
}

OPCODES_4B: Dict[str, int] = {
    "read": 0x13,
    "pp": 0x12,
    "se4k": 0x21,
    "be32": 0x5C,
    "be64": 0xDC,
}


@dataclass(frozen=True)
class JedecId:
    """Decoded JEDEC 0x9F ID with JEP106 0x7F continuation-bank count."""

    bank: int  # 1-based bank (1 = no 0x7F prefix)
    mfr: int
    mem_type: int
    cap_code: int
    raw: bytes


def parse_jedec_id(raw: bytes) -> Optional[JedecId]:
    """Decode JEDEC 0x9F response with optional leading 0x7F continuation bytes."""
    if not raw or len(raw) < 3:
        return None
    cont = 0
    while cont <= len(raw) - 3 and raw[cont] == 0x7F:
        cont += 1
    if cont + 3 > len(raw):
        return None
    mfr, mem_type, cap_code = raw[cont], raw[cont + 1], raw[cont + 2]
    if mfr in (0x00, 0xFF, 0x7F):
        return None
    if mem_type == 0xFF and cap_code == 0xFF:
        return None
    return JedecId(
        bank=cont + 1,
        mfr=mfr,
        mem_type=mem_type,
        cap_code=cap_code,
        raw=bytes(raw),
    )


@dataclass(frozen=True)
class SfdpInfo:
    """Parsed subset of JESD216 SFDP tables."""

    address_bytes: Optional[int] = None  # 3, 4, or None (0=3B-only, 1=3or4, 2=4B-only)
    address_mode_bits: Optional[int] = None  # Raw BFPT DWORD1 bits[18:17]
    density_bytes: Optional[int] = None  # From BFPT DWORD2
    enter_b7: bool = False  # BFPT DWORD16 bit[24] (enter 4B via B7h instruction)
    has_4bait: bool = False
    supports_13h: bool = False  # 4BAIT DWORD1 bit 0 (Read Data 13h)
    supports_12h: bool = False  # 4BAIT DWORD1 bit 6 (Page Program 12h)
    supports_21h: bool = False  # 4BAIT DWORD1 bit 9 (4KB Erase 21h)
    supports_5ch: bool = False  # 4BAIT DWORD1 bit 10 (32KB Erase 5Ch)
    supports_dch: bool = False  # 4BAIT DWORD1 bit 11 (64KB Erase DCh)
    sfdp_rev: Optional[str] = None
    page_size: Optional[int] = None  # BFPT DWORD11 bits[7:4]
    erase_types: Tuple[Tuple[int, int], ...] = ()  # ((size_bytes, opcode), ...)
    supports_112: bool = False  # BFPT DWORD1 bit 16
    supports_122: bool = False  # BFPT DWORD1 bit 20
    supports_114: bool = False  # BFPT DWORD1 bit 22
    supports_144: bool = False  # BFPT DWORD1 bit 21
    qe_requirement: Optional[int] = None  # BFPT DWORD15 bits[22:20]

    @property
    def supports_all_4b_opcodes(self) -> bool:
        return (
            self.has_4bait
            and self.supports_13h
            and self.supports_12h
            and self.supports_21h
            and self.supports_dch
        )


@dataclass(frozen=True)
class AddressingPlan:
    mode: str  # '3B', '4B_OPCODES', or 'B7'
    addr_len: int  # 3 or 4 bytes on the wire
    opcodes: Dict[str, int]
    use_b7_wrap: bool = False  # Wrap op with 06h+B7h before and E9h after


def capacity_from_jedec(mfr: int, mem_type: int, cap_code: int) -> Optional[int]:
    """Return flash capacity in bytes from JEDEC 9Fh ID bytes, or None."""
    _ = (mfr, mem_type)
    if 0x10 <= cap_code <= 0x22:
        return 1 << cap_code
    return None


def _read_u32_le(blob: bytes, offset: int) -> Optional[int]:
    if offset + 4 > len(blob):
        return None
    return (
        blob[offset]
        | (blob[offset + 1] << 8)
        | (blob[offset + 2] << 16)
        | (blob[offset + 3] << 24)
    )


def parse_sfdp(blob: bytes) -> Optional[SfdpInfo]:
    """Parse SFDP header, BFPT (0xFF00), and 4BAIT (0xFF84) per JESD216.

    Header layout (8 bytes):
      [0:4] Signature 'SFDP' (0x53 0x46 0x44 0x50)
      [4]   Minor revision
      [5]   Major revision
      [6]   NPH (number of parameter headers minus 1)
      [7]   Access protocol (0xFF)

    Parameter header (8 bytes each, starting at offset 8):
      [0]   ID LSB
      [1]   Table minor revision
      [2]   Table major revision
      [3]   Table length in DWORDs (32-bit words)
      [4:7] Table pointer (24-bit LE byte offset into SFDP space)
      [7]   ID MSB

    BFPT (ID = 0xFF00) fields used:
      DWORD1 bits[18:17]: Address Bytes
        00 = 3-byte only
        01 = 3- or 4-byte
        10 = 4-byte only
      DWORD2: Flash Memory Density
        If bit 31 == 0: density in bits = (DWORD2 + 1)
        If bit 31 == 1: density in bits = 1 << (DWORD2 & 0x7FFFFFFF)
      DWORD16 bits[31:24] (JESD216B+): 4-byte address entry methods
        bit 24 (bit 0 of byte 3) = Issue instruction B7h (without WREN)
        bit 25 (bit 1 of byte 3) = Issue WREN (06h) then B7h

    4BAIT (ID = 0xFF84) DWORD1 fields used:
      bit 0  = 13h (Read Data)
      bit 6  = 12h (Page Program)
      bit 9  = 21h (4KB Sector Erase / Type 1)
      bit 10 = 5Ch (32KB Block Erase / Type 2)
      bit 11 = DCh (64KB Block Erase / Type 3)
    """
    if not blob or len(blob) < 8 or blob[:4] != b"SFDP":
        return None

    sfdp_rev = f"{blob[5]}.{blob[4]}"
    nph = blob[6] + 1
    address_mode_bits: Optional[int] = None
    address_bytes: Optional[int] = None
    density_bytes: Optional[int] = None
    page_size: Optional[int] = None
    erase_types_list = []
    supports_112 = supports_122 = supports_114 = supports_144 = False
    qe_requirement: Optional[int] = None
    enter_b7 = False
    has_4bait = False
    s13 = s12 = s21 = s5c = sdc = False

    for i in range(nph):
        hdr_off = 8 + i * 8
        if hdr_off + 8 > len(blob):
            break
        id_lsb = blob[hdr_off]
        dword_len = blob[hdr_off + 3]
        ptr = (
            blob[hdr_off + 4]
            | (blob[hdr_off + 5] << 8)
            | (blob[hdr_off + 6] << 16)
        )
        id_msb = blob[hdr_off + 7]
        param_id = (id_msb << 8) | id_lsb

        if param_id == SFDP_ID_BFPT and dword_len >= 2:
            dw1 = _read_u32_le(blob, ptr + 0)
            dw2 = _read_u32_le(blob, ptr + 4)
            if dw1 is not None:
                address_mode_bits = (dw1 >> 17) & 0x3
                if address_mode_bits == 0:
                    address_bytes = 3
                elif address_mode_bits in (1, 2):
                    address_bytes = 4
                supports_112 = bool(dw1 & (1 << 16))
                supports_122 = bool(dw1 & (1 << 20))
                supports_144 = bool(dw1 & (1 << 21))
                supports_114 = bool(dw1 & (1 << 22))
            if dw2 is not None:
                if dw2 & 0x80000000:
                    exp = dw2 & 0x7FFFFFFF
                    if exp >= 3 and exp <= 40:
                        density_bytes = (1 << exp) // 8
                else:
                    density_bytes = (dw2 + 1) // 8
            if dword_len >= 9:
                dw8 = _read_u32_le(blob, ptr + 7 * 4)
                dw9 = _read_u32_le(blob, ptr + 8 * 4)
                for dw in (dw8, dw9):
                    if dw is None:
                        continue
                    for shift in (0, 16):
                        size_exp = (dw >> shift) & 0xFF
                        opcode = (dw >> (shift + 8)) & 0xFF
                        if 0 < size_exp < 31 and opcode not in (0x00, 0xFF):
                            erase_types_list.append((1 << size_exp, opcode))
            if dword_len >= 11:
                dw11 = _read_u32_le(blob, ptr + 10 * 4)
                if dw11 is not None:
                    page_exp = (dw11 >> 4) & 0x0F
                    if 0 < page_exp <= 16:
                        page_size = 1 << page_exp
            if dword_len >= 15:
                dw15 = _read_u32_le(blob, ptr + 14 * 4)
                if dw15 is not None:
                    qe_requirement = (dw15 >> 20) & 0x07
            if dword_len >= 16:
                dw16 = _read_u32_le(blob, ptr + 15 * 4)
                if dw16 is not None:
                    entry_methods = (dw16 >> 24) & 0xFF
                    # bit 0 = B7h without WREN, bit 1 = WREN + B7h
                    enter_b7 = bool(entry_methods & 0x03)

        elif param_id == SFDP_ID_4BAIT and dword_len >= 1:
            dw1 = _read_u32_le(blob, ptr + 0)
            if dw1 is not None:
                has_4bait = True
                s13 = bool(dw1 & (1 << 0))
                s12 = bool(dw1 & (1 << 6))
                s21 = bool(dw1 & (1 << 9))
                s5c = bool(dw1 & (1 << 10))
                sdc = bool(dw1 & (1 << 11))

    return SfdpInfo(
        address_bytes=address_bytes,
        address_mode_bits=address_mode_bits,
        density_bytes=density_bytes,
        enter_b7=enter_b7,
        has_4bait=has_4bait,
        supports_13h=s13,
        supports_12h=s12,
        supports_21h=s21,
        supports_5ch=s5c,
        supports_dch=sdc,
        sfdp_rev=sfdp_rev,
        page_size=page_size,
        erase_types=tuple(erase_types_list),
        supports_112=supports_112,
        supports_122=supports_122,
        supports_114=supports_114,
        supports_144=supports_144,
        qe_requirement=qe_requirement,
    )


def choose_addressing(
    capacity: Optional[int], sfdp_info: Optional[SfdpInfo], mfr: int
) -> AddressingPlan:
    """Select addressing mode and opcodes.

    Policy:
      - capacity <= 16 MiB: '3B' with standard opcodes (03/02/20/52/D8).
      - capacity > 16 MiB:
          1. '4B_OPCODES' (13/12/21/5C/DC) if 4BAIT confirms support OR SFDP is
             unavailable and mfr is in KNOWN_4B_OPCODE_MFRS.
          2. 'B7' (03/02/20/52/D8 wrapped with 06h+B7h / E9h) if BFPT allows it.
          3. Raise ValueError (never silently fall back to 3B for >=16 MiB).
      - capacity unknown: default to '3B' only when not forced >16 MiB.
    """
    if capacity is None or capacity <= SIXTEEN_MIB:
        return AddressingPlan(
            mode="3B",
            addr_len=3,
            opcodes=dict(OPCODES_3B),
            use_b7_wrap=False,
        )

    if sfdp_info is not None and sfdp_info.supports_all_4b_opcodes:
        return AddressingPlan(
            mode="4B_OPCODES",
            addr_len=4,
            opcodes=dict(OPCODES_4B),
            use_b7_wrap=False,
        )

    if sfdp_info is None and mfr in KNOWN_4B_OPCODE_MFRS:
        return AddressingPlan(
            mode="4B_OPCODES",
            addr_len=4,
            opcodes=dict(OPCODES_4B),
            use_b7_wrap=False,
        )

    if sfdp_info is not None and sfdp_info.enter_b7:
        return AddressingPlan(
            mode="B7",
            addr_len=4,
            opcodes=dict(OPCODES_3B),
            use_b7_wrap=True,
        )

    raise ValueError(
        f"Cannot safely select 4-byte addressing for {capacity // (1024 * 1024)} MiB "
        f"flash (mfr=0x{mfr:02X}, sfdp={'yes' if sfdp_info else 'no'})"
    )


def encode_addr_le(addr: int, addr_len: int) -> bytes:
    """Encode address in little-endian for OPUP QSPI_READ/QSPI_WRITE."""
    return bytes((addr >> (i * 8)) & 0xFF for i in range(addr_len))


def encode_addr_be(addr: int, addr_len: int) -> bytes:
    """Encode address in big-endian for raw SPI commands via QSPI_CMD."""
    return bytes((addr >> ((addr_len - 1 - i) * 8)) & 0xFF for i in range(addr_len))


def align_addr(addr: int, size_bytes: int) -> int:
    """Align address down to erase boundary without 24-bit truncation."""
    return addr & ~(size_bytes - 1)


def build_read_payload(plan: AddressingPlan, addr: int, length: int) -> bytes:
    """Return OPUP QSPI_READ payload for standard flash read."""
    return (
        bytes([plan.opcodes["read"], plan.addr_len])
        + encode_addr_le(addr, plan.addr_len)
        + bytes([0, length & 0xFF, (length >> 8) & 0xFF])
    )


def build_stream_read_payload(plan: AddressingPlan, addr: int, total_len: int) -> bytes:
    """Return OPUP QSPI_STREAM_READ (0x2A) payload for DMA double-buffered read."""
    return (
        bytes([plan.opcodes["read"], plan.addr_len])
        + encode_addr_le(addr, plan.addr_len)
        + bytes([
            0,
            total_len & 0xFF,
            (total_len >> 8) & 0xFF,
            (total_len >> 16) & 0xFF,
            (total_len >> 24) & 0xFF,
        ])
    )


def build_pp_payload(plan: AddressingPlan, addr: int, data: bytes) -> bytes:
    """Return OPUP QSPI_WRITE payload for Page Program."""
    return (
        bytes([plan.opcodes["pp"], plan.addr_len])
        + encode_addr_le(addr, plan.addr_len)
        + data
    )


def build_bulk_write_payload(
    plan: AddressingPlan,
    addr: int,
    data: bytes,
    page_size: int = 256,
    skip_ff: bool = True,
) -> bytes:
    """Return OPUP QSPI_BULK_WRITE (0x2B) payload for HW SPI0 multi-page write."""
    flags = 0x01 if skip_ff else 0x00
    return (
        bytes([plan.opcodes["pp"], plan.addr_len])
        + encode_addr_le(addr, plan.addr_len)
        + bytes([page_size & 0xFF, (page_size >> 8) & 0xFF, flags])
        + data
    )


def build_erase_cmd(plan: AddressingPlan, addr: int, erase_type: str = "sector") -> Tuple[int, bytes]:
    """Return (flash opcode, BE address bytes) for sector/block32/block64 erase."""
    if erase_type == "sector":
        return plan.opcodes["se4k"], encode_addr_be(align_addr(addr, 4096), plan.addr_len)
    if erase_type == "block32":
        return plan.opcodes["be32"], encode_addr_be(align_addr(addr, 32768), plan.addr_len)
    if erase_type == "block64":
        return plan.opcodes["be64"], encode_addr_be(align_addr(addr, 65536), plan.addr_len)
    raise ValueError(f"Unknown erase type: {erase_type}")
