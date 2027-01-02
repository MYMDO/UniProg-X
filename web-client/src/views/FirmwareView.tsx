import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    Download,
    RefreshCw,
    RotateCcw,
    ShieldCheck,
    Upload,
    Usb,
} from 'lucide-react';
import { OPUPClient } from '../lib/opup';
import { getErrorMessage } from '../lib/errors';
import {
    fetchFirmwareManifest,
    FirmwareManifest,
    OtaClient,
    OtaDeviceInfo,
} from '../lib/ota';

interface FirmwareViewProps {
    connected: boolean;
    opupClient: OPUPClient;
    onLog: (msg: string) => void;
}

export function FirmwareView({ connected, opupClient, onLog }: FirmwareViewProps) {
    const ota = useMemo(() => new OtaClient(opupClient), [opupClient]);
    const fileRef = useRef<HTMLInputElement>(null);

    const [deviceInfo, setDeviceInfo] = useState<OtaDeviceInfo | null>(null);
    const [manifest, setManifest] = useState<FirmwareManifest | null>(null);
    const [manifestErr, setManifestErr] = useState<string | null>(null);
    const [selectedVersion, setSelectedVersion] = useState<string>('');
    const [stage, setStage] = useState<string>('');
    const [progress, setProgress] = useState<number>(0);
    const [busy, setBusy] = useState(false);

    const refreshDevice = useCallback(async () => {
        if (!connected) return;
        try {
            const info = await ota.getInfo();
            setDeviceInfo(info);
            onLog(`OTA Info: v${info.version} (${info.gitSha}) state=${info.state} backup=${info.hasBackup}`);
        } catch (err: unknown) {
            setDeviceInfo(null);
            onLog(`OTA Info Error: ${getErrorMessage(err)}`);
        }
    }, [connected, ota, onLog]);

    const refreshManifest = useCallback(async () => {
        setManifestErr(null);
        try {
            const m = await fetchFirmwareManifest();
            setManifest(m);
            setSelectedVersion(m.latest.version);
        } catch (err: unknown) {
            setManifestErr(getErrorMessage(err));
        }
    }, []);

    useEffect(() => {
        refreshManifest();
    }, [refreshManifest]);

    useEffect(() => {
        if (connected) refreshDevice();
        else setDeviceInfo(null);
    }, [connected, refreshDevice]);

    const selectedRelease = manifest?.releases.find((r) => r.version === selectedVersion) || manifest?.latest || null;

    const handleOnlineUpdate = async () => {
        if (!connected || !selectedRelease || busy) return;
        if (selectedRelease.board && deviceInfo && selectedRelease.board !== deviceInfo.board) {
            onLog(`Blocked: board mismatch (${selectedRelease.board} != ${deviceInfo.board})`);
            return;
        }
        setBusy(true);
        setProgress(0);
        try {
            setStage(`Downloading ${selectedRelease.binFile}…`);
            const res = await fetch(`./firmware/${selectedRelease.binFile}`, { cache: 'no-store' });
            if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
            const bin = new Uint8Array(await res.arrayBuffer());
            await ota.uploadAndApply(bin, selectedRelease.version, selectedRelease.sha256, {
                onStage: (s) => {
                    setStage(s);
                    onLog(`[OTA] ${s}`);
                },
                onProgress: (p) => setProgress(p),
            });
        } catch (err: unknown) {
            const msg = getErrorMessage(err);
            setStage(`Error: ${msg}`);
            onLog(`[OTA] Failed: ${msg}`);
        } finally {
            setBusy(false);
        }
    };

    const handleLocalUpdate = async (file: File) => {
        if (!connected || busy) return;
        setBusy(true);
        setProgress(0);
        try {
            const bin = new Uint8Array(await file.arrayBuffer());
            const ver = file.name.replace(/\.bin$/i, '').slice(0, 20) || 'local';
            await ota.uploadAndApply(bin, ver, undefined, {
                onStage: (s) => {
                    setStage(s);
                    onLog(`[OTA] ${s}`);
                },
                onProgress: (p) => setProgress(p),
            });
        } catch (err: unknown) {
            const msg = getErrorMessage(err);
            setStage(`Error: ${msg}`);
            onLog(`[OTA] Failed: ${msg}`);
        } finally {
            setBusy(false);
        }
    };

    const handleConfirm = async () => {
        if (!connected || busy) return;
        setBusy(true);
        try {
            await ota.confirm();
            onLog('[OTA] Boot confirmed (watchdog disarmed).');
            setStage('Boot confirmed!');
            await refreshDevice();
        } catch (err: unknown) {
            onLog(`[OTA] Confirm failed: ${getErrorMessage(err)}`);
        } finally {
            setBusy(false);
        }
    };

    const handleRollback = async () => {
        if (!connected || busy) return;
        if (!confirm('Roll back programmer firmware to /ota/backup.bin?')) return;
        setBusy(true);
        try {
            await ota.rollback();
            onLog('[OTA] Rollback scheduled — device rebooting.');
            setStage('Rolling back to backup firmware…');
        } catch (err: unknown) {
            onLog(`[OTA] Rollback failed: ${getErrorMessage(err)}`);
            setStage(`Error: ${getErrorMessage(err)}`);
        } finally {
            setBusy(false);
        }
    };

    const handleBootloader = async () => {
        if (!connected || busy) return;
        if (!confirm('Reboot YD-RP2040 into RPI-RP2 BOOTSEL recovery drive?')) return;
        setBusy(true);
        try {
            await ota.enterBootloader();
            onLog('[OTA] Rebooting into RPI-RP2 BOOTSEL mode.');
            setStage('Device entered RPI-RP2 BOOTSEL mode.');
        } catch (err: unknown) {
            onLog(`[OTA] BOOTLOADER failed: ${getErrorMessage(err)}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="h-full overflow-y-auto p-5 space-y-4 font-mono text-[11px]">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-base font-bold text-[#e8f4ff]">Firmware Manager (Zero-Button OTA)</h1>
                    <p className="text-[#7a9ab8] mt-0.5">
                        PicoOTA + LittleFS (4 MiB) + on-chip SHA-256 + RP2040 Watchdog auto-rollback
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={refreshDevice} disabled={!connected || busy} className="fx-btn px-2.5 py-1.5 inline-flex items-center gap-1.5">
                        <RefreshCw className="w-3 h-3" /> Device
                    </button>
                    <button onClick={refreshManifest} disabled={busy} className="fx-btn px-2.5 py-1.5 inline-flex items-center gap-1.5">
                        <RefreshCw className="w-3 h-3" /> Feed
                    </button>
                </div>
            </div>

            {deviceInfo?.state === 'PENDING_CONFIRM' && (
                <div className="fx-card p-3 border-[#ffaa0088] bg-[#ffaa0014] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-[#ffaa00]">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>New firmware is awaiting confirmation! Auto-rollback triggers if unconfirmed.</span>
                    </div>
                    <button
                        onClick={handleConfirm}
                        disabled={busy}
                        className="px-3 py-1.5 rounded border border-[#00ff8866] bg-[#00ff8820] text-[#00ff88] font-semibold inline-flex items-center gap-1"
                    >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Confirm Boot
                    </button>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Connected Device */}
                <div className="fx-card p-3.5 space-y-2">
                    <div className="text-[10px] text-[#7a9ab8] flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#00ff88]" /> CONNECTED DEVICE
                    </div>
                    {!connected ? (
                        <div className="text-[#7a9ab8]">Connect YD-RP2040 via Web Serial to manage firmware.</div>
                    ) : !deviceInfo ? (
                        <div className="text-[#ffaa00]">OTA info unavailable (older firmware without 0x51?). Use Recovery below once.</div>
                    ) : (
                        <div className="grid grid-cols-2 gap-y-1.5 text-[11px]">
                            <span className="text-[#7a9ab8]">Version</span>
                            <span className="text-[#e8f4ff] font-bold">v{deviceInfo.version} ({deviceInfo.gitSha})</span>
                            <span className="text-[#7a9ab8]">Board</span>
                            <span className="text-[#00d4ff]">{deviceInfo.board}</span>
                            <span className="text-[#7a9ab8]">Boot State</span>
                            <span className={deviceInfo.state === 'CONFIRMED' ? 'text-[#00ff88]' : 'text-[#ffaa00]'}>
                                {deviceInfo.state}
                            </span>
                            <span className="text-[#7a9ab8]">Backup (/ota/backup.bin)</span>
                            <span className={deviceInfo.hasBackup ? 'text-[#00ff88]' : 'text-[#7a9ab8]'}>
                                {deviceInfo.hasBackup ? 'Available' : 'None yet'}
                            </span>
                            <span className="text-[#7a9ab8]">LittleFS Free</span>
                            <span className="text-[#e8f4ff]">{(deviceInfo.fsFree / 1024).toFixed(0)} KiB</span>
                        </div>
                    )}
                </div>

                {/* Online Update */}
                <div className="fx-card p-3.5 space-y-2.5">
                    <div className="text-[10px] text-[#7a9ab8]">GITHUB PAGES FIRMWARE FEED</div>
                    {manifestErr ? (
                        <div className="text-[#ffaa00]">No manifest loaded: {manifestErr}</div>
                    ) : !manifest ? (
                        <div className="text-[#7a9ab8]">Loading manifest…</div>
                    ) : (
                        <>
                            <select
                                value={selectedVersion}
                                onChange={(e) => setSelectedVersion(e.target.value)}
                                className="w-full bg-[#050c14] border border-[#00d4ff24] rounded px-2 py-1.5 text-[#e8f4ff]"
                            >
                                {manifest.releases.map((r) => (
                                    <option key={r.version + r.gitSha} value={r.version}>
                                        v{r.version} ({r.gitSha}) — {(r.size / 1024).toFixed(1)} KiB
                                    </option>
                                ))}
                            </select>
                            {selectedRelease && (
                                <div className="text-[10px] text-[#7a9ab8] break-all">
                                    SHA-256: <span className="text-[#00ff88]">{selectedRelease.sha256}</span>
                                </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <button
                                    onClick={handleOnlineUpdate}
                                    disabled={!connected || !deviceInfo || busy || !selectedRelease}
                                    className="px-3 py-1.5 rounded border border-[#00d4ff66] bg-[#00d4ff1a] text-[#00d4ff] font-semibold inline-flex items-center gap-1.5 hover:bg-[#00d4ff28] disabled:opacity-40"
                                >
                                    <Upload className="w-3.5 h-3.5" /> Flash & Verify (No BOOT)
                                </button>
                                {selectedRelease && (
                                    <a
                                        href={`./firmware/${selectedRelease.uf2File}`}
                                        download
                                        className="fx-btn px-2.5 py-1.5 inline-flex items-center gap-1.5"
                                    >
                                        <Download className="w-3.5 h-3.5" /> Download .uf2
                                    </a>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Progress */}
            {(stage || busy) && (
                <div className="fx-card p-3 space-y-1.5">
                    <div className="flex justify-between text-[10px] text-[#00d4ff]">
                        <span>{stage || 'Working…'}</span>
                        <span>{progress}%</span>
                    </div>
                    <div className="fx-progress">
                        <div className="fx-progress-fill" style={{ width: `${progress}%` }} />
                    </div>
                </div>
            )}

            {/* Local, Rollback & Emergency Recovery */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="fx-card p-3.5 space-y-2">
                    <div className="text-[10px] text-[#7a9ab8]">LOCAL .BIN FLASH</div>
                    <p className="text-[10px] text-[#7a9ab8]">Validates RP2040 vectors + on-chip SHA-256 before flashing.</p>
                    <button
                        onClick={() => fileRef.current?.click()}
                        disabled={!connected || !deviceInfo || busy}
                        className="fx-btn px-3 py-1.5 inline-flex items-center gap-1.5"
                    >
                        <Upload className="w-3.5 h-3.5" /> Choose firmware.bin
                    </button>
                    <input
                        ref={fileRef}
                        type="file"
                        accept=".bin"
                        className="hidden"
                        onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleLocalUpdate(f);
                            e.target.value = '';
                        }}
                    />
                </div>

                <div className="fx-card p-3.5 space-y-2">
                    <div className="text-[10px] text-[#7a9ab8]">OFFLINE ROLLBACK</div>
                    <p className="text-[10px] text-[#7a9ab8]">Restores previous verified /ota/backup.bin directly from LittleFS.</p>
                    <button
                        onClick={handleRollback}
                        disabled={!connected || !deviceInfo?.hasBackup || busy}
                        className="px-3 py-1.5 rounded border border-[#ffaa0055] bg-[#ffaa0014] text-[#ffaa00] inline-flex items-center gap-1.5 hover:bg-[#ffaa0024] disabled:opacity-40"
                    >
                        <RotateCcw className="w-3.5 h-3.5" /> Rollback to Backup
                    </button>
                </div>

                <div className="fx-card p-3.5 space-y-2">
                    <div className="text-[10px] text-[#7a9ab8]">EMERGENCY RECOVERY</div>
                    <p className="text-[10px] text-[#7a9ab8]">Reboots into RPI-RP2 USB drive without pressing BOOT button.</p>
                    <button
                        onClick={handleBootloader}
                        disabled={!connected || busy}
                        className="px-3 py-1.5 rounded border border-[#ff335555] bg-[#ff335514] text-[#ff5572] inline-flex items-center gap-1.5 hover:bg-[#ff335524] disabled:opacity-40"
                    >
                        <Usb className="w-3.5 h-3.5" /> Enter BOOTSEL (0x50)
                    </button>
                </div>
            </div>
        </div>
    );
}
