import { useEffect, useRef } from 'react';
import { Download, Trash2 } from 'lucide-react';

interface ConsolePanelProps {
    logs: string[];
    onClear: () => void;
}

function getLineColor(line: string): string {
    const l = line.toLowerCase();
    if (l.includes('error') || l.includes('failed') || l.includes('mismatch') || l.includes('blocked')) {
        return 'text-[#ff5572]';
    }
    if (l.includes('warning') || l.includes('warn') || l.includes('non-3.3v')) {
        return 'text-[#ffaa00]';
    }
    if (l.includes('complete') || l.includes('verified') || l.includes('match') || l.includes('identified:') || l.includes('ok')) {
        return 'text-[#00ff88]';
    }
    return 'text-[#9bb8d4]';
}

export function ConsolePanel({ logs, onClear }: ConsolePanelProps) {
    const endRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'auto' });
    }, [logs.length]);

    const handleSaveLog = () => {
        const blob = new Blob([logs.join('\n') + '\n'], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `uniprog-x-log-${Date.now()}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <aside
            className="w-64 lg:w-72 shrink-0 border-l flex flex-col font-mono text-[11px]"
            style={{ background: 'var(--fx-deep)', borderColor: 'var(--fx-border)' }}
        >
            <div
                className="h-9 px-3 flex items-center justify-between border-b shrink-0"
                style={{ borderColor: 'var(--fx-border)', background: 'var(--fx-panel)' }}
            >
                <span className="text-[10px] tracking-wider uppercase text-[#7a9ab8]">
                    System Console ({logs.length})
                </span>
                <div className="flex items-center gap-1">
                    <button
                        onClick={handleSaveLog}
                        disabled={logs.length === 0}
                        title="Save log"
                        className="p-1 rounded hover:bg-[#101e30] text-[#7a9ab8] hover:text-[#00d4ff] disabled:opacity-30"
                    >
                        <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                        onClick={onClear}
                        disabled={logs.length === 0}
                        title="Clear log"
                        className="p-1 rounded hover:bg-[#101e30] text-[#7a9ab8] hover:text-[#ff5572] disabled:opacity-30"
                    >
                        <Trash2 className="w-3.5 h-3.5" />
                    </button>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1 leading-snug">
                {logs.length === 0 ? (
                    <div className="text-[#3d5a70]">Waiting for events…</div>
                ) : (
                    logs.map((line, i) => (
                        <div key={i} className={`whitespace-pre-wrap break-all ${getLineColor(line)}`}>
                            <span className="text-[#3d5a70] mr-1.5">[{String(i + 1).padStart(3, '0')}]</span>
                            {line}
                        </div>
                    ))
                )}
                <div ref={endRef} />
            </div>
        </aside>
    );
}
