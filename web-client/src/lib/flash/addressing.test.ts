import { describe, expect, it } from 'vitest';
import {
  buildQspiBulkWritePayload,
  buildQspiReadPayload,
  buildQspiWritePayload,
  chooseFlashAddressing,
  SIXTEEN_MIB,
} from './addressing';

describe('SPI flash addressing', () => {
  it('uses byte-exact 3-byte addressing for <= 16 MiB', () => {
    const plan = chooseFlashAddressing(SIXTEEN_MIB, 0xef);
    expect(plan).toEqual({
      mode: '3B',
      addrLen: 3,
      readCmd: 0x03,
      ppCmd: 0x02,
    });

    const readPayload = buildQspiReadPayload(plan, 0x123456, 256);
    expect(Array.from(readPayload)).toEqual([
      0x03, 3, 0x56, 0x34, 0x12, 0, 0x00, 0x01,
    ]);

    const writePayload = buildQspiWritePayload(
      plan,
      0x123456,
      new Uint8Array([0xde, 0xad, 0xbe, 0xef])
    );
    expect(Array.from(writePayload)).toEqual([
      0x02, 3, 0x56, 0x34, 0x12, 0xde, 0xad, 0xbe, 0xef,
    ]);
  });

  it('uses 4-byte opcodes for > 16 MiB with known manufacturer', () => {
    for (const mfr of [0xef, 0xc8, 0xc2, 0x20, 0x01]) {
      const plan = chooseFlashAddressing(32 * 1024 * 1024, mfr);
      expect(plan).toEqual({
        mode: '4B_OPCODES',
        addrLen: 4,
        readCmd: 0x13,
        ppCmd: 0x12,
      });
    }

    const plan = chooseFlashAddressing(32 * 1024 * 1024, 0xef);
    const readPayload = buildQspiReadPayload(plan, 0x01234567, 512);
    expect(Array.from(readPayload)).toEqual([
      0x13, 4, 0x67, 0x45, 0x23, 0x01, 0, 0x00, 0x02,
    ]);

    const writePayload = buildQspiWritePayload(
      plan,
      0x01234567,
      new Uint8Array([0xca, 0xfe])
    );
    expect(Array.from(writePayload)).toEqual([
      0x12, 4, 0x67, 0x45, 0x23, 0x01, 0xca, 0xfe,
    ]);
  });

  it('refuses silent 3-byte fallback for > 16 MiB with unknown or missing mfr', () => {
    expect(() => chooseFlashAddressing(32 * 1024 * 1024)).toThrow(
      /refusing silent 3-byte fallback/
    );
    expect(() => chooseFlashAddressing(32 * 1024 * 1024, 0x99)).toThrow(
      /0x99/
    );
  });

  it('builds QSPI_BULK_WRITE (0x2B) payloads for 3B and 4B addressing', () => {
    const plan3 = chooseFlashAddressing(SIXTEEN_MIB, 0xef);
    expect(
      Array.from(buildQspiBulkWritePayload(plan3, 0x001000, 256, true, new Uint8Array([0xaa, 0x55])))
    ).toEqual([0x02, 3, 0x00, 0x10, 0x00, 0x00, 0x01, 0x01, 0xaa, 0x55]);

    const plan4 = chooseFlashAddressing(32 * 1024 * 1024, 0xef);
    expect(
      Array.from(buildQspiBulkWritePayload(plan4, 0x01234567, 512, false, new Uint8Array([0xde, 0xad])))
    ).toEqual([0x12, 4, 0x67, 0x45, 0x23, 0x01, 0x00, 0x02, 0x00, 0xde, 0xad]);
  });
});
