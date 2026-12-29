/**
 * The payload of a DS2 memory read (control 0x06).
 *
 * Ported from karter16's Mss54Ds2Tool, by way of the MSS54HP CSL Convert Tuner's ds2.ts.
 * Terms: README.md in this folder. Writing is left out: this package only reads.
 */
export function buildReadMemoryPayload(
    segment: number,
    address24: number,
    count: number,
): Uint8Array {
    return new Uint8Array([
        segment,
        (address24 >>> 16) & 0xff,
        (address24 >>> 8) & 0xff,
        address24 & 0xff,
        count,
    ]);
}
