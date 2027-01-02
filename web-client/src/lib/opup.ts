import { OPUPTransport } from './opup/transport';

// OPUP Protocol Constants
const OPUP_SOF = 0xA5;

export enum OpupCmd {
    SYS_PING = 0x01,
    SYS_GET_CAPS = 0x02,
    SYS_GET_STATUS = 0x03,
    SYS_RESET = 0x04,
    SYS_GPIO_TEST = 0x05,

    I2C_SCAN = 0x10,
    I2C_READ = 0x11,
    I2C_WRITE = 0x12,

    SPI_SCAN = 0x20,
    SPI_CONFIG = 0x21,
    SPI_XFER = 0x22,

    // QSPI Commands (Quad SPI modes)
    QSPI_SET_MODE = 0x25,   // Set QSPI mode (0-5)
    QSPI_READ = 0x26,       // Read with current mode
    QSPI_WRITE = 0x27,      // Write with current mode
    QSPI_FAST_READ = 0x28,   // Fast page read
    QSPI_CMD = 0x29,         // Raw command execution
    QSPI_STREAM_READ = 0x2A, // Streaming DMA read (multi-frame)
    QSPI_BULK_WRITE = 0x2B,  // Bulk HW SPI0 page write (WREN + PP + WIP poll)

    ISP_ENTER = 0x30,
    ISP_XFER = 0x31,
    ISP_EXIT = 0x32,

    SWD_INIT = 0x40,
    SWD_READ = 0x41,
    SWD_WRITE = 0x42,

    BOOTLOADER = 0x50,
    OTA_INFO = 0x51,
    OTA_BEGIN = 0x52,
    OTA_CHUNK = 0x53,
    OTA_FINISH = 0x54,
    OTA_APPLY = 0x55,
    OTA_CONFIRM = 0x56,
    OTA_ROLLBACK = 0x57
}

/**
 * QSPI Operating Modes
 * Format notation: CMD-ADDR-DATA (number of IO lines used)
 */
export enum QSPIMode {
    STANDARD = 0,   // 1-1-1: Standard SPI (default)
    DUAL_OUT = 1,   // 1-1-2: Dual output (data on IO0+IO1)
    DUAL_IO = 2,    // 1-2-2: Dual I/O (addr+data on IO0+IO1)
    QUAD_OUT = 3,   // 1-1-4: Quad output (data on IO0-IO3)
    QUAD_IO = 4,    // 1-4-4: Quad I/O (addr+data on IO0-IO3)
    QPI = 5         // 4-4-4: Full QPI (cmd+addr+data on IO0-IO3)
}

export interface OpupPacket {
    seq: number;
    cmd: number;
    flags: number;
    payload: Uint8Array;
}

export interface OpupBusEvent {
    id: number;
    ts: number;
    dir: 'TX' | 'RX';
    seq: number;
    cmd: number;
    flags: number;
    len: number;
    crcOk: boolean;
    preview: string;
}

