import { OPUPTransport } from './transport';

export class WebSerialTransport implements OPUPTransport {
    private port: SerialPort | null = null;
    private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    private dataCallback: ((data: Uint8Array) => void) | null = null;
    private errorCallback: ((err: Error) => void) | null = null;
    private disconnectCallback: (() => void) | null = null;
    private keepReading = false;
    private writeChain: Promise<void> = Promise.resolve();
    public debug = false;

    private readonly handlePortDisconnect = () => {
        this.keepReading = false;
        this.port = null;
        this.disconnectCallback?.();
    };

    async connect(): Promise<void> {
        try {
            const port = await navigator.serial.requestPort();
            await port.open({ baudRate: 115200, bufferSize: 65536 });
            // Assert DTR/RTS. Firmware expects DTR for Serial.io operation.
            await port.setSignals({ dataTerminalReady: true, requestToSend: true });
            (port as unknown as EventTarget).addEventListener?.('disconnect', this.handlePortDisconnect);

            this.port = port;
            this.keepReading = true;
            this.readLoop();
        } catch (err) {
            console.error('WebSerial connect failed:', err);
            throw err;
        }
    }

    async disconnect(): Promise<void> {
        this.keepReading = false;
        if (this.reader) {
            try {
                await this.reader.cancel();
            } catch {
                // Ignore cancel errors during teardown
            }
            try {
                this.reader.releaseLock();
            } catch {
                // Ignore lock release errors
            }
            this.reader = null;
        }
        if (this.port) {
            (this.port as unknown as EventTarget).removeEventListener?.('disconnect', this.handlePortDisconnect);
            try {
                await this.port.close();
            } catch {
                // Ignore close errors if device was unplugged
            }
            this.port = null;
        }
    }

    write(data: Uint8Array): Promise<void> {
        const next = this.writeChain.then(async () => {
            if (!this.port || !this.port.writable) {
                throw new Error('Port not writable');
            }
            if (this.debug) {
                console.log(
                    'TX:',
                    Array.from(data)
                        .map((b) => b.toString(16).padStart(2, '0'))
                        .join(' ')
                );
            }
            const writer = this.port.writable.getWriter();
            try {
                await writer.write(data);
            } finally {
                writer.releaseLock();
            }
        });
        // Keep queue alive even if a single write rejects
        this.writeChain = next.catch(() => {});
        return next;
    }

    onData(callback: (data: Uint8Array) => void): void {
        this.dataCallback = callback;
    }

    onError(callback: (err: Error) => void): void {
        this.errorCallback = callback;
    }

    onDisconnect(callback: () => void): void {
        this.disconnectCallback = callback;
    }

    isConnected(): boolean {
        return this.port !== null && this.port.readable !== null;
    }

    private async readLoop() {
        if (!this.port || !this.port.readable) return;

        try {
            this.reader = this.port.readable.getReader();

            while (this.keepReading) {
                const { value, done } = await this.reader.read();
                if (done) break;
                if (value) {
                    if (this.debug) {
                        console.log(
                            'RX:',
                            Array.from(value)
                                .map((b) => b.toString(16).padStart(2, '0'))
                                .join(' ')
                        );
                    }
                    if (this.dataCallback) {
                        this.dataCallback(value);
                    }
                }
            }
        } catch (err: unknown) {
            if (this.keepReading) {
                const error = err instanceof Error ? err : new Error(String(err));
                console.error('Read error:', error);
                if (this.errorCallback) {
                    this.errorCallback(error);
                }
            }
        } finally {
            if (this.reader) {
                try {
                    this.reader.releaseLock();
                } catch {
                    // Already released
                }
                this.reader = null;
            }
        }
    }
}
