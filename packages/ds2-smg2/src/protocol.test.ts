/** Telegrams and what counts as an answer, without a line. */
import { describe, expect, it } from 'vitest';

import { buildDs2Frame, ds2Checksum, Ds2Control } from './ported/ds2-tool/frame';
import { buildReadMemoryPayload } from './ported/ds2-tool/memory';
import { ds2Framing, smg2Peer } from './protocol';

const bytes = (hex: string) => Uint8Array.from(hex.split(' '), (b) => parseInt(b, 16));
const read = (address: number, count: number) => Uint8Array.of(0x06, ...buildReadMemoryPayload(0, address, count));
const answer = (count: number) => ({ address: 0x32, body: Uint8Array.of(0xa0, ...new Uint8Array(count)) });
const peer = smg2Peer({ answerMs: 1, restMs: 0 });

describe('telegrams', () => {
    it('builds the request that was captured from the reference car', () => {
        expect(buildDs2Frame(0x12, Ds2Control.READ_IO_STATUS, Uint8Array.of(6))).toEqual(bytes('12 05 0b 06 1a'));
    });

    it('builds a memory read of the gearbox', () => {
        const telegram = ds2Framing.encode(0x32, read(0x32000, 120));
        expect(telegram).toEqual(bytes('32 09 06 00 03 20 00 78 66'));
        expect(ds2Checksum(telegram)).toBe(0);
    });

    it('refuses what the length byte cannot say', () => {
        expect(() => buildDs2Frame(0x32, 0x06, new Uint8Array(252))).toThrow(/too long/);
        expect(buildDs2Frame(0x32, 0x06, new Uint8Array(251))).toHaveLength(255);
    });
});

describe('what has arrived', () => {
    const whole = bytes('32 06 a0 11 22 a7');

    it('is asked for piece by piece and then handed over', () => {
        expect(ds2Framing.examine(whole.subarray(0, 0))).toEqual({ kind: 'more', total: 2 });
        expect(ds2Framing.examine(whole.subarray(0, 2), 0x32)).toEqual({ kind: 'more', total: 6 });
        expect(ds2Framing.examine(whole, 0x32)).toEqual({ kind: 'frame', total: 6, frame: { address: 0x32, body: bytes('a0 11 22') } });
    });

    it.each([
        ['another address, before its length is trusted', '12 ff'],
        ['a length no telegram has', '32 03'],
        ['a wrong checksum', '32 06 a0 11 22 a6'],
    ])('is broken: %s', (_name, hex) => {
        expect(ds2Framing.examine(bytes(hex), 0x32).kind).toBe('broken');
    });
});

describe('what an answer means', () => {
    it('goes by the length, the only thing an answer says about its question', () => {
        expect(peer.judge(read(0x32000, 64), answer(64))).toBe('answer');
        expect(peer.judge(read(0x32000, 64), answer(60))).toBe('unrelated');
        expect(peer.judge(Uint8Array.of(Ds2Control.KEEP_ALIVE), answer(0))).toBe('answer');
        expect(peer.judge(Uint8Array.of(Ds2Control.KEEP_ALIVE), answer(64))).toBe('unrelated');
        expect(peer.judge(Uint8Array.of(0x53), answer(0))).toBe('unrelated');
    });

    it('asks a busy ECU again and takes a refusal as its word', () => {
        const says = (status: number) => peer.judge(read(0x32000, 64), { address: 0x32, body: Uint8Array.of(status) });
        expect(says(0xa1)).toBe('ask-again');
        for (const status of [0xa2, 0xb0, 0xb1, 0xff]) expect(says(status)).toBe('declined');
    });
});

describe('the marker', () => {
    it('is a short read of an address that is being read, in a length no open request has', () => {
        expect(peer.marker!([read(0x32000, 3), Uint8Array.of(0x9e), read(0x32078, 120)])).toEqual(read(0x32078, 4));
    });

    it('is told by the judge from every open request, and they from it', () => {
        const open = [read(0x32000, 3), read(0x32000, 4), read(0x32078, 120), Uint8Array.of(0x9e)];
        const marker = peer.marker!(open)!;
        expect(peer.judge(marker, answer(marker[5]))).toBe('answer');
        for (const request of open) expect(peer.judge(request, answer(marker[5]))).toBe('unrelated');
    });

    it('is absent when nothing that is open reads memory', () => {
        expect(peer.marker!([Uint8Array.of(0x9e), Uint8Array.of(0x53)])).toBeNull();
    });
});
