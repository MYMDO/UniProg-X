import {
    Activity,
    Cpu,
    Database,
    FileCode2,
    LayoutDashboard,
    Play,
    Terminal,
} from 'lucide-react';

export type ViewId =
    | 'dashboard'
    | 'chips'
    | 'operations'
    | 'hex'
    | 'monitor'
    | 'diagnostics';

interface NavSidebarProps {
    active: ViewId;
    onChange: (view: ViewId) => void;
    connected: boolean;
}

const NAV_ITEMS: { id: ViewId; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'chips', label: 'Chip DB (267)', icon: Database },
    { id: 'operations', label: 'Operations', icon: Play },
    { id: 'hex', label: 'Hex Editor', icon: FileCode2 },
    { id: 'monitor', label: 'Bus Monitor', icon: Activity },
    { id: 'diagnostics', label: 'Diagnostics', icon: Terminal },
];

export function NavSidebar({ active, onChange, connected }: NavSidebarProps) {
    return (
        <aside className="w-16 md:w-52 shrink-0 bg-slate-950 border-r border-slate-800 flex flex-col py-3 px-2 gap-1 select-none">
            <div className="flex items-center gap-2.5 px-2.5 pb-4 mb-2 border-b border-slate-800/80">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
                    <Cpu className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="hidden md:block leading-tight">
                    <div className="text-sm font-bold tracking-wide text-emerald-400">UniProg-X</div>
                    <div className="text-[10px] font-mono text-slate-500">RP2040 · OPUP v2</div>
                </div>
            </div>

            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const isActive = active === id;
                const dimmed = !connected && (id === 'diagnostics');
                return (
                    <button
                        key={id}
                        onClick={() => onChange(id)}
                        title={label}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left ${
                            isActive
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                        } ${dimmed ? 'opacity-50' : ''}`}
                    >
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-emerald-400' : ''}`} />
                        <span className="hidden md:inline truncate">{label}</span>
                    </button>
                );
            })}

            <div className="mt-auto hidden md:block px-3 pt-3 border-t border-slate-800/80 text-[10px] font-mono text-slate-500">
                <div>3.3V targets only</div>
                <div className="text-slate-600 mt-0.5">YD-RP2040 · 16 MB</div>
            </div>
        </aside>
    );
}
