import { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { CHIP_DB, ChipDef, ChipType, formatBytes, is3v3Safe } from '../lib/chips';

interface ChipDatabaseViewProps {
    selectedChip: ChipDef;
    onSelectChip: (chip: ChipDef) => void;
}

const TYPES: ('ALL' | ChipType)[] = ['ALL', 'SPI', 'I2C', 'AVR', 'STM32'];

export function ChipDatabaseView({ selectedChip, onSelectChip }: ChipDatabaseViewProps) {
    const [query, setQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState<'ALL' | ChipType>('ALL');
    const [only3v3, setOnly3v3] = useState(false);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return CHIP_DB.filter((chip) => {
            if (typeFilter !== 'ALL' && chip.type !== typeFilter) return false;
            if (only3v3 && !is3v3Safe(chip)) return false;
            if (!q) return true;
            const jedecStr = chip.jedec
                ? chip.jedec.map((b) => b.toString(16).padStart(2, '0')).join(' ')
                : '';
            return (
                chip.name.toLowerCase().includes(q) ||
                chip.manufacturer.toLowerCase().includes(q) ||
                jedecStr.includes(q) ||
                (chip.signature?.toLowerCase().includes(q) ?? false)
            );
        });
    }, [query, typeFilter, only3v3]);

    return (
        <div className="h-full flex flex-col p-6 gap-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-100">Chip Database</h1>
                    <p className="text-xs font-mono text-slate-400 mt-0.5">
                        Showing {filtered.length} of {CHIP_DB.length} entries from shared/chipdb
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search name, vendor, JEDEC..."
                            className="pl-9 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/60 w-60"
                        />
                    </div>
                    <div className="flex rounded-lg overflow-hidden border border-slate-700">
                        {TYPES.map((t) => (
                            <button
                                key={t}
                                onClick={() => setTypeFilter(t)}
                                className={`px-2.5 py-1.5 text-xs font-mono transition-colors ${
                                    typeFilter === t
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                                }`}
                            >
                                {t}
                            </button>
                        ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-300 bg-slate-900 border border-slate-700 px-2.5 py-1.5 rounded-lg cursor-pointer">
                        <input
                            type="checkbox"
                            checked={only3v3}
                            onChange={(e) => setOnly3v3(e.target.checked)}
                            className="accent-emerald-500"
                        />
                        3.3V only
                    </label>
                </div>
            </div>

            <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60">
                <table className="w-full text-left text-xs font-mono">
                    <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400">
                        <tr>
                            <th className="px-4 py-2.5">Type</th>
                            <th className="px-4 py-2.5">Name</th>
                            <th className="px-4 py-2.5">Manufacturer</th>
                            <th className="px-4 py-2.5">Size</th>
                            <th className="px-4 py-2.5">ID / JEDEC</th>
                            <th className="px-4 py-2.5">Voltage</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                        {filtered.map((chip, idx) => {
                            const isSelected = chip.name === selectedChip.name && chip.type === selectedChip.type;
                            const safe = is3v3Safe(chip);
                            return (
                                <tr
                                    key={`${chip.type}-${chip.name}-${idx}`}
                                    onClick={() => onSelectChip(chip)}
                                    className={`cursor-pointer transition-colors ${
                                        isSelected
                                            ? 'bg-emerald-500/15 text-emerald-200'
                                            : 'hover:bg-slate-800/60 text-slate-200'
                                    }`}
                                >
                                    <td className="px-4 py-2">
                                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 text-[10px]">
                                            {chip.type}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 font-semibold">{chip.name}</td>
                                    <td className="px-4 py-2 text-slate-400">{chip.manufacturer}</td>
                                    <td className="px-4 py-2">{formatBytes(chip.size)}</td>
                                    <td className="px-4 py-2 text-slate-400">
                                        {chip.jedec
                                            ? chip.jedec.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
                                            : chip.signature || chip.idcode || (chip.address ? `0x${chip.address.toString(16).toUpperCase()}` : '—')}
                                    </td>
                                    <td className="px-4 py-2">
                                        {chip.voltageMv ? (
                                            safe ? (
                                                <span className="text-emerald-400">3.3V</span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 text-amber-400">
                                                    <AlertTriangle className="w-3 h-3" />
                                                    {(chip.voltageMv / 1000).toFixed(1)}V
                                                </span>
                                            )
                                        ) : (
                                            <span className="text-slate-500">—</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
