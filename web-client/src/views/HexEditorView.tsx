import { useState } from 'react';
import { Hash, Search } from 'lucide-react';
import { HexEditor } from '../components/HexEditor';
import { ChipDef, formatBytes } from '../lib/chips';
import { sha256Hex } from '../lib/hash';

interface HexEditorViewProps {
    selectedChip: ChipDef;
    data: Uint8Array;
    lastSha256: string | null;
    onSha256Computed: (digest: string) => void;
    onDropFile?: (file: File) => void;
}

export function HexEditorView({
    selectedChip,
    data,
    lastSha256,
    onSha256Computed,
    onDropFile,
}: HexEditorViewProps) {
    const [searchText, setSearchText] = useState('');
    const [searchResult, setSearchResult] = useState<string | null>(null);
    const [hashing, setHashing] = useState(false);
    const [dragging, setDragging] = useState(false);

    const handleComputeHash = async () => {
        setHashing(true);
        try {
            const digest = await sha256Hex(data);
            onSha256Computed(digest);
        } finally {
            setHashing(false);
        }
    };

    const handleSearch = () => {
        const clean = searchText.trim();
        if (!clean) {
            setSearchResult(null);
            return;
        }
        // Try hex bytes first (e.g., "53 46 44 50"), fallback to ASCII
        const hexClean = clean.replace(/\s+/g, '');
        let pattern: number[] = [];
        if (/^[0-9a-fA-F]+$/.test(hexClean) && hexClean.length % 2 === 0) {
            for (let i = 0; i < hexClean.length; i += 2) {
                pattern.push(parseInt(hexClean.slice(i, i + 2), 16));
            }
        } else {
            pattern = Array.from(new TextEncoder().encode(clean));
        }

        const limit = Math.min(data.length - pattern.length, 4 * 1024 * 1024);
        let found = -1;
        for (let i = 0; i <= limit; i++) {
            let ok = true;
            for (let j = 0; j < pattern.length; j++) {
                if (data[i + j] !== pattern[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) {
                found = i;
                break;
            }
        }
        if (found >= 0) {
            setSearchResult(`Found at 0x${found.toString(16).toUpperCase().padStart(6, '0')}`);
        } else {
            setSearchResult('Not found (searched first 4 MiB)');
        }
    };

    return (
        <div
            className={`h-full flex flex-col p-6 gap-4 overflow-hidden transition-colors ${
                dragging ? 'ring-2 ring-inset ring-cyan-400/70 bg-cyan-950/10' : ''
            }`}
            onDragOver={(e) => {
                if (!onDropFile) return;
                e.preventDefault();
                setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
                if (!onDropFile) return;
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) onDropFile(f);
            }}
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-100">Hex Editor — {selectedChip.name}</h1>
                    <p className="text-xs font-mono text-slate-400 mt-0.5">
                        Buffer: {formatBytes(data.length)} ({data.length.toLocaleString()} bytes)
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex items-center gap-1">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5" />
                        <input
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                            placeholder="Hex (53 46 44 50) or ASCII"
                            className="pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 w-52 focus:outline-none focus:border-emerald-500/60"
                        />
                        <button
                            onClick={handleSearch}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono"
                        >
                            Find
                        </button>
                    </div>
                    <button
                        onClick={handleComputeHash}
                        disabled={hashing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-mono disabled:opacity-50"
                    >
                        <Hash className="w-3.5 h-3.5" />
                        {hashing ? 'Hashing...' : 'SHA-256'}
                    </button>
                </div>
            </div>

            {(searchResult || lastSha256) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-slate-400">
                    <span>{searchResult || ''}</span>
                    {lastSha256 && (
                        <span className="truncate">
                            SHA-256: <span className="text-emerald-300">{lastSha256}</span>
                        </span>
                    )}
                </div>
            )}

            <div className="flex-1 min-h-0 rounded-xl border border-slate-800 overflow-hidden bg-slate-950">
                <HexEditor data={data} />
            </div>
        </div>
    );
}
