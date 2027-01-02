#pragma once
#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define USBHS_MAX_PACKET_HS 512u
#define USBHS_MAX_PACKET_FS 64u

void usbhs_cdc_init(void);
bool usbhs_cdc_configured(void);
bool usbhs_cdc_is_hs(void);
uint16_t usbhs_cdc_max_packet_size(void);

bool usbhs_cdc_tx_ready(void);
bool usbhs_cdc_send(const uint8_t *buf, uint16_t len);
bool usbhs_cdc_send_zlp(void);

uint16_t usbhs_cdc_available(void);
uint16_t usbhs_cdc_read(uint8_t *dst, uint16_t max_len);

#ifdef __cplusplus
}
#endif
