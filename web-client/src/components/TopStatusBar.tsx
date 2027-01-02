import {
    Activity,
    Code2,
    Database,
    FileCode2,
    PanelRight,
    Plug,
    ShieldCheck,
    Terminal,
    Unplug,
    UploadCloud,
} from 'lucide-react';
import { CHIP_DB } from '../lib/chips';

export type WorkspaceTab = 'hex' | 'chips' | 'security' | 'scripts' | 'monitor' | 'diagnostics' | 'firmware';

export interface DeviceStatus {
    statusCode: number;
    uptimeMs: number;
    freeRam?: number;
}

interface TopStatusBarProps {
    connected: boolean;
    isBusy: boolean;
    activeTab: WorkspaceTab;
    showConsole: boolean;
    deviceStatus: DeviceStatus | null;
    onSelectTab: (tab: WorkspaceTab) => void;
    onToggleConsole: () => void;
    onConnect: () => void;
    onDisconnect: () => void;
}

function formatUptime(ms: number): string {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h${m % 60}m`;
    if (m > 0) return `${m}m${s % 60}s`;
    return `${s}s`;
}

const TABS: { id: WorkspaceTab; label: string; icon: typeof FileCode2 }[] = [
    { id: 'hex', label: 'Hex', icon: FileCode2 },
    { id: 'chips', label: `Chip DB (${CHIP_DB.length})`, icon: Database },
    { id: 'security', label: 'Security', icon: ShieldCheck },
    { id: 'scripts', label: 'Scripts', icon: Code2 },
    { id: 'monitor', label: 'Bus', icon: Activity },
    { id: 'diagnostics', label: 'Diag', icon: Terminal },
    { id: 'firmware', label: 'FW', icon: UploadCloud },
];

export function TopStatusBar({
    connected,
    isBusy,
    activeTab,
    showConsole,
    deviceStatus,
    onSelectTab,
    onToggleConsole,
    onConnect,
    onDisconnect,
}: TopStatusBarProps) {
    return (
        <header
            className="h-10 shrink-0 px-3 flex items-center gap-3 font-mono text-[11px] border-b"
            style={{ background: 'var(--fx-deep)', borderColor: 'var(--fx-border)' }}
        >
            {/* Brand + Link */}
            <div className="flex items-center gap-2 shrink-0">
                <span className="font-bold tracking-wider text-[#00ff88]">UNIPROG-X</span>
                <span
                    className={`w-1.5 h-1.5 rounded-full ${
                        connected ? 'bg-[#00ff88] shadow-[0_0_6px_#00ff88]' : 'bg-[#ff3355]'
                    }`}
                />
                <span className={connected ? 'text-[#00ff88]' : 'text-[#7a9ab8]'}>
                    {connected ? 'ONLINE' : 'OFFLINE'}
                </span>
            </div>

            {connected && deviceStatus && (
                <div className="hidden xl:flex items-center gap-2 text-[#7a9ab8] border-l pl-3" style={{ borderColor: 'var(--fx-border)' }}>
                    <span>UP {formatUptime(deviceStatus.uptimeMs)}</span>
                    {deviceStatus.freeRam !== undefined && (
                        <span>RAM {(deviceStatus.freeRam / 1024).toFixed(0)}K</span>
                    )}
                </div>
            )}

            {/* Center Workspace Tabs */}
            <nav className="flex items-center gap-1 ml-2">
                {TABS.map(({ id, label, icon: Icon }) => {
                    const active = activeTab === id;
                    return (
                        <button
                            key={id}
                            onClick={() => onSelectTab(id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] transition-colors border ${
                                active
                                    ? 'bg-[#00ff8814] text-[#00ff88] border-[#00ff8855]'
                                    : 'bg-transparent text-[#7a9ab8] border-transparent hover:text-[#e8f4ff] hover:bg-[#101e30]'
                            }`}
                        >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{label}</span>
                        </button>
                    );
                })}
            </nav>

            {/* Right Controls */}
            <div className="ml-auto flex items-center gap-2 shrink-0">
                {isBusy && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#00d4ff18] text-[#00d4ff] border border-[#00d4ff44]">
                        BUSY
                    </span>
                )}
                <button
                    onClick={onToggleConsole}
                    title="Toggle console panel"
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors ${
                        showConsole
                            ? 'bg-[#00d4ff14] text-[#00d4ff] border-[#00d4ff44]'
                            : 'text-[#7a9ab8] border-transparent hover:text-[#e8f4ff] hover:bg-[#101e30]'
                    }`}
                >
                    <PanelRight className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Console</span>
                </button>
                {connected ? (
                    <button
                        onClick={onDisconnect}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] bg-[#ff33551a] text-[#ff5572] border border-[#ff335544] hover:bg-[#ff33552a]"
                    >
                        <Unplug className="w-3.5 h-3.5" />
                        Disconnect
                    </button>
                ) : (
                    <button
                        onClick={onConnect}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-[#00ff88] text-[#020408] hover:bg-[#22ff9a]"
                    >
                        <Plug className="w-3.5 h-3.5" />
                        Connect
                    </button>
                )}
            </div>
        </header>
    );
}
