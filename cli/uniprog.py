#!/usr/bin/env python3
"""
UniProg-X CLI - Command Line Interface for OPUP Protocol Testing
Usage: python uniprog.py [options] <command> [arguments]
"""

import argparse
import sys

from flash_ops import FlashOpsMixin
from opup_client import (  # noqa: F401 (re-exported for backwards compatibility)
    OPUP_FLAG_ERROR,
    OPUP_FLAG_RESP,
    OPUP_SOF,
    OPUPTransportClient,
    OpupCmd,
    calculate_crc32,
    init_crc32_table,
)


class OPUPClient(FlashOpsMixin, OPUPTransportClient):
    """Combined OPUP protocol and high-level SPI/QSPI flash client."""


def main():
    parser = argparse.ArgumentParser(
        description='UniProg-X CLI - OPUP Protocol Testing Tool',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Commands:
  ping              Test connection
  status            Get device status
  i2c-scan          Scan I2C bus
  spi-scan          Scan for SPI flash (JEDEC ID)
  spi-raw <hex>     Raw SPI transfer (hex bytes)
  qspi-mode <0-5>   Set QSPI mode
  avr-sig           Read AVR signature

Examples:
  python uniprog.py -p /dev/ttyACM0 ping
  python uniprog.py -p /dev/ttyACM0 spi-scan
  python uniprog.py -p /dev/ttyACM0 spi-raw 9F000000
  python uniprog.py -p /dev/ttyACM0 qspi-mode 3
"""
    )
    
    parser.add_argument('-p', '--port', default='/dev/ttyACM0',
                        help='Serial port (default: /dev/ttyACM0)')
    parser.add_argument('-b', '--baud', type=int, default=115200,
                        help='Baud rate (default: 115200)')
    parser.add_argument('-t', '--timeout', type=float, default=4.0,
                        help='Timeout in seconds (default: 4.0)')
    parser.add_argument('-v', '--verbose', action='store_true',
                        help='Verbose output')
    parser.add_argument('command', nargs='?', default='ping',
                        help='Command to execute')
    parser.add_argument('args', nargs='*', help='Command arguments')
    
    args = parser.parse_args()
    
    client = OPUPClient(args.port, args.baud, args.timeout, verbose=args.verbose)
    
    if not client.connect():
        sys.exit(1)
    
    try:
        cmd = args.command.lower()
        
        if cmd == 'ping':
            client.ping()
        
        elif cmd == 'status':
            client.get_status()
        
        elif cmd == 'i2c-scan':
            client.i2c_scan()
        
        elif cmd == 'spi-scan':
            client.spi_scan()
        
        elif cmd == 'spi-raw':
            if not args.args:
                print("Usage: spi-raw <hex bytes>")
                print("Example: spi-raw 9F000000")
            else:
                hex_data = ''.join(args.args).replace(' ', '')
                data = bytes.fromhex(hex_data)
                client.spi_transfer(data)
        
        elif cmd == 'spi-jedec':
            client.spi_read_jedec()
        
        elif cmd == 'qspi-mode':
            if not args.args:
                print("Usage: qspi-mode <0-5>")
                print("  0 = Standard (1-1-1)")
                print("  1 = Dual Output (1-1-2)")
                print("  2 = Dual I/O (1-2-2)")
                print("  3 = Quad Output (1-1-4)")
                print("  4 = Quad I/O (1-4-4)")
                print("  5 = QPI (4-4-4)")
            else:
                mode = int(args.args[0])
                client.qspi_set_mode(mode)
        
        elif cmd == 'avr-sig':
            client.avr_read_signature()
        
        elif cmd == 'isp-enter':
            client.isp_enter()
        
        elif cmd == 'isp-exit':
            client.isp_exit()
        
        elif cmd == 'help':
            parser.print_help()
        
        elif cmd == 'gpio-test':
            client.gpio_test()
        
        elif cmd == 'qspi-read':
            if len(args.args) < 2:
                print("Usage: qspi-read <addr> <len>")
                print("Example: qspi-read 0x000000 256")
            else:
                addr = int(args.args[0], 0)
                length = int(args.args[1])
                data = client.qspi_read(0x03, addr, 3, 0, length)
                if data:
                    print(f"Data: {data[:32].hex(' ')}{'...' if len(data) > 32 else ''}")
        
        elif cmd == 'qspi-fast-read':
            if len(args.args) < 1:
                print("Usage: qspi-fast-read <addr> [pages]")
                print("Example: qspi-fast-read 0x000000 1")
            else:
                addr = int(args.args[0], 0)
                pages = int(args.args[1]) if len(args.args) > 1 else 1
                data = client.qspi_fast_read(addr, pages)
                if data:
                    print(f"Data: {data[:32].hex(' ')}{'...' if len(data) > 32 else ''}")
        
        elif cmd == 'qspi-cmd':
            if not args.args:
                print("Usage: qspi-cmd <cmd_hex> [data_hex]")
                print("Example: qspi-cmd 9F 000000")
            else:
                cmd_byte = int(args.args[0], 16)
                tx_data = bytes.fromhex(args.args[1]) if len(args.args) > 1 else b''
                data = client.qspi_cmd(cmd_byte, tx_data)
                if data:
                    print(f"RX: {data.hex(' ')}")
        
        elif cmd == 'qspi-test':
            client.qspi_test_all_modes()
        
        elif cmd == 'qspi-quad-enable':
            client.qspi_quad_enable()
        
        elif cmd == 'qspi-status':
            client.qspi_read_status()
        
        elif cmd == 'flash-info':
            client.flash_info()

        elif cmd == 'flash-dump':
            if len(args.args) < 3:
                print("Usage: flash-dump <addr> <len> <file>")
                print("Example: flash-dump 0x000000 1048576 dump1.bin")
            else:
                addr = int(args.args[0], 0)
                length = int(args.args[1], 0)
                out_path = args.args[2]
                client.flash_dump(addr, length, out_path)

        elif cmd == 'flash-read':
            if len(args.args) < 1:
                print("Usage: flash-read <addr> [length]")
                print("Example: flash-read 0x000000 256")
            else:
                addr = int(args.args[0], 0)
                length = int(args.args[1], 0) if len(args.args) > 1 else 256
                client.flash_read(addr, length)
        
        elif cmd == 'flash-write':
            if len(args.args) < 2:
                print("Usage: flash-write <addr> <hex_data>")
                print("Example: flash-write 0x100000 DEADBEEFCAFE")
            else:
                addr = int(args.args[0], 0)
                data = bytes.fromhex(args.args[1])
                client.flash_write(addr, data)
        
        elif cmd == 'flash-erase':
            if len(args.args) < 1:
                print("Usage: flash-erase <addr> [sector|block32|block64|chip]")
                print("Example: flash-erase 0x100000 sector")
            else:
                addr = int(args.args[0], 0)
                erase_type = args.args[1] if len(args.args) > 1 else "sector"
                if erase_type == "sector":
                    client.flash_erase_sector(addr)
                elif erase_type == "block32":
                    client.flash_erase_block(addr, 32)
                elif erase_type == "block64":
                    client.flash_erase_block(addr, 64)
                elif erase_type == "chip":
                    confirm = input("⚠️ CHIP ERASE will delete ALL data! Type 'YES' to confirm: ")
                    if confirm == "YES":
                        client.flash_chip_erase()
                    else:
                        print("Aborted.")
        
        elif cmd == 'flash-test':
            addr = int(args.args[0], 0) if args.args else 0x100000
            client.flash_test_rw(addr)
        
        elif cmd == 'flash-benchmark':
            size_kb = int(args.args[0]) if args.args else 4
            addr = int(args.args[1], 0) if len(args.args) > 1 else 0x100000
            client.flash_benchmark(size_kb, addr)

        elif cmd == 'ota-info':
            client.ota_info()

        elif cmd == 'ota-update':
            if len(args.args) < 1:
                print("Usage: ota-update <firmware.bin> [version]")
            else:
                ver = args.args[1] if len(args.args) > 1 else "cli"
                client.ota_update(args.args[0], version=ver)

        elif cmd == 'ota-confirm':
            client.ota_confirm()

        elif cmd == 'ota-rollback':
            client.ota_rollback()

        elif cmd == 'bootloader':
            client.enter_bootloader()
        
        else:
            print(f"Unknown command: {cmd}")
            print("Use 'help' for available commands")
    
    finally:
        client.disconnect()


if __name__ == '__main__':
    main()
