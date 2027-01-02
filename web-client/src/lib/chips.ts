import { QSPIMode } from './opup';
import { JedecId, SfdpInfo } from './flash/sfdp';
import spiFlashDb from '../../../shared/chipdb/spi_flash.json';
import i2cEepromDb from '../../../shared/chipdb/i2c_eeprom.json';
import avrDb from '../../../shared/chipdb/avr.json';
import mcuDb from '../../../shared/chipdb/mcu.json';

export type ChipType = 'SPI' | 'I2C' | 'AVR' | 'STM32';

export interface ChipDef {
    name: string;
    manufacturer: string;
    type: ChipType;
    size: number; // in bytes
    pageSize: number; // in bytes
    sectorSize?: number;
    blockSize?: number;
    voltageMv?: number;
    maxFreq?: number;
    address?: number; // I2C 7-bit address
    jedec?: [number, number, number]; // [mfr, memType, capCode]
    jedecId?: number; // JEDEC manufacturer ID (e.g., 0xEF for Winbond)
    jedecBank?: number; // 1-based JEP106 continuation bank
    sfdp?: SfdpInfo; // Parsed JESD216 SFDP metadata
    sfdpAuto?: boolean; // Synthesized automatically from SFDP
    signature?: string; // AVR signature hex
    idcode?: string; // SWD IDCODE hex
    package?: string;
    notes?: string;
    qspiModes?: QSPIMode[];
}

const DEFAULT_QSPI_MODES_FULL = [
    QSPIMode.STANDARD,
    QSPIMode.DUAL_OUT,
    QSPIMode.DUAL_IO,
    QSPIMode.QUAD_OUT,
    QSPIMode.QUAD_IO,
    QSPIMode.QPI,
];

function parseHexByte(h: string): number {
    return parseInt(h, 16) & 0xff;
}

function getQspiModesForMfr(mfr: number): QSPIMode[] {
    if (mfr === 0xef || mfr === 0xc8) {
        return DEFAULT_QSPI_MODES_FULL;
    }
    if (mfr === 0xc2) {
        return [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO];
    }
    return [QSPIMode.STANDARD, QSPIMode.DUAL_OUT];
}

const spiChips: ChipDef[] = spiFlashDb.chips.map((c) => {
    const jedec: [number, number, number] = [
        parseHexByte(c.jedec[0]),
        parseHexByte(c.jedec[1]),
        parseHexByte(c.jedec[2]),
    ];
    return {
        name: c.name,
        manufacturer: c.manufacturer,
        type: 'SPI',
        size: c.size,
        pageSize: c.page_size,
        sectorSize: c.sector_size,
        blockSize: c.block_size,
        voltageMv: c.voltage,
        maxFreq: c.max_freq,
        jedec,
        jedecId: jedec[0],
        qspiModes: getQspiModesForMfr(jedec[0]),
    };
});

const i2cChips: ChipDef[] = i2cEepromDb.chips.map((c) => ({
    name: c.name,
    manufacturer: c.manufacturer || 'Generic',
    type: 'I2C',
    size: c.size,
    pageSize: c.page_size ?? 8,
    address: c.address && c.address.length > 0 ? parseHexByte(c.address[0]) : 0x50,
    voltageMv: 3300,
}));

const avrChips: ChipDef[] = avrDb.chips.map((c) => ({
    name: c.name,
    manufacturer: c.manufacturer || 'Microchip',
    type: 'AVR',
    size: c.flash_size,
    pageSize: 128,
    signature: c.signature ? c.signature.join(' ') : undefined,
    package: c.package,
    notes: c.notes,
}));

const mcuChips: ChipDef[] = mcuDb.chips.map((c) => ({
    name: c.name,
    manufacturer: c.manufacturer || 'Unknown',
    type: 'STM32',
    size: c.flash_size,
    pageSize: 1024,
    idcode: c.idcode,
    package: c.package,
    notes: c.notes,
}));

export const CHIP_DB: ChipDef[] = [
    ...spiChips,
    ...i2cChips,
    ...avrChips,
    ...mcuChips,
];

/**
 * Decode SPI NOR flash capacity in bytes from JEDEC 0x9F capacity code byte.
 */
export function capacityFromJedec(capId: number): number | undefined {
    if (capId >= 0x10 && capId <= 0x22) {
        return Math.pow(2, capId);
    }
    return undefined;
}

/**
 * Identify an SPI NOR flash chip by full 3-byte JEDEC ID, falling back to
 * manufacturer+capacity match, and finally a generic entry with exact size.
 */
