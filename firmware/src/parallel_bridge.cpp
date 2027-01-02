#include "parallel_bridge.h"
#include <Arduino.h>
#include <string.h>

#ifdef ARDUINO_ARCH_RP2040
#include <hardware/dma.h>
#include <hardware/gpio.h>
#include <hardware/pio.h>
#include <hardware/pio_instructions.h>

static constexpr uint32_t RX_RING_BITS = 13u; // 8192 bytes
static constexpr uint32_t RX_RING_SIZE = (1u << RX_RING_BITS);
static constexpr uint32_t RX_RING_MASK = RX_RING_SIZE - 1u;
static constexpr size_t TX_MAX_FRAME = 4128u;

static __attribute__((aligned(8192))) uint8_t s_rxRing[RX_RING_SIZE];
static uint8_t s_txBuf[TX_MAX_FRAME];

static int s_smRx = -1;
static int s_smTx = -1;
static int s_dmaRx = -1;
static int s_dmaTx = -1;
static uint s_offRx = 0;
static uint s_offTx = 0;
static uint32_t s_rxTail = 0;

static void set_data_pins_input() {
  pio_sm_set_consecutive_pindirs(pio1, (uint)s_smTx, ParallelBridge::PIN_D0, 8,
                                 false);
  for (uint i = 0; i < 8; i++) {
    uint pin = ParallelBridge::PIN_D0 + i;
    gpio_init(pin);
    gpio_set_dir(pin, GPIO_IN);
    gpio_pull_down(pin);
  }
}

static void set_data_pins_pio_output() {
  for (uint i = 0; i < 8; i++) {
    pio_gpio_init(pio1, ParallelBridge::PIN_D0 + i);
  }
  pio_sm_set_consecutive_pindirs(pio1, (uint)s_smTx, ParallelBridge::PIN_D0, 8,
                                 true);
}

void ParallelBridge::begin() {
  gpio_init(PIN_CLK);
  gpio_set_dir(PIN_CLK, GPIO_IN);
  gpio_pull_down(PIN_CLK);

  gpio_init(PIN_DIR);
  gpio_set_dir(PIN_DIR, GPIO_IN);
  gpio_pull_down(PIN_DIR);

  gpio_init(PIN_RDY);
  gpio_set_dir(PIN_RDY, GPIO_OUT);
  gpio_put(PIN_RDY, 0);

  s_smRx = pio_claim_unused_sm(pio1, true);
  s_smTx = pio_claim_unused_sm(pio1, true);
  s_dmaRx = dma_claim_unused_channel(true);
  s_dmaTx = dma_claim_unused_channel(true);

  // RX program (3 instructions): sample GP6..GP13 on rising edge of GP14 (CLK)
  const uint16_t rxInsns[3] = {
      (uint16_t)pio_encode_wait_gpio(true, PIN_CLK),
      (uint16_t)pio_encode_in(pio_pins, 8),
      (uint16_t)pio_encode_wait_gpio(false, PIN_CLK),
  };
  const pio_program_t rxProg = {
      .instructions = rxInsns,
      .length = 3,
      .origin = -1,
  };
  s_offRx = pio_add_program(pio1, &rxProg);

  // TX program (3 instructions): drive GP6..GP13, wait CLK rising then falling
  const uint16_t txInsns[3] = {
      (uint16_t)pio_encode_out(pio_pins, 8),
      (uint16_t)pio_encode_wait_gpio(true, PIN_CLK),
      (uint16_t)pio_encode_wait_gpio(false, PIN_CLK),
  };
  const pio_program_t txProg = {
      .instructions = txInsns,
      .length = 3,
      .origin = -1,
  };
  s_offTx = pio_add_program(pio1, &txProg);

  pio_sm_config rxCfg = pio_get_default_sm_config();
  sm_config_set_wrap(&rxCfg, s_offRx + 0, s_offRx + 2);
  sm_config_set_in_pins(&rxCfg, PIN_D0);
  sm_config_set_in_shift(&rxCfg, false, true, 8); // shift left, autopush 8
  sm_config_set_fifo_join(&rxCfg, PIO_FIFO_JOIN_RX);
  sm_config_set_clkdiv(&rxCfg, 1.0f);
  pio_sm_init(pio1, (uint)s_smRx, s_offRx, &rxCfg);

  pio_sm_config txCfg = pio_get_default_sm_config();
  sm_config_set_wrap(&txCfg, s_offTx + 0, s_offTx + 2);
  sm_config_set_out_pins(&txCfg, PIN_D0, 8);
  sm_config_set_out_shift(&txCfg, true, true, 8); // shift right, autopull 8
  sm_config_set_fifo_join(&txCfg, PIO_FIFO_JOIN_TX);
  sm_config_set_clkdiv(&txCfg, 1.0f);
  pio_sm_init(pio1, (uint)s_smTx, s_offTx, &txCfg);

  set_data_pins_input();

  // Continuous hardware ring-buffer DMA for RX
  s_rxTail = 0;
  dma_channel_config dRx = dma_channel_get_default_config((uint)s_dmaRx);
  channel_config_set_transfer_data_size(&dRx, DMA_SIZE_8);
  channel_config_set_read_increment(&dRx, false);
  channel_config_set_write_increment(&dRx, true);
  channel_config_set_ring(&dRx, true, RX_RING_BITS);
  channel_config_set_dreq(&dRx, pio_get_dreq(pio1, (uint)s_smRx, false));
  dma_channel_configure((uint)s_dmaRx, &dRx, s_rxRing, &pio1->rxf[s_smRx],
                        0xFFFFFFFFu, true);

  pio_sm_clear_fifos(pio1, (uint)s_smRx);
  pio_sm_set_enabled(pio1, (uint)s_smRx, true);
}

