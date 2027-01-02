import { useRef, useState } from 'react';
import {
    AlertTriangle,
    Check,
    CheckCircle2,
    Copy,
    CopyCheck,
    Download,
    Eraser,
    FileCheck,
    FolderOpen,
    Save,
    Search,
    Square,
    Upload,
} from 'lucide-react';
import { ChipDef, formatBytes, getQSPIModeName, is3v3Safe } from '../lib/chips';
import { QSPIMode } from '../lib/opup';

interface ActionPanelProps {
    connected: boolean;
    isBusy: boolean;
    progress: number;
    speedKbps: number | null;
    etaSec: number | null;
    selectedChip: ChipDef;
    qspiMode: QSPIMode;
    lastSha256: string | null;
    onOpenChipDb: () => void;
    onSetQspiMode: (mode: QSPIMode) => void;
    onScanSPI: () => void;
    onScanI2C: () => void;
    onRead: () => void;
    onDoubleDump: () => void;
    onBlankCheck: () => void;
    onVerify: () => void;
    onWrite: () => void;
    onErase: () => void;
    onCancel: () => void;
    onLoadFile: (file: File) => void;
    onSaveFile: () => void;
}

export function ActionPanel({
    connected,
    isBusy,
    progress,
    speedKbps,
    etaSec,
    selectedChip,
    qspiMode,
    lastSha256,
    onOpenChipDb,
    onSetQspiMode,
    onScanSPI,
    onScanI2C,
    onRead,
    onDoubleDump,
    onBlankCheck,
    onVerify,
    onWrite,
    onErase,
    onCancel,
    onLoadFile,
    onSaveFile,
}: ActionPanelProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [copied, setCopied] = useState(false);
    const safe3v3 = is3v3Safe(selectedChip);
    const disabled = !connected || isBusy;

    const handleCopySha = async () => {
        if (!lastSha256) return;
        await navigator.clipboard?.writeText(lastSha256);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
    };

    const jedecStr = selectedChip.jedec
        ? selectedChip.jedec.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
        : selectedChip.signature || selectedChip.idcode || (selectedChip.address ? `0x${selectedChip.address.toString(16).toUpperCase()}` : '—');

    return (
        <aside
            className="w-56 shrink-0 border-r flex flex-col p-2.5 gap-2.5 overflow-y-auto font-mono text-[11px]"
            style={{ background: 'var(--fx-panel)', borderColor: 'var(--fx-border)' }}
        >
            {/* Target card */}
            <div className="fx-card p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-[#7a9ab8]">
                    <span>TARGET · {selectedChip.type}</span>
                    <button
                        onClick={onOpenChipDb}
                        className="text-[#00d4ff] hover:underline"
                    >
                        Change…
                    </button>
                </div>
                <div className="text-[12px] font-bold text-[#e8f4ff] truncate" title={selectedChip.name}>
                    {selectedChip.name}
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#7a9ab8]">
                    <span>{formatBytes(selectedChip.size)}</span>
                    <span>{selectedChip.pageSize}B pg</span>
                    <span
                        className={`px-1 rounded border ${
                            safe3v3
                                ? 'text-[#00ff88] border-[#00ff8844] bg-[#00ff8812]'
                                : 'text-[#ffaa00] border-[#ffaa0055] bg-[#ffaa0018]'
                        }`}
                    >
                        {selectedChip.voltageMv ? `${(selectedChip.voltageMv / 1000).toFixed(1)}V` : '3.3V'}
                    </span>
                </div>
                <div className="text-[10px] text-[#3d5a70]">
                    ID: {selectedChip.jedecBank && selectedChip.jedecBank > 1 ? `B${selectedChip.jedecBank} · ` : ''}
                    {jedecStr}
                </div>
                {selectedChip.sfdp && (
                    <div className="text-[9px] text-[#00d4ff] truncate" title={`SFDP v${selectedChip.sfdp.sfdpRev}`}>
                        SFDP v{selectedChip.sfdp.sfdpRev}
                        {selectedChip.sfdp.supportsAll4bOpcodes ? ' · 4B' : ''}
                        {selectedChip.sfdp.supports144 ? ' · Quad' : selectedChip.sfdp.supports112 ? ' · Dual' : ''}
                    </div>
                )}
                {!safe3v3 && (
                    <div className="flex items-center gap-1 text-[10px] text-[#ffaa00] pt-0.5">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Level shifter required!</span>
                    </div>
                )}
            </div>

            {/* Detect */}
            <div className="grid grid-cols-2 gap-1.5">
                <button
                    onClick={onScanSPI}
                    disabled={disabled}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1 text-[#00d4ff]"
                >
                    <Search className="w-3 h-3" />
                    Scan SPI
                </button>
                <button
                    onClick={onScanI2C}
                    disabled={disabled}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1"
                >
                    <Search className="w-3 h-3" />
                    Scan I2C
                </button>
            </div>

            {/* Main actions */}
            <div className="grid grid-cols-2 gap-1.5">
                <button
                    onClick={onRead}
                    disabled={disabled}
                    className="px-2 py-2 rounded border border-[#00d4ff66] bg-[#00d4ff1a] text-[#00d4ff] font-semibold inline-flex items-center justify-center gap-1 hover:bg-[#00d4ff28] disabled:opacity-40"
                >
                    <Download className="w-3.5 h-3.5" />
                    Read
                </button>
                <button
                    onClick={onWrite}
                    disabled={disabled}
                    className="px-2 py-2 rounded border border-[#ff335566] bg-[#ff33551a] text-[#ff5572] font-semibold inline-flex items-center justify-center gap-1 hover:bg-[#ff335528] disabled:opacity-40"
                >
                    <Upload className="w-3.5 h-3.5" />
                    Write
                </button>
                <button
                    onClick={onDoubleDump}
                    disabled={disabled || selectedChip.type !== 'SPI'}
                    className="col-span-2 px-2 py-1.5 rounded border border-[#00ff8855] bg-[#00ff8814] text-[#00ff88] font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#00ff8822] disabled:opacity-40"
                >
                    <CopyCheck className="w-3.5 h-3.5" />
                    Double Dump & Compare
                </button>
                <button
                    onClick={onBlankCheck}
                    disabled={disabled || selectedChip.type !== 'SPI'}
                    className="col-span-2 fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1.5 text-[#7a9ab8] hover:text-[#e8f4ff]"
                >
                    <FileCheck className="w-3.5 h-3.5" />
                    Blank Check (0xFF)
                </button>
                <button
                    onClick={onVerify}
                    disabled={disabled}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1"
                >
                    <CheckCircle2 className="w-3 h-3" />
                    Verify
                </button>
                <button
                    onClick={onErase}
                    disabled={disabled}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1 text-[#ffaa00]"
                >
                    <Eraser className="w-3 h-3" />
                    Erase
                </button>
                {isBusy && (
                    <button
                        onClick={onCancel}
                        className="col-span-2 px-2 py-1.5 rounded border border-[#ff335588] bg-[#ff335526] text-[#ff5572] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#ff335538]"
                    >
                        <Square className="w-3 h-3 fill-current" />
                        Cancel Operation
                    </button>
                )}
            </div>

            {/* File I/O */}
            <div className="grid grid-cols-2 gap-1.5">
                <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isBusy}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1"
                >
                    <FolderOpen className="w-3 h-3" />
                    Load
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onLoadFile(f);
                        e.target.value = '';
                    }}
                />
                <button
                    onClick={onSaveFile}
                    disabled={isBusy}
                    className="fx-btn px-2 py-1.5 inline-flex items-center justify-center gap-1"
                >
                    <Save className="w-3 h-3" />
                    Save
                </button>
            </div>

            {/* QSPI Mode */}
            <div className="fx-card p-2 space-y-1">
                <div className="text-[10px] text-[#7a9ab8]">SPI / QSPI MODE</div>
                <select
                    value={qspiMode}
                    onChange={(e) => onSetQspiMode(Number(e.target.value) as QSPIMode)}
                    disabled={disabled || selectedChip.type !== 'SPI'}
                    className="w-full bg-[#050c14] border border-[#00d4ff24] rounded px-1.5 py-1 text-[11px] text-[#e8f4ff] disabled:opacity-40"
                >
                    {[
                        QSPIMode.STANDARD,
                        QSPIMode.DUAL_OUT,
                        QSPIMode.DUAL_IO,
                        QSPIMode.QUAD_OUT,
                        QSPIMode.QUAD_IO,
                    ].map((m) => (
                        <option key={m} value={m}>
                            {getQSPIModeName(m)}
                        </option>
                    ))}
                </select>
                <div className="text-[9px] leading-tight text-[#7a9ab8]">
                    {qspiMode === QSPIMode.STANDARD
                        ? 'HW SPI0 24 MHz DMA (~630 KiB/s)'
                        : 'PIO0 + DMA (~16.6 MHz SCK)'}
                </div>
            </div>

            {/* Progress */}
            <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-[#7a9ab8]">
                    <span>{isBusy ? 'ACTIVE' : 'IDLE'}</span>
                    <span>{progress}%</span>
                </div>
                <div className="fx-progress">
                    <div className="fx-progress-fill" style={{ width: `${progress}%` }} />
                </div>
                {(speedKbps !== null || etaSec !== null) && (
                    <div className="flex justify-between text-[10px] text-[#00d4ff]">
                        <span>{speedKbps !== null ? `${speedKbps.toFixed(1)} KiB/s` : ''}</span>
                        <span>{etaSec !== null && etaSec > 0 ? `ETA ${etaSec.toFixed(0)}s` : ''}</span>
                    </div>
                )}
            </div>

            {/* SHA-256 */}
            {lastSha256 && (
                <button
                    onClick={handleCopySha}
                    title="Click to copy full SHA-256"
                    className="fx-card p-2 text-left hover:border-[#00ff8855] transition-colors"
                >
                    <div className="flex items-center justify-between text-[10px] text-[#7a9ab8]">
                        <span>SHA-256</span>
                        {copied ? (
                            <Check className="w-3 h-3 text-[#00ff88]" />
                        ) : (
                            <Copy className="w-3 h-3" />
                        )}
                    </div>
                    <div className="text-[10px] text-[#00ff88] break-all mt-0.5 leading-tight">
                        {lastSha256.slice(0, 24)}…
                    </div>
                </button>
            )}

            <div className="mt-auto text-[10px] text-[#3d5a70] pt-2 border-t" style={{ borderColor: 'var(--fx-border)' }}>
                YD-RP2040 · 16 MB · HW SPI0 24 MHz
            </div>
        </aside>
    );
}
