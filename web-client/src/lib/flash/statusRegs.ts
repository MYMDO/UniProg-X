export interface DecodedStatusRegs {
    sr1: number;
    sr2: number;
    sr3: number;
    busy: boolean;
    wel: boolean;
    bp: number; // BP2..BP0 (0..7)
    tb: boolean;
    sec: boolean;
    srp0: boolean;
    srp1: boolean;
    qe: boolean;
    lb: number; // LB3..LB1 (0..7)
    cmp: boolean;
    ads: boolean; // Current 4-byte address mode (SR3 bit 0)
    adp: boolean; // Power-up 4-byte address mode (SR3 bit 1)
    wps: boolean; // Write protect selection (SR3 bit 2)
    hasProtection: boolean;
}

/** Decode Winbond/standard SPI NOR flash status registers SR1/SR2/SR3. */
export function decodeStatusRegs(sr1: number, sr2: number, sr3: number): DecodedStatusRegs {
    const bp = (sr1 >> 2) & 0x07;
    const tb = Boolean(sr1 & (1 << 5));
    const sec = Boolean(sr1 & (1 << 6));
    const srp0 = Boolean(sr1 & (1 << 7));
    const srp1 = Boolean(sr2 & (1 << 0));
    const lb = (sr2 >> 3) & 0x07;
    const cmp = Boolean(sr2 & (1 << 6));
    const wps = Boolean(sr3 & (1 << 2));

    return {
        sr1: sr1 & 0xff,
        sr2: sr2 & 0xff,
        sr3: sr3 & 0xff,
        busy: Boolean(sr1 & 0x01),
        wel: Boolean(sr1 & 0x02),
        bp,
        tb,
        sec,
        srp0,
        srp1,
        qe: Boolean(sr2 & 0x02),
        lb,
        cmp,
        ads: Boolean(sr3 & 0x01),
        adp: Boolean(sr3 & 0x02),
        wps,
        hasProtection: bp !== 0 || srp0 || srp1 || lb !== 0 || cmp || wps,
    };
}