export function getOpupCmdName(cmd: number): string {
    return OpupCmd[cmd] || `0x${cmd.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function formatHexPreview(data: Uint8Array, maxBytes = 16): string {
    const n = Math.min(data.length, maxBytes);
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
        parts.push(data[i].toString(16).toUpperCase().padStart(2, '0'));
    }
    return data.length > maxBytes ? `${parts.join(' ')} …` : parts.join(' ');
}

export class OPUPClient {
    private static instanceCounter = 0;
    private instanceId: number;
    private seqCounter: number = 1;
    private pendingRequests: Map<number, (pkt: OpupPacket) => void> = new Map();
    private transport: OPUPTransport;
    private monitorCb: ((ev: OpupBusEvent) => void) | null = null;
    private eventId = 0;

    public setMonitor(cb: ((ev: OpupBusEvent) => void) | null) {
        this.monitorCb = cb;
    }

    constructor(transport: OPUPTransport) {
        this.instanceId = ++OPUPClient.instanceCounter;
        this.transport = transport;
        this.transport.onData((data) => this.handleData(data));
    }

    public async connect(): Promise<void> {
        await this.transport.connect();
    }

    public onError(callback: (err: Error) => void): void {
        this.transport.onError(callback);
    }

    public onDisconnect(callback: () => void): void {
        this.transport.onDisconnect?.(callback);
    }

    public setDebug(enabled: boolean): void {
        this.debug = enabled;
        this.transport.debug = enabled;
    }

    public async disconnect(): Promise<void> {
        await this.transport.disconnect();
    }

    public isConnected(): boolean {
        return this.transport.isConnected();
    }

    public async sendCommand(cmd: OpupCmd, payload: Uint8Array = new Uint8Array(0)): Promise<OpupPacket> {
        if (!this.transport.isConnected()) {
            throw new Error('Not connected');
        }

        const seq = this.seqCounter++;
        if (this.seqCounter > 255) this.seqCounter = 1;

        return new Promise((resolve, reject) => {
            let timeout: ReturnType<typeof setTimeout>;

            // Register the promise BEFORE sending the command
            if (this.debug) {
                console.log(`[OPUPClient #${this.instanceId}] Registering SEQ=${seq}, map size before=${this.pendingRequests.size}`);
            }
            this.pendingRequests.set(seq, (pkt) => {
                clearTimeout(timeout);
                if (pkt.flags & 0x02) { // Error flag
                    const errCode = pkt.payload[0];
                    reject(new Error(`OPUP Error: Code 0x${errCode.toString(16)}`));
                } else {
                    resolve(pkt);
                }
            });

            // Set timeout AFTER registering
            timeout = setTimeout(() => {
                this.pendingRequests.delete(seq);
                reject(new Error(`OPUP Timeout for CMD 0x${cmd.toString(16)} SEQ ${seq}`));
            }, 4000); // 4s timeout to cover LOG_WAIT

            // Build packet
            const packet = new Uint8Array(6 + payload.length + 4);
            packet[0] = OPUP_SOF;
            packet[1] = seq;
            packet[2] = cmd;
            packet[3] = 0; // flags
            packet[4] = payload.length & 0xFF;
            packet[5] = (payload.length >> 8) & 0xFF;
            packet.set(payload, 6);

            // Calculate CRC32 over header + payload
            const crc = calculateCRC32(packet.slice(0, 6 + payload.length));
            packet[6 + payload.length] = crc & 0xFF;
            packet[6 + payload.length + 1] = (crc >> 8) & 0xFF;
            packet[6 + payload.length + 2] = (crc >> 16) & 0xFF;
            packet[6 + payload.length + 3] = (crc >> 24) & 0xFF;

            // Send packet
            if (this.monitorCb) {
                this.monitorCb({
                    id: ++this.eventId,
                    ts: Date.now(),
                    dir: 'TX',
                    seq,
                    cmd,
                    flags: 0,
                    len: payload.length,
                    crcOk: true,
                    preview: formatHexPreview(payload),
                });
            }
            this.transport.write(packet);
        });
    }

    /**
     * Send a streaming command (e.g. QSPI_STREAM_READ 0x2A) and receive
     * multiple OPUP response frames with the same SEQ until expectedBytes
     * are collected. Timeout resets on each received chunk.
     */
    async sendStreamCommand(
        cmd: OpupCmd,
        payload: Uint8Array,
        expectedBytes: number,
        onChunk: (chunk: Uint8Array, receivedTotal: number) => void
    ): Promise<void> {
        const seq = this.seqCounter++;
        if (this.seqCounter > 255) this.seqCounter = 1;

        return new Promise((resolve, reject) => {
            let received = 0;
            let timeout: ReturnType<typeof setTimeout>;

            const armTimeout = () => {
                clearTimeout(timeout);
                timeout = setTimeout(() => {
                    this.pendingRequests.delete(seq);
                    reject(new Error(`OPUP Stream Timeout for CMD 0x${cmd.toString(16)} SEQ ${seq} (${received}/${expectedBytes})`));
                }, 4000);
            };

            const handler = (pkt: OpupPacket) => {
                if (pkt.flags & 0x02) {
                    clearTimeout(timeout);
                    this.pendingRequests.delete(seq);
                    reject(new Error(`OPUP Stream Error code=0x${(pkt.payload[0] ?? 0).toString(16)}`));
                    return;
                }
                received += pkt.payload.length;
                onChunk(pkt.payload, received);
                if (received >= expectedBytes) {
                    clearTimeout(timeout);
                    this.pendingRequests.delete(seq);
                    resolve();
                } else {
                    // Re-arm handler for next frame (processBuffer deletes after calling)
                    this.pendingRequests.set(seq, handler);
                    armTimeout();
                }
            };

            this.pendingRequests.set(seq, handler);
            armTimeout();

            const packet = new Uint8Array(6 + payload.length + 4);
            packet[0] = OPUP_SOF;
            packet[1] = seq;
            packet[2] = cmd;
            packet[3] = 0;
            packet[4] = payload.length & 0xff;
            packet[5] = (payload.length >> 8) & 0xff;
            packet.set(payload, 6);

            const crc = calculateCRC32(packet.subarray(0, 6 + payload.length));
            packet[6 + payload.length] = crc & 0xff;
            packet[6 + payload.length + 1] = (crc >> 8) & 0xff;
            packet[6 + payload.length + 2] = (crc >> 16) & 0xff;
            packet[6 + payload.length + 3] = (crc >> 24) & 0xff;

            this.transport.write(packet);
        });
    }

    // Preallocated buffer for incoming data (grows dynamically up to 1 MiB to avoid dropping frames)
    private rxBuffer = new Uint8Array(65536);
    private static readonly MAX_RX_BUFFER = 1048576;
    private rxLen = 0;
    public debug = false;

    private handleData(chunk: Uint8Array) {
        const needed = this.rxLen + chunk.length;
        if (needed > this.rxBuffer.length) {
            if (needed > OPUPClient.MAX_RX_BUFFER) {
                // Corrupt runaway stream: reset to prevent unbounded growth
                this.rxLen = 0;
                if (chunk.length > this.rxBuffer.length) {
                    return;
                }
            } else {
                let newSize = this.rxBuffer.length * 2;
                while (newSize < needed) {
                    newSize *= 2;
                }
                if (newSize > OPUPClient.MAX_RX_BUFFER) {
                    newSize = OPUPClient.MAX_RX_BUFFER;
                }
                const grown = new Uint8Array(newSize);
                grown.set(this.rxBuffer.subarray(0, this.rxLen), 0);
                this.rxBuffer = grown;
            }
        }

        this.rxBuffer.set(chunk, this.rxLen);
        this.rxLen += chunk.length;

        this.processBuffer();
    }

    private consumeBytes(count: number) {
        const remaining = this.rxLen - count;
        if (remaining > 0) {
            this.rxBuffer.copyWithin(0, count, this.rxLen);
        }
        this.rxLen = remaining;
    }

    private processBuffer() {
        let iterations = 0;
        const MAX_ITERATIONS = 512; // Allow large multi-frame bursts without stalling

        while (this.rxLen >= 6 && iterations < MAX_ITERATIONS) {
            iterations++;

            // Look for SOF
            if (this.rxBuffer[0] !== OPUP_SOF) {
                let sofIdx = -1;
                for (let i = 1; i < this.rxLen; i++) {
                    if (this.rxBuffer[i] === OPUP_SOF) {
                        sofIdx = i;
                        break;
                    }
                }
                if (sofIdx === -1) {
                    this.rxLen = 0;
                    return;
                }
                this.consumeBytes(sofIdx);
                continue;
            }

            // Parse Header
            const seq = this.rxBuffer[1];
            const cmd = this.rxBuffer[2];
            const flags = this.rxBuffer[3];
            const len = this.rxBuffer[4] | (this.rxBuffer[5] << 8);

            // Sanity check on length
            if (len > 4096) {
                // Invalid length, discard this SOF and continue
                this.consumeBytes(1);
                continue;
            }

            const frameSize = 6 + len + 4;
            if (this.rxLen < frameSize) {
                return; // Wait for more data
            }

            // Verify CRC32 without copying
            const receivedCRC = ((this.rxBuffer[6 + len] |
                (this.rxBuffer[6 + len + 1] << 8) |
                (this.rxBuffer[6 + len + 2] << 16) |
                (this.rxBuffer[6 + len + 3] << 24)) >>> 0);
            const calculatedCRC = calculateCRC32(this.rxBuffer.subarray(0, 6 + len));

            if (this.debug) {
                console.log(`Packet: SEQ=${seq} CMD=0x${cmd.toString(16)} LEN=${len} CRC_RX=0x${receivedCRC.toString(16)} CRC_CALC=0x${calculatedCRC.toString(16)}`);
            }

            if (receivedCRC !== calculatedCRC) {
                if (this.monitorCb) {
                    this.monitorCb({
                        id: ++this.eventId,
                        ts: Date.now(),
                        dir: 'RX',
                        seq,
                        cmd,
                        flags,
                        len,
                        crcOk: false,
                        preview: 'CRC MISMATCH',
                    });
                }
                console.error(`CRC MISMATCH! Discarding packet.`);
                this.consumeBytes(1);
                continue;
            }

            // Copy payload out before consuming
            const payload = this.rxBuffer.slice(6, 6 + len);
            this.consumeBytes(frameSize);

            if (this.monitorCb) {
                this.monitorCb({
                    id: ++this.eventId,
                    ts: Date.now(),
                    dir: 'RX',
                    seq,
                    cmd,
                    flags,
                    len,
                    crcOk: true,
                    preview: formatHexPreview(payload),
                });
            }

            // Handle Response (delete before invoking so streaming handlers can re-register)
            const resolver = this.pendingRequests.get(seq);
            if (resolver) {
                this.pendingRequests.delete(seq);
                resolver({ seq, cmd, flags, payload });
            }
        }
    }
}

