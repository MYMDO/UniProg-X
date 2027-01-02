import { ChipDef, is3v3Safe } from './chips';
import {
    buildQspiBulkWritePayload,
    buildQspiStreamReadPayload,
    chooseFlashAddressing,
} from './flash/addressing';
import { OpupCmd, OpupPacket, QSPIMode } from './opup';

export interface OpupCommandClient {
    sendCommand(cmd: OpupCmd, payload?: Uint8Array): Promise<OpupPacket>;
    sendStreamCommand(
        cmd: OpupCmd,
        payload: Uint8Array,
        expectedBytes: number,
        onChunk: (chunk: Uint8Array, receivedTotal: number) => void
    ): Promise<void>;
}

export interface ProgressInfo {
    percent: number;
    doneBytes: number;
    totalBytes: number;
    speedKbps: number;
    etaSec: number;
}

export interface OperationOptions {
    signal?: AbortSignal;
    qspiMode?: QSPIMode;
    onProgress?: (info: ProgressInfo) => void;
    onLog?: (msg: string) => void;
}

export interface BlankCheckResult {
    isBlank: boolean;
    firstNonFfOffset: number;
    firstNonFfValue: number;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) {
        throw new Error('Operation cancelled');
    }
}

export class ChipProgrammer {
    constructor(private readonly client: OpupCommandClient) {}

    private createProgressReporter(totalBytes: number, onProgress?: (info: ProgressInfo) => void) {
        const startTime = Date.now();
        let lastPercent = -1;
        return (doneBytes: number) => {
            if (!onProgress || totalBytes <= 0) return;
            const percent = Math.min(100, Math.floor((doneBytes / totalBytes) * 100));
            if (percent === lastPercent) return;
            lastPercent = percent;
            const elapsedSec = (Date.now() - startTime) / 1000;
            const speedKbps = elapsedSec > 0 ? doneBytes / 1024 / elapsedSec : 0;
            const etaSec = speedKbps > 0 ? (totalBytes - doneBytes) / 1024 / speedKbps : 0;
            onProgress({ percent, doneBytes, totalBytes, speedKbps, etaSec });
        };
    }

