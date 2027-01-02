/**
 * Generic JEDEC JEP106 0x7F continuation-bank ID decoder and
 * JESD216 SFDP (BFPT + 4BAIT) parser.
 *
 * No proprietary vendor name tables are embedded in this module.
 */

export const SFDP_ID_BFPT = 0xff00;
export const SFDP_ID_4BAIT = 0xff84;

export interface JedecId {
  bank: number; // 1-based JEP106 bank (1 = no 0x7F prefix)
  mfr: number;
  memType: number;
  capCode: number;
  raw: Uint8Array;
}

export interface SfdpEraseType {
  size: number;
  opcode: number;
}

export interface SfdpInfo {
  sfdpRev: string;
  densityBytes: number | null;
  addressModeBits: number | null;
  addressBytes: 3 | 4 | null;
  pageSize: number | null;
  sectorSize: number | null;
  blockSize: number | null;
  eraseTypes: SfdpEraseType[];
  supports112: boolean;
  supports122: boolean;
  supports114: boolean;
  supports144: boolean;
  qeRequirement: number | null;
  enterB7: boolean;
  has4bait: boolean;
  supports13h: boolean;
  supports12h: boolean;
  supports21h: boolean;
  supports5ch: boolean;
  supportsDch: boolean;
  supportsAll4bOpcodes: boolean;
}

/**
 * Decode a JEDEC 0x9F response with optional leading 0x7F continuation bytes.
 */
export function parseJedecId(raw: Uint8Array): JedecId | null {
  if (!raw || raw.length < 3) {
    return null;
  }

  let cont = 0;
  while (cont <= raw.length - 3 && raw[cont] === 0x7f) {
    cont++;
  }
  if (cont + 3 > raw.length) {
    return null;
  }

  const mfr = raw[cont];
  const memType = raw[cont + 1];
  const capCode = raw[cont + 2];

  if (mfr === 0x00 || mfr === 0xff || mfr === 0x7f) {
    return null;
  }
  if (mfr === 0x00 && memType === 0x00 && capCode === 0x00) {
    return null;
  }
  if (memType === 0xff && capCode === 0xff) {
    return null;
  }

  return {
    bank: cont + 1,
    mfr,
    memType,
    capCode,
    raw: new Uint8Array(raw),
  };
}

