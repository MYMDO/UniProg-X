import { useState } from 'react';
import { Activity, Cpu, Radio, RefreshCw } from 'lucide-react';
import { OPUPClient, OpupCmd } from '../lib/opup';
import { getErrorMessage } from '../lib/errors';

interface DiagnosticsViewProps {
    connected: boolean;
    opupClient: OPUPClient;
    onLog: (msg: string) => void;
}

const PIN_LABELS = [
    { name: 'GP17 (CS)', role: 'Chip Select' },
    { name: 'GP18 (SCK)', role: 'SPI Clock' },
    { name: 'GP19 (MOSI)', role: 'IO0 / DI' },
    { name: 'GP16 (MISO)', role: 'IO1 / DO' },
    { name: 'GP21 (IO2)', role: '/WP' },
    { name: 'GP22 (IO3)', role: '/HOLD' },
];

export function DiagnosticsView({ connected, opupClient, onLog }: DiagnosticsViewProps) {
    const [gpio, setGpio] = useState<number[] | null>(null);
    const [caps, setCaps] = useState<string | null>(null);
    const [pingResult, setPingResult] = useState<string | null>(null);
    const [debugLogs, setDebugLogs] = useState(opupClient.debug);

    const runGpioTest = async () => {
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.SYS_GPIO_TEST);
            if (pkt.payload.length >= 6) {
                setGpio(Array.from(pkt.payload.slice(0, 6)));
                onLog(`GPIO Test: ${Array.from(pkt.payload.slice(0, 6)).join(' ')}`);
            }
        } catch (err: unknown) {
            onLog(`GPIO Test Error: ${getErrorMessage(err)}`);
        }
    };

    const runPing = async () => {
        try {
            const t0 = performance.now();
            const pkt = await opupClient.sendCommand(OpupCmd.SYS_PING);
            const dt = (performance.now() - t0).toFixed(1);
            const ok = pkt.payload.length >= 2 && pkt.payload[0] === 0xca && pkt.payload[1] === 0xfe;
            const text = ok ? `OK (0xCAFE) · ${dt} ms` : `Unexpected response`;
            setPingResult(text);
            onLog(`SYS_PING: ${text}`);
        } catch (err: unknown) {
            setPingResult(`ERR: ${getErrorMessage(err)}`);
        }
    };

    const runCaps = async () => {
        try {
            const pkt = await opupClient.sendCommand(OpupCmd.SYS_GET_CAPS);
            const text = new TextDecoder().decode(pkt.payload);
            setCaps(text);
            onLog(`SYS_GET_CAPS: ${text}`);
        } catch (err: unknown) {
            setCaps(`ERR: ${getErrorMessage(err)}`);
        }
    };

    const toggleDebug = (checked: boolean) => {
        setDebugLogs(checked);
        opupClient.setDebug(checked);
    };

    return (
        <div className="h-full overflow-y-auto p-6 space-y-6">
            <div>
                <h1 className="text-xl font-bold text-slate-100">Diagnostics & Settings</h1>
                <p className="text-xs font-mono text-slate-400 mt-0.5">
                    Hardware pin state (SYS_GPIO_TEST), link health (SYS_PING), capabilities, and client debug options.
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-4">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                            <Cpu className="w-4 h-4 text-cyan-400" />
                            SPI / QSPI Pin States
                        </div>
                        <button
                            onClick={runGpioTest}
                            disabled={!connected}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 text-xs font-mono disabled:opacity-40"
                        >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Read GPIO
                        </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {PIN_LABELS.map((pin, idx) => {
                            const val = gpio ? gpio[idx] : null;
                            return (
                                <div
                                    key={pin.name}
                                    className="bg-slate-950 border border-slate-800 rounded-lg p-3 font-mono text-xs"
                                >
                                    <div className="text-slate-300 font-semibold">{pin.name}</div>
                                    <div className="text-[10px] text-slate-500">{pin.role}</div>
                                    <div
                                        className={`mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold ${
                                            val === null
                                                ? 'bg-slate-800 text-slate-500'
                                                : val
                                                ? 'bg-emerald-500/20 text-emerald-300'
                                                : 'bg-slate-800 text-amber-300'
                                        }`}
                                    >
                                        {val === null ? '—' : val ? 'HIGH (1)' : 'LOW (0)'}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                        <Activity className="w-4 h-4 text-emerald-400" />
                        Link & Capabilities
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <button
                            onClick={runPing}
                            disabled={!connected}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-mono disabled:opacity-40"
                        >
                            <Radio className="w-3.5 h-3.5" />
                            SYS_PING
                        </button>
                        <button
                            onClick={runCaps}
                            disabled={!connected}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono disabled:opacity-40"
                        >
                            SYS_GET_CAPS
                        </button>
                    </div>

                    <div className="space-y-2 text-xs font-mono">
                        <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-300">
                            PING: <span className="text-emerald-300">{pingResult || '—'}</span>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-300 break-all">
                            CAPS: <span className="text-cyan-300">{caps || '—'}</span>
                        </div>
                    </div>

                    <label className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-xs font-mono text-slate-300 cursor-pointer">
                        <span>Log every OPUP packet to DevTools console</span>
                        <input
                            type="checkbox"
                            checked={debugLogs}
                            onChange={(e) => toggleDebug(e.target.checked)}
                            className="accent-emerald-500"
                        />
                    </label>
                </div>
            </div>
        </div>
    );
}