    async readChip(chip: ChipDef, label = 'Read', opts: OperationOptions = {}): Promise<Uint8Array> {
        const startTime = Date.now();
        const totalSize = chip.size;
        const out = new Uint8Array(totalSize);
        const report = this.createProgressReporter(totalSize, opts.onProgress);

        if (chip.type === 'SPI') {
            const addrPlan = chooseFlashAddressing(chip.size, chip.jedecId, chip.sfdp);
            const mode = opts.qspiMode ?? QSPIMode.STANDARD;

            if (mode === QSPIMode.QPI) {
                throw new Error('QPI (4-4-4) requires 0x38 Enter QPI sequence; use Standard HW DMA or Dual/Quad modes.');
            }

            if (mode === QSPIMode.STANDARD) {
                const streamBlock = 256 * 1024;
                let offset = 0;
                while (offset < totalSize) {
                    throwIfAborted(opts.signal);
                    const reqLen = Math.min(streamBlock, totalSize - offset);
                    const payload = buildQspiStreamReadPayload(addrPlan, offset, reqLen, 0);
                    const blockStart = offset;
                    await this.client.sendStreamCommand(
                        OpupCmd.QSPI_STREAM_READ,
                        payload,
                        reqLen,
                        (chunk, recTotal) => {
                            out.set(chunk, blockStart + recTotal - chunk.length);
                            report(blockStart + recTotal);
                        }
                    );
                    offset += reqLen;
                    await delay(0);
                }
            } else {
                if (mode === QSPIMode.QUAD_OUT || mode === QSPIMode.QUAD_IO) {
                    const sr2Pkt = await this.client.sendCommand(
                        OpupCmd.QSPI_CMD,
                        new Uint8Array([0x35, 1, 0x00])
                    );
                    const sr2 = sr2Pkt.payload[0] ?? 0;
                    if ((sr2 & 0x02) === 0) {
                        opts.onLog?.(
                            'Warning: SR2 QE bit is 0 — Quad read requires QE=1 and IO2/IO3 wired.'
                        );
                    }
                }

                await this.client.sendCommand(OpupCmd.QSPI_SET_MODE, new Uint8Array([mode]));
                try {
                    const is4B = addrPlan.addrLen === 4;
                    let readCmd: number;
                    let dummyCycles: number;
                    switch (mode) {
                        case QSPIMode.DUAL_OUT:
                            readCmd = is4B ? 0x3c : 0x3b;
                            dummyCycles = 8;
                            break;
                        case QSPIMode.DUAL_IO:
                            readCmd = is4B ? 0xbc : 0xbb;
                            dummyCycles = 4;
                            break;
                        case QSPIMode.QUAD_OUT:
                            readCmd = is4B ? 0x6c : 0x6b;
                            dummyCycles = 8;
                            break;
                        case QSPIMode.QUAD_IO:
                            readCmd = is4B ? 0xec : 0xeb;
                            dummyCycles = 6;
                            break;
                        default:
                            throw new Error(`Unsupported QSPI mode: ${mode}`);
                    }
                    const modePlan = { ...addrPlan, readCmd };
                    const streamBlock = 256 * 1024;
                    let offset = 0;
                    while (offset < totalSize) {
                        throwIfAborted(opts.signal);
                        const reqLen = Math.min(streamBlock, totalSize - offset);
                        const payload = buildQspiStreamReadPayload(
                            modePlan,
                            offset,
                            reqLen,
                            dummyCycles
                        );
                        const blockStart = offset;
                        await this.client.sendStreamCommand(
                            OpupCmd.QSPI_STREAM_READ,
                            payload,
                            reqLen,
                            (chunk, recTotal) => {
                                out.set(chunk, blockStart + recTotal - chunk.length);
                                report(blockStart + recTotal);
                            }
                        );
                        offset += reqLen;
                        await delay(0);
                    }
                } finally {
                    await this.client
                        .sendCommand(OpupCmd.QSPI_SET_MODE, new Uint8Array([QSPIMode.STANDARD]))
                        .catch(() => {});
                }
            }
        } else if (chip.type === 'I2C') {
            const chunkSize = 256;
            for (let addr = 0; addr < totalSize; addr += chunkSize) {
                throwIfAborted(opts.signal);
                const len = Math.min(chunkSize, totalSize - addr);
                let devAddr = chip.address || 0x50;
                let addrBytes = 2;
                if (chip.size <= 2048) {
                    addrBytes = 1;
                    if (chip.size > 256) devAddr |= (addr >> 8) & 0x07;
                }
                const wp = new Uint8Array(1 + addrBytes);
                wp[0] = devAddr;
                if (addrBytes === 2) {
                    wp[1] = (addr >> 8) & 0xff;
                    wp[2] = addr & 0xff;
                } else {
                    wp[1] = addr & 0xff;
                }
                await this.client.sendCommand(OpupCmd.I2C_WRITE, wp);
                const rp = new Uint8Array([devAddr, len & 0xff, (len >> 8) & 0xff]);
                const resp = await this.client.sendCommand(OpupCmd.I2C_READ, rp);
                out.set(resp.payload, addr);
                report(addr + len);
                await delay(0);
            }
        } else {
            throw new Error(`Read not implemented for ${chip.type}`);
        }

        const elapsed = (Date.now() - startTime) / 1000;
        const kbps = elapsed > 0 ? (totalSize / 1024 / elapsed).toFixed(1) : '0.0';
        opts.onLog?.(`${label} complete in ${elapsed.toFixed(2)}s (${kbps} KiB/s)`);
        return out;
    }

