#!/usr/bin/env python3
"""USB 2.0 HS CDC-ACM benchmark client for the YD-CH32V307VCT6 bridge (Phase 1)."""

import argparse
import struct
import sys
import time

import serial


def read_exact(ser: serial.Serial, count: int) -> bytes:
    buf = bytearray()
    while len(buf) < count:
        chunk = ser.read(count - len(buf))
        if not chunk:
            raise TimeoutError(f"Timed out after {len(buf)}/{count} bytes")
        buf.extend(chunk)
    return bytes(buf)


def verify_pattern(data: memoryview, start_offset: int) -> int:
    for i, b in enumerate(data):
        exp = (start_offset + i) & 0xFF
        if b != exp:
            return start_offset + i
    return -1


def run_ping(ser: serial.Serial) -> str:
    ser.reset_input_buffer()
    ser.write(b"P")
    ser.flush()
    line = ser.readline().decode("ascii", errors="replace").strip()
    if not line:
        raise TimeoutError("No response to ping ('P')")
    return line


def run_echo(ser: serial.Serial, length: int = 1024) -> float:
    payload = bytes((i * 37 + 13) & 0xFF for i in range(length))
    t0 = time.perf_counter()
    ser.write(b"E" + struct.pack("<H", length) + payload)
    ser.flush()
    rx = read_exact(ser, length)
    elapsed = time.perf_counter() - t0
    if rx != payload:
        raise RuntimeError(f"Echo mismatch (got {len(rx)} bytes)")
    return elapsed


def run_burst(ser: serial.Serial, total_bytes: int, verify: bool) -> float:
    ser.write(b"B" + struct.pack("<I", total_bytes))
    ser.flush()

    received = 0
    chunk_size = 64 * 1024
    t0 = time.perf_counter()
    while received < total_bytes:
        want = min(chunk_size, total_bytes - received)
        chunk = ser.read(want)
        if not chunk:
            raise TimeoutError(f"Burst timeout at {received}/{total_bytes} bytes")
        if verify:
            bad = verify_pattern(memoryview(chunk), received)
            if bad >= 0:
                raise RuntimeError(
                    f"Pattern mismatch at offset {bad} (expected {bad & 0xFF})"
                )
        received += len(chunk)
    return time.perf_counter() - t0


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark CH32V307 USBHS CDC bridge")
    parser.add_argument("port", help="Serial port (e.g. /dev/ttyACM0)")
    parser.add_argument(
        "--size",
        type=int,
        default=16 * 1024 * 1024,
        help="Burst download size in bytes (default: 16 MiB)",
    )
    parser.add_argument(
        "--no-verify",
        action="store_true",
        help="Skip pattern verification for raw USB throughput",
    )
    parser.add_argument("--timeout", type=float, default=5.0, help="Serial timeout (s)")
    args = parser.parse_args()

    with serial.Serial(args.port, baudrate=115200, timeout=args.timeout) as ser:
        banner = run_ping(ser)
        print(f"Ping:  {banner}")

        echo_s = run_echo(ser, 1024)
        print(f"Echo:  1024 B MATCH in {echo_s * 1000:.2f} ms")

        elapsed = run_burst(ser, args.size, verify=not args.no_verify)
        mib_s = (args.size / (1024 * 1024)) / elapsed if elapsed > 0 else 0.0
        kib_s = (args.size / 1024) / elapsed if elapsed > 0 else 0.0
        status = "skipped" if args.no_verify else "MATCH"
        print(
            f"Burst: {args.size / (1024 * 1024):.2f} MiB in {elapsed:.3f}s "
            f"({mib_s:.2f} MiB/s, {kib_s:.1f} KiB/s), verify={status}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
