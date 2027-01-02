import { describe, expect, it } from 'vitest';
import { ChipDef } from './chips';
import { OpupCmd, OpupPacket, QSPIMode } from './opup';
import { ChipProgrammer, OpupCommandClient } from './programmer';

const testChip3v3: ChipDef = {
  name: 'Test W25Q',
  manufacturer: 'Winbond',
  type: 'SPI',
  size: 4096,
  pageSize: 256,
  voltageMv: 3300,
  jedecId: 0xef,
};

const testChip5v: ChipDef = {
  ...testChip3v3,
  name: 'Unsafe 5V',
  voltageMv: 5000,
};

function makeFakeClient(memory: Uint8Array) {
  const commands: OpupCmd[] = [];
  const client: OpupCommandClient = {
    async sendCommand(cmd: OpupCmd, payload: Uint8Array = new Uint8Array(0)): Promise<OpupPacket> {
      commands.push(cmd);
      if (cmd === OpupCmd.QSPI_BULK_WRITE) {
        return {
          seq: 1,
          cmd,
          flags: 0x01,
          payload: new Uint8Array([payload.length & 0xff, (payload.length >> 8) & 0xff, 2, 0]),
        };
      }
      return { seq: 1, cmd, flags: 0x01, payload: new Uint8Array(0) };
    },
    async sendStreamCommand(
      cmd: OpupCmd,
      _payload: Uint8Array,
      expectedBytes: number,
      onChunk: (chunk: Uint8Array, receivedTotal: number) => void
    ) {
      commands.push(cmd);
      onChunk(memory.subarray(0, expectedBytes), expectedBytes);
    },
  };
  return { client, commands };
}

describe('ChipProgrammer', () => {
  it('blocks write and erase for non-3.3V targets', async () => {
    const { client } = makeFakeClient(new Uint8Array(4096).fill(0xff));
    const prog = new ChipProgrammer(client);
    await expect(prog.writeChip(testChip5v, new Uint8Array(4096))).rejects.toThrow(/not 3\.3V/);
    await expect(prog.eraseChip(testChip5v)).rejects.toThrow(/not 3\.3V/);
  });

  it('uses QSPI_BULK_WRITE (0x2B) for SPI writes in 2048 B blocks', async () => {
    const { client, commands } = makeFakeClient(new Uint8Array(4096).fill(0xff));
    const prog = new ChipProgrammer(client);
    const res = await prog.writeChip(testChip3v3, new Uint8Array(4096).fill(0x5a));
    expect(commands).toEqual([OpupCmd.QSPI_BULK_WRITE, OpupCmd.QSPI_BULK_WRITE]);
    expect(res.programmedPages).toBe(4);
  });

  it('detects blank and non-blank chips', async () => {
    const blank = new Uint8Array(4096).fill(0xff);
    const progBlank = new ChipProgrammer(makeFakeClient(blank).client);
    expect((await progBlank.blankCheck(testChip3v3)).isBlank).toBe(true);

    const dirty = new Uint8Array(4096).fill(0xff);
    dirty[123] = 0x42;
    const progDirty = new ChipProgrammer(makeFakeClient(dirty).client);
    const res = await progDirty.blankCheck(testChip3v3);
    expect(res).toEqual({ isBlank: false, firstNonFfOffset: 123, firstNonFfValue: 0x42 });
  });

  it('aborts immediately when AbortSignal is cancelled', async () => {
    const { client } = makeFakeClient(new Uint8Array(4096).fill(0xff));
    const prog = new ChipProgrammer(client);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(prog.readChip(testChip3v3, 'Read', { signal: ctrl.signal })).rejects.toThrow(/cancelled/);
  });

  it('uses QSPI_STREAM_READ in Standard mode and QSPI_FAST_READ in Dual/Quad modes', async () => {
    const mem = new Uint8Array(4096).fill(0xab);
    const { client, commands } = makeFakeClient(mem);
    const prog = new ChipProgrammer(client);
    await prog.readChip(testChip3v3, 'Std', { qspiMode: QSPIMode.STANDARD });
    expect(commands).toEqual([OpupCmd.QSPI_STREAM_READ]);

    const seen: { cmd: OpupCmd; payload?: Uint8Array }[] = [];
    const logs: string[] = [];
    const qspiClient: OpupCommandClient = {
      async sendCommand(cmd, payload) {
        seen.push({ cmd, payload });
        if (cmd === OpupCmd.QSPI_CMD) {
          return { seq: 1, cmd, flags: 0x01, payload: new Uint8Array([0x00]) }; // QE=0
        }
        if (cmd === OpupCmd.QSPI_FAST_READ) {
          return { seq: 1, cmd, flags: 0x01, payload: mem };
        }
        return { seq: 1, cmd, flags: 0x01, payload: new Uint8Array([payload?.[0] ?? 0]) };
      },
      async sendStreamCommand() {
        throw new Error('Should not stream in Dual/Quad mode');
      },
    };
    const qspiProg = new ChipProgrammer(qspiClient);
    await qspiProg.readChip(testChip3v3, 'Dual', { qspiMode: QSPIMode.DUAL_OUT });
    expect(seen.map((s) => s.cmd)).toEqual([
      OpupCmd.QSPI_SET_MODE,
      OpupCmd.QSPI_FAST_READ,
      OpupCmd.QSPI_SET_MODE,
    ]);
    expect(seen[0].payload?.[0]).toBe(QSPIMode.DUAL_OUT);
    expect(seen[2].payload?.[0]).toBe(QSPIMode.STANDARD);

    seen.length = 0;
    await qspiProg.readChip(testChip3v3, 'Quad', {
      qspiMode: QSPIMode.QUAD_OUT,
      onLog: (m) => logs.push(m),
    });
    expect(seen.map((s) => s.cmd)).toEqual([
      OpupCmd.QSPI_CMD,
      OpupCmd.QSPI_SET_MODE,
      OpupCmd.QSPI_FAST_READ,
      OpupCmd.QSPI_SET_MODE,
    ]);
    expect(logs.some((l) => l.includes('QE bit is 0'))).toBe(true);
  });
});
