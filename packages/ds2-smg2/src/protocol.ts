/**
 * The SMG II as Mate's link sees it: where a message begins and ends, what an answer means, and
 * which read can be told from the others.
 *
 * How a telegram is built and checked is ported (`ported/ds2-tool`). This file fits it to the seam of
 * `@tsunagi/mate`, which knows bytes and time and nothing about DS2.
 */

import type { FrameStep, Framing, Judgement, Peer, Timing } from '@tsunagi/mate';

import { SMG2_ADDRESS } from './layout';
import { buildDs2Frame, ds2Checksum, Ds2Control, Ds2Status, DS2_MIN_FRAME_LENGTH } from './ported/ds2-tool/frame';

const hex = (byte: number) => `0x${byte.toString(16).padStart(2, '0')}`;

/** A body is the control byte and its payload, or the status byte and the data. */
export const ds2Framing: Framing = {
    encode: (address, body) => buildDs2Frame(address, body[0], body.subarray(1)),
    examine(bytes, from): FrameStep {
        if (bytes.length < 2) return { kind: 'more', total: 2 };
        // The address comes before the length is trusted. Out of step, a wrong length would swallow
        // the next answer or cost a whole wait.
        if (from !== undefined && bytes[0] !== from) return { kind: 'broken', reason: `address ${hex(bytes[0])}` };
        const total = bytes[1];
        if (total < DS2_MIN_FRAME_LENGTH) return { kind: 'broken', reason: `length ${total}` };
        if (bytes.length < total) return { kind: 'more', total };
        if (ds2Checksum(bytes.subarray(0, total - 1)) !== bytes[total - 1]) return { kind: 'broken', reason: 'checksum' };
        return { kind: 'frame', total, frame: { address: bytes[0], body: bytes.slice(2, total - 1) } };
    },
};

const isMemoryRead = (request: Uint8Array) => request[0] === Ds2Control.READ_MEMORY;
const countOf = (memoryRead: Uint8Array) => memoryRead[5];

/** An answer does not say what it answers. Only its length can: that is all this can go by. */
function fits(request: Uint8Array, data: number): boolean {
    if (isMemoryRead(request)) return data === countOf(request);
    if (request[0] === Ds2Control.KEEP_ALIVE) return data === 0;
    return data > 0;
}

function judge(request: Uint8Array, reply: { readonly address: number; readonly body: Uint8Array }): Judgement {
    if (reply.address !== SMG2_ADDRESS) return 'unrelated';
    if (reply.body[0] === Ds2Status.BUSY) return 'ask-again';
    // Any other status is a fact about the ECU: it got the request and said no. Never asked again.
    if (reply.body[0] !== Ds2Status.ACKNOWLEDGE) return 'declined';
    return fits(request, reply.body.length - 1) ? 'answer' : 'unrelated';
}

/** Lengths a marker may have. More than the requests that one failed read can leave open. */
const MARKER_COUNTS = [3, 4, 5, 6, 7, 8, 9, 10];

/**
 * A few bytes from an address that is being read anyway, in a length that no open request has. Once
 * an answer of that length is here, everything that was asked before it has been answered.
 */
function marker(open: readonly Uint8Array[]): Uint8Array | null {
    const last = open.filter(isMemoryRead).at(-1);
    const count = MARKER_COUNTS.find((n) => open.every((request) => !isMemoryRead(request) || countOf(request) !== n));
    if (!last || count === undefined) return null;
    const read = last.slice();
    read[5] = count;
    return read;
}

export const smg2Peer = (timing: Timing): Peer => ({
    name: 'SMG II', address: SMG2_ADDRESS, framing: ds2Framing, timing, judge, marker,
});
