import { useCallback, useEffect, useState } from 'react';
import { OPUPClient, OpupBusEvent, OpupCmd, QSPIMode } from './lib/opup';
import { WebSerialTransport } from './lib/opup/web-transport';
import { ChipDef, CHIP_DB, identifySpiChip, is3v3Safe } from './lib/chips';
import {
    buildQspiStreamReadPayload,
    buildQspiWritePayload,
    chooseFlashAddressing,
} from './lib/flash/addressing';
import { sha256Hex } from './lib/hash';
import { DeviceStatus, TopStatusBar, WorkspaceTab } from './components/TopStatusBar';
import { ActionPanel } from './components/ActionPanel';
import { ConsolePanel } from './components/ConsolePanel';
import { ChipDatabaseView } from './views/ChipDatabaseView';
import { HexEditorView } from './views/HexEditorView';
import { BusMonitorView } from './views/BusMonitorView';
import { DiagnosticsView } from './views/DiagnosticsView';
import { SecurityView } from './views/SecurityView';
import { ScriptView } from './views/ScriptView';
import { ToastContainer, ToastItem, ToastKind } from './components/ToastContainer';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_MONITOR_EVENTS = 300;
let toastSeq = 0;

export function App() {
    const [activeTab, setActiveTab] = useState<WorkspaceTab>('hex');
    const [showConsole, setShowConsole] = useState(true);
    const [connected, setConnected] = useState(false);
    const [isBusy, setIsBusy] = useState(false);
    const [progress, setProgress] = useState(0);
    const [speedKbps, setSpeedKbps] = useState<number | null>(null);
    const [etaSec, setEtaSec] = useState<number | null>(null);
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const [qspiMode, setQspiMode] = useState<QSPIMode>(QSPIMode.STANDARD);
    const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
    const [lastSha256, setLastSha256] = useState<string | null>(null);
    const [logs, setLogs] = useState<string[]>([]);
    const [monitorRecording, setMonitorRecording] = useState(false);
    const [busEvents, setBusEvents] = useState<OpupBusEvent[]>([]);

    const [selectedChip, setSelectedChip] = useState<ChipDef>(() => {
        return identifySpiChip(0xef, 0x40, 0x18) || CHIP_DB[0];
    });
    const [memoryData, setMemoryData] = useState<Uint8Array>(
        () => new Uint8Array(selectedChip.size).fill(0xff)
    );

    const [opupClient] = useState<OPUPClient>(() => {
        const transport = new WebSerialTransport();
        return new OPUPClient(transport);
    });

    const handleLog = useCallback((msg: string) => {
        setLogs((prev) => [...prev.slice(-299), msg]);
    }, []);

    const pushToast = useCallback((kind: ToastKind, message: string) => {
        const id = ++toastSeq;
        setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
        setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 3500);
    }, []);

    useEffect(() => {
        if (!monitorRecording) {
            opupClient.setMonitor(null);
            return;
        }
        opupClient.setMonitor((ev) => {
            setBusEvents((prev) => {
                const next = [...prev, ev];
                return next.length > MAX_MONITOR_EVENTS
                    ? next.slice(next.length - MAX_MONITOR_EVENTS)
                    : next;
            });
        });
        return () => opupClient.setMonitor(null);
    }, [monitorRecording, opupClient]);

    const refreshStatus = useCallback(async () => {
        if (!opupClient.isConnected()) return;
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.SYS_GET_STATUS);
            if (pkt.payload.length >= 5) {
                const statusCode = pkt.payload[0];
                const view = new DataView(pkt.payload.buffer, pkt.payload.byteOffset, pkt.payload.byteLength);
                const uptimeMs = view.getUint32(1, true);
                const freeRam = pkt.payload.length >= 9 ? view.getUint32(5, true) : undefined;
                setDeviceStatus({ statusCode, uptimeMs, freeRam });
            }
        } catch (err: any) {
            handleLog(`Status error: ${err.message}`);
        }
    }, [opupClient, handleLog]);

    const handleConnect = async () => {
        try {
            await opupClient.connect();
            setConnected(true);
            handleLog('System Connected. Testing Link...');
            await delay(100);
            try {
                const pkt = await opupClient.sendCommand(OpupCmd.SYS_PING);
                if (pkt.payload.length >= 2 && pkt.payload[0] === 0xca && pkt.payload[1] === 0xfe) {
                    handleLog('Connection Verified: UniProg-X Online');
                    pushToast('success', 'UniProg-X connected');
                    await refreshStatus();
                } else {
                    handleLog('Warning: Unexpected PING response.');
                }
            } catch {
                handleLog('Warning: Connected, but device did not respond to PING.');
            }
        } catch (err: any) {
            handleLog(`Connection Error: ${err.message}`);
        }
    };

    const handleDisconnect = async () => {
        await opupClient.disconnect();
        setConnected(false);
        setDeviceStatus(null);
        handleLog('Disconnected.');
    };

    const handleSelectChip = (chip: ChipDef) => {
        setSelectedChip(chip);
        setMemoryData(new Uint8Array(chip.size).fill(0xff));
        setLastSha256(null);
        handleLog(`Selected: ${chip.name} (${chip.size} B)`);
        setActiveTab('hex');
    };

    const handleScanSPI = async () => {
        if (!opupClient.isConnected()) return;
        setIsBusy(true);
        handleLog('Scanning SPI Bus (JEDEC ID)...');
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.SPI_SCAN);
            const count = pkt.payload[0];
            if (count > 0 && pkt.payload.length >= 4) {
                const manId = pkt.payload[1];
                const typeId = pkt.payload[2];
                const capId = pkt.payload[3];
                handleLog(
                    `SPI Detect: ManID=0x${manId.toString(16).toUpperCase().padStart(2, '0')} Type=0x${typeId.toString(16).toUpperCase().padStart(2, '0')} Cap=0x${capId.toString(16).toUpperCase().padStart(2, '0')}`
                );
                const match = identifySpiChip(manId, typeId, capId);
                if (match) {
                    handleLog(`Identified: ${match.name}${is3v3Safe(match) ? '' : ' [WARNING: NON-3.3V!]'}`);
                    pushToast(is3v3Safe(match) ? 'success' : 'warn', `Detected ${match.name}`);
                    setSelectedChip(match);
                    setMemoryData(new Uint8Array(match.size).fill(0xff));
                    setLastSha256(null);
                } else {
                    handleLog('Unknown SPI Chip');
                }
            } else if (pkt.payload.length >= 5) {
                const raw = Array.from(pkt.payload.slice(1, 5))
                    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
                    .join(' ');
                handleLog(`SPI Scan: No chip detected. Raw JEDEC: [${raw}]`);
            } else {
                handleLog('SPI Scan: No chip detected');
            }
        } catch (err: any) {
            handleLog(`SPI Scan Error: ${err.message}`);
        } finally {
            setIsBusy(false);
        }
    };

    const handleScanI2C = async () => {
        if (!opupClient.isConnected()) return;
        setIsBusy(true);
        handleLog('Scanning I2C Bus...');
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.I2C_SCAN);
            const count = pkt.payload[0];
            if (count === 0) {
                handleLog('I2C Scan: No devices found.');
            } else {
                const addrs: string[] = [];
                for (let i = 0; i < count; i++) {
                    addrs.push(`0x${pkt.payload[1 + i].toString(16).toUpperCase()}`);
                }
                handleLog(`I2C Scan: Found ${count} device(s): ${addrs.join(', ')}`);
                if (addrs.includes('0x50')) {
                    const eeprom = CHIP_DB.find((c) => c.type === 'I2C' && c.name === '24C02');
                    if (eeprom) {
                        setSelectedChip(eeprom);
                        setMemoryData(new Uint8Array(eeprom.size).fill(0xff));
                        handleLog('Selected default I2C EEPROM: 24C02 (0x50)');
                    }
                }
            }
        } catch (err: any) {
            handleLog(`I2C Scan Error: ${err.message}`);
        } finally {
            setIsBusy(false);
        }
    };

    const readChipBuffer = async (chip: ChipDef, label: string): Promise<Uint8Array> => {
        const startTime = Date.now();
        const totalSize = chip.size;
        const isSpi = chip.type === 'SPI';
        const out = new Uint8Array(totalSize);
        let lastProgress = -1;

        const reportProgress = (doneBytes: number) => {
            const p = Math.floor((doneBytes / totalSize) * 100);
            if (p !== lastProgress) {
                lastProgress = p;
                const elapsedSec = (Date.now() - startTime) / 1000;
                const rate = elapsedSec > 0 ? doneBytes / 1024 / elapsedSec : 0;
                const remSec = rate > 0 ? (totalSize - doneBytes) / 1024 / rate : 0;
                setProgress(p);
                setSpeedKbps(rate);
                setEtaSec(remSec);
            }
        };

        if (isSpi) {
            const addrPlan = chooseFlashAddressing(chip.size, chip.jedecId);
            let offset = 0;
            const streamBlock = 256 * 1024;
            while (offset < totalSize) {
                const reqLen = Math.min(streamBlock, totalSize - offset);
                const payload = buildQspiStreamReadPayload(addrPlan, offset, reqLen, 0);
                const blockStart = offset;
                await opupClient.sendStreamCommand(
                    OpupCmd.QSPI_STREAM_READ,
                    payload,
                    reqLen,
                    (chunk, recTotal) => {
                        out.set(chunk, blockStart + recTotal - chunk.length);
                        reportProgress(blockStart + recTotal);
                    }
                );
                offset += reqLen;
                await delay(0);
            }
        } else if (chip.type === 'I2C') {
            const chunkSize = 256;
            for (let addr = 0; addr < totalSize; addr += chunkSize) {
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
                await opupClient.sendCommand(OpupCmd.I2C_WRITE, wp);
                const rp = new Uint8Array([devAddr, len & 0xff, (len >> 8) & 0xff]);
                const resp = await opupClient.sendCommand(OpupCmd.I2C_READ, rp);
                out.set(resp.payload, addr);
                reportProgress(addr + len);
                await delay(0);
            }
        } else {
            throw new Error(`Read not implemented for ${chip.type}`);
        }

        const elapsed = (Date.now() - startTime) / 1000;
        const kbps = elapsed > 0 ? (totalSize / 1024 / elapsed).toFixed(1) : '0.0';
        handleLog(`${label} complete in ${elapsed.toFixed(2)}s (${kbps} KiB/s)`);
        setSpeedKbps(null);
        setEtaSec(null);
        return out;
    };

    const handleRead = async () => {
        if (!connected || isBusy) return;
        setIsBusy(true);
        handleLog(`Reading ${selectedChip.name} (${selectedChip.size} bytes)...`);
        try {
            const data = await readChipBuffer(selectedChip, 'Read');
            setMemoryData(data);
            const digest = await sha256Hex(data);
            setLastSha256(digest);
            handleLog(`SHA-256: ${digest}`);
            pushToast('success', `Read ${selectedChip.name} complete`);
            setActiveTab('hex');
        } catch (err: any) {
            handleLog(`Read Failed: ${err.message}`);
            pushToast('error', `Read failed: ${err.message}`);
        } finally {
            setIsBusy(false);
            setProgress(0);
            setSpeedKbps(null);
            setEtaSec(null);
        }
    };

    const handleDoubleDump = async () => {
        if (!connected || isBusy || selectedChip.type !== 'SPI') return;
        setIsBusy(true);
        handleLog(`Double Dump & Compare: ${selectedChip.name}...`);
        try {
            const d1 = await readChipBuffer(selectedChip, 'Pass 1/2');
            const h1 = await sha256Hex(d1);
            handleLog(`Pass 1 SHA-256: ${h1}`);
            const d2 = await readChipBuffer(selectedChip, 'Pass 2/2');
            const h2 = await sha256Hex(d2);
            handleLog(`Pass 2 SHA-256: ${h2}`);
            setMemoryData(d1);
            setLastSha256(h1);
            if (h1 === h2) {
                handleLog('Double Dump MATCH — backup verified.');
                pushToast('success', 'Double Dump MATCH');
            } else {
                handleLog('ERROR: Double Dump MISMATCH! Check contacts/power before writing.');
                pushToast('error', 'Double Dump MISMATCH!');
            }
        } catch (err: any) {
            handleLog(`Double Dump Failed: ${err.message}`);
        } finally {
            setIsBusy(false);
            setProgress(0);
        }
    };

    const handleWrite = async () => {
        if (!connected || isBusy) return;
        if (!is3v3Safe(selectedChip)) {
            handleLog(`Blocked: ${selectedChip.name} is not 3.3V!`);
            return;
        }
        if (!confirm(`Write ${selectedChip.size} bytes to ${selectedChip.name}? Ensure you have a verified dump first.`)) {
            return;
        }
        setIsBusy(true);
        handleLog(`Writing ${selectedChip.name}...`);
        try {
            const totalSize = selectedChip.size;
            const pageSize = selectedChip.pageSize || 256;
            const addrPlan =
                selectedChip.type === 'SPI'
                    ? chooseFlashAddressing(selectedChip.size, selectedChip.jedecId)
                    : null;
            let lastProgress = -1;

            for (let addr = 0; addr < totalSize; addr += pageSize) {
                const len = Math.min(pageSize, totalSize - addr);
                const chunkData = memoryData.subarray(addr, addr + len);

                if (selectedChip.type === 'I2C') {
                    let devAddr = selectedChip.address || 0x50;
                    let addrBytes = 2;
                    if (selectedChip.size <= 2048) {
                        addrBytes = 1;
                        if (selectedChip.size > 256) devAddr |= (addr >> 8) & 0x07;
                    }
                    const payload = new Uint8Array(1 + addrBytes + len);
                    payload[0] = devAddr;
                    if (addrBytes === 2) {
                        payload[1] = (addr >> 8) & 0xff;
                        payload[2] = addr & 0xff;
                    } else {
                        payload[1] = addr & 0xff;
                    }
                    payload.set(chunkData, 1 + addrBytes);
                    await opupClient.sendCommand(OpupCmd.I2C_WRITE, payload);
                    await delay(5);
                } else if (selectedChip.type === 'SPI' && addrPlan) {
                    await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x06, 0]));
                    const payload = buildQspiWritePayload(addrPlan, addr, chunkData);
                    await opupClient.sendCommand(OpupCmd.QSPI_WRITE, payload);
                    await delay(3);
                } else {
                    throw new Error(`Write not implemented for ${selectedChip.type}`);
                }

                const p = Math.floor(((addr + len) / totalSize) * 100);
                if (p !== lastProgress) {
                    lastProgress = p;
                    setProgress(p);
                    await delay(0);
                }
            }
            handleLog('Write Complete.');
        } catch (err: any) {
            handleLog(`Write Failed: ${err.message}`);
        } finally {
            setIsBusy(false);
            setProgress(0);
        }
    };

    const handleVerify = async () => {
        if (!connected || isBusy) return;
        setIsBusy(true);
        handleLog(`Verifying ${selectedChip.name}...`);
        try {
            const chipData = await readChipBuffer(selectedChip, 'Verify read');
            let errors = 0;
            for (let i = 0; i < Math.min(chipData.length, memoryData.length); i++) {
                if (chipData[i] !== memoryData[i]) {
                    errors++;
                    if (errors <= 5) {
                        handleLog(
                            `Diff @ 0x${i.toString(16)}: Buffer=0x${memoryData[i].toString(16)} Chip=0x${chipData[i].toString(16)}`
                        );
                    }
                }
            }
            if (errors === 0) handleLog('Verification OK (0 differences).');
            else handleLog(`Verification FAILED (${errors} difference(s)).`);
        } catch (err: any) {
            handleLog(`Verify Failed: ${err.message}`);
        } finally {
            setIsBusy(false);
            setProgress(0);
        }
    };

    const handleErase = async () => {
        if (!connected || isBusy) return;
        if (selectedChip.type !== 'SPI') {
            handleLog(`Erase not implemented for ${selectedChip.type}.`);
            return;
        }
        if (!confirm(`ERASE ENTIRE ${selectedChip.name}? This cannot be undone.`)) return;
        setIsBusy(true);
        handleLog(`Erasing ${selectedChip.name}...`);
        try {
            await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x06, 0]));
            await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0xc7, 0]));
            let busy = true;
            while (busy) {
                await delay(500);
                const pkt = await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x05, 1, 0x00]));
                if ((pkt.payload[0] & 0x01) === 0) busy = false;
            }
            setMemoryData(new Uint8Array(selectedChip.size).fill(0xff));
            handleLog('Chip Erase Complete.');
        } catch (err: any) {
            handleLog(`Erase Failed: ${err.message}`);
        } finally {
            setIsBusy(false);
        }
    };

    const handleSetQspiMode = async (mode: QSPIMode) => {
        if (!connected) return;
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.QSPI_SET_MODE, new Uint8Array([mode]));
            setQspiMode((pkt.payload[0] ?? mode) as QSPIMode);
            handleLog(`QSPI mode set to ${mode}`);
        } catch (err: any) {
            handleLog(`Set QSPI mode failed: ${err.message}`);
        }
    };

    const handleLoadFile = async (file: File) => {
        const buf = new Uint8Array(await file.arrayBuffer());
        const next = new Uint8Array(selectedChip.size).fill(0xff);
        next.set(buf.subarray(0, selectedChip.size));
        setMemoryData(next);
        const digest = await sha256Hex(next);
        setLastSha256(digest);
        handleLog(`Loaded ${file.name} (${buf.length} B) · SHA-256: ${digest}`);
        setActiveTab('hex');
    };

    const handleSaveFile = () => {
        const blob = new Blob([new Uint8Array(memoryData)], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${selectedChip.name.replace(/\s+/g, '_')}.bin`;
        a.click();
        URL.revokeObjectURL(url);
        handleLog(`Saved ${a.download} (${memoryData.length} B)`);
    };

    return (
        <div
            className="h-screen w-screen flex flex-col overflow-hidden"
            style={{ background: 'var(--fx-void)', color: 'var(--fx-text)' }}
        >
            <TopStatusBar
                connected={connected}
                isBusy={isBusy}
                activeTab={activeTab}
                showConsole={showConsole}
                deviceStatus={deviceStatus}
                onSelectTab={setActiveTab}
                onToggleConsole={() => setShowConsole((v) => !v)}
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
            />

            <div className="flex-1 flex min-h-0 overflow-hidden">
                <ActionPanel
                    connected={connected}
                    isBusy={isBusy}
                    progress={progress}
                    speedKbps={speedKbps}
                    etaSec={etaSec}
                    selectedChip={selectedChip}
                    qspiMode={qspiMode}
                    lastSha256={lastSha256}
                    onOpenChipDb={() => setActiveTab('chips')}
                    onSetQspiMode={handleSetQspiMode}
                    onScanSPI={handleScanSPI}
                    onScanI2C={handleScanI2C}
                    onRead={handleRead}
                    onDoubleDump={handleDoubleDump}
                    onVerify={handleVerify}
                    onWrite={handleWrite}
                    onErase={handleErase}
                    onLoadFile={handleLoadFile}
                    onSaveFile={handleSaveFile}
                />

                <main className="flex-1 min-w-0 min-h-0 overflow-hidden" style={{ background: 'var(--fx-void)' }}>
                    {activeTab === 'hex' && (
                        <HexEditorView
                            selectedChip={selectedChip}
                            data={memoryData}
                            lastSha256={lastSha256}
                            onSha256Computed={setLastSha256}
                        />
                    )}
                    {activeTab === 'chips' && (
                        <ChipDatabaseView selectedChip={selectedChip} onSelectChip={handleSelectChip} />
                    )}
                    {activeTab === 'security' && (
                        <SecurityView connected={connected} opupClient={opupClient} onLog={handleLog} />
                    )}
                    {activeTab === 'scripts' && (
                        <ScriptView connected={connected} opupClient={opupClient} onLog={handleLog} />
                    )}
                    {activeTab === 'monitor' && (
                        <BusMonitorView
                            recording={monitorRecording}
                            events={busEvents}
                            onToggleRecording={() => setMonitorRecording((v) => !v)}
                            onClear={() => setBusEvents([])}
                        />
                    )}
                    {activeTab === 'diagnostics' && (
                        <DiagnosticsView
                            connected={connected}
                            opupClient={opupClient}
                            onLog={handleLog}
                        />
                    )}
                </main>

                {showConsole && (
                    <ConsolePanel logs={logs} onClear={() => setLogs([])} />
                )}
            </div>
            <ToastContainer
                toasts={toasts}
                onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
            />
        </div>
    );
}

export default App;