function readU32Le(blob: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > blob.length) {
    return null;
  }
  return (
    (blob[offset] |
      (blob[offset + 1] << 8) |
      (blob[offset + 2] << 16) |
      (blob[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Parse JESD216 SFDP header, BFPT (0xFF00), and 4BAIT (0xFF84).
 */
export function parseSfdp(blob: Uint8Array): SfdpInfo | null {
  if (
    !blob ||
    blob.length < 8 ||
    blob[0] !== 0x53 || // 'S'
    blob[1] !== 0x46 || // 'F'
    blob[2] !== 0x44 || // 'D'
    blob[3] !== 0x50 // 'P'
  ) {
    return null;
  }

  const sfdpRev = `${blob[5]}.${blob[4]}`;
  const nph = blob[6] + 1;

  let addressModeBits: number | null = null;
  let addressBytes: 3 | 4 | null = null;
  let densityBytes: number | null = null;
  let pageSize: number | null = null;
  const eraseTypes: SfdpEraseType[] = [];
  let supports112 = false;
  let supports122 = false;
  let supports114 = false;
  let supports144 = false;
  let qeRequirement: number | null = null;
  let enterB7 = false;
  let has4bait = false;
  let supports13h = false;
  let supports12h = false;
  let supports21h = false;
  let supports5ch = false;
  let supportsDch = false;

  for (let i = 0; i < nph; i++) {
    const hdrOff = 8 + i * 8;
    if (hdrOff + 8 > blob.length) {
      break;
    }
    const idLsb = blob[hdrOff];
    const dwordLen = blob[hdrOff + 3];
    const ptr =
      blob[hdrOff + 4] | (blob[hdrOff + 5] << 8) | (blob[hdrOff + 6] << 16);
    const idMsb = blob[hdrOff + 7];
    const paramId = (idMsb << 8) | idLsb;

    if (paramId === SFDP_ID_BFPT && dwordLen >= 2) {
      const dw1 = readU32Le(blob, ptr + 0);
      const dw2 = readU32Le(blob, ptr + 4);

      if (dw1 !== null) {
        addressModeBits = (dw1 >>> 17) & 0x3;
        if (addressModeBits === 0) {
          addressBytes = 3;
        } else if (addressModeBits === 1 || addressModeBits === 2) {
          addressBytes = 4;
        }
        supports112 = Boolean(dw1 & (1 << 16));
        supports122 = Boolean(dw1 & (1 << 20));
        supports144 = Boolean(dw1 & (1 << 21));
        supports114 = Boolean(dw1 & (1 << 22));
      }

      if (dw2 !== null) {
        if ((dw2 & 0x80000000) !== 0) {
          const exp = dw2 & 0x7fffffff;
          if (exp >= 3 && exp <= 40) {
            densityBytes = Math.pow(2, exp - 3);
          }
        } else {
          densityBytes = Math.floor((dw2 + 1) / 8);
        }
      }

      if (dwordLen >= 9) {
        const dw8 = readU32Le(blob, ptr + 7 * 4);
        const dw9 = readU32Le(blob, ptr + 8 * 4);
        for (const dw of [dw8, dw9]) {
          if (dw === null) continue;
          for (const shift of [0, 16]) {
            const sizeExp = (dw >>> shift) & 0xff;
            const opcode = (dw >>> (shift + 8)) & 0xff;
            if (sizeExp > 0 && sizeExp < 31 && opcode !== 0x00 && opcode !== 0xff) {
              eraseTypes.push({ size: 1 << sizeExp, opcode });
            }
          }
        }
      }

      if (dwordLen >= 11) {
        const dw11 = readU32Le(blob, ptr + 10 * 4);
        if (dw11 !== null) {
          const pageExp = (dw11 >>> 4) & 0x0f;
          if (pageExp > 0 && pageExp <= 16) {
            pageSize = 1 << pageExp;
          }
        }
      }

      if (dwordLen >= 15) {
        const dw15 = readU32Le(blob, ptr + 14 * 4);
        if (dw15 !== null) {
          qeRequirement = (dw15 >>> 20) & 0x07;
        }
      }

      if (dwordLen >= 16) {
        const dw16 = readU32Le(blob, ptr + 15 * 4);
        if (dw16 !== null) {
          const entryMethods = (dw16 >>> 24) & 0xff;
          enterB7 = Boolean(entryMethods & 0x03);
        }
      }
    } else if (paramId === SFDP_ID_4BAIT && dwordLen >= 1) {
      const dw1 = readU32Le(blob, ptr + 0);
      if (dw1 !== null) {
        has4bait = true;
        supports13h = Boolean(dw1 & (1 << 0));
        supports12h = Boolean(dw1 & (1 << 6));
        supports21h = Boolean(dw1 & (1 << 9));
        supports5ch = Boolean(dw1 & (1 << 10));
        supportsDch = Boolean(dw1 & (1 << 11));
      }
    }
  }

  let sectorSize: number | null = null;
  let blockSize: number | null = null;
  if (eraseTypes.length > 0) {
    const sizes = eraseTypes.map((e) => e.size);
    sectorSize = Math.min(...sizes);
    blockSize = Math.max(...sizes);
  }

  const supportsAll4bOpcodes =
    has4bait && supports13h && supports12h && supports21h && supportsDch;

  return {
    sfdpRev,
    densityBytes,
    addressModeBits,
    addressBytes,
    pageSize,
    sectorSize,
    blockSize,
    eraseTypes,
    supports112,
    supports122,
    supports114,
    supports144,
    qeRequirement,
    enterB7,
    has4bait,
    supports13h,
    supports12h,
    supports21h,
    supports5ch,
    supportsDch,
    supportsAll4bOpcodes,
  };
}

export function formatSfdpSummary(sfdp: SfdpInfo): string {
  const parts: string[] = [`v${sfdp.sfdpRev}`];
  if (sfdp.densityBytes !== null) {
    const mib = sfdp.densityBytes / (1024 * 1024);
    parts.push(
      mib >= 1 ? `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB` : `${sfdp.densityBytes / 1024} KiB`
    );
  }
  if (sfdp.pageSize !== null) {
    parts.push(`${sfdp.pageSize}B pg`);
  }
  if (sfdp.eraseTypes.length > 0) {
    const sizes = Array.from(new Set(sfdp.eraseTypes.map((e) => e.size)))
      .sort((a, b) => a - b)
      .map((s) => (s >= 1024 ? `${s / 1024}K` : `${s}B`));
    parts.push(`erase ${sizes.join('/')}`);
  }
  const modes: string[] = [];
  if (sfdp.supports112) modes.push('1-1-2');
  if (sfdp.supports122) modes.push('1-2-2');
  if (sfdp.supports114) modes.push('1-1-4');
  if (sfdp.supports144) modes.push('1-4-4');
  if (modes.length > 0) {
    parts.push(modes.join(','));
  }
  if (sfdp.supportsAll4bOpcodes) {
    parts.push('4B-opcodes');
  } else if (sfdp.enterB7) {
    parts.push('4B-B7');
  }
  return parts.join(' · ');
}
