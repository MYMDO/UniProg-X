/*
 * MIT License
 *
 * Minimal USB 2.0 High-Speed (480 Mbps) CDC-ACM driver for CH32V307VCT6
 * using the built-in USBHS PHY (PB6/PB7) and WCH noneos-sdk headers.
 */

#include "usbhs_cdc.h"
#include "ch32v30x.h"
#include "ch32v30x_usb.h"
#include <string.h>

#define EP0_BUF_SIZE        64u
#define EP1_BUF_SIZE        16u
#define EP2_BUF_SIZE        USBHS_MAX_PACKET_HS

#define USB_REQ_TYPE_MASK   0x60u
#define USB_REQ_TYPE_STD    0x00u
#define USB_REQ_TYPE_CLASS  0x20u

#define USB_REQ_GET_STATUS      0x00u
#define USB_REQ_CLEAR_FEATURE   0x01u
#define USB_REQ_SET_FEATURE     0x03u
#define USB_REQ_SET_ADDRESS     0x05u
#define USB_REQ_GET_DESCRIPTOR  0x06u
#define USB_REQ_GET_CONFIG      0x08u
#define USB_REQ_SET_CONFIG      0x09u
#define USB_REQ_GET_INTERFACE   0x0Au
#define USB_REQ_SET_INTERFACE   0x0Bu

#define USB_DESC_DEVICE         0x01u
#define USB_DESC_CONFIGURATION  0x02u
#define USB_DESC_STRING         0x03u
#define USB_DESC_DEV_QUAL       0x06u
#define USB_DESC_OTHER_SPEED    0x07u

#define CDC_REQ_SET_LINE_CODING        0x20u
#define CDC_REQ_GET_LINE_CODING        0x21u
#define CDC_REQ_SET_CONTROL_LINE_STATE 0x22u

#define SETUP_REQ_TYPE   (s_ep0_buf[0])
#define SETUP_REQ        (s_ep0_buf[1])
#define SETUP_VALUE      ((uint16_t)s_ep0_buf[2] | ((uint16_t)s_ep0_buf[3] << 8))
#define SETUP_INDEX      ((uint16_t)s_ep0_buf[4] | ((uint16_t)s_ep0_buf[5] << 8))
#define SETUP_LENGTH     ((uint16_t)s_ep0_buf[6] | ((uint16_t)s_ep0_buf[7] << 8))

/* 4-byte aligned DMA buffers required by USBHS controller */
static __attribute__((aligned(4))) uint8_t s_ep0_buf[EP0_BUF_SIZE];
static __attribute__((aligned(4))) uint8_t s_ep1_buf[EP1_BUF_SIZE];
static __attribute__((aligned(4))) uint8_t s_ep2_rx_buf[EP2_BUF_SIZE];
static __attribute__((aligned(4))) uint8_t s_ep2_tx_buf[EP2_BUF_SIZE];

static volatile bool s_configured = false;
static volatile bool s_is_hs = false;
static volatile bool s_ep2_tx_busy = false;
static volatile uint16_t s_ep2_rx_len = 0;
static volatile uint16_t s_ep2_rx_pos = 0;

static uint8_t s_dev_addr = 0;
static uint8_t s_dev_cfg = 0;
static uint8_t s_setup_req = 0;
static uint8_t s_setup_type = 0;
static uint16_t s_setup_len = 0;
static const uint8_t *s_ep0_ptr = NULL;

static uint8_t s_line_coding[7] = {
    0x00, 0xC2, 0x01, 0x00, /* 115200 baud LE */
    0x00,                   /* 1 stop bit */
    0x00,                   /* no parity */
    0x08                    /* 8 data bits */
};

