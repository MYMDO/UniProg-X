import { useState } from 'react';
import { Lock, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { OPUPClient, OpupCmd } from '../lib/opup';
import { getErrorMessage } from '../lib/errors';
import { DecodedStatusRegs, decodeStatusRegs } from '../lib/flash/statusRegs';

interface SecurityViewProps {
    connected: boolean;
    opupClient: OPUPClient;
    onLog: (msg: string) => void;
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
    return (
        <span
            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                ok
                    ? 'bg-[#00ff8814] text-[#00ff88] border-[#00ff8844]'
                    : 'bg-[#ffaa0018] text-[#ffaa00] border-[#ffaa0055]'
            }`}
        >
            {label}
        </span>
    );
}

export function SecurityView({ connected, opupClient, onLog }: SecurityViewProps) {
    const [regs, setRegs] = useState<DecodedStatusRegs | null>(null);
    const [wpPin, setWpPin] = useState<number | null>(null);
    const [holdPin, setHoldPin] = useState<number | null>(null);
    const [scanning, setScanning] = useState(false);

    const runScan = async () => {
        if (!connected || scanning) return;
        setScanning(true);
        try {
            const gpioPkt = await opupClient.sendCommand(OpupCmd.SYS_GPIO_TEST);
            if (gpioPkt.payload.length >= 6) {
                setWpPin(gpioPkt.payload[4]);
                setHoldPin(gpioPkt.payload[5]);
            }
            const r1 = await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x05, 1, 0x00]));
            const r2 = await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x35, 1, 0x00]));
            const r3 = await opupClient.sendCommand(OpupCmd.QSPI_CMD, new Uint8Array([0x15, 1, 0x00]));
            const sr1 = r1.payload[0] ?? 0;
            const sr2 = r2.payload[0] ?? 0;
            const sr3 = r3.payload[0] ?? 0;
            setRegs(decodeStatusRegs(sr1, sr2, sr3));
            onLog(
                `Security Scan: SR1=0x${sr1.toString(16).toUpperCase().padStart(2, '0')} SR2=0x${sr2.toString(16).toUpperCase().padStart(2, '0')} SR3=0x${sr3.toString(16).toUpperCase().padStart(2, '0')}`
            );
        } catch (err: unknown) {
            onLog(`Security Scan Error: ${getErrorMessage(err)}`);
        } finally {
            setScanning(false);
        }
    };

    const hex2 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;

    return (
        <div className="h-full overflow-y-auto p-4 space-y-3 font-mono text-[11px]">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-sm font-bold text-[#e8f4ff] tracking-wide">SECURITY / WRITE PROTECTION</h1>
                    <p className="text-[10px] text-[#7a9ab8]">
                        Read-only inspection of hardware /WP, /HOLD pins and SPI flash SR1/SR2/SR3 registers.
                    </p>
                </div>
                <button
                    onClick={runScan}
                    disabled={!connected || scanning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#00ff8855] bg-[#00ff8814] text-[#00ff88] hover:bg-[#00ff8822] disabled:opacity-40"
                >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    Scan Protection
                </button>
            </div>

            {regs && (
                <div
                    className={`flex items-center gap-2 px-3 py-2 rounded border ${
                        regs.hasProtection
                            ? 'bg-[#ffaa0014] border-[#ffaa0044] text-[#ffaa00]'
                            : 'bg-[#00ff8812] border-[#00ff8844] text-[#00ff88]'
                    }`}
                >
                    {regs.hasProtection ? (
                        <>
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>Protection bits are active (BP/SRP/LB/CMP/WPS). Verify before erasing or writing.</span>
                        </>
                    ) : (
                        <>
                            <ShieldCheck className="w-4 h-4 shrink-0" />
                            <span>No software write protection active (SR1={hex2(regs.sr1)}, SR2={hex2(regs.sr2)}, SR3={hex2(regs.sr3)}).</span>
                        </>
                    )}
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="fx-card p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase text-[#7a9ab8] pb-1.5 border-b" style={{ borderColor: 'var(--fx-border)' }}>
                        <Lock className="w-3.5 h-3.5 text-[#00d4ff]" />
                        Hardware & Status Register 1
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>Hardware /WP (GP21)</span>
                        {wpPin === null ? <span className="text-[#3d5a70]">—</span> : <Badge ok={wpPin === 1} label={wpPin === 1 ? 'HIGH (INACTIVE)' : 'LOW (PROTECTED)'} />}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>Hardware /HOLD (GP22)</span>
                        {holdPin === null ? <span className="text-[#3d5a70]">—</span> : <Badge ok={holdPin === 1} label={holdPin === 1 ? 'HIGH (INACTIVE)' : 'LOW (HOLD)'} />}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>SR1 Raw / BUSY / WEL</span>
                        {regs ? (
                            <span className="text-[#e8f4ff]">
                                {hex2(regs.sr1)} · BUSY={regs.busy ? 1 : 0} · WEL={regs.wel ? 1 : 0}
                            </span>
                        ) : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>Block Protect (BP2..BP0)</span>
                        {regs ? <Badge ok={regs.bp === 0} label={`BP=${regs.bp} (TB=${regs.tb ? 1 : 0} SEC=${regs.sec ? 1 : 0})`} /> : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1">
                        <span>Status Reg Protect (SRP0)</span>
                        {regs ? <Badge ok={!regs.srp0} label={regs.srp0 ? 'SET' : 'CLEAR'} /> : <span className="text-[#3d5a70]">—</span>}
                    </div>
                </div>

                <div className="fx-card p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase text-[#7a9ab8] pb-1.5 border-b" style={{ borderColor: 'var(--fx-border)' }}>
                        <ShieldCheck className="w-3.5 h-3.5 text-[#00ff88]" />
                        Status Registers 2 & 3
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>SR2 Raw / SRP1 / CMP</span>
                        {regs ? (
                            <span className="text-[#e8f4ff]">
                                {hex2(regs.sr2)} · SRP1={regs.srp1 ? 1 : 0} · CMP={regs.cmp ? 1 : 0}
                            </span>
                        ) : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>Quad Enable (QE, SR2 bit 1)</span>
                        {regs ? <Badge ok={true} label={regs.qe ? 'ENABLED (1)' : 'DISABLED (0)'} /> : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>Security Lock Bits (LB3..LB1)</span>
                        {regs ? <Badge ok={regs.lb === 0} label={`LB=0b${regs.lb.toString(2).padStart(3, '0')}`} /> : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-[#00d4ff10]">
                        <span>SR3 Raw / WPS</span>
                        {regs ? (
                            <span className="text-[#e8f4ff]">
                                {hex2(regs.sr3)} · WPS={regs.wps ? 1 : 0}
                            </span>
                        ) : <span className="text-[#3d5a70]">—</span>}
                    </div>
                    <div className="flex justify-between items-center py-1">
                        <span>4-Byte Addr Mode (ADS / ADP)</span>
                        {regs ? (
                            <span className="text-[#00d4ff]">
                                ADS={regs.ads ? 1 : 0} · ADP={regs.adp ? 1 : 0}
                            </span>
                        ) : <span className="text-[#3d5a70]">—</span>}
                    </div>
                </div>
            </div>
        </div>
    );
}
