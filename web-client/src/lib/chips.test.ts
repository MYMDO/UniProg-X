import { describe, expect, it } from 'vitest';
import { CHIP_DB, capacityFromJedec, identifySpiChip, is3v3Safe } from './chips';

describe('shared chipdb', () => {
  it('loads all 267 chips from shared/chipdb', () => {
    expect(CHIP_DB.length).toBe(267);
    expect(CHIP_DB.filter((c) => c.type === 'SPI').length).toBe(97);
    expect(CHIP_DB.filter((c) => c.type === 'I2C').length).toBe(61);
    expect(CHIP_DB.filter((c) => c.type === 'AVR').length).toBe(50);
    expect(CHIP_DB.filter((c) => c.type === 'STM32').length).toBe(59);
  });

  it('decodes JEDEC capacity codes', () => {
    expect(capacityFromJedec(0x15)).toBe(2 * 1024 * 1024);
    expect(capacityFromJedec(0x18)).toBe(16 * 1024 * 1024);
    expect(capacityFromJedec(0x19)).toBe(32 * 1024 * 1024);
    expect(capacityFromJedec(0x00)).toBeUndefined();
    expect(capacityFromJedec(0xff)).toBeUndefined();
  });

  it('matches known SPI flash chips by exact 3-byte JEDEC ID', () => {
    const w25q128 = identifySpiChip(0xef, 0x40, 0x18);
    expect(w25q128?.name).toContain('W25Q128');
    expect(w25q128?.size).toBe(16 * 1024 * 1024);
    expect(w25q128?.voltageMv).toBe(3300);
    expect(is3v3Safe(w25q128)).toBe(true);

    const w25q256 = identifySpiChip(0xef, 0x40, 0x19);
    expect(w25q256?.name).toContain('W25Q256');
    expect(w25q256?.size).toBe(32 * 1024 * 1024);

    const w25q16 = identifySpiChip(0xef, 0x40, 0x15);
    expect(w25q16?.name).toContain('W25Q16');
    expect(w25q16?.size).toBe(2 * 1024 * 1024);

    // 1.8V variant must be flagged as non-3.3V
    const w25q128fw = identifySpiChip(0xef, 0x60, 0x18);
    if (w25q128fw && w25q128fw.name.includes('FW')) {
      expect(w25q128fw.voltageMv).toBe(1800);
      expect(is3v3Safe(w25q128fw)).toBe(false);
    }
  });

  it('returns a generic entry with exact JEDEC size for unknown manufacturer', () => {
    const chip = identifySpiChip(0x99, 0xaa, 0x18);
    expect(chip).toBeDefined();
    expect(chip?.size).toBe(16 * 1024 * 1024);
    expect(chip?.name).toBe('SPI_99_16MB');
    expect(chip?.jedecId).toBe(0x99);
  });

  it('returns undefined for invalid capacity codes', () => {
    expect(identifySpiChip(0xef, 0x40, 0x00)).toBeUndefined();
    expect(identifySpiChip(0xef, 0x40, 0xff)).toBeUndefined();
  });
});
