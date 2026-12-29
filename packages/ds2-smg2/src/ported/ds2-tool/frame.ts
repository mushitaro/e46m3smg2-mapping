/**
 * BMW DS2 framing primitives. Pure — nothing here touches a port.
 *
 * Frame layout: [Address][Length][ControlOrStatus][Payload...][XOR checksum]
 * Length counts the WHOLE frame (Address + Length + Control + Payload +
 * Checksum), minimum 4 bytes.
 *
 * Ported from karter16's Mss54Ds2Tool (Ds2Frame.cs, Ds2Checksum.cs), by way of the
 * MSS54HP CSL Convert Tuner's ds2.ts. Terms: README.md in this folder. Split out of that
 * file here because the tuner's version mixes universal DS2 with MSS54HP
 * product decisions (flash layout, tune masks) that a diagnostic app has no
 * business importing.
 */

/** Smallest legal frame: address + length + control + checksum. */
export const DS2_MIN_FRAME_LENGTH = 4;
/** The length byte is one byte, so a frame cannot exceed this. */
export const DS2_MAX_FRAME_LENGTH = 255;

export const Ds2Control = {
    /** Identification. Every DS2 module's own IDENT job that has a short frame sends `xx 04 00 xx`. */
    IDENT: 0x00,
    READ_ERROR_MEMORY: 0x04,
    CLEAR_ERROR_MEMORY: 0x05,
    READ_MEMORY: 0x06,
    WRITE_MEMORY: 0x07,
    READ_IO_STATUS: 0x0b,
    SET_IO_STATUS: 0x0c,
    QUERY_ENCODING_CHECKSUM: 0x0a,
    READ_SYSTEM_ADDRESSES: 0x0d,
    REBOOT: 0x12,
    /**
     * Clear adaptations. Payload is [mask1] when mask2 is 0, else [mask1, mask2].
     *
     * OVERLOADED on the MSS54: payload `00 01` is not a clear at all — it starts
     * VANOS diagnostic idle mode. Any ECU-specific layer building a 0x43 payload
     * must reject mask2 bit 0; see the tuner's buildClearAdaptationsPayload.
     */
    CLEAR_ADAPTATIONS: 0x43,
    READ_SHADOW_ERROR_MEMORY: 0x14,
    REQUEST_LOGIN_SEED: 0x90,
    SEND_LOGIN_KEY: 0x90,
    REQUEST_BAUD_SWITCH: 0x91,
    KEEP_ALIVE: 0x9e,
    END_DIAGNOSTIC_MODE: 0x9f,
} as const;

export const Ds2Status = {
    ACKNOWLEDGE: 0xa0,
    BUSY: 0xa1,
    REJECTED: 0xa2,
    PARAMETER_ERROR: 0xb0,
    FUNCTION_ERROR: 0xb1,
    NOT_ACKNOWLEDGE: 0xff,
} as const;

/**
 * A negative status is a fact about the device, not a transport failure, and it
 * must never be retried — the ECU received the request, considered it, and said
 * no. Log the numeric code verbatim: "rejected (status 0xB0)" is a fact,
 * "rejected" is not.
 */
export function describeStatus(status: number): string {
    switch (status) {
        case Ds2Status.ACKNOWLEDGE:
            return 'acknowledged';
        case Ds2Status.BUSY:
            return 'busy';
        case Ds2Status.REJECTED:
            return 'rejected';
        case Ds2Status.PARAMETER_ERROR:
            return 'parameter error (the ECU does not implement this value)';
        case Ds2Status.FUNCTION_ERROR:
            return 'function error';
        case Ds2Status.NOT_ACKNOWLEDGE:
            return 'not acknowledged';
        default:
            return `unknown status 0x${status.toString(16).padStart(2, '0')}`;
    }
}

export function ds2Checksum(bytes: Uint8Array): number {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) sum ^= bytes[i];
    return sum & 0xff;
}

export function buildDs2Frame(
    address: number,
    controlByte: number,
    payload: Uint8Array = new Uint8Array(0),
): Uint8Array {
    const length = DS2_MIN_FRAME_LENGTH + payload.length;
    if (length > DS2_MAX_FRAME_LENGTH) {
        throw new RangeError(`DS2 frame too long: ${length} bytes`);
    }
    const frame = new Uint8Array(length);
    frame[0] = address;
    frame[1] = length;
    frame[2] = controlByte;
    frame.set(payload, 3);
    frame[length - 1] = ds2Checksum(frame.subarray(0, length - 1));
    return frame;
}