static const uint8_t k_dev_desc[18] = {
    18, 0x01,               /* bLength, bDescriptorType (Device) */
    0x00, 0x02,             /* bcdUSB 2.00 */
    0x02, 0x00, 0x00,       /* CDC class, subclass, protocol */
    64,                     /* bMaxPacketSize0 */
    0x86, 0x1A,             /* idVendor  (0x1A86 - WCH) */
    0x07, 0xFE,             /* idProduct (0xFE07 - UniProg-X Bridge) */
    0x00, 0x01,             /* bcdDevice 1.00 */
    1, 2, 3,                /* iManufacturer, iProduct, iSerialNumber */
    1                       /* bNumConfigurations */
};

static const uint8_t k_dev_qual_desc[10] = {
    10, 0x06,               /* bLength, Device Qualifier */
    0x00, 0x02,             /* bcdUSB 2.00 */
    0x02, 0x00, 0x00,       /* CDC */
    64,                     /* bMaxPacketSize0 */
    1, 0
};

static const uint8_t k_cfg_desc_hs[67] = {
    /* Configuration Descriptor */
    9, 0x02, 67, 0x00, 2, 1, 0, 0x80, 150,
    /* Interface 0: CDC Control */
    9, 0x04, 0, 0, 1, 0x02, 0x02, 0x01, 0,
    /* CDC Header */
    5, 0x24, 0x00, 0x10, 0x01,
    /* CDC Call Management */
    5, 0x24, 0x01, 0x00, 0x01,
    /* CDC ACM */
    4, 0x24, 0x02, 0x02,
    /* CDC Union */
    5, 0x24, 0x06, 0x00, 0x01,
    /* EP1 IN: Interrupt Notification */
    7, 0x05, 0x81, 0x03, 16, 0x00, 16,
    /* Interface 1: CDC Data */
    9, 0x04, 1, 0, 2, 0x0A, 0x00, 0x00, 0,
    /* EP2 OUT: Bulk 512 B (HS) */
    7, 0x05, 0x02, 0x02, 0x00, 0x02, 0x00,
    /* EP2 IN: Bulk 512 B (HS) */
    7, 0x05, 0x82, 0x02, 0x00, 0x02, 0x00
};

static const uint8_t k_cfg_desc_fs[67] = {
    9, 0x02, 67, 0x00, 2, 1, 0, 0x80, 150,
    9, 0x04, 0, 0, 1, 0x02, 0x02, 0x01, 0,
    5, 0x24, 0x00, 0x10, 0x01,
    5, 0x24, 0x01, 0x00, 0x01,
    4, 0x24, 0x02, 0x02,
    5, 0x24, 0x06, 0x00, 0x01,
    7, 0x05, 0x81, 0x03, 16, 0x00, 16,
    9, 0x04, 1, 0, 2, 0x0A, 0x00, 0x00, 0,
    /* EP2 OUT: Bulk 64 B (FS) */
    7, 0x05, 0x02, 0x02, 64, 0x00, 0x00,
    /* EP2 IN: Bulk 64 B (FS) */
    7, 0x05, 0x82, 0x02, 64, 0x00, 0x00
};

static const uint8_t k_str_lang[4] = {4, 0x03, 0x09, 0x04};
static const uint8_t k_str_mfr[20] = {
    20, 0x03,
    'U', 0, 'n', 0, 'i', 0, 'P', 0, 'r', 0, 'o', 0, 'g', 0, '-', 0, 'X', 0
};
static const uint8_t k_str_prod[38] = {
    38, 0x03,
    'C', 0, 'H', 0, '3', 0, '2', 0, 'V', 0, '3', 0, '0', 0, '7', 0,
    ' ', 0, 'H', 0, 'S', 0, ' ', 0, 'B', 0, 'r', 0, 'i', 0, 'd', 0, 'g', 0, 'e', 0
};
static const uint8_t k_str_ser[18] = {
    18, 0x03,
    'U', 0, 'P', 0, 'X', 0, '-', 0, '0', 0, '0', 0, '0', 0, '1', 0
};

