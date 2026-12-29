import type { LineSettings } from '@tsunagi/mate';

/**
 * DS2 uses even parity. With 8N1 every byte that has an even number of set bits is a framing error,
 * and that includes the first byte of every answer. DTR and RTS stay low, as they were in the reads
 * on record.
 */
export const DS2_LINE: LineSettings = {
    baudRate: 9600,
    dataBits: 8,
    parity: 'even',
    stopBits: 1,
    dtr: false,
    rts: false,
};
