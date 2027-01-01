import { Pause, Play, Trash2 } from 'lucide-react';
import { getOpupCmdName, OpupBusEvent } from '../lib/opup';

interface BusMonitorViewProps {
    recording: boolean;
    events: OpupBusEvent[];
    onToggleRecording: () => void;
    onClear: () => void;
}

export function BusMonitorView({
    recording,
    events,
    onToggleRecording,
    onClear,
}: BusMonitorViewProps) {
    return (
        <div className="h-full flex flex-col p-6 gap-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-100">OPUP Bus Monitor</h1>
                    <p className="text-xs font-mono text-slate-400 mt-0.5">
                        Live TX/RX frame capture ({events.length} frames buffered, max 300). Off by default to keep bulk reads fast.
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <button
                        onClick={onToggleRecording}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                            recording
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        }`}
                    >
                        {recording ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {recording ? 'Pause Capture' : 'Start Capture'}
                    </button>
                    <button
                        onClick={onClear}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-mono"
                    >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear
                    </button>
                </div>
            </div>

            <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950">
                <table className="w-full text-left text-xs font-mono">
                    <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-slate-400">
                        <tr>
                            <th className="px-3 py-2">#</th>
                            <th className="px-3 py-2">Dir</th>
                            <th className="px-3 py-2">SEQ</th>
                            <th className="px-3 py-2">CMD</th>
                            <th className="px-3 py-2">Len</th>
                            <th className="px-3 py-2">CRC</th>
                            <th className="px-3 py-2">Payload preview</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                        {events.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                                    {recording
                                        ? 'Waiting for OPUP frames...'
                                        : 'Capture paused. Click "Start Capture" to inspect live TX/RX packets.'}
                                </td>
                            </tr>
                        ) : (
                            events.map((ev) => (
                                <tr key={ev.id} className="hover:bg-slate-900/60">
                                    <td className="px-3 py-1.5 text-slate-500">{ev.id}</td>
                                    <td className="px-3 py-1.5">
                                        <span
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                                ev.dir === 'TX'
                                                    ? 'bg-cyan-500/15 text-cyan-300'
                                                    : 'bg-emerald-500/15 text-emerald-300'
                                            }`}
                                        >
                                            {ev.dir}
                                        </span>
                                    </td>
                                    <td className="px-3 py-1.5 text-slate-400">{ev.seq}</td>
                                    <td className="px-3 py-1.5 text-slate-200">{getOpupCmdName(ev.cmd)}</td>
                                    <td className="px-3 py-1.5 text-slate-400">{ev.len} B</td>
                                    <td className="px-3 py-1.5">
                                        <span className={ev.crcOk ? 'text-emerald-400' : 'text-rose-400 font-bold'}>
                                            {ev.crcOk ? 'OK' : 'ERR'}
                                        </span>
                                    </td>
                                    <td className="px-3 py-1.5 text-slate-400 truncate max-w-md">
                                        {ev.preview || '—'}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
