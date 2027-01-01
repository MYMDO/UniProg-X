import { AlertTriangle, Plug, Unplug } from 'lucide-react';
import { ChipDef, formatBytes, is3v3Safe } from '../lib/chips';

export interface DeviceStatus {
    statusCode: number;
    uptimeMs: number;
    freeRam?: number;
}

interface TopStatusBarProps {
    connected: boolean;
    selectedChip: ChipDef;
    deviceStatus: DeviceStatus | null;
    isBusy: boolean;
    onConnect: () => void;
    onDisconnect: () => void;
}

function formatUptime(ms: number): string {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m`;
    if (m > 0) return `${m}m ${s % 60}s`;
    return `${s}s`;
}

export function TopStatusBar({
    connected,
    selectedChip,
    deviceStatus,
    isBusy,
    onConnect,
    onDisconnect,
}: TopStatusBarProps) {
    const safe3v3 = is3v3Safe(selectedChip);

    return (
        <header className="h-12 shrink-0 bg-slate-950 border-b border-slate-800 px-4 flex items-center gap-4 text-xs font-mono">
            <div className="flex items-center gap-2">
                <span
                    className={`w-2 h-2 rounded-full ${
                        connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-rose-500'
                    }`}
                />
                <span className={connected ? 'text-emerald-300 font-semibold' : 'text-slate-400'}>
                    {connected ? 'ONLINE' : 'OFFLINE'}
                </span>
            </div>

            <div className="h-4 w-px bg-slate-800 hidden sm:block" />

            <div className="hidden sm:flex items-center gap-2 text-slate-300">
                <span className="text-slate-500">TARGET:</span>
                <span className="font-semibold text-slate-100">{selectedChip.name}</span>
                <span className="text-slate-500">({formatBytes(selectedChip.size)})</span>
                {safe3v3 ? (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px]">
                        3.3V
                    </span>
                ) : (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        {selectedChip.voltageMv ? `${(selectedChip.voltageMv / 1000).toFixed(1)}V` : 'CHECK V'}
                    </span>
                )}
            </div>

            {connected && deviceStatus && (
                <>
                    <div className="h-4 w-px bg-slate-800 hidden lg:block" />
                    <div className="hidden lg:flex items-center gap-3 text-slate-400">
                        <span>UP {formatUptime(deviceStatus.uptimeMs)}</span>
                        {deviceStatus.freeRam !== undefined && (
                            <span>RAM {(deviceStatus.freeRam / 1024).toFixed(0)} KiB</span>
                        )}
                    </div>
                </>
            )}

            <div className="ml-auto flex items-center gap-2">
                {isBusy && (
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px]">
                        BUSY
                    </span>
                )}
                {connected ? (
                    <button
                        onClick={onDisconnect}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors"
                    >
                        <Unplug className="w-3.5 h-3.5" />
                        Disconnect
                    </button>
                ) : (
                    <button
                        onClick={onConnect}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition-colors"
                    >
                        <Plug className="w-3.5 h-3.5" />
                        Connect
                    </button>
                )}
            </div>
        </header>
    );
}
