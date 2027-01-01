import { describe, expect, it } from 'vitest';
import { decodeStatusRegs } from './statusRegs';

describe('decodeStatusRegs', () => {
  it('decodes unprotected W25Q128 with QE enabled', () => {
    const d = decodeStatusRegs(0x00, 0x02, 0x60);
    expect(d.busy).toBe(false);
    expect(d.wel).toBe(false);
    expect(d.bp).toBe(0);
    expect(d.qe).toBe(true);
    expect(d.srp0).toBe(false);
    expect(d.srp1).toBe(false);
    expect(d.lb).toBe(0);
    expect(d.ads).toBe(false);
    expect(d.hasProtection).toBe(false);
  });

  it('flags block protection, SRP, LB, and 4-byte ADS/ADP bits', () => {
    const d = decodeStatusRegs(0x8e, 0x49, 0x07);
    expect(d.busy).toBe(false);
    expect(d.wel).toBe(true);
    expect(d.bp).toBe(3);
    expect(d.srp0).toBe(true);
    expect(d.srp1).toBe(true);
    expect(d.lb).toBe(1);
    expect(d.cmp).toBe(true);
    expect(d.ads).toBe(true);
    expect(d.adp).toBe(true);
    expect(d.wps).toBe(true);
    expect(d.hasProtection).toBe(true);
  });
});
