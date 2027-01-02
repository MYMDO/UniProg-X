import { SfdpInfo } from './sfdp';

export const SIXTEEN_MIB = 16 * 1024 * 1024;

// Manufacturers whose >16 MiB SPI NOR flash parts support standard 4-byte
// opcodes (13h Read, 12h Page Program).
export const KNOWN_4B_OPCODE_MFRS = new Set<number>([0xef, 0xc8, 0xc2, 0x20, 0x01]);

export interface FlashAddressing {
  mode: '3B' | '4B_OPCODES';
  addrLen: 3 | 4;
  readCmd: number;
  ppCmd: number;
}

/**
 * Choose SPI NOR flash addressing mode from chip capacity and JEDEC mfr ID.
 *
 * Policy (matches CLI):
 * - size <= 16 MiB: 3-byte addressing (0x03 read, 0x02 page program).
 * - size > 16 MiB: 4-byte opcodes (0x13 read, 0x12 page program) when jedecMfr
 *   is in KNOWN_4B_OPCODE_MFRS; otherwise throw (never silently fall back to 3B).
 */
export function chooseFlashAddressing(
  chipSize: number,
  jedecMfr?: number,
  sfdp?: SfdpInfo
): FlashAddressing {
  if (chipSize <= SIXTEEN_MIB) {
    return {
      mode: '3B',
      addrLen: 3,
      readCmd: 0x03,
      ppCmd: 0x02,
    };
  }

  if (sfdp?.supportsAll4bOpcodes) {
    return {
      mode: '4B_OPCODES',
      addrLen: 4,
      readCmd: 0x13,
      ppCmd: 0x12,
    };
  }

  if (jedecMfr !== undefined && KNOWN_4B_OPCODE_MFRS.has(jedecMfr)) {
    return {
      mode: '4B_OPCODES',
      addrLen: 4,
      readCmd: 0x13,
      ppCmd: 0x12,
    };
  }

  const mfrStr =
    jedecMfr !== undefined
      ? `0x${jedecMfr.toString(16).toUpperCase().padStart(2, '0')}`
      : 'unknown';
  throw new Error(
    `Cannot safely address ${Math.round(chipSize / (1024 * 1024))} MiB flash with manufacturer ${mfrStr} (refusing silent 3-byte fallback)`
  );
}

/** Build OPUP QSPI_READ payload: [Cmd:1][AddrLen:1][Addr:3-4 LE][Dummy:1][Len:2 LE]. */
export function buildQspiReadPayload(
  plan: FlashAddressing,
  addr: number,
  len: number,
  dummyCycles = 0
): Uint8Array {
  const payload = new Uint8Array(2 + plan.addrLen + 3);
  payload[0] = plan.readCmd;
  payload[1] = plan.addrLen;
  for (let i = 0; i < plan.addrLen; i++) {
    payload[2 + i] = (addr >>> (i * 8)) & 0xff;
  }
  payload[2 + plan.addrLen] = dummyCycles;
  payload[3 + plan.addrLen] = len & 0xff;
  payload[4 + plan.addrLen] = (len >>> 8) & 0xff;
  return payload;
}

/** Build OPUP QSPI_STREAM_READ (0x2A) payload: [Cmd:1][AddrLen:1][Addr:3-4 LE][Dummy:1][TotalLen:4 LE]. */
export function buildQspiStreamReadPayload(
  plan: FlashAddressing,
  addr: number,
  totalLen: number,
  dummyCycles = 0
): Uint8Array {
  const payload = new Uint8Array(2 + plan.addrLen + 5);
  payload[0] = plan.readCmd;
  payload[1] = plan.addrLen;
  for (let i = 0; i < plan.addrLen; i++) {
    payload[2 + i] = (addr >>> (i * 8)) & 0xff;
  }
  payload[2 + plan.addrLen] = dummyCycles;
  payload[3 + plan.addrLen] = totalLen & 0xff;
  payload[4 + plan.addrLen] = (totalLen >>> 8) & 0xff;
  payload[5 + plan.addrLen] = (totalLen >>> 16) & 0xff;
  payload[6 + plan.addrLen] = (totalLen >>> 24) & 0xff;
  return payload;
}

/** Build OPUP QSPI_WRITE payload: [Cmd:1][AddrLen:1][Addr:3-4 LE][Data:N]. */
export function buildQspiWritePayload(
  plan: FlashAddressing,
  addr: number,
  data: Uint8Array
): Uint8Array {
  const payload = new Uint8Array(2 + plan.addrLen + data.length);
  payload[0] = plan.ppCmd;
  payload[1] = plan.addrLen;
  for (let i = 0; i < plan.addrLen; i++) {
    payload[2 + i] = (addr >>> (i * 8)) & 0xff;
  }
  payload.set(data, 2 + plan.addrLen);
  return payload;
}

/**
 * Build OPUP QSPI_BULK_WRITE (0x2B) payload:
 * [Cmd:1][AddrLen:1][Addr:3-4 LE][PageSize:2 LE][Flags:1][Data:N].
 */
export function buildQspiBulkWritePayload(
  plan: FlashAddressing,
  addr: number,
  pageSize: number,
  skipFf: boolean,
  data: Uint8Array
): Uint8Array {
  const hdrLen = 2 + plan.addrLen + 3;
  const payload = new Uint8Array(hdrLen + data.length);
  payload[0] = plan.ppCmd;
  payload[1] = plan.addrLen;
  for (let i = 0; i < plan.addrLen; i++) {
    payload[2 + i] = (addr >>> (i * 8)) & 0xff;
  }
  const metaOff = 2 + plan.addrLen;
  payload[metaOff] = pageSize & 0xff;
  payload[metaOff + 1] = (pageSize >>> 8) & 0xff;
  payload[metaOff + 2] = skipFf ? 0x01 : 0x00;
  payload.set(data, hdrLen);
  return payload;
}
