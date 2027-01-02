import { describe, expect, it } from 'vitest';
import { identifySpiChipFromProbe } from '../chips';
import { QSPIMode } from '../opup';
import { chooseFlashAddressing } from './addressing';
import { formatSfdpSummary, parseJedecId, parseSfdp, SFDP_ID_4BAIT, SFDP_ID_BFPT } from './sfdp';

function makeSfdp(tables: Array<[number, number[]]>): Uint8Array {
  const headerLen = 8 + tables.length * 8;
  const bodyLen = tables.reduce((acc, [, dws]) => acc + dws.length * 4, 0);
  const out = new Uint8Array(headerLen + bodyLen);
  const dv = new DataView(out.buffer);

  out[0] = 0x53; // S
  out[1] = 0x46; // F
  out[2] = 0x44; // D
  out[3] = 0x50; // P
  out[4] = 0x06; // minor
  out[5] = 0x01; // major
  out[6] = tables.length - 1;
  out[7] = 0xff;

  let ptr = headerLen;
  tables.forEach(([paramId, dwords], i) => {
    const hdrOff = 8 + i * 8;
    out[hdrOff] = paramId & 0xff;
    out[hdrOff + 1] = 0x00;
    out[hdrOff + 2] = 0x01;
    out[hdrOff + 3] = dwords.length;
    out[hdrOff + 4] = ptr & 0xff;
    out[hdrOff + 5] = (ptr >> 8) & 0xff;
    out[hdrOff + 6] = (ptr >> 16) & 0xff;
    out[hdrOff + 7] = (paramId >> 8) & 0xff;
    dwords.forEach((dw) => {
      dv.setUint32(ptr, dw >>> 0, true);
      ptr += 4;
    });
  });

  return out;
}

describe('JEDEC 0x7F continuation-bank parser', () => {
  it('decodes Bank 1, Bank 2, and Bank 9 IDs', () => {
    const j1 = parseJedecId(new Uint8Array([0xef, 0x40, 0x18, 0x00]));
    expect(j1).toMatchObject({ bank: 1, mfr: 0xef, memType: 0x40, capCode: 0x18 });

    const j2 = parseJedecId(new Uint8Array([0x7f, 0x9d, 0x60, 0x18]));
    expect(j2).toMatchObject({ bank: 2, mfr: 0x9d, memType: 0x60, capCode: 0x18 });

    const j9 = parseJedecId(new Uint8Array([0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x1c, 0x70, 0x17]));
    expect(j9).toMatchObject({ bank: 9, mfr: 0x1c, memType: 0x70, capCode: 0x17 });
  });

  it('rejects invalid responses', () => {
    expect(parseJedecId(new Uint8Array([]))).toBeNull();
    expect(parseJedecId(new Uint8Array([0x00, 0x00, 0x00]))).toBeNull();
    expect(parseJedecId(new Uint8Array([0xff, 0xff, 0xff]))).toBeNull();
    expect(parseJedecId(new Uint8Array([0x7f, 0x7f, 0x7f, 0x7f]))).toBeNull();
  });
});

describe('SFDP JESD216 parser', () => {
  it('parses BFPT and 4BAIT including <=2Gbit density, page, erase types, modes, QE', () => {
    const bfpt = new Array<number>(16).fill(0);
    bfpt[0] = (1 << 16) | (1 << 17) | (1 << 20) | (1 << 21) | (1 << 22);
    bfpt[1] = 32 * 1024 * 1024 * 8 - 1; // 256 Mbit = 32 MiB
    bfpt[7] = (0x0c << 0) | (0x20 << 8) | (0x0f << 16) | (0x52 << 24);
    bfpt[8] = (0x10 << 0) | (0xd8 << 8);
    bfpt[10] = 8 << 4; // 256B page
    bfpt[14] = 2 << 20; // QE=2
    const bait = [(1 << 0) | (1 << 6) | (1 << 9) | (1 << 10) | (1 << 11)];

    const info = parseSfdp(
      makeSfdp([
        [SFDP_ID_BFPT, bfpt],
        [SFDP_ID_4BAIT, bait],
      ])
    );
    expect(info).not.toBeNull();
    expect(info?.sfdpRev).toBe('1.6');
    expect(info?.densityBytes).toBe(32 * 1024 * 1024);
    expect(info?.addressBytes).toBe(4);
    expect(info?.pageSize).toBe(256);
    expect(info?.sectorSize).toBe(4096);
    expect(info?.blockSize).toBe(65536);
    expect(info?.supports112).toBe(true);
    expect(info?.supports122).toBe(true);
    expect(info?.supports114).toBe(true);
    expect(info?.supports144).toBe(true);
    expect(info?.qeRequirement).toBe(2);
    expect(info?.supportsAll4bOpcodes).toBe(true);
    expect(formatSfdpSummary(info!)).toContain('32 MiB');

    // Allows >16 MiB 4B opcodes for an unknown manufacturer when SFDP 4BAIT confirms support
    const plan = chooseFlashAddressing(32 * 1024 * 1024, 0x99, info!);
    expect(plan.mode).toBe('4B_OPCODES');
    expect(plan.readCmd).toBe(0x13);
  });

  it('parses >=4Gbit exponential density format', () => {
    const bfpt = new Array<number>(2).fill(0);
    bfpt[1] = 0x80000020; // 2^32 bits = 512 MiB
    const info = parseSfdp(makeSfdp([[SFDP_ID_BFPT, bfpt]]));
    expect(info?.densityBytes).toBe(512 * 1024 * 1024);
  });

  it('enriches known Bank 1 chips and synthesizes unknown Bank 2 chips from SFDP', () => {
    const bfpt = new Array<number>(16).fill(0);
    bfpt[0] = (1 << 16) | (1 << 22);
    bfpt[1] = 16 * 1024 * 1024 * 8 - 1;
    bfpt[10] = 8 << 4;
    const sfdp = parseSfdp(makeSfdp([[SFDP_ID_BFPT, bfpt]]));

    const bank1 = parseJedecId(new Uint8Array([0xef, 0x40, 0x18]))!;
    const known = identifySpiChipFromProbe(bank1, sfdp);
    expect(known?.name).toBe('Winbond W25Q128');
    expect(known?.sfdp).toBeDefined();
    expect(known?.qspiModes).toEqual([QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.QUAD_OUT]);

    const bank2 = parseJedecId(new Uint8Array([0x7f, 0x99, 0x40, 0x18]))!;
    const autoChip = identifySpiChipFromProbe(bank2, sfdp);
    expect(autoChip?.sfdpAuto).toBe(true);
    expect(autoChip?.jedecBank).toBe(2);
    expect(autoChip?.name).toBe('SFDP_B2_99_40_18_16MB');
    expect(autoChip?.size).toBe(16 * 1024 * 1024);
  });
});
