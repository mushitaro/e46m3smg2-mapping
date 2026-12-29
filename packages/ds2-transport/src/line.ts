/** What Mate has to be told about the K-line and the cable. Mate has no defaults for either. */
import type { CableKind, LineSettings, WireSettings } from '@tsunagi/mate';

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

/**
 * How long the FTDI chip in the cable may hold bytes that have arrived. 16 ms is what the chip starts
 * with, and Web Serial offers no way to change it. Over WebUSB the app sets the chip itself: the
 * link waits this long after every answer to see that nothing follows, 205 times in 24 KiB.
 */
export const CABLE_HOLDS_MS: Readonly<Record<CableKind, number>> = { 'web-serial': 16, 'webusb-ftdi': 2 };
/** For the browser to hand them on. An allowance, not a measurement. */
const BROWSER_HOLDS_MS = 4;

export const ds2Wire = (kind: CableKind): WireSettings => ({
    line: DS2_LINE,
    // One wire for both directions: whatever is sent comes back first.
    returnsOwnBytes: true,
    deliveryMs: CABLE_HOLDS_MS[kind] + BROWSER_HOLDS_MS,
});
