import { describe, expect, it } from 'vitest';
import { sha256Hex } from './hash';
import { OpupCmd, OpupPacket } from './opup';
import { OtaClient, OtaCommandClient, validateRp2040Image } from './ota';

function makeValidRp2040Image(size = 2500): Uint8Array {
  const img = new Uint8Array(size);
  const view = new DataView(img.buffer);
  view.setUint32(0x100, 0x20041000, true); // SP in SRAM
  view.setUint32(0x104, 0x100001f5, true); // Reset in XIP with Thumb bit
  for (let i = 0x108; i < size; i++) img[i] = (i * 13) & 0xff;
  return img;
}

describe('OTA helpers', () => {
  it('validates RP2040 vector table', () => {
    const okImg = makeValidRp2040Image(512);
    expect(validateRp2040Image(okImg).ok).toBe(true);
    expect(validateRp2040Image(new Uint8Array(100)).ok).toBe(false);

    const badSp = makeValidRp2040Image(512);
    new DataView(badSp.buffer).setUint32(0x100, 0x00001000, true);
    expect(validateRp2040Image(badSp).ok).toBe(false);

    const badReset = makeValidRp2040Image(512);
    new DataView(badReset.buffer).setUint32(0x104, 0x100001f4, true); // no Thumb bit
    expect(validateRp2040Image(badReset).ok).toBe(false);
  });

  it('runs BEGIN -> CHUNK -> FINISH -> APPLY sequence and verifies SHA-256', async () => {
    const img = makeValidRp2040Image(2500);
    const digestHex = await sha256Hex(img);
    const digestBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      digestBytes[i] = parseInt(digestHex.slice(i * 2, i * 2 + 2), 16);
    }

    const cmds: OpupCmd[] = [];
    const client: OtaCommandClient = {
      async sendCommand(cmd: OpupCmd): Promise<OpupPacket> {
        cmds.push(cmd);
        if (cmd === OpupCmd.OTA_FINISH) {
          return { seq: 1, cmd, flags: 0x01, payload: digestBytes };
        }
        return { seq: 1, cmd, flags: 0x01, payload: new Uint8Array(0) };
      },
    };

    const ota = new OtaClient(client);
    const got = await ota.uploadAndApply(img, '2.1.1', digestHex);
    expect(got).toBe(digestHex);
    expect(cmds).toEqual([
      OpupCmd.OTA_BEGIN,
      OpupCmd.OTA_CHUNK,
      OpupCmd.OTA_CHUNK,
      OpupCmd.OTA_FINISH,
      OpupCmd.OTA_APPLY,
    ]);
  });

  it('rejects mismatched SHA-256 before touching the device', async () => {
    const img = makeValidRp2040Image(512);
    const cmds: OpupCmd[] = [];
    const client: OtaCommandClient = {
      async sendCommand(cmd: OpupCmd): Promise<OpupPacket> {
        cmds.push(cmd);
        return { seq: 1, cmd, flags: 0x01, payload: new Uint8Array(0) };
      },
    };
    const ota = new OtaClient(client);
    await expect(ota.uploadAndApply(img, '2.1.1', '0'.repeat(64))).rejects.toThrow(/SHA-256 mismatch/);
    expect(cmds).toEqual([]);
  });
});
