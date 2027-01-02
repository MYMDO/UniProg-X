/*
 * MIT License
 *
 * 8-bit parallel master driver on GPIOE (header P2) for YD-CH32V307VCT6.
 *
 *   D0..D7 : PE8..PE15 (high byte of GPIOE, CFGHR)
 *   CLK    : PE7       (output, idle LOW)
 *   DIR    : PE6       (output, 0 = CH32->RP2040, 1 = RP2040->CH32)
 *   RDY    : PE5       (input pull-down, 1 = RP2040 has TX frame ready)
 */

#include "parallel_master.h"
#include "bridge_board.h"
#include "ch32v30x.h"

static inline void bus_nops_2(void) {
    __asm volatile("nop\nnop");
}

static inline void bus_nops_3(void) {
    __asm volatile("nop\nnop\nnop");
}

static inline void bus_data_output(void) {
    /* PE8..PE15: 50 MHz push-pull output (0x3 per pin) */
    GPIOE->CFGHR = 0x33333333u;
}

static inline void bus_data_input(void) {
    /* PE8..PE15: floating input (0x4 per pin) */
    GPIOE->CFGHR = 0x44444444u;
}

void parallel_master_init(void) {
    GPIO_InitTypeDef gpio = {0};
    RCC_APB2PeriphClockCmd(BRIDGE_BUS_RCC, ENABLE);

    /* CLK (PE7) and DIR (PE6): push-pull outputs, idle LOW */
    gpio.GPIO_Pin = BRIDGE_BUS_CLK | BRIDGE_BUS_DIR;
    gpio.GPIO_Mode = GPIO_Mode_Out_PP;
    gpio.GPIO_Speed = GPIO_Speed_50MHz;
    GPIO_Init(BRIDGE_BUS_PORT, &gpio);
    GPIOE->BCR = BRIDGE_BUS_CLK | BRIDGE_BUS_DIR;

    /* RDY (PE5): input pull-down */
    gpio.GPIO_Pin = BRIDGE_BUS_RDY;
    gpio.GPIO_Mode = GPIO_Mode_IPD;
    GPIO_Init(BRIDGE_BUS_PORT, &gpio);

    /* D0..D7 (PE8..PE15): floating input when idle */
    bus_data_input();
}

void parallel_master_send(const uint8_t *buf, uint16_t len) {
    if (len == 0 || buf == 0) {
        return;
    }

    GPIOE->BCR = BRIDGE_BUS_DIR | BRIDGE_BUS_CLK;
    bus_data_output();

    for (uint16_t i = 0; i < len; i++) {
        uint16_t out = (uint16_t)((GPIOE->OUTDR & 0x00FFu) | ((uint16_t)buf[i] << 8));
        GPIOE->OUTDR = out;
        bus_nops_2();
        GPIOE->BSHR = BRIDGE_BUS_CLK;
        bus_nops_3();
        GPIOE->BCR = BRIDGE_BUS_CLK;
        bus_nops_2();
    }

    bus_data_input();
}

bool parallel_master_rdy(void) {
    return (GPIOE->INDR & BRIDGE_BUS_RDY) != 0;
}

static inline uint8_t clock_read_byte(void) {
    GPIOE->BSHR = BRIDGE_BUS_CLK;
    bus_nops_3();
    uint8_t b = (uint8_t)(GPIOE->INDR >> 8);
    GPIOE->BCR = BRIDGE_BUS_CLK;
    bus_nops_3();
    return b;
}

uint16_t parallel_master_recv_frame(uint8_t *dst, uint16_t max_len) {
    bus_data_input();
    GPIOE->BCR = BRIDGE_BUS_CLK;
    GPIOE->BSHR = BRIDGE_BUS_DIR;

    /* Wait for RP2040 to arm PIO1 TX and drop RDY -> 0 (~100 ms timeout) */
    uint32_t timeout = 2000000u;
    while (parallel_master_rdy()) {
        if (--timeout == 0) {
            GPIOE->BCR = BRIDGE_BUS_DIR;
            return 0;
        }
    }

    uint8_t len_lo = clock_read_byte();
    uint8_t len_hi = clock_read_byte();
    uint16_t len = (uint16_t)len_lo | ((uint16_t)len_hi << 8);

    for (uint16_t i = 0; i < len; i++) {
        uint8_t b = clock_read_byte();
        if (i < max_len) {
            dst[i] = b;
        }
    }

    GPIOE->BCR = BRIDGE_BUS_DIR;
    return len <= max_len ? len : 0;
}