static void usbhs_set_ep_defaults(void) {
    USBHSD->ENDP_CONFIG = USBHS_UEP1_T_EN | USBHS_UEP2_T_EN | USBHS_UEP2_R_EN;

    USBHSD->UEP0_MAX_LEN = EP0_BUF_SIZE;
    USBHSD->UEP1_MAX_LEN = EP1_BUF_SIZE;
    USBHSD->UEP2_MAX_LEN = EP2_BUF_SIZE;

    USBHSD->UEP0_DMA = (uint32_t)(uintptr_t)s_ep0_buf;
    USBHSD->UEP1_TX_DMA = (uint32_t)(uintptr_t)s_ep1_buf;
    USBHSD->UEP2_RX_DMA = (uint32_t)(uintptr_t)s_ep2_rx_buf;
    USBHSD->UEP2_TX_DMA = (uint32_t)(uintptr_t)s_ep2_tx_buf;

    USBHSD->UEP0_TX_LEN = 0;
    USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_RES_NAK;
    USBHSD->UEP0_RX_CTRL = USBHS_UEP_R_RES_ACK;

    USBHSD->UEP1_TX_LEN = 0;
    USBHSD->UEP1_TX_CTRL = USBHS_UEP_T_RES_NAK;

    USBHSD->UEP2_TX_LEN = 0;
    USBHSD->UEP2_TX_CTRL = USBHS_UEP_T_RES_NAK;
    USBHSD->UEP2_RX_CTRL = USBHS_UEP_R_RES_ACK;
}

static void usbhs_rcc_init(void) {
    RCC_USBCLK48MConfig(RCC_USBCLK48MCLKSource_USBPHY);
    RCC_USBHSPLLCLKConfig(RCC_HSBHSPLLCLKSource_HSE);
    RCC_USBHSConfig(RCC_USBPLL_Div2);
    RCC_USBHSPLLCKREFCLKConfig(RCC_USBHSPLLCKREFCLK_4M);
    RCC_USBHSPHYPLLALIVEcmd(ENABLE);
    RCC_AHBPeriphClockCmd(RCC_AHBPeriph_USBHS, ENABLE);
}

void usbhs_cdc_init(void) {
    s_configured = false;
    s_is_hs = false;
    s_ep2_tx_busy = false;
    s_ep2_rx_len = 0;
    s_ep2_rx_pos = 0;
    s_dev_addr = 0;
    s_dev_cfg = 0;

    usbhs_rcc_init();

    USBHSD->CONTROL = USBHS_UC_CLR_ALL | USBHS_UC_RESET_SIE;
    for (volatile int i = 0; i < 2000; i++) {
        __asm volatile("nop");
    }
    USBHSD->CONTROL &= ~USBHS_UC_RESET_SIE;
    USBHSD->HOST_CTRL = USBHS_UH_PHY_SUSPENDM;
    USBHSD->CONTROL = USBHS_UC_DMA_EN | USBHS_UC_INT_BUSY | USBHS_UC_SPEED_HIGH;
    USBHSD->INT_EN = USBHS_UIE_SETUP_ACT | USBHS_UIE_TRANSFER |
                     USBHS_UIE_DETECT | USBHS_UIE_SUSPEND | USBHS_UIE_BUS_RST;
    usbhs_set_ep_defaults();
    USBHSD->CONTROL |= USBHS_UC_DEV_PU_EN;

    NVIC_EnableIRQ(USBHS_IRQn);
}

bool usbhs_cdc_configured(void) {
    return s_configured;
}

bool usbhs_cdc_is_hs(void) {
    return s_is_hs;
}

uint16_t usbhs_cdc_max_packet_size(void) {
    return s_is_hs ? USBHS_MAX_PACKET_HS : USBHS_MAX_PACKET_FS;
}

bool usbhs_cdc_tx_ready(void) {
    return s_configured && !s_ep2_tx_busy;
}

