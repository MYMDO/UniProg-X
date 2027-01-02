#pragma once
#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

void parallel_master_init(void);
void parallel_master_send(const uint8_t *buf, uint16_t len);
bool parallel_master_rdy(void);
uint16_t parallel_master_recv_frame(uint8_t *dst, uint16_t max_len);

#ifdef __cplusplus
}
#endif
