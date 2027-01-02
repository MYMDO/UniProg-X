import { describe, expect, it } from 'vitest';
import { calculateCRC32, OPUPClient, OpupCmd } from './opup';
import { OPUPTransport } from './opup/transport';

class MockTransport implements OPUPTransport {
  private cb: ((data: Uint8Array) => void) | null = null;
  public lastWrite: Uint8Array | null = null;
  public connected = true;

  async connect() {
    this.connected = true;
  }
  async disconnect() {
    this.connected = false;
  }
  async write(data: Uint8Array) {
    this.lastWrite = data;
  }
  onData(callback: (data: Uint8Array) => void) {
    this.cb = callback;
  }
  onError(_callback: (err: Error) => void) {}
  isConnected() {
    return this.connected;
  }
  emit(data: Uint8Array) {
    this.cb?.(data);
  }
}

function buildRespFrame(seq: number, cmd: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(6 + payload.length + 4);
  frame[0] = 0xa5;
  frame[1] = seq;
  frame[2] = cmd;
  frame[3] = 0x01;
  frame[4] = payload.length & 0xff;
  frame[5] = (payload.length >>> 8) & 0xff;
  frame.set(payload, 6);
  const crc = calculateCRC32(frame.subarray(0, 6 + payload.length));
  frame[6 + payload.length] = crc & 0xff;
  frame[6 + payload.length + 1] = (crc >>> 8) & 0xff;
  frame[6 + payload.length + 2] = (crc >>> 16) & 0xff;
  frame[6 + payload.length + 3] = (crc >>> 24) & 0xff;
  return frame;
}

describe('OPUPClient fast rx buffer', () => {
  it('matches IEEE 802.3 CRC32 test vector', () => {
    expect(calculateCRC32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('reassembles a fragmented 4096-byte response after leading garbage', async () => {
    const transport = new MockTransport();
    const client = new OPUPClient(transport);
    await client.connect();

    const promise = client.sendCommand(OpupCmd.QSPI_READ, new Uint8Array([0x03, 3, 0, 0, 0, 0, 0, 0x10]));
    const seq = transport.lastWrite![1];

    const payload = new Uint8Array(4096);
    for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;
    const frame = buildRespFrame(seq, OpupCmd.QSPI_READ, payload);

    // Emit garbage + split 4KB frame into uneven chunks
    transport.emit(new Uint8Array([0x00, 0xff, 0x12]));
    transport.emit(frame.subarray(0, 100));
    transport.emit(frame.subarray(100, 2000));
    transport.emit(frame.subarray(2000));

    const resp = await promise;
    expect(resp.seq).toBe(seq);
    expect(resp.payload.length).toBe(4096);
    expect(resp.payload[0]).toBe(0);
    expect(resp.payload[255]).toBe(255);
    expect(resp.payload[4095]).toBe(255);
  });

  it('receives multi-frame QSPI_STREAM_READ totaling 10000 bytes', async () => {
    const transport = new MockTransport();
    const client = new OPUPClient(transport);
    await client.connect();

    const chunks: number[] = [];
    const total = new Uint8Array(10000);
    const promise = client.sendStreamCommand(
      OpupCmd.QSPI_STREAM_READ,
      new Uint8Array([0x03, 3, 0, 0, 0, 0, 0x10, 0x27, 0, 0]),
      10000,
      (chunk, receivedTotal) => {
        chunks.push(chunk.length);
        total.set(chunk, receivedTotal - chunk.length);
      }
    );
    const seq = transport.lastWrite![1];

    const sizes = [4096, 4096, 1808];
    let offset = 0;
    for (const sz of sizes) {
      const p = new Uint8Array(sz);
      for (let i = 0; i < sz; i++) p[i] = (offset + i) & 0xff;
      offset += sz;
      transport.emit(buildRespFrame(seq, OpupCmd.QSPI_STREAM_READ, p));
    }

    await promise;
    expect(chunks).toEqual([4096, 4096, 1808]);
    expect(total[0]).toBe(0);
    expect(total[4096]).toBe(0);
    expect(total[9999]).toBe(9999 & 0xff);
  });

  it('receives a 32 KiB stream delivered as a single >16 KiB burst with split frame', async () => {
    const transport = new MockTransport();
    const client = new OPUPClient(transport);
    await client.connect();

    const totalLen = 32768;
    const expected = new Uint8Array(totalLen);
    for (let i = 0; i < totalLen; i++) expected[i] = (i * 7 + 3) & 0xff;

    const got = new Uint8Array(totalLen);
    const frameSizes: number[] = [];
    const promise = client.sendStreamCommand(
      OpupCmd.QSPI_STREAM_READ,
      new Uint8Array([0x03, 3, 0, 0, 0, 0, 0, 0x80, 0, 0]),
      totalLen,
      (chunk, receivedTotal) => {
        frameSizes.push(chunk.length);
        got.set(chunk, receivedTotal - chunk.length);
      }
    );
    const seq = transport.lastWrite![1];

    const frames: Uint8Array[] = [];
    let wireLen = 0;
    for (let off = 0; off < totalLen; off += 4096) {
      const f = buildRespFrame(seq, OpupCmd.QSPI_STREAM_READ, expected.subarray(off, off + 4096));
      frames.push(f);
      wireLen += f.length;
    }
    const wire = new Uint8Array(wireLen);
    let pos = 0;
    for (const f of frames) {
      wire.set(f, pos);
      pos += f.length;
    }

    // Split right in the middle of frame 5 so first emit is >16 KiB and ends mid-frame
    const splitPoint = 4 * 4106 + 512;
    transport.emit(wire.subarray(0, splitPoint));
    transport.emit(wire.subarray(splitPoint));

    await promise;
    expect(frameSizes).toEqual([4096, 4096, 4096, 4096, 4096, 4096, 4096, 4096]);
    expect(got).toEqual(expected);
  });
});