    async writeChip(
        chip: ChipDef,
        data: Uint8Array,
        opts: OperationOptions = {}
    ): Promise<{ programmedPages: number }> {
        if (!is3v3Safe(chip)) {
            throw new Error(`Blocked: ${chip.name} is not 3.3V!`);
        }

        const startTime = Date.now();
        const totalSize = Math.min(chip.size, data.length);
        const pageSize = chip.pageSize || 256;
        const report = this.createProgressReporter(totalSize, opts.onProgress);
        let programmedPages = 0;

        if (chip.type === 'SPI') {
            const addrPlan = chooseFlashAddressing(chip.size, chip.jedecId, chip.sfdp);
            const bulkBlock = 2048;
            for (let addr = 0; addr < totalSize; addr += bulkBlock) {
                throwIfAborted(opts.signal);
                const len = Math.min(bulkBlock, totalSize - addr);
                const chunk = data.subarray(addr, addr + len);
                const payload = buildQspiBulkWritePayload(addrPlan, addr, pageSize, true, chunk);
                const pkt = await this.client.sendCommand(OpupCmd.QSPI_BULK_WRITE, payload);
                if (pkt.payload.length >= 4) {
                    programmedPages += pkt.payload[2] | (pkt.payload[3] << 8);
                }
                report(addr + len);
                await delay(0);
            }
        } else if (chip.type === 'I2C') {
            for (let addr = 0; addr < totalSize; addr += pageSize) {
                throwIfAborted(opts.signal);
                const len = Math.min(pageSize, totalSize - addr);
                const chunk = data.subarray(addr, addr + len);
                let devAddr = chip.address || 0x50;
                let addrBytes = 2;
                if (chip.size <= 2048) {
                    addrBytes = 1;
                    if (chip.size > 256) devAddr |= (addr >> 8) & 0x07;
                }
                const payload = new Uint8Array(1 + addrBytes + len);
                payload[0] = devAddr;
                if (addrBytes === 2) {
                    payload[1] = (addr >> 8) & 0xff;
                    payload[2] = addr & 0xff;
                } else {
                    payload[1] = addr & 0xff;
                }
                payload.set(chunk, 1 + addrBytes);
                await this.client.sendCommand(OpupCmd.I2C_WRITE, payload);
                await delay(5);
                programmedPages++;
                report(addr + len);
                await delay(0);
            }
        } else {
            throw new Error(`Write not implemented for ${chip.type}`);
        }

        const elapsed = (Date.now() - startTime) / 1000;
        const kbps = elapsed > 0 ? (totalSize / 1024 / elapsed).toFixed(1) : '0.0';
        opts.onLog?.(`Write complete in ${elapsed.toFixed(2)}s (${kbps} KiB/s, ${programmedPages} pages programmed)`);
        return { programmedPages };
    }

    async blankCheck(chip: ChipDef, opts: OperationOptions = {}): Promise<BlankCheckResult> {
        const data = await this.readChip(chip, 'Blank check read', opts);
        for (let i = 0; i < data.length; i++) {
            if (data[i] !== 0xff) {
                return { isBlank: false, firstNonFfOffset: i, firstNonFfValue: data[i] };
            }
        }
        return { isBlank: true, firstNonFfOffset: -1, firstNonFfValue: 0xff };
    }

    async verifyChip(
        chip: ChipDef,
        expected: Uint8Array,
        opts: OperationOptions = {}
    ): Promise<{ errors: number; firstDiffs: string[] }> {
        const actual = await this.readChip(chip, 'Verify read', opts);
        const len = Math.min(actual.length, expected.length);
        let errors = 0;
        const firstDiffs: string[] = [];
        for (let i = 0; i < len; i++) {
            if (actual[i] !== expected[i]) {
                errors++;
                if (firstDiffs.length < 5) {
                    firstDiffs.push(
                        `Diff @ 0x${i.toString(16).toUpperCase()}: Buffer=0x${expected[i].toString(16).padStart(2, '0')} Chip=0x${actual[i].toString(16).padStart(2, '0')}`
                    );
                }
            }
        }
        return { errors, firstDiffs };
    }

    async eraseChip(chip: ChipDef, opts: OperationOptions = {}): Promise<void> {
        if (chip.type !== 'SPI') {
            throw new Error(`Erase not implemented for ${chip.type}`);
        }
        if (!is3v3Safe(chip)) {
            throw new Error(`Blocked: ${chip.name} is not 3.3V!`);
        }
        await this.client.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x06, 0]));
        await this.client.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0xc7, 0]));
        while (true) {
            throwIfAborted(opts.signal);
            await delay(500);
            const pkt = await this.client.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x05, 1, 0x00]));
            if ((pkt.payload[0] & 0x01) === 0) {
                break;
            }
        }
    }
}
