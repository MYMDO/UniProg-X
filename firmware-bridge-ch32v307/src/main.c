/*
 * MIT License
 *
 * UniProg-X Phase 1 USB 2.0 HS CDC-ACM Benchmark Firmware for YD-CH32V307VCT6.
 *
 * Protocol over USB2 (PB6/PB7, USB 2.0 HS 480 Mbps):
 *   'P'                         -> "UNIPROG-BRIDGE-CH32V307 USBHS:HS\n" (or :FS)
 *   'E' + uint16_le len + data  -> echo exact data back (max 4096 B)
 *   'B' + uint32_le total       -> stream deterministic pattern (offset + i) & 0xFF
 */

#include "bridge_board.h"
#include "ch32v30x.h"
#include "usbhs_cdc.h"
#include <stdint.h>
#include <string.h>

static uint8_t s_echo_buf[4096];
static uint8_t s_burst_buf[USBHS_MAX_PACKET_HS];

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

static void read_exact(uint8_t *dst, uint16_t len) {
    uint16_t got = 0;
    while (got < len && usbhs_cdc_configured()) {
        got = (uint16_t)(got + usbhs_cdc_read(&dst[got], (uint16_t)(len - got)));
    }
}

static void send_blocking(const uint8_t *data, uint32_t len, bool send_zlp_on_mult) {
    uint16_t mps = usbhs_cdc_max_packet_size();
    uint32_t off = 0;
    while (off < len && usbhs_cdc_configured()) {
        uint16_t chunk = (len - off) > mps ? mps : (uint16_t)(len - off);
        while (!usbhs_cdc_tx_ready() && usbhs_cdc_configured()) {
            /* wait for DMA complete */
        }
        usbhs_cdc_send(&data[off], chunk);
        off += chunk;
    }
    if (send_zlp_on_mult && len > 0 && (len % mps) == 0 && usbhs_cdc_configured()) {
        while (!usbhs_cdc_tx_ready() && usbhs_cdc_configured()) {
        }
        usbhs_cdc_send_zlp();
    }
}

static void handle_ping(void) {
    const char *hs_msg = "UNIPROG-BRIDGE-CH32V307 USBHS:HS\n";
    const char *fs_msg = "UNIPROG-BRIDGE-CH32V307 USBHS:FS\n";
    const char *msg = usbhs_cdc_is_hs() ? hs_msg : fs_msg;
    send_blocking((const uint8_t *)msg, (uint32_t)strlen(msg), true);
}

static void handle_echo(void) {
    uint8_t hdr[2];
    read_exact(hdr, 2);
    uint16_t len = (uint16_t)hdr[0] | ((uint16_t)hdr[1] << 8);
    if (len > sizeof(s_echo_buf)) {
        len = sizeof(s_echo_buf);
    }
    read_exact(s_echo_buf, len);
    send_blocking(s_echo_buf, len, true);
}

static void handle_burst(void) {
    uint8_t hdr[4];
    read_exact(hdr, 4);
    uint32_t total = (uint32_t)hdr[0] | ((uint32_t)hdr[1] << 8) |
                     ((uint32_t)hdr[2] << 16) | ((uint32_t)hdr[3] << 24);
    uint16_t mps = usbhs_cdc_max_packet_size();
    uint32_t off = 0;
    bool led_state = false;

    while (off < total && usbhs_cdc_configured()) {
        uint16_t chunk = (total - off) > mps ? mps : (uint16_t)(total - off);
        for (uint16_t i = 0; i < chunk; i++) {
            s_burst_buf[i] = (uint8_t)((off + i) & 0xFFu);
        }
        while (!usbhs_cdc_tx_ready() && usbhs_cdc_configured()) {
        }
        usbhs_cdc_send(s_burst_buf, chunk);
        off += chunk;

        if ((off & 0x3FFFFu) == 0) {
            led_state = !led_state;
            led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, led_state);
        }
    }
    led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, false);
}

int main(void) {
    NVIC_PriorityGroupConfig(NVIC_PriorityGroup_2);
    SystemCoreClockUpdate();

    leds_init();
    usbhs_cdc_init();

    bool prev_cfg = false;
    while (1) {
        bool cfg = usbhs_cdc_configured();
        if (cfg != prev_cfg) {
            prev_cfg = cfg;
            led_set(BRIDGE_LED1_PORT, BRIDGE_LED1_PIN, !cfg);
            led_set(BRIDGE_LED2_PORT, BRIDGE_LED2_PIN, cfg);
        }

        if (cfg && usbhs_cdc_available() > 0) {
            uint8_t cmd = 0;
            if (usbhs_cdc_read(&cmd, 1) == 1) {
                switch (cmd) {
                case 'P':
                    handle_ping();
                    break;
                case 'E':
                    handle_echo();
                    break;
                case 'B':
                    handle_burst();
                    break;
                default:
                    break;
                }
            }
        }
    }
}
