import { useState } from 'react';
import { Play, Trash2 } from 'lucide-react';
import { OPUPClient, OpupCmd } from '../lib/opup';
import { getErrorMessage } from '../lib/errors';

interface ScriptViewProps {
    connected: boolean;
    opupClient: OPUPClient;
    onLog: (msg: string) => void;
}

const TEMPLATES: Record<string, { label: string; code: string }> = {
    jedec: {
        label: 'SPI Read JEDEC ID',
        code: `// Read JEDEC ID via SPI_SCAN and QSPI_CMD (0x9F)
const id = await uniprog.qspi.cmd(0x9F, [0x00, 0x00, 0x00]);
log('JEDEC ID: ' + hex(id));
`,
    },
    status: {
        label: 'Read SR1 / SR2 / SR3',
        code: `// Read Winbond/NOR status registers
const sr1 = await uniprog.qspi.cmd(0x05, [0x00]);
const sr2 = await uniprog.qspi.cmd(0x35, [0x00]);
const sr3 = await uniprog.qspi.cmd(0x15, [0x00]);
log('SR1=' + hex(sr1) + '  SR2=' + hex(sr2) + '  SR3=' + hex(sr3));
`,
    },
    sfdp: {
        label: 'Read SFDP Header (0x5A)',
        code: `// Read first 16 bytes of SFDP table
const data = await uniprog.qspi.read(0x5A, 0x000000, 3, 8, 16);
const sig = String.fromCharCode(...data.slice(0, 4));
log('Signature: ' + sig);
log('Bytes: ' + hex(data));
`,
    },
    read256: {
        label: 'Read First 64 Bytes',
        code: `const d = await uniprog.qspi.read(0x03, 0x000000, 3, 0, 64);
for (let i = 0; i < d.length; i += 16) {
  log(i.toString(16).padStart(4, '0') + ': ' + hex(d.slice(i, i + 16)));
}
`,
    },
    i2c: {
        label: 'I2C Bus Scan',
        code: `const addrs = await uniprog.i2c.scan();
log('Found ' + addrs.length + ' I2C device(s): ' + addrs.map(a => '0x' + a.toString(16)).join(', '));
`,
    },
    gpio: {
        label: 'GPIO Pin States',
        code: `const pins = await uniprog.gpio();
const names = ['GP17(CS)', 'GP18(SCK)', 'GP19(MOSI)', 'GP16(MISO)', 'GP21(/WP)', 'GP22(/HOLD)'];
names.forEach((n, i) => log(n + ' = ' + pins[i]));
`,
    },
};

