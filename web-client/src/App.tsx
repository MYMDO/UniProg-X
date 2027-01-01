import { useCallback, useEffect, useState } from 'react';
import { OPUPClient, OpupBusEvent, OpupCmd, QSPIMode } from './lib/opup';
import { WebSerialTransport } from './lib/opup/web-transport';
import { ChipDef, CHIP_DB, identifySpiChip, is3v3Safe } from './lib/chips';
import {
    buildQspiReadPayload,
    buildQspiWritePayload,
    chooseFlashAddressing,
} from './lib/flash/addressing';
import { sha256Hex } from './lib/hash';
import { NavSidebar, ViewId } from './components/NavSidebar';
import { DeviceStatus, TopStatusBar } from './components/TopStatusBar';
import { DashboardView } from './views/DashboardView';
import { ChipDatabaseView } from './views/ChipDatabaseView';
import { OperationsView } from './views/OperationsView';
import { HexEditorView } from './views/HexEditorView';
import { BusMonitorView } from './views/BusMonitorView';
import { DiagnosticsView } from './views/DiagnosticsView';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_MONITOR_EVENTS = 300;

export function App() {
    const [activeView, setActiveView] = useState<ViewId>('dashboard');
    const [connected, setConnected] = useState(false);
    const [isBusy, setIsBusy] = useState(false);
    const [progress, setProgress] = useState(0);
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
        handleLog(`Selected target: ${chip.name} (${chip.size} bytes)`);
        setActiveView('operations');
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
        const chunkSize = isSpi ? 4096 : 256;
        const addrPlan = isSpi ? chooseFlashAddressing(chip.size, chip.jedecId) : null;
        const out = new Uint8Array(totalSize);
        let lastProgress = -1;

        for (let addr = 0; addr < totalSize; addr += chunkSize) {
            const len = Math.min(chunkSize, totalSize - addr);
            if (chip.type === 'I2C') {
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
            } else if (isSpi && addrPlan) {
                const payload = buildQspiReadPayload(addrPlan, addr, len, 0);
                const resp = await opupClient.sendCommand(OpupCmd.QSPI_READ, payload);
                out.set(resp.payload, addr);
            } else {
                throw new Error(`Read not implemented for ${chip.type}`);
            }

            const p = Math.floor(((addr + len) / totalSize) * 100);
            if (p !== lastProgress) {
                lastProgress = p;
                setProgress(p);
                await delay(0);
            }
        }

        const elapsed = (Date.now() - startTime) / 1000;
        const kbps = elapsed > 0 ? (totalSize / 1024 / elapsed).toFixed(1) : '0.0';
        handleLog(`${label} complete in ${elapsed.toFixed(2)}s (${kbps} KiB/s)`);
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
        } catch (err: any) {
            handleLog(`Read Failed: ${err.message}`);
        } finally {
            setIsBusy(false);
            setProgress(0);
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
                handleLog('Double Dump MATCH — safe backup verified.');
            } else {
                handleLog('ERROR: Double Dump MISMATCH! Check contacts/power before writing.');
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
        <div className="h-screen w-screen flex bg-slate-950 text-slate-100 overflow-hidden">
            <NavSidebar active={activeView} onChange={setActiveView} connected={connected} />

            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                <TopStatusBar
                    connected={connected}
                    selectedChip={selectedChip}
                    deviceStatus={deviceStatus}
                    isBusy={isBusy}
                    onConnect={handleConnect}
                    onDisconnect={handleDisconnect}
                />

                <main className="flex-1 min-h-0 overflow-hidden bg-slate-950">
                    {activeView === 'dashboard' && (
                        <DashboardView
                            connected={connected}
                            isBusy={isBusy}
                            selectedChip={selectedChip}
                            deviceStatus={deviceStatus}
                            lastSha256={lastSha256}
                            onConnect={handleConnect}
                            onScanSPI={handleScanSPI}
                            onScanI2C={handleScanI2C}
                            onRefreshStatus={refreshStatus}
                            onNavigate={setActiveView}
                        />
                    )}
                    {activeView === 'chips' && (
                        <ChipDatabaseView selectedChip={selectedChip} onSelectChip={handleSelectChip} />
                    )}
                    {activeView === 'operations' && (
                        <OperationsView
                            connected={connected}
                            isBusy={isBusy}
                            progress={progress}
                            selectedChip={selectedChip}
                            qspiMode={qspiMode}
                            lastSha256={lastSha256}
                            logs={logs}
                            onSetQspiMode={handleSetQspiMode}
                            onScanSPI={handleScanSPI}
                            onScanI2C={handleScanI2C}
                            onRead={handleRead}
                            onDoubleDump={handleDoubleDump}
                            onWrite={handleWrite}
                            onVerify={handleVerify}
                            onErase={handleErase}
                            onLoadFile={handleLoadFile}
                            onSaveFile={handleSaveFile}
                            onClearLogs={() => setLogs([])}
                        />
                    )}
                    {activeView === 'hex' && (
                        <HexEditorView
                            selectedChip={selectedChip}
                            data={memoryData}
                            lastSha256={lastSha256}
                            onSha256Computed={setLastSha256}
                        />
                    )}
                    {activeView === 'monitor' && (
                        <BusMonitorView
                            recording={monitorRecording}
                            events={busEvents}
                            onToggleRecording={() => setMonitorRecording((v) => !v)}
                            onClear={() => setBusEvents([])}
                        />
                    )}
                    {activeView === 'diagnostics' && (
                        <DiagnosticsView
                            connected={connected}
                            opupClient={opupClient}
                            onLog={handleLog}
                        />
                    )}
                </main>
            </div>
        </div>
    );
}

export default App;
