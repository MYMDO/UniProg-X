#pragma once

/*
 * YD-CH32V307VCT6-V1.0 hardware mapping.
 * USB1: PA11/PA12 (FS / ISP bootloader)
 * USB2: PB6/PB7   (USB 2.0 HS 480 Mbps)
 * Y2:   8 MHz HSE crystal
 */

#define BRIDGE_LED1_PORT   GPIOA
#define BRIDGE_LED1_PIN    GPIO_Pin_15 /* Red LED */
#define BRIDGE_LED1_RCC    RCC_APB2Periph_GPIOA

#define BRIDGE_LED2_PORT   GPIOB
#define BRIDGE_LED2_PIN    GPIO_Pin_4  /* Green LED */
#define BRIDGE_LED2_RCC    RCC_APB2Periph_GPIOB

#define BRIDGE_USR_PORT    GPIOB
#define BRIDGE_USR_PIN     GPIO_Pin_3
#define BRIDGE_USR_RCC     RCC_APB2Periph_GPIOB

/* 8-bit parallel bridge bus on GPIOE (header P2) */
#define BRIDGE_BUS_PORT    GPIOE
#define BRIDGE_BUS_RCC     RCC_APB2Periph_GPIOE
#define BRIDGE_BUS_DATA    (GPIO_Pin_8 | GPIO_Pin_9 | GPIO_Pin_10 | GPIO_Pin_11 | \
                            GPIO_Pin_12 | GPIO_Pin_13 | GPIO_Pin_14 | GPIO_Pin_15)
#define BRIDGE_BUS_CLK     GPIO_Pin_7
#define BRIDGE_BUS_DIR     GPIO_Pin_6
#define BRIDGE_BUS_RDY     GPIO_Pin_5
