export interface OPUPTransport {
    /**
     * Connect to the transport (e.g., open serial port)
     */
    connect(): Promise<void>;

    /**
     * Disconnect from the transport
     */
    disconnect(): Promise<void>;

    /**
     * Write data to the transport
     */
    write(data: Uint8Array): Promise<void>;

    /**
     * Register a callback for incoming data
     */
    onData(callback: (data: Uint8Array) => void): void;

    /**
     * Check if connected
     */
    /**
     * Check if connected
     */
    isConnected(): boolean;

    /**
     * Register a callback for transport errors
     */
    onError(callback: (err: Error) => void): void;

    /**
     * Optional callback fired when underlying port disconnects unexpectedly
     */
    onDisconnect?(callback: () => void): void;

    /**
     * Optional debug logging toggle (off by default to avoid RX overhead)
     */
    debug?: boolean;
}