// Static CRC32 lookup table (IEEE 802.3 reflected polynomial 0xEDB88320)
const CRC32_TABLE = new Uint32Array([
        0x00000000, 0x77073096, 0xee0e612c, 0x990951ba, 0x076dc419, 0x706af48f,
        0xe963a535, 0x9e6495a3, 0x0edb8832, 0x79dcb8a4, 0xe0d5e91e, 0x97d2d988,
        0x09b64c2b, 0x7eb17cbd, 0xe7b82d07, 0x90bf1d91, 0x1db71064, 0x6ab020f2,
        0xf3b97148, 0x84be41de, 0x1adad47d, 0x6ddde4eb, 0xf4d4b551, 0x83d385c7,
        0x136c9856, 0x646ba8c0, 0xfd62f97a, 0x8a65c9ec, 0x14015c4f, 0x63066cd9,
        0xfa0f3d63, 0x8d080df5, 0x3b6e20c8, 0x4c69105e, 0xd56041e4, 0xa2677172,
        0x3c03e4d1, 0x4b04d447, 0xd20d85fd, 0xa50ab56b, 0x35b5a8fa, 0x42b2986c,
        0xdbbbc9d6, 0xacbcf940, 0x32d86ce3, 0x45df5c75, 0xdcd60dcf, 0xabd13d59,
        0x26d930ac, 0x51de003a, 0xc8d75180, 0xbfd06116, 0x21b4f4b5, 0x56b3c423,
        0xcfba9599, 0xb8bda50f, 0x2802b89e, 0x5f058808, 0xc60cd9b2, 0xb10be924,
        0x2f6f7c87, 0x58684c11, 0xc1611dab, 0xb6662d3d, 0x76dc4190, 0x01db7106,
        0x98d220bc, 0xefd5102a, 0x71b18589, 0x06b6b51f, 0x9fbfe4a5, 0xe8b8d433,
        0x7807c9a2, 0x0f00f934, 0x9609a88e, 0xe10e9818, 0x7f6a0dbb, 0x086d3d2d,
        0x91646c97, 0xe6635c01, 0x6b6b51f4, 0x1c6c6162, 0x856530d8, 0xf262004e,
        0x6c0695ed, 0x1b01a57b, 0x8208f4c1, 0xf50fc457, 0x65b0d9c6, 0x12b7e950,
        0x8bbeb8ea, 0xfcb9887c, 0x62dd1ddf, 0x15da2d49, 0x8cd37cf3, 0xfbd44c65,
        0x4db26158, 0x3ab551ce, 0xa3bc0074, 0xd4bb30e2, 0x4adfa541, 0x3dd895d7,
        0xa4d1c46d, 0xd3d6f4fb, 0x4369e96a, 0x346ed9fc, 0xad678846, 0xda60b8d0,
        0x44042d73, 0x33031de5, 0xaa0a4c5f, 0xdd0d7cc9, 0x5005713c, 0x270241aa,
        0xbe0b1010, 0xc90c2086, 0x5768b525, 0x206f85b3, 0xb966d409, 0xce61e49f,
        0x5edef90e, 0x29d9c998, 0xb0d09822, 0xc7d7a8b4, 0x59b33d17, 0x2eb40d81,
        0xb7bd5c3b, 0xc0ba6cad, 0xedb88320, 0x9abfb3b6, 0x03b6e20c, 0x74b1d29a,
        0xead54739, 0x9dd277af, 0x04db2615, 0x73dc1683, 0xe3630b12, 0x94643b84,
        0x0d6d6a3e, 0x7a6a5aa8, 0xe40ecf0b, 0x9309ff9d, 0x0a00ae27, 0x7d079eb1,
        0xf00f9344, 0x8708a3d2, 0x1e01f268, 0x6906c2fe, 0xf762575d, 0x806567cb,
        0x196c3671, 0x6e6b06e7, 0xfed41b76, 0x89d32be0, 0x10da7a5a, 0x67dd4acc,
        0xf9b9df6f, 0x8ebeeff9, 0x17b7be43, 0x60b08ed5, 0xd6d6a3e8, 0xa1d1937e,
        0x38d8c2c4, 0x4fdff252, 0xd1bb67f1, 0xa6bc5767, 0x3fb506dd, 0x48b2364b,
        0xd80d2bda, 0xaf0a1b4c, 0x36034af6, 0x41047a60, 0xdf60efc3, 0xa867df55,
        0x316e8eef, 0x4669be79, 0xcb61b38c, 0xbc66831a, 0x256fd2a0, 0x5268e236,
        0xcc0c7795, 0xbb0b4703, 0x220216b9, 0x5505262f, 0xc5ba3bbe, 0xb2bd0b28,
        0x2bb45a92, 0x5cb36a04, 0xc2d7ffa7, 0xb5d0cf31, 0x2cd99e8b, 0x5bdeae1d,
        0x9b64c2b0, 0xec63f226, 0x756aa39c, 0x026d930a, 0x9c0906a9, 0xeb0e363f,
        0x72076785, 0x05005713, 0x95bf4a82, 0xe2b87a14, 0x7bb12bae, 0x0cb61b38,
        0x92d28e9b, 0xe5d5be0d, 0x7cdcefb7, 0x0bdbdf21, 0x86d3d2d4, 0xf1d4e242,
        0x68ddb3f8, 0x1fda836e, 0x81be16cd, 0xf6b9265b, 0x6fb077e1, 0x18b74777,
        0x88085ae6, 0xff0f6a70, 0x66063bca, 0x11010b5c, 0x8f659eff, 0xf862ae69,
        0x616bffd3, 0x166ccf45, 0xa00ae278, 0xd70dd2ee, 0x4e048354, 0x3903b3c2,
        0xa7672661, 0xd06016f7, 0x4969474d, 0x3e6e77db, 0xaed16a4a, 0xd9d65adc,
        0x40df0b66, 0x37d83bf0, 0xa9bcae53, 0xdebb9ec5, 0x47b2cf7f, 0x30b5ffe9,
        0xbdbdf21c, 0xcabac28a, 0x53b39330, 0x24b4a3a6, 0xbad03605, 0xcdd70693,
        0x54de5729, 0x23d967bf, 0xb3667a2e, 0xc4614ab8, 0x5d681b02, 0x2a6f2b94,
    0xb40bbe37, 0xc30c8ea1, 0x5a05df1b, 0x2d02ef8d
]);

export function calculateCRC32(data: Uint8Array): number {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) {
        const index = (crc ^ data[i]) & 0xFF;
        crc = (crc >>> 8) ^ CRC32_TABLE[index];
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

