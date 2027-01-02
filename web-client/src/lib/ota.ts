import { sha256Hex } from './hash';
import { OpupCmd, OpupPacket } from './opup';

export interface OtaDeviceInfo {
    version: string;
    gitSha: string;
    board: string;
    state: 'CONFIRMED' | 'PENDING_CONFIRM' | 'ROLLED_BACK' | string;
    bootAttempts: number;
    hasBackup: boolean;
    fsReady: boolean;
    fsFree: number;
}

export interface FirmwareRelease {
    version: string;
    gitSha: string;
    board: string;
    binFile: string;
    uf2File: string;
    size: number;
    sha256: string;
    builtAt: string;
}

export interface FirmwareManifest {
    latest: FirmwareRelease;
    releases: FirmwareRelease[];
}

export interface OtaCommandClient {
    sendCommand(cmd: OpupCmd, payload?: Uint8Array): Promise<OpupPacket>;
}

export interface OtaUploadOptions {
    signal?: AbortSignal;
    onProgress?: (percent: number, done: number, total: number) => void;
    onStage?: (stage: string) => void;
}

function hexToBytes(hex: string): Uint8Array {
    const clean = hex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(clean)) {
        throw new Error('Invalid SHA-256 hex digest');
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
        out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

export function validateRp2040Image(bin: Uint8Array): { ok: boolean; reason?: string } {
    if (bin.length < 512) {
        return { ok: false, reason: `Image too small (${bin.length} B < 512 B)` };
    }
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const sp = view.getUint32(0x100, true);
    const reset = view.getUint32(0x104, true);
    if (sp < 0x20000000 || sp > 0x20042000) {
        return { ok: false, reason: `Invalid RP2040 initial SP: 0x${sp.toString(16).toUpperCase()}` };
    }
    if (reset < 0x10000000 || reset > 0x10ffffff || (reset & 1) === 0) {
        return { ok: false, reason: `Invalid RP2040 reset vector: 0x${reset.toString(16).toUpperCase()}` };
    }
    return { ok: true };
}

export async function fetchFirmwareManifest(
    url = './firmware/manifest.json'
): Promise<FirmwareManifest> {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
        throw new Error(`Failed to fetch manifest (HTTP ${res.status})`);
    }
    return (await res.json()) as FirmwareManifest;
}

export class OtaClient {
    constructor(private readonly client: OtaCommandClient) {}

    async getInfo(): Promise<OtaDeviceInfo> {
        const pkt = await this.client.sendCommand(OpupCmd.OTA_INFO);
        const text = new TextDecoder().decode(pkt.payload);
        return JSON.parse(text) as OtaDeviceInfo;
    }

    async uploadAndApply(
        bin: Uint8Array,
        version: string,
        expectedSha256Hex?: string,
        opts: OtaUploadOptions = {}
    ): Promise<string> {
        opts.onStage?.('Validating RP2040 vector table…');
        const check = validateRp2040Image(bin);
        if (!check.ok) {
            throw new Error(check.reason || 'Invalid RP2040 firmware image');
        }

        opts.onStage?.('Computing SHA-256…');
        const actualShaHex = await sha256Hex(bin);
        if (expectedSha256Hex && actualShaHex.toLowerCase() !== expectedSha256Hex.toLowerCase()) {
            throw new Error(`SHA-256 mismatch before upload (expected ${expectedSha256Hex.slice(0, 12)}…, got ${actualShaHex.slice(0, 12)}…)`);
        }

        const shaBytes = hexToBytes(actualShaHex);
        const verBytes = new TextEncoder().encode(version.slice(0, 23));
        const begin = new Uint8Array(4 + 32 + 1 + verBytes.length);
        const beginView = new DataView(begin.buffer);
        beginView.setUint32(0, bin.length, true);
        begin.set(shaBytes, 4);
        begin[36] = verBytes.length;
        begin.set(verBytes, 37);

        opts.onStage?.('Preparing LittleFS staging (/ota/new.bin)…');
        await this.client.sendCommand(OpupCmd.OTA_BEGIN, begin);

        opts.onStage?.('Uploading firmware chunks…');
        const chunkSize = 2048;
        for (let off = 0; off < bin.length; off += chunkSize) {
            if (opts.signal?.aborted) {
                throw new Error('OTA upload cancelled');
            }
            const slice = bin.subarray(off, Math.min(off + chunkSize, bin.length));
            const payload = new Uint8Array(4 + slice.length);
            new DataView(payload.buffer).setUint32(0, off, true);
            payload.set(slice, 4);
            await this.client.sendCommand(OpupCmd.OTA_CHUNK, payload);
            const done = off + slice.length;
            opts.onProgress?.(Math.floor((done / bin.length) * 100), done, bin.length);
        }

        opts.onStage?.('Verifying SHA-256 on RP2040…');
        const finPkt = await this.client.sendCommand(OpupCmd.OTA_FINISH);
        const deviceShaHex = bytesToHex(finPkt.payload);
        if (deviceShaHex !== actualShaHex.toLowerCase()) {
            throw new Error(`On-chip SHA-256 mismatch (device=${deviceShaHex.slice(0, 12)}…)`);
        }

        opts.onStage?.('Backing up current FW & applying update…');
        await this.client.sendCommand(OpupCmd.OTA_APPLY);
        opts.onStage?.('Rebooting into new firmware — reconnect to confirm boot.');
        return actualShaHex;
    }

    async confirm(): Promise<void> {
        await this.client.sendCommand(OpupCmd.OTA_CONFIRM);
    }

    async rollback(): Promise<void> {
        await this.client.sendCommand(OpupCmd.OTA_ROLLBACK);
    }

    async enterBootloader(): Promise<void> {
        await this.client.sendCommand(OpupCmd.BOOTLOADER);
    }
}
