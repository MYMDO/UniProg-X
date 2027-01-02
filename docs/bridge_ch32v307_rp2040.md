# UniProg-X USB 2.0 HS Bridge: `YD-CH32V307VCT6` ↔ `YD-RP2040`

Архітектура для зняття апаратного обмеження USB 1.1 Full-Speed (12 Мбіт/с) на RP2040 зі збереженням усієї поточної розпіновки `firmware/src/Board.h`:

```text
PC (Web Serial / CLI)
   │  USB 2.0 High-Speed (480 Мбіт/с, Bulk 512 B)
   ▼
YD-CH32V307VCT6  [USB2: PB6/PB7]
   │  8-бітна паралельна шина (GPIOE PE8..PE15 + CLK/DIR/RDY)
   ▼
YD-RP2040        [GP0..GP10 -> PIO1]
   │  PIO0/SPI0/I2C/SWD/AVR (Board.h GP16..GP22 без змін)
   ▼
Target Flash / EEPROM / MCU (3.3V)
```

## Перевірені дані плати `YD-CH32V307VCT6-V1.0`

- **Кварц `Y2`:** `8 МГц` (`SYSCLK = 144 МГц`, `USBHSPLL = 480 МГц`).
- **`USB2` (`PB6/PB7`, Type-C):** апаратний **USB 2.0 HS** (480 Мбіт/с) — основний канал даних до ПК.
- **`USB1` (`PA11/PA12`, Type-C):** USB FS + заводський **USB ISP Bootloader** (вхід: затиснути `BOOT0` + натиснути `RST`).
- **SWD (`P4`):** 4-pin (`3V3`, `PA13/SWDIO`, `PA14/SWCLK`, `GND`) для `WCH-LinkE`.
- **Індикація:** `LED1` (червоний) = `PA15`, `LED2` (зелений) = `PB4`, кнопка `USR` = `PB3`.
- **Зайняті на платі (не використовувати для шини):**
  - `PB10`, `PB11` — EEPROM `FT24C32A`
  - `PA2`, `PA5`, `PA6`, `PA7` — SPI Flash `W25Qxxx`
  - `PC0`, `PC1`, `PC6..PC9` — Ethernet
  - `PC10..PC12`, `PD2`, `PD7` — MicroSD

## 8-бітна паралельна шина `YD-CH32V307` (`P2`) ↔ `YD-RP2040`

`PE8..PE15` виведені підряд на хедері **`P2` (`P2-33..P2-40`)** без конфліктів із бортовою периферією та утворюють рівно старший байт порту `GPIOE`:

| Сигнал | `YD-CH32V307` (`P2`) | `YD-RP2040` | Призначення |
|---|---|---|---|
| `D0` | `PE8` (`P2-33`) | `GP0` | Дані, біт 0 |
| `D1` | `PE9` (`P2-34`) | `GP1` | Дані, біт 1 |
| `D2` | `PE10` (`P2-35`) | `GP2` | Дані, біт 2 |
| `D3` | `PE11` (`P2-36`) | `GP3` | Дані, біт 3 |
| `D4` | `PE12` (`P2-37`) | `GP4` | Дані, біт 4 |
| `D5` | `PE13` (`P2-38`) | `GP5` | Дані, біт 5 |
| `D6` | `PE14` (`P2-39`) | `GP6` | Дані, біт 6 |
| `D7` | `PE15` (`P2-40`) | `GP7` | Дані, біт 7 |
| `CLK` | `PE7` (`P2-32`) | `GP8` | Строб тактування |
| `DIR` | `PE6` (`P2-11`) | `GP9` | Напрямок / межа кадру |
| `RDY` | `PE5` (`P2-10`) | `GP10` | Flow-control від RP2040 |
| `GND` | `P2-43, 45, 47` | `GND` | Спільна земля (2–3 короткі дроти) |

> **Примітка:** `RP2040 GP4/GP5` у поточному `Board.h` використовуються для I2C. При активації режиму мосту в Етапі 2 буде узгоджено остаточний мапінг або перенесення I2C; сама шина цільової SPI/QSPI флешки (`GP16..GP22`) лишається 100% незмінною.

## Прошивка `YD-CH32V307VCT6`

Фермвейр збирається в окремому проєкті `firmware-bridge-ch32v307/`:

```bash
pio run -d firmware-bridge-ch32v307
```

Результат: `firmware-bridge-ch32v307/.pio/build/ch32v307_evt/firmware.bin`.

- **Варіант A — через `USB1` (вбудований bootloader, `wchisp`):**
  1. Підключи Type-C кабель до **`USB1`**.
  2. Затисни `BOOT0`, натисни та відпусти `RST`, відпусти `BOOT0`.
  3. Запиши прошивку: `wchisp flash firmware-bridge-ch32v307/.pio/build/ch32v307_evt/firmware.bin`.
- **Варіант B — через `WCH-LinkE` (`P4` SWD):**
  Підключи `3V3`, `GND`, `SWDIO (PA13)`, `SWCLK (PA14)` і виконай `pio run -d firmware-bridge-ch32v307 -t upload` (або `wlink flash`).

## Етап 1: бенчмарк USB 2.0 HS (`USB2`)

Після прошивки перепідключи Type-C кабель у **`USB2`**.
- `LED1` (Red) ON, `LED2` (Green) OFF — очікує енемерації USB.
- `LED1` (Red) OFF, `LED2` (Green) ON — пристрій готовий (CDC-ACM).

Запуск бенчмарку (16 MiB за замовчуванням):

```bash
.venv/bin/python cli/bench_usbhs.py /dev/ttyACM0
```

Команди протоколу бенчмарку:
- `'P'` → повертає `UNIPROG-BRIDGE-CH32V307 USBHS:HS\n` (або `:FS\n`).
- `'E'` + `uint16_le len` + `data[len]` (max 4096) → echo-відповідь для перевірки цілісності.
- `'B'` + `uint32_le total_bytes` → потоковий стрім детермінованого патерну `(offset + i) & 0xFF`.
