import { describe, expect, it } from 'vitest';
import { ChipDef } from './chips';
import { OpupCmd, OpupPacket } from './opup';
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
});