export function ScriptView({ connected, opupClient, onLog }: ScriptViewProps) {
    const [code, setCode] = useState(TEMPLATES.jedec.code);
    const [output, setOutput] = useState<string[]>([]);
    const [running, setRunning] = useState(false);

    const append = (msg: string) => setOutput((prev) => [...prev, msg]);

    const hex = (arr: Uint8Array | number[]) =>
        Array.from(arr)
            .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
            .join(' ');

    const runScript = async () => {
        if (!connected || running) return;
        setRunning(true);
        append('--- Running script ---');

        const api = {
            ping: async () => (await opupClient.sendCommand(OpupCmd.SYS_PING)).payload,
            gpio: async () => Array.from((await opupClient.sendCommand(OpupCmd.SYS_GPIO_TEST)).payload),
            delay: (ms: number) => new Promise((r) => setTimeout(r, ms)),
            spi: {
                scan: async () => (await opupClient.sendCommand(OpupCmd.SPI_SCAN)).payload,
                transfer: async (bytes: number[]) =>
                    (await opupClient.sendCommand(OpupCmd.SPI_XFER, new Uint8Array(bytes))).payload,
            },
            qspi: {
                cmd: async (op: number, tx: number[] = []) => {
                    const pl = new Uint8Array(2 + tx.length);
                    pl[0] = op;
                    pl[1] = tx.length;
                    pl.set(tx, 2);
                    return (await opupClient.sendCommand(OpupCmd.QSPI_CMD, pl)).payload;
                },
                read: async (op: number, addr: number, addrLen: 3 | 4, dummy: number, len: number) => {
                    const pl = new Uint8Array(2 + addrLen + 3);
                    pl[0] = op;
                    pl[1] = addrLen;
                    for (let i = 0; i < addrLen; i++) pl[2 + i] = (addr >>> (i * 8)) & 0xff;
                    pl[2 + addrLen] = dummy;
                    pl[3 + addrLen] = len & 0xff;
                    pl[4 + addrLen] = (len >>> 8) & 0xff;
                    return (await opupClient.sendCommand(OpupCmd.QSPI_READ, pl)).payload;
                },
            },
            i2c: {
                scan: async () => {
                    const p = (await opupClient.sendCommand(OpupCmd.I2C_SCAN)).payload;
                    const count = p[0] ?? 0;
                    return Array.from(p.slice(1, 1 + count));
                },
            },
        };

        try {
            const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
            const fn = new AsyncFn('uniprog', 'log', 'hex', code);
            await fn(api, append, hex);
            append('--- Done ---');
            onLog('Script finished OK');
        } catch (err: unknown) {
            const msg = getErrorMessage(err);
            append(`ERROR: ${msg}`);
            onLog(`Script error: ${msg}`);
        } finally {
            setRunning(false);
        }
    };

    return (
        <div className="h-full flex flex-col p-4 gap-3 font-mono text-[11px] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h1 className="text-sm font-bold text-[#e8f4ff] tracking-wide">SCRIPT ENGINE (JS / OPUP)</h1>
                    <p className="text-[10px] text-[#7a9ab8]">
                        API: uniprog.ping() · gpio() · spi.scan/transfer() · qspi.cmd/read() · i2c.scan() · delay() · log() · hex()
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <select
                        defaultValue="jedec"
                        onChange={(e) => {
                            const tpl = TEMPLATES[e.target.value];
                            if (tpl) setCode(tpl.code);
                        }}
                        className="bg-[#080f1a] border border-[#00d4ff24] rounded px-2 py-1 text-[11px] text-[#e8f4ff]"
                    >
                        {Object.entries(TEMPLATES).map(([k, v]) => (
                            <option key={k} value={k}>
                                {v.label}
                            </option>
                        ))}
                    </select>
                    <button
                        onClick={runScript}
                        disabled={!connected || running}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded border border-[#00ff8855] bg-[#00ff8814] text-[#00ff88] hover:bg-[#00ff8822] disabled:opacity-40"
                    >
                        <Play className="w-3.5 h-3.5" />
                        Run
                    </button>
                    <button
                        onClick={() => setOutput([])}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#00d4ff24] bg-[#0c1624] text-[#7a9ab8] hover:text-[#e8f4ff]"
                    >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear
                    </button>
                </div>
            </div>

            <div className="flex-1 min-h-0 grid grid-rows-[1fr_160px] gap-3">
                <textarea
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    spellCheck={false}
                    className="w-full h-full resize-none rounded border border-[#00d4ff24] bg-[#050c14] p-3 text-[#00ff88] text-[12px] leading-relaxed focus:outline-none focus:border-[#00ff8866]"
                />
                <div className="rounded border border-[#00d4ff24] bg-[#050c14] p-2.5 overflow-y-auto space-y-0.5 text-[#9bb8d4]">
                    {output.length === 0 ? (
                        <div className="text-[#3d5a70]">Script output will appear here…</div>
                    ) : (
                        output.map((line, i) => (
                            <div
                                key={i}
                                className={
                                    line.startsWith('ERROR:')
                                        ? 'text-[#ff5572]'
                                        : line.startsWith('---')
                                        ? 'text-[#00d4ff]'
                                        : ''
                                }
                            >
                                {line}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
