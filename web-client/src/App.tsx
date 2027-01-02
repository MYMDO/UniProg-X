import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OPUPClient, OpupBusEvent, OpupCmd, QSPIMode } from './lib/opup';
import { WebSerialTransport } from './lib/opup/web-transport';
import { ChipDef, CHIP_DB, identifySpiChip, identifySpiChipFromProbe, is3v3Safe } from './lib/chips';
import { formatSfdpSummary, parseJedecId, parseSfdp } from './lib/flash/sfdp';
import { getErrorMessage } from './lib/errors';
import { sha256Hex } from './lib/hash';
import { ChipProgrammer, ProgressInfo } from './lib/programmer';
import { DeviceStatus, TopStatusBar, WorkspaceTab } from './components/TopStatusBar';
import { ActionPanel } from './components/ActionPanel';
import { ConsolePanel } from './components/ConsolePanel';
import { ChipDatabaseView } from './views/ChipDatabaseView';
import { HexEditorView } from './views/HexEditorView';
import { BusMonitorView } from './views/BusMonitorView';
import { DiagnosticsView } from './views/DiagnosticsView';
import { FirmwareView } from './views/FirmwareView';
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

    const abortRef = useRef<AbortController | null>(null);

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
    const programmer = useMemo(() => new ChipProgrammer(opupClient), [opupClient]);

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

    const applyProgress = useCallback((info: ProgressInfo) => {
        setProgress(info.percent);
        setSpeedKbps(info.speedKbps);
        setEtaSec(info.etaSec);
    }, []);

    const resetProgress = useCallback(() => {
        abortRef.current = null;
        setIsBusy(false);
        setProgress(0);
        setSpeedKbps(null);
        setEtaSec(null);
    }, []);

    const handleCancel = useCallback(() => {
        abortRef.current?.abort();
        handleLog('Cancelling operation…');
    }, [handleLog]);

    useEffect(() => {
        opupClient.onDisconnect(() => {
            abortRef.current?.abort();
            setConnected(false);
            setDeviceStatus(null);
            handleLog('USB device disconnected.');
            pushToast('warn', 'Device disconnected');
        });
    }, [opupClient, handleLog, pushToast]);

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

    const handleSaveFile = useCallback(() => {
        const blob = new Blob([new Uint8Array(memoryData)], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${selectedChip.name.replace(/\s+/g, '_')}.bin`;
        a.click();
        URL.revokeObjectURL(url);
        handleLog(`Saved ${a.download} (${memoryData.length} B)`);
    }, [memoryData, selectedChip.name, handleLog]);

    // Global keyboard shortcuts: Ctrl+S (save dump), Escape (cancel busy op)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (!isBusy) handleSaveFile();
            } else if (e.key === 'Escape' && isBusy) {
                handleCancel();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isBusy, handleSaveFile, handleCancel]);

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
        } catch (err: unknown) {
            handleLog(`Status error: ${getErrorMessage(err)}`);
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
        } catch (err: unknown) {
            handleLog(`Connection Error: ${getErrorMessage(err)}`);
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
        handleLog('Scanning SPI Bus (JEDEC ID + SFDP)...');
        try {
            await opupClient.sendCommand(OpupCmd.QSPI_SET_MODE, new Uint8Array([QSPIMode.STANDARD]));
            const rawPkt = await opupClient.sendCommand(
                OpupCmd.QSPI_CMD,
                new Uint8Array([0x9f, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
            );
            const jedec = parseJedecId(rawPkt.payload);
            if (!jedec) {
                const raw = Array.from(rawPkt.payload.slice(0, 6))
                    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
                    .join(' ');
                handleLog(`SPI Scan: No chip detected. Raw JEDEC: [${raw}]`);
                return;
            }

            const hex2 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
            handleLog(
                `SPI Detect: Bank ${jedec.bank} ManID=${hex2(jedec.mfr)} Type=${hex2(jedec.memType)} Cap=${hex2(jedec.capCode)}`
            );

            let sfdp = null;
            try {
                const sfdpPkt = await opupClient.sendCommand(
                    OpupCmd.QSPI_READ,
                    new Uint8Array([0x5a, 3, 0, 0, 0, 8, 0x00, 0x01])
                );
                sfdp = parseSfdp(sfdpPkt.payload);
                if (sfdp) {
                    handleLog(`SFDP: ${formatSfdpSummary(sfdp)}`);
                } else {
                    handleLog('SFDP: not present');
                }
            } catch {
                handleLog('SFDP: read failed (continuing with JEDEC ID)');
            }

            const match = identifySpiChipFromProbe(jedec, sfdp);
            if (match) {
                const tag = match.sfdpAuto ? ' [SFDP auto]' : '';
                handleLog(`Identified: ${match.name}${tag}${is3v3Safe(match) ? '' : ' [WARNING: NON-3.3V!]'}`);
                pushToast(is3v3Safe(match) ? 'success' : 'warn', `Detected ${match.name}`);
                setSelectedChip(match);
                setMemoryData(new Uint8Array(match.size).fill(0xff));
                setLastSha256(null);
            } else {
                handleLog('Unknown SPI Chip');
            }
        } catch (err: unknown) {
            handleLog(`SPI Scan Error: ${getErrorMessage(err)}`);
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
        } catch (err: unknown) {
            handleLog(`I2C Scan Error: ${getErrorMessage(err)}`);
        } finally {
            setIsBusy(false);
        }
    };

    const beginOp = () => {
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setIsBusy(true);
        setProgress(0);
        setSpeedKbps(null);
        setEtaSec(null);
        return {
            signal: ctrl.signal,
            qspiMode,
            onProgress: applyProgress,
            onLog: handleLog,
        };
    };

    const handleRead = async () => {
        if (!connected || isBusy) return;
        const opts = beginOp();
        handleLog(`Reading ${selectedChip.name} (${selectedChip.size} bytes)...`);
        try {
            const data = await programmer.readChip(selectedChip, 'Read', opts);
            setMemoryData(data);
            const digest = await sha256Hex(data);
            setLastSha256(digest);
            handleLog(`SHA-256: ${digest}`);
            pushToast('success', `Read ${selectedChip.name} complete`);
            setActiveTab('hex');
        } catch (err: unknown) {
            const msg = getErrorMessage(err);
            handleLog(`Read Failed: ${msg}`);
            pushToast('error', `Read failed: ${msg}`);
        } finally {
            resetProgress();
        }
    };

    const handleDoubleDump = async () => {
        if (!connected || isBusy || selectedChip.type !== 'SPI') return;
        const opts = beginOp();
        handleLog(`Double Dump & Compare: ${selectedChip.name}...`);
        try {
            const d1 = await programmer.readChip(selectedChip, 'Pass 1/2', opts);
            const h1 = await sha256Hex(d1);
            handleLog(`Pass 1 SHA-256: ${h1}`);
            const d2 = await programmer.readChip(selectedChip, 'Pass 2/2', opts);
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
        } catch (err: unknown) {
            handleLog(`Double Dump Failed: ${getErrorMessage(err)}`);
        } finally {
            resetProgress();
        }
    };

    const handleBlankCheck = async () => {
        if (!connected || isBusy || selectedChip.type !== 'SPI') return;
        const opts = beginOp();
        handleLog(`Blank checking ${selectedChip.name}...`);
        try {
            const res = await programmer.blankCheck(selectedChip, opts);
            if (res.isBlank) {
                handleLog('Blank Check OK: entire chip is 0xFF.');
                pushToast('success', 'Chip is blank (0xFF)');
            } else {
                const msg = `Not blank: first non-FF @ 0x${res.firstNonFfOffset.toString(16).toUpperCase()} = 0x${res.firstNonFfValue.toString(16).padStart(2, '0')}`;
                handleLog(msg);
                pushToast('warn', msg);
            }
        } catch (err: unknown) {
            handleLog(`Blank Check Failed: ${getErrorMessage(err)}`);
        } finally {
            resetProgress();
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
        const opts = beginOp();
        handleLog(`Writing ${selectedChip.name}...`);
        try {
            await programmer.writeChip(selectedChip, memoryData, opts);
            pushToast('success', `Write ${selectedChip.name} complete`);
        } catch (err: unknown) {
            const msg = getErrorMessage(err);
            handleLog(`Write Failed: ${msg}`);
            pushToast('error', `Write failed: ${msg}`);
        } finally {
            resetProgress();
        }
    };

    const handleVerify = async () => {
        if (!connected || isBusy) return;
        const opts = beginOp();
        handleLog(`Verifying ${selectedChip.name}...`);
        try {
            const { errors, firstDiffs } = await programmer.verifyChip(selectedChip, memoryData, opts);
            for (const line of firstDiffs) handleLog(line);
            if (errors === 0) {
                handleLog('Verification OK (0 differences).');
                pushToast('success', 'Verification OK');
            } else {
                handleLog(`Verification FAILED (${errors} difference(s)).`);
                pushToast('error', `Verify failed (${errors} diff)`);
            }
        } catch (err: unknown) {
            handleLog(`Verify Failed: ${getErrorMessage(err)}`);
        } finally {
            resetProgress();
        }
    };

    const handleErase = async () => {
        if (!connected || isBusy) return;
        if (selectedChip.type !== 'SPI') {
            handleLog(`Erase not implemented for ${selectedChip.type}.`);
            return;
        }
        if (!is3v3Safe(selectedChip)) {
            handleLog(`Blocked: ${selectedChip.name} is not 3.3V!`);
            return;
        }
        if (!confirm(`ERASE ENTIRE ${selectedChip.name}? This cannot be undone.`)) return;
        const opts = beginOp();
        handleLog(`Erasing ${selectedChip.name}...`);
        try {
            await programmer.eraseChip(selectedChip, opts);
            setMemoryData(new Uint8Array(selectedChip.size).fill(0xff));
            setLastSha256(null);
            handleLog('Chip Erase Complete.');
            pushToast('success', 'Chip erase complete');
        } catch (err: unknown) {
            handleLog(`Erase Failed: ${getErrorMessage(err)}`);
        } finally {
            resetProgress();
        }
    };

    const handleSetQspiMode = (mode: QSPIMode) => {
        setQspiMode(mode);
        handleLog(
            `SPI/QSPI read mode set to ${mode}${
                mode === QSPIMode.STANDARD ? ' (HW SPI0 DMA)' : ' (PIO0 DMA)'
            }`
        );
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
                    onBlankCheck={handleBlankCheck}
                    onVerify={handleVerify}
                    onWrite={handleWrite}
                    onErase={handleErase}
                    onCancel={handleCancel}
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
                            onDropFile={handleLoadFile}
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
                    {activeTab === 'firmware' && (
                        <FirmwareView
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
