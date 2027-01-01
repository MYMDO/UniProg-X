import { useRef } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    CopyCheck,
    Download,
    Eraser,
    Search,
    Upload,
    FolderOpen,
    Save,
} from 'lucide-react';
import { ChipDef, formatBytes, getQSPIModeName, is3v3Safe } from '../lib/chips';
import { QSPIMode } from '../lib/opup';

interface OperationsViewProps {
    connected: boolean;
    isBusy: boolean;
    progress: number;
    selectedChip: ChipDef;
    qspiMode: QSPIMode;
    lastSha256: string | null;
    logs: string[];
    onSetQspiMode: (mode: QSPIMode) => void;
    onScanSPI: () => void;
    onScanI2C: () => void;
    onRead: () => void;
    onDoubleDump: () => void;
    onWrite: () => void;
    onVerify: () => void;
    onErase: () => void;
    onLoadFile: (file: File) => void;
    onSaveFile: () => void;
    onClearLogs: () => void;
}

export function OperationsView({
    connected,
    isBusy,
    progress,
    selectedChip,
    qspiMode,
    lastSha256,
    logs,
    onSetQspiMode,
    onScanSPI,
    onScanI2C,
    onRead,
    onDoubleDump,
    onWrite,
    onVerify,
    onErase,
    onLoadFile,
    onSaveFile,
    onClearLogs,
}: OperationsViewProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const safe3v3 = is3v3Safe(selectedChip);
    const disabled = !connected || isBusy;

    return (
        <div className="h-full flex flex-col p-6 gap-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-100">Operations — {selectedChip.name}</h1>
                    <p className="text-xs font-mono text-slate-400 mt-0.5">
                        {selectedChip.type} · {formatBytes(selectedChip.size)} · Page {selectedChip.pageSize} B
                        {selectedChip.jedec
                            ? ` · JEDEC ${selectedChip.jedec.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`
                            : ''}
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono disabled:opacity-50"
                    >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Load .bin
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
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono disabled:opacity-50"
                    >
                        <Save className="w-3.5 h-3.5" />
                        Save .bin
                    </button>
                </div>
            </div>

            {!safe3v3 && (
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-mono">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Warning: {selectedChip.name} is rated for {(selectedChip.voltageMv! / 1000).toFixed(1)}V, NOT 3.3V! Do not connect directly to RP2040 without a level shifter.
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-4">
                    <div className="flex flex-wrap gap-2">
                        <button
                            onClick={selectedChip.type === 'I2C' ? onScanI2C : onScanSPI}
                            disabled={disabled}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-semibold disabled:opacity-40"
                        >
                            <Search className="w-4 h-4" />
                            Auto-Detect ({selectedChip.type === 'I2C' ? 'I2C' : 'SPI'})
                        </button>
                        <button
                            onClick={onRead}
                            disabled={disabled}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold disabled:opacity-40"
                        >
                            <Download className="w-4 h-4" />
                            Read
                        </button>
                        <button
                            onClick={onDoubleDump}
                            disabled={disabled || selectedChip.type !== 'SPI'}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs font-semibold disabled:opacity-40"
                        >
                            <CopyCheck className="w-4 h-4" />
                            Double Dump & Compare
                        </button>
                        <button
                            onClick={onVerify}
                            disabled={disabled}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold disabled:opacity-40"
                        >
                            <CheckCircle2 className="w-4 h-4" />
                            Verify
                        </button>
                        <button
                            onClick={onWrite}
                            disabled={disabled}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-500/80 hover:bg-rose-500 text-white text-xs font-bold disabled:opacity-40"
                        >
                            <Upload className="w-4 h-4" />
                            Write
                        </button>
                        <button
                            onClick={onErase}
                            disabled={disabled}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-xs font-semibold disabled:opacity-40"
                        >
                            <Eraser className="w-4 h-4" />
                            Erase Chip
                        </button>
                    </div>

                    <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] font-mono text-slate-400">
                            <span>{isBusy ? 'Transfer in progress...' : 'Ready'}</span>
                            <span>{progress}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                            <div
                                className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-150"
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                    </div>

                    {lastSha256 && (
                        <div className="text-[11px] font-mono bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-400 break-all">
                            SHA-256: <span className="text-emerald-300">{lastSha256}</span>
                        </div>
                    )}
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="text-xs font-mono uppercase text-slate-400">SPI / QSPI Mode</div>
                    <select
                        value={qspiMode}
                        onChange={(e) => onSetQspiMode(Number(e.target.value) as QSPIMode)}
                        disabled={disabled || selectedChip.type !== 'SPI'}
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100 disabled:opacity-50"
                    >
                        {[
                            QSPIMode.STANDARD,
                            QSPIMode.DUAL_OUT,
                            QSPIMode.DUAL_IO,
                            QSPIMode.QUAD_OUT,
                            QSPIMode.QUAD_IO,
                            QSPIMode.QPI,
                        ].map((m) => (
                            <option key={m} value={m}>
                                {getQSPIModeName(m)}
                            </option>
                        ))}
                    </select>
                    <div className="text-[11px] font-mono text-slate-500">
                        STANDARD mode uses hardware SPI0 (24 MHz) in firmware for reads.
                    </div>
                </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/70">
                    <span className="text-xs font-mono text-slate-300">Operation Log</span>
                    <button
                        onClick={onClearLogs}
                        className="text-[11px] font-mono text-slate-400 hover:text-slate-200"
                    >
                        Clear
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-0.5 text-slate-300">
                    {logs.length === 0 ? (
                        <div className="text-slate-600">No log entries yet.</div>
                    ) : (
                        logs.map((line, i) => (
                            <div key={i} className="whitespace-pre-wrap break-all">
                                <span className="text-slate-600 mr-2">[{String(i + 1).padStart(3, '0')}]</span>
                                {line}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