export function identifySpiChip(
    manId: number,
    typeId: number,
    capId: number
): ChipDef | undefined {
    const exact3 = CHIP_DB.find(
        (c) =>
            c.type === 'SPI' &&
            c.jedec &&
            c.jedec[0] === manId &&
            c.jedec[1] === typeId &&
            c.jedec[2] === capId
    );
    if (exact3) {
        return exact3;
    }

    const capacity = capacityFromJedec(capId);
    if (capacity === undefined) {
        return undefined;
    }

    const byMfrSize = CHIP_DB.find(
        (c) => c.type === 'SPI' && c.jedecId === manId && c.size === capacity
    );
    if (byMfrSize) {
        return byMfrSize;
    }

    const manHex = manId.toString(16).toUpperCase().padStart(2, '0');
    const sizeLabel =
        capacity >= 1024 * 1024
            ? `${capacity / (1024 * 1024)}MB`
            : `${capacity / 1024}KB`;

    return {
        name: `SPI_${manHex}_${sizeLabel}`,
        manufacturer: `0x${manHex}`,
        type: 'SPI',
        size: capacity,
        pageSize: 256,
        jedec: [manId, typeId, capId],
        jedecId: manId,
        qspiModes: [QSPIMode.STANDARD],
    };
}

function qspiModesFromSfdp(sfdp?: SfdpInfo | null): QSPIMode[] | undefined {
    if (!sfdp) return undefined;
    const modes: QSPIMode[] = [QSPIMode.STANDARD];
    if (sfdp.supports112) modes.push(QSPIMode.DUAL_OUT);
    if (sfdp.supports122) modes.push(QSPIMode.DUAL_IO);
    if (sfdp.supports114) modes.push(QSPIMode.QUAD_OUT);
    if (sfdp.supports144) modes.push(QSPIMode.QUAD_IO);
    return modes;
}

/**
 * Identify an SPI NOR flash chip from a full JEDEC 0x7F-aware probe and
 * optional JESD216 SFDP table.
 */
export function identifySpiChipFromProbe(
    jedec: JedecId,
    sfdp?: SfdpInfo | null
): ChipDef | undefined {
    const sfdpModes = qspiModesFromSfdp(sfdp);

    if (jedec.bank === 1) {
        const match = identifySpiChip(jedec.mfr, jedec.memType, jedec.capCode);
        if (match) {
            return {
                ...match,
                jedecBank: jedec.bank,
                sfdp: sfdp ?? undefined,
                pageSize: sfdp?.pageSize ?? match.pageSize,
                sectorSize: sfdp?.sectorSize ?? match.sectorSize,
                blockSize: sfdp?.blockSize ?? match.blockSize,
                qspiModes: sfdpModes ?? match.qspiModes,
            };
        }
    }

    const capacity = sfdp?.densityBytes ?? capacityFromJedec(jedec.capCode);
    if (capacity === undefined) {
        return undefined;
    }

    const mfrHex = jedec.mfr.toString(16).toUpperCase().padStart(2, '0');
    const typeHex = jedec.memType.toString(16).toUpperCase().padStart(2, '0');
    const capHex = jedec.capCode.toString(16).toUpperCase().padStart(2, '0');
    const sizeLabel =
        capacity >= 1024 * 1024
            ? `${capacity / (1024 * 1024)}MB`
            : `${capacity / 1024}KB`;

    return {
        name: sfdp
            ? `SFDP_B${jedec.bank}_${mfrHex}_${typeHex}_${capHex}_${sizeLabel}`
            : `SPI_B${jedec.bank}_${mfrHex}_${sizeLabel}`,
        manufacturer: `Bank ${jedec.bank} · 0x${mfrHex}`,
        type: 'SPI',
        size: capacity,
        pageSize: sfdp?.pageSize ?? 256,
        sectorSize: sfdp?.sectorSize ?? 4096,
        blockSize: sfdp?.blockSize ?? 65536,
        jedec: [jedec.mfr, jedec.memType, jedec.capCode],
        jedecId: jedec.mfr,
        jedecBank: jedec.bank,
        sfdp: sfdp ?? undefined,
        sfdpAuto: Boolean(sfdp),
        qspiModes: sfdpModes ?? [QSPIMode.STANDARD],
    };
}

export function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) {
        const mib = bytes / (1024 * 1024);
        return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
    }
    if (bytes >= 1024) {
        const kib = bytes / 1024;
        return `${Number.isInteger(kib) ? kib : kib.toFixed(1)} KiB`;
    }
    return `${bytes} B`;
}

export function is3v3Safe(chip?: ChipDef | null): boolean {
    if (!chip || chip.voltageMv === undefined) {
        return true;
    }
    return chip.voltageMv === 3300;
}

/**
 * Get human-readable name for QSPI mode
 */
export function getQSPIModeName(mode: QSPIMode): string {
    switch (mode) {
        case QSPIMode.STANDARD: return 'Standard 1-1-1 (HW DMA)';
        case QSPIMode.DUAL_OUT: return 'Dual Out 1-1-2 (PIO DMA)';
        case QSPIMode.DUAL_IO: return 'Dual I/O 1-2-2 (PIO DMA)';
        case QSPIMode.QUAD_OUT: return 'Quad Out 1-1-4 (PIO DMA · QE)';
        case QSPIMode.QUAD_IO: return 'Quad I/O 1-4-4 (PIO DMA · QE)';
        case QSPIMode.QPI: return 'QPI 4-4-4 (Unsupported)';
        default: return 'Unknown';
    }
}
