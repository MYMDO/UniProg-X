import { describe, expect, it } from 'vitest';
import { capacityFromJedec, identifySpiChip } from './chips';

describe('identifySpiChip', () => {
  it('decodes JEDEC capacity codes', () => {
    expect(capacityFromJedec(0x15)).toBe(2 * 1024 * 1024);
    expect(capacityFromJedec(0x18)).toBe(16 * 1024 * 1024);
    expect(capacityFromJedec(0x19)).toBe(32 * 1024 * 1024);
    expect(capacityFromJedec(0x00)).toBeUndefined();
    expect(capacityFromJedec(0xff)).toBeUndefined();
  });

  it('matches known SPI flash chips by manufacturer AND capacity', () => {
    expect(identifySpiChip(0xef, 0x40, 0x18)?.name).toBe('W25Q128');
    expect(identifySpiChip(0xef, 0x40, 0x18)?.size).toBe(16 * 1024 * 1024);

    expect(identifySpiChip(0xef, 0x40, 0x19)?.name).toBe('W25Q256');
    expect(identifySpiChip(0xef, 0x40, 0x19)?.size).toBe(32 * 1024 * 1024);

    expect(identifySpiChip(0xef, 0x40, 0x15)?.name).toBe('W25Q16');
    expect(identifySpiChip(0xef, 0x40, 0x15)?.size).toBe(2 * 1024 * 1024);

    expect(identifySpiChip(0xc2, 0x20, 0x18)?.name).toBe('MX25L12835F');
    expect(identifySpiChip(0xc8, 0x40, 0x18)?.name).toBe('GD25Q128C');
  });

  it('returns a generic entry with exact JEDEC size for unknown manufacturer', () => {
    const chip = identifySpiChip(0x20, 0xba, 0x18);
    expect(chip).toBeDefined();
    expect(chip?.size).toBe(16 * 1024 * 1024);
    expect(chip?.name).toBe('SPI_20_16MB');
    expect(chip?.jedecId).toBe(0x20);
  });

  it('returns undefined for invalid capacity codes', () => {
    expect(identifySpiChip(0xef, 0x40, 0x00)).toBeUndefined();
    expect(identifySpiChip(0xef, 0x40, 0xff)).toBeUndefined();
  });
});