bool usbhs_cdc_send(const uint8_t *buf, uint16_t len) {
    if (!s_configured || s_ep2_tx_busy) {
        return false;
    }
    uint16_t mps = usbhs_cdc_max_packet_size();
    if (len > mps) {
        len = mps;
    }
    if (len > 0 && buf != NULL) {
        memcpy(s_ep2_tx_buf, buf, len);
    }
    s_ep2_tx_busy = true;
    USBHSD->UEP2_TX_LEN = len;
    USBHSD->UEP2_TX_CTRL = (USBHSD->UEP2_TX_CTRL & ~USBHS_UEP_T_RES_MASK) | USBHS_UEP_T_RES_ACK;
    return true;
}

bool usbhs_cdc_send_zlp(void) {
    return usbhs_cdc_send(NULL, 0);
}

uint16_t usbhs_cdc_available(void) {
    if (s_ep2_rx_pos >= s_ep2_rx_len) {
        return 0;
    }
    return (uint16_t)(s_ep2_rx_len - s_ep2_rx_pos);
}

uint16_t usbhs_cdc_read(uint8_t *dst, uint16_t max_len) {
    uint16_t avail = usbhs_cdc_available();
    if (avail == 0 || max_len == 0) {
        return 0;
    }
    uint16_t n = avail < max_len ? avail : max_len;
    memcpy(dst, &s_ep2_rx_buf[s_ep2_rx_pos], n);
    s_ep2_rx_pos = (uint16_t)(s_ep2_rx_pos + n);
    if (s_ep2_rx_pos >= s_ep2_rx_len) {
        s_ep2_rx_len = 0;
        s_ep2_rx_pos = 0;
        USBHSD->UEP2_RX_CTRL = (USBHSD->UEP2_RX_CTRL & ~USBHS_UEP_R_RES_MASK) | USBHS_UEP_R_RES_ACK;
    }
    return n;
}

static uint16_t ep0_send_next(void) {
    uint16_t len = s_setup_len > EP0_BUF_SIZE ? EP0_BUF_SIZE : s_setup_len;
    if (len > 0 && s_ep0_ptr != NULL) {
        memcpy(s_ep0_buf, s_ep0_ptr, len);
        s_ep0_ptr += len;
        s_setup_len = (uint16_t)(s_setup_len - len);
    }
    return len;
}