int ParallelBridge::available() {
  uint32_t head =
      (dma_hw->ch[s_dmaRx].write_addr - (uintptr_t)s_rxRing) & RX_RING_MASK;
  return (int)((head - s_rxTail) & RX_RING_MASK);
}

int ParallelBridge::read() {
  if (available() <= 0) {
    return -1;
  }
  uint8_t b = s_rxRing[s_rxTail];
  s_rxTail = (s_rxTail + 1u) & RX_RING_MASK;
  return b;
}

size_t ParallelBridge::write(const uint8_t *buf, size_t len) {
  if (buf == nullptr || len == 0 || len + 2u > TX_MAX_FRAME) {
    return 0;
  }

  // Stop RX SM while driving the shared 8-bit bus
  pio_sm_set_enabled(pio1, (uint)s_smRx, false);

  s_txBuf[0] = (uint8_t)(len & 0xFFu);
  s_txBuf[1] = (uint8_t)((len >> 8) & 0xFFu);
  memcpy(&s_txBuf[2], buf, len);
  const size_t total = len + 2u;

  // Signal CH32V307 that a TX frame is ready and wait for DIR = 1
  gpio_put(PIN_RDY, 1);
  uint32_t startMs = millis();
  while (!gpio_get(PIN_DIR)) {
    if ((uint32_t)(millis() - startMs) >= 500u) {
      gpio_put(PIN_RDY, 0);
      pio_sm_clear_fifos(pio1, (uint)s_smRx);
      pio_sm_restart(pio1, (uint)s_smRx);
      pio_sm_exec(pio1, (uint)s_smRx, pio_encode_jmp(s_offRx));
      pio_sm_set_enabled(pio1, (uint)s_smRx, true);
      return 0;
    }
    tight_loop_contents();
  }

  // Arm PIO1 TX + DMA, then drop RDY -> 0 so CH32V307 starts clocking
  pio_sm_clear_fifos(pio1, (uint)s_smTx);
  pio_sm_restart(pio1, (uint)s_smTx);
  pio_sm_exec(pio1, (uint)s_smTx, pio_encode_jmp(s_offTx));
  set_data_pins_pio_output();

  dma_channel_config dTx = dma_channel_get_default_config((uint)s_dmaTx);
  channel_config_set_transfer_data_size(&dTx, DMA_SIZE_8);
  channel_config_set_read_increment(&dTx, true);
  channel_config_set_write_increment(&dTx, false);
  channel_config_set_dreq(&dTx, pio_get_dreq(pio1, (uint)s_smTx, true));
  dma_channel_configure((uint)s_dmaTx, &dTx, &pio1->txf[s_smTx], s_txBuf, total,
                        true);

  pio_sm_set_enabled(pio1, (uint)s_smTx, true);
  gpio_put(PIN_RDY, 0);

  startMs = millis();
  while (dma_channel_is_busy((uint)s_dmaTx) ||
         !pio_sm_is_tx_fifo_empty(pio1, (uint)s_smTx)) {
    if ((uint32_t)(millis() - startMs) >= 500u) {
      dma_channel_abort((uint)s_dmaTx);
      break;
    }
    tight_loop_contents();
  }

  // Wait for CH32V307 to release DIR -> 0 before returning bus to inputs
  startMs = millis();
  while (gpio_get(PIN_DIR)) {
    if ((uint32_t)(millis() - startMs) >= 500u) {
      break;
    }
    tight_loop_contents();
  }

  pio_sm_set_enabled(pio1, (uint)s_smTx, false);
  set_data_pins_input();

  pio_sm_clear_fifos(pio1, (uint)s_smRx);
  pio_sm_restart(pio1, (uint)s_smRx);
  pio_sm_exec(pio1, (uint)s_smRx, pio_encode_jmp(s_offRx));
  pio_sm_set_enabled(pio1, (uint)s_smRx, true);

  return len;
}
#else
void ParallelBridge::begin() {}
int ParallelBridge::available() { return 0; }
int ParallelBridge::read() { return -1; }
size_t ParallelBridge::write(const uint8_t *, size_t) { return 0; }
#endif
