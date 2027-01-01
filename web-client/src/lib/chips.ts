import { QSPIMode } from './opup';

export interface ChipDef {
    name: string;
    type: 'I2C' | 'SPI' | 'AVR' | 'STM32';
    size: number; // in bytes
    pageSize: number; // in bytes
    address?: number; // I2C address

    // QSPI capabilities (for SPI Flash only)
    qspiModes?: QSPIMode[]; // Supported QSPI modes
    jedecId?: number; // JEDEC manufacturer ID (e.g., 0xEF for Winbond)
}

export const CHIP_DB: ChipDef[] = [
    // I2C EEPROMs - 24CXX Series (Atmel/Microchip)
    { name: '24C01', type: 'I2C', size: 128, pageSize: 8, address: 0x50 },
    { name: '24C02', type: 'I2C', size: 256, pageSize: 8, address: 0x50 },
    { name: '24C04', type: 'I2C', size: 512, pageSize: 16, address: 0x50 },
    { name: '24C08', type: 'I2C', size: 1024, pageSize: 16, address: 0x50 },
    { name: '24C16', type: 'I2C', size: 2048, pageSize: 16, address: 0x50 },
    { name: '24C32', type: 'I2C', size: 4096, pageSize: 32, address: 0x50 },
    { name: '24C64', type: 'I2C', size: 8192, pageSize: 32, address: 0x50 },
    { name: '24C128', type: 'I2C', size: 16384, pageSize: 64, address: 0x50 },
    { name: '24C256', type: 'I2C', size: 32768, pageSize: 64, address: 0x50 },
    { name: '24C512', type: 'I2C', size: 65536, pageSize: 128, address: 0x50 },

    // I2C EEPROMs - AT24CXX Series (Atmel)
    { name: 'AT24C01', type: 'I2C', size: 128, pageSize: 8, address: 0x50 },
    { name: 'AT24C02', type: 'I2C', size: 256, pageSize: 8, address: 0x50 },
    { name: 'AT24C04', type: 'I2C', size: 512, pageSize: 16, address: 0x50 },
    { name: 'AT24C08', type: 'I2C', size: 1024, pageSize: 16, address: 0x50 },
    { name: 'AT24C16', type: 'I2C', size: 2048, pageSize: 16, address: 0x50 },
    { name: 'AT24C32', type: 'I2C', size: 4096, pageSize: 32, address: 0x50 },
    { name: 'AT24C64', type: 'I2C', size: 8192, pageSize: 32, address: 0x50 },
    { name: 'AT24C128', type: 'I2C', size: 16384, pageSize: 64, address: 0x50 },
    { name: 'AT24C256', type: 'I2C', size: 32768, pageSize: 64, address: 0x50 },
    { name: 'AT24C512', type: 'I2C', size: 65536, pageSize: 128, address: 0x50 },

    // SPI Flash - Winbond W25QXX Series (Dual/Quad SPI & QPI support)
    {
        name: 'W25Q16', type: 'SPI', size: 2 * 1024 * 1024, pageSize: 256, jedecId: 0xEF,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },
    {
        name: 'W25Q32', type: 'SPI', size: 4 * 1024 * 1024, pageSize: 256, jedecId: 0xEF,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },
    {
        name: 'W25Q64', type: 'SPI', size: 8 * 1024 * 1024, pageSize: 256, jedecId: 0xEF,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },
    {
        name: 'W25Q128', type: 'SPI', size: 16 * 1024 * 1024, pageSize: 256, jedecId: 0xEF,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },
    {
        name: 'W25Q256', type: 'SPI', size: 32 * 1024 * 1024, pageSize: 256, jedecId: 0xEF,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },

    // SPI Flash - Macronix MX25LXXX Series (Quad support)
    {
        name: 'MX25L6433F', type: 'SPI', size: 8 * 1024 * 1024, pageSize: 256, jedecId: 0xC2,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO]
    },
    {
        name: 'MX25L12835F', type: 'SPI', size: 16 * 1024 * 1024, pageSize: 256, jedecId: 0xC2,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO]
    },

    // SPI Flash - GigaDevice GD25QXX Series (Dual/Quad/QPI support)
    {
        name: 'GD25Q64C', type: 'SPI', size: 8 * 1024 * 1024, pageSize: 256, jedecId: 0xC8,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },
    {
        name: 'GD25Q128C', type: 'SPI', size: 16 * 1024 * 1024, pageSize: 256, jedecId: 0xC8,
        qspiModes: [QSPIMode.STANDARD, QSPIMode.DUAL_OUT, QSPIMode.DUAL_IO, QSPIMode.QUAD_OUT, QSPIMode.QUAD_IO, QSPIMode.QPI]
    },

    // SPI Flash - Legacy naming (Standard SPI only for compatibility)
    { name: '25Q16', type: 'SPI', size: 2 * 1024 * 1024, pageSize: 256, qspiModes: [QSPIMode.STANDARD] },
    { name: '25Q32', type: 'SPI', size: 4 * 1024 * 1024, pageSize: 256, qspiModes: [QSPIMode.STANDARD] },
    { name: '25Q64', type: 'SPI', size: 8 * 1024 * 1024, pageSize: 256, qspiModes: [QSPIMode.STANDARD] },
    { name: '25Q128', type: 'SPI', size: 16 * 1024 * 1024, pageSize: 256, qspiModes: [QSPIMode.STANDARD] },

    // AVR Microcontrollers
    { name: 'ATmega328P', type: 'AVR', size: 32 * 1024, pageSize: 128 },
    { name: 'ATmega168', type: 'AVR', size: 16 * 1024, pageSize: 128 },
    { name: 'ATtiny85', type: 'AVR', size: 8 * 1024, pageSize: 64 },

    // STM32 Microcontrollers
    { name: 'STM32F103C8', type: 'STM32', size: 64 * 1024, pageSize: 1024 },
    { name: 'STM32F103CB', type: 'STM32', size: 128 * 1024, pageSize: 1024 },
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
 * Identify an SPI NOR flash chip by JEDEC ID (manufacturer + capacity).
 * Never returns a chip with a mismatched capacity.
 */
export function identifySpiChip(
    manId: number,
    _typeId: number,
    capId: number
): ChipDef | undefined {
    const capacity = capacityFromJedec(capId);
    if (capacity === undefined) {
        return undefined;
    }

    const exact = CHIP_DB.find(
        (c) => c.type === 'SPI' && c.jedecId === manId && c.size === capacity
    );
    if (exact) {
        return exact;
    }

    const manHex = manId.toString(16).toUpperCase().padStart(2, '0');
    const sizeLabel =
        capacity >= 1024 * 1024
            ? `${capacity / (1024 * 1024)}MB`
            : `${capacity / 1024}KB`;

    return {
        name: `SPI_${manHex}_${sizeLabel}`,
        type: 'SPI',
        size: capacity,
        pageSize: 256,
        jedecId: manId,
        qspiModes: [QSPIMode.STANDARD],
    };
}

/**
 * Get human-readable name for QSPI mode
 */
export function getQSPIModeName(mode: QSPIMode): string {
    switch (mode) {
        case QSPIMode.STANDARD: return 'Standard (1-1-1)';
        case QSPIMode.DUAL_OUT: return 'Dual Output (1-1-2)';
        case QSPIMode.DUAL_IO: return 'Dual I/O (1-2-2)';
        case QSPIMode.QUAD_OUT: return 'Quad Output (1-1-4)';
        case QSPIMode.QUAD_IO: return 'Quad I/O (1-4-4)';
        case QSPIMode.QPI: return 'QPI (4-4-4)';
        default: return 'Unknown';
    }
}