void USBHS_IRQHandler(void) __attribute__((interrupt("WCH-Interrupt-fast")));
void USBHS_IRQHandler(void) {
    uint8_t intflag = USBHSD->INT_FG;
    uint8_t intst = USBHSD->INT_ST;

    if (intflag & USBHS_UIF_TRANSFER) {
        uint8_t tok = intst & USBHS_UIS_TOKEN_MASK;
        uint8_t ep = intst & USBHS_UIS_ENDP_MASK;

        if (tok == USBHS_UIS_TOKEN_IN) {
            if (ep == 0) {
                if ((s_setup_type & USB_REQ_TYPE_MASK) == USB_REQ_TYPE_STD) {
                    switch (s_setup_req) {
                    case USB_REQ_GET_DESCRIPTOR: {
                        uint16_t len = ep0_send_next();
                        USBHSD->UEP0_TX_LEN = len;
                        USBHSD->UEP0_TX_CTRL ^= USBHS_UEP_T_TOG_DATA1;
                        break;
                    }
                    case USB_REQ_SET_ADDRESS:
                        USBHSD->DEV_AD = s_dev_addr;
                        USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_RES_NAK;
                        break;
                    default:
                        USBHSD->UEP0_TX_LEN = 0;
                        USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_RES_NAK;
                        break;
                    }
                } else {
                    USBHSD->UEP0_TX_LEN = 0;
                    USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_RES_NAK;
                }
            } else if (ep == 2) {
                USBHSD->UEP2_TX_CTRL ^= USBHS_UEP_T_TOG_DATA1;
                USBHSD->UEP2_TX_CTRL = (USBHSD->UEP2_TX_CTRL & ~USBHS_UEP_T_RES_MASK) | USBHS_UEP_T_RES_NAK;
                s_ep2_tx_busy = false;
            }
        } else if (tok == USBHS_UIS_TOKEN_OUT) {
            if (ep == 0) {
                if ((s_setup_type & USB_REQ_TYPE_MASK) == USB_REQ_TYPE_CLASS &&
                    s_setup_req == CDC_REQ_SET_LINE_CODING) {
                    uint16_t rxlen = USBHSD->RX_LEN;
                    if (rxlen > sizeof(s_line_coding)) {
                        rxlen = sizeof(s_line_coding);
                    }
                    memcpy(s_line_coding, s_ep0_buf, rxlen);
                }
                USBHSD->UEP0_TX_LEN = 0;
                USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_TOG_DATA1 | USBHS_UEP_T_RES_ACK;
            } else if (ep == 2) {
                if (intst & USBHS_UIS_TOG_OK) {
                    USBHSD->UEP2_RX_CTRL ^= USBHS_UEP_R_TOG_DATA1;
                    uint16_t rxlen = USBHSD->RX_LEN;
                    if (rxlen > 0) {
                        s_ep2_rx_pos = 0;
                        s_ep2_rx_len = rxlen;
                        USBHSD->UEP2_RX_CTRL = (USBHSD->UEP2_RX_CTRL & ~USBHS_UEP_R_RES_MASK) | USBHS_UEP_R_RES_NAK;
                    }
                }
            }
        }
        USBHSD->INT_FG = USBHS_UIF_TRANSFER;
    } else if (intflag & USBHS_UIF_SETUP_ACT) {
        USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_TOG_DATA1 | USBHS_UEP_T_RES_NAK;
        USBHSD->UEP0_RX_CTRL = USBHS_UEP_R_TOG_DATA1 | USBHS_UEP_R_RES_NAK;

        s_setup_type = SETUP_REQ_TYPE;
        s_setup_req = SETUP_REQ;
        s_setup_len = SETUP_LENGTH;
        s_ep0_ptr = NULL;
        uint16_t len = 0;
        bool stall = false;

        if ((s_setup_type & USB_REQ_TYPE_MASK) == USB_REQ_TYPE_STD) {
            switch (s_setup_req) {
            case USB_REQ_GET_DESCRIPTOR: {
                uint8_t dtype = (uint8_t)(SETUP_VALUE >> 8);
                uint8_t didx = (uint8_t)(SETUP_VALUE & 0xFFu);
                s_is_hs = ((USBHSD->SPEED_TYPE & USBHS_USB_SPEED_TYPE) == USBHS_USB_SPEED_HIGH);

                switch (dtype) {
                case USB_DESC_DEVICE:
                    s_ep0_ptr = k_dev_desc;
                    len = sizeof(k_dev_desc);
                    break;
                case USB_DESC_CONFIGURATION:
                    if (s_is_hs) {
                        s_ep0_ptr = k_cfg_desc_hs;
                        len = sizeof(k_cfg_desc_hs);
                    } else {
                        s_ep0_ptr = k_cfg_desc_fs;
                        len = sizeof(k_cfg_desc_fs);
                    }
                    break;
                case USB_DESC_DEV_QUAL:
                    s_ep0_ptr = k_dev_qual_desc;
                    len = sizeof(k_dev_qual_desc);
                    break;
                case USB_DESC_OTHER_SPEED:
                    s_ep0_ptr = s_is_hs ? k_cfg_desc_fs : k_cfg_desc_hs;
                    len = sizeof(k_cfg_desc_fs);
                    break;
                case USB_DESC_STRING:
                    if (didx == 0) {
                        s_ep0_ptr = k_str_lang;
                        len = sizeof(k_str_lang);
                    } else if (didx == 1) {
                        s_ep0_ptr = k_str_mfr;
                        len = sizeof(k_str_mfr);
                    } else if (didx == 2) {
                        s_ep0_ptr = k_str_prod;
                        len = sizeof(k_str_prod);
                    } else if (didx == 3) {
                        s_ep0_ptr = k_str_ser;
                        len = sizeof(k_str_ser);
                    } else {
                        stall = true;
                    }
                    break;
                default:
                    stall = true;
                    break;
                }
                if (!stall) {
                    if (s_setup_len > len) {
                        s_setup_len = len;
                    }
                    len = ep0_send_next();
                }
                break;
            }
            case USB_REQ_SET_ADDRESS:
                s_dev_addr = (uint8_t)(SETUP_VALUE & 0x7Fu);
                break;
            case USB_REQ_GET_CONFIG:
                s_ep0_buf[0] = s_dev_cfg;
                len = 1;
                break;
            case USB_REQ_SET_CONFIG:
                s_dev_cfg = (uint8_t)(SETUP_VALUE & 0xFFu);
                s_configured = (s_dev_cfg != 0);
                s_is_hs = ((USBHSD->SPEED_TYPE & USBHS_USB_SPEED_TYPE) == USBHS_USB_SPEED_HIGH);
                s_ep2_tx_busy = false;
                s_ep2_rx_len = 0;
                s_ep2_rx_pos = 0;
                USBHSD->UEP2_TX_CTRL = USBHS_UEP_T_RES_NAK;
                USBHSD->UEP2_RX_CTRL = USBHS_UEP_R_RES_ACK;
                break;
            case USB_REQ_GET_INTERFACE:
                s_ep0_buf[0] = 0;
                len = 1;
                break;
            case USB_REQ_SET_INTERFACE:
            case USB_REQ_CLEAR_FEATURE:
            case USB_REQ_SET_FEATURE:
                break;
            case USB_REQ_GET_STATUS:
                s_ep0_buf[0] = 0;
                s_ep0_buf[1] = 0;
                len = 2;
                break;
            default:
                stall = true;
                break;
            }
        } else if ((s_setup_type & USB_REQ_TYPE_MASK) == USB_REQ_TYPE_CLASS) {
            switch (s_setup_req) {
            case CDC_REQ_GET_LINE_CODING:
                memcpy(s_ep0_buf, s_line_coding, sizeof(s_line_coding));
                len = sizeof(s_line_coding);
                break;
            case CDC_REQ_SET_LINE_CODING:
                /* Receive 7 bytes in OUT stage */
                USBHSD->UEP0_RX_CTRL = USBHS_UEP_R_TOG_DATA1 | USBHS_UEP_R_RES_ACK;
                USBHSD->INT_FG = USBHS_UIF_SETUP_ACT;
                return;
            case CDC_REQ_SET_CONTROL_LINE_STATE:
                break;
            default:
                stall = true;
                break;
            }
        } else {
            stall = true;
        }

        if (stall) {
            USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_TOG_DATA1 | USBHS_UEP_T_RES_STALL;
            USBHSD->UEP0_RX_CTRL = USBHS_UEP_R_TOG_DATA1 | USBHS_UEP_R_RES_STALL;
        } else {
            USBHSD->UEP0_TX_LEN = len;
            USBHSD->UEP0_TX_CTRL = USBHS_UEP_T_TOG_DATA1 | USBHS_UEP_T_RES_ACK;
            USBHSD->UEP0_RX_CTRL = USBHS_UEP_R_TOG_DATA1 | USBHS_UEP_R_RES_ACK;
        }
        USBHSD->INT_FG = USBHS_UIF_SETUP_ACT;
    } else if (intflag & USBHS_UIF_BUS_RST) {
        s_configured = false;
        s_is_hs = false;
        s_ep2_tx_busy = false;
        s_ep2_rx_len = 0;
        s_ep2_rx_pos = 0;
        s_dev_addr = 0;
        s_dev_cfg = 0;
        USBHSD->DEV_AD = 0;
        usbhs_set_ep_defaults();
        USBHSD->INT_FG = USBHS_UIF_BUS_RST;
    } else if (intflag & USBHS_UIF_SUSPEND) {
        USBHSD->INT_FG = USBHS_UIF_SUSPEND;
    } else {
        USBHSD->INT_FG = intflag;
    }
}
