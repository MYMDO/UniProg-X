/*
 * MIT License
 *
 * UniProg-X Phase 2 Transparent USB 2.0 HS <-> 8-bit Parallel OPUP Bridge
 * for YD-CH32V307VCT6 (USB2 PB6/PB7 <-> GPIOE PE5..PE15 <-> YD-RP2040).
 */

#include "bridge_board.h"
#include "ch32v30x.h"
#include "parallel_master.h"
#include "usbhs_cdc.h"
#include <stdint.h>

/* Holds a full OPUP frame (4096 B payload + 6 B header + 4 B CRC + margin) */
static uint8_t s_frame_buf[4128];
static uint8_t s_rx_buf[USBHS_MAX_PACKET_HS];

static void leds_init(void) {
    GPIO_InitTypeDef gpio = {0};
    RCC_APB2PeriphClockCmd(BRIDGE_LED1_RCC | BRIDGE_LED2_RCC, ENABLE);

    gpio.GPIO_Mode = GPIO_Mode_Out_PP;
    gpio.GPIO_Speed = GPIO_Speed_50MHz;

    gpio.GPIO_Pin = BRIDGE_LED1_PIN;
    GPIO_Init(BRIDGE_LED1_PORT, &gpio);

    gpio.GPIO_Pin = BRIDGE_LED2_PIN;
    GPIO_Init(BRIDGE_LED2_PORT, &gpio);

    GPIO_SetBits(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN);
    GPIO_ResetBits(BRIDGE_LED2_PORT, BRIDGE_LED2_PIN);
}

static void led_set(GPIO_TypeDef *port, uint16_t pin, bool on) {
    if (on) {
        GPIO_SetBits(port, pin);
    } else {
        GPIO_ResetBits(port, pin);
    }
}

static void usbhs_send_all(const uint8_t *data, uint16_t len) {
    uint16_t mps = usbhs_cdc_max_packet_size();
    uint16_t off = 0;

    while (off < len && usbhs_cdc_configured()) {
        uint16_t chunk = (uint16_t)(len - off);
        if (chunk > mps) {
            chunk = mps;
        }
        while (!usbhs_cdc_tx_ready() && usbhs_cdc_configured()) {
        }
        usbhs_cdc_send(&data[off], chunk);
        off = (uint16_t)(off + chunk);
    }

    if (len > 0 && (len % mps) == 0 && len < 4096u && usbhs_cdc_configured()) {
        while (!usbhs_cdc_tx_ready() && usbhs_cdc_configured()) {
        }
        usbhs_cdc_send_zlp();
    }
}

int main(void) {
    NVIC_PriorityGroupConfig(NVIC_PriorityGroup_2);
    SystemCoreClockUpdate();

    leds_init();
    parallel_master_init();
    usbhs_cdc_init();

    bool prev_cfg = false;
    bool act_led = false;

    while (1) {
        bool cfg = usbhs_cdc_configured();
        if (cfg != prev_cfg) {
            prev_cfg = cfg;
            led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, !cfg);
            led_set(BRIDGE_LED2_PORT, BRIDGE_LED2_PIN, cfg);
        }

        if (!cfg) {
            continue;
        }

        /* Host USB2 HS -> RP2040 8-bit parallel bus */
        uint16_t avail = usbhs_cdc_available();
        if (avail > 0) {
            uint16_t n = usbhs_cdc_read(s_rx_buf, sizeof(s_rx_buf));
            if (n > 0) {
                act_led = !act_led;
                led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, act_led);
                parallel_master_send(s_rx_buf, n);
            }
        }

        /* RP2040 8-bit parallel bus -> Host USB2 HS */
        if (parallel_master_rdy()) {
            uint16_t frame_len =
                parallel_master_recv_frame(s_frame_buf, sizeof(s_frame_buf));
            if (frame_len > 0) {
                act_led = !act_led;
                led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, act_led);
                usbhs_send_all(s_frame_buf, frame_len);
            }
        }
    }
}
