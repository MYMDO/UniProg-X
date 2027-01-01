import { AlertTriangle, Cpu, Database, Play, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { CHIP_DB, ChipDef, formatBytes, is3v3Safe } from '../lib/chips';
import { DeviceStatus } from '../components/TopStatusBar';
import { ViewId } from '../components/NavSidebar';

interface DashboardViewProps {
    connected: boolean;
    isBusy: boolean;
    selectedChip: ChipDef;
    deviceStatus: DeviceStatus | null;
    lastSha256: string | null;
    onConnect: () => void;
    onScanSPI: () => void;
    onScanI2C: () => void;
    onRefreshStatus: () => void;
    onNavigate: (view: ViewId) => void;
}

export function DashboardView({
    connected,
    isBusy,
    selectedChip,
    deviceStatus,
    lastSha256,
    onConnect,
    onScanSPI,
    onScanI2C,
    onRefreshStatus,
    onNavigate,
}: DashboardViewProps) {
    const counts = {
        SPI: CHIP_DB.filter((c) => c.type === 'SPI').length,
        I2C: CHIP_DB.filter((c) => c.type === 'I2C').length,
        AVR: CHIP_DB.filter((c) => c.type === 'AVR').length,
        STM32: CHIP_DB.filter((c) => c.type === 'STM32').length,
    };
    const safe3v3 = is3v3Safe(selectedChip);

    return (
        <div className="h-full overflow-y-auto p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-bold text-slate-100">UniProg-X Dashboard</h1>
                    <p className="text-xs font-mono text-slate-400 mt-1">
                        RP2040 universal programmer · Hardware SPI0 24 MHz · 3B/4B addressing
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {!connected ? (
                        <button
                            onClick={onConnect}
                            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors"
                        >
                            Connect Device
                        </button>
                    ) : (
                        <>
                            <button
                                onClick={onScanSPI}
                                disabled={isBusy}
                                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 text-sm font-medium disabled:opacity-50"
                            >
                                <Search className="w-4 h-4" />
                                Scan SPI
                            </button>
                            <button
                                onClick={onScanI2C}
                                disabled={isBusy}
                                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-sm font-medium disabled:opacity-50"
                            >
                                <Search className="w-4 h-4" />
                                Scan I2C
                            </button>
                            <button
                                onClick={onRefreshStatus}
                                disabled={isBusy}
                                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-sm disabled:opacity-50"
                                title="Refresh device status"
                            >
                                <RefreshCw className="w-4 h-4" />
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-mono text-slate-500 uppercase">Device Link</div>
                    <div className={`text-lg font-bold mt-1 ${connected ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {connected ? 'Connected' : 'Disconnected'}
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-1">
                        {connected && deviceStatus
                            ? `Uptime ${(deviceStatus.uptimeMs / 1000).toFixed(0)}s`
                            : 'Web Serial USB CDC'}
                    </div>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-mono text-slate-500 uppercase">Free Heap (RP2040)</div>
                    <div className="text-lg font-bold mt-1 text-slate-100 font-mono">
                        {connected && deviceStatus?.freeRam !== undefined
                            ? `${(deviceStatus.freeRam / 1024).toFixed(1)} KiB`
                            : '—'}
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-1">OPUP v2 · 4096 B buffer</div>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-mono text-slate-500 uppercase">Chip Database</div>
                    <div className="text-lg font-bold mt-1 text-cyan-300 font-mono">{CHIP_DB.length} chips</div>
                    <div className="text-xs font-mono text-slate-400 mt-1">
                        SPI {counts.SPI} · I2C {counts.I2C} · AVR {counts.AVR} · MCU {counts.STM32}
                    </div>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-mono text-slate-500 uppercase">Voltage Guard</div>
                    <div className={`text-lg font-bold mt-1 flex items-center gap-1.5 ${safe3v3 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {safe3v3 ? <ShieldCheck className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
                        {selectedChip.voltageMv ? `${(selectedChip.voltageMv / 1000).toFixed(1)}V` : '3.3V'}
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-1">
                        {safe3v3 ? 'Safe for direct RP2040' : 'Use level shifter!'}
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-slate-900/80 border border-slate-800 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                            <Cpu className="w-4 h-4 text-emerald-400" />
                            Selected Target
                        </div>
                        <button
                            onClick={() => onNavigate('chips')}
                            className="text-xs font-mono text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
                        >
                            <Database className="w-3.5 h-3.5" />
                            Browse DB
                        </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                        <div className="bg-slate-950 rounded-lg p-3 border border-slate-800/80">
                            <div className="text-slate-500">NAME</div>
                            <div className="text-slate-100 font-semibold mt-1 truncate">{selectedChip.name}</div>
                        </div>
                        <div className="bg-slate-950 rounded-lg p-3 border border-slate-800/80">
                            <div className="text-slate-500">CAPACITY</div>
                            <div className="text-slate-100 font-semibold mt-1">{formatBytes(selectedChip.size)}</div>
                        </div>
                        <div className="bg-slate-950 rounded-lg p-3 border border-slate-800/80">
                            <div className="text-slate-500">PAGE</div>
                            <div className="text-slate-100 font-semibold mt-1">{selectedChip.pageSize} B</div>
                        </div>
                        <div className="bg-slate-950 rounded-lg p-3 border border-slate-800/80">
                            <div className="text-slate-500">JEDEC</div>
                            <div className="text-slate-100 font-semibold mt-1">
                                {selectedChip.jedec
                                    ? selectedChip.jedec.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
                                    : selectedChip.signature || selectedChip.idcode || '—'}
                            </div>
                        </div>
                    </div>
                    {lastSha256 && (
                        <div className="mt-3 text-[11px] font-mono text-slate-400 bg-slate-950 rounded-lg px-3 py-2 border border-slate-800/80 truncate">
                            Last SHA-256: <span className="text-emerald-300">{lastSha256}</span>
                        </div>
                    )}
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-3">
                    <div>
                        <div className="text-sm font-semibold text-slate-200 mb-2">Quick Actions</div>
                        <p className="text-xs text-slate-400">
                            Use Operations for 4 KB chunked read, double-dump SHA-256 verification, write, and erase.
                        </p>
                    </div>
                    <div className="space-y-2">
                        <button
                            onClick={() => onNavigate('operations')}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-sm font-medium"
                        >
                            <Play className="w-4 h-4" />
                            Open Operations
                        </button>
                        <button
                            onClick={() => onNavigate('diagnostics')}
                            className="w-full px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-mono"
                        >
                            GPIO & Protocol Diagnostics
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
