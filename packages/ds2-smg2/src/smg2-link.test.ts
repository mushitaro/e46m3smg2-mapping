/**
 * The SMG II read path, driven against a simulated DEVICE.
 *
 * Not a mock link. `WebSerialCable`, Mate's `Link` and the telegrams are the real ones here; only the
 * serial port is simulated, so echo verification, framing, checksums and retries are genuinely
 * exercised. The clock is simulated too: the link's waits are real waits, and thousands of them
 * would make the suite as slow as a car.
 * The assertions are on the TELEGRAM TRACE as well as the outcome — the trace is what proves the
 * chunk constant that was actually used and the order things happened in.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DS2_LINE } from '@tsunagi/ds2-transport';
import { WebSerialCable } from '@tsunagi/mate';

import {
    ALLOWED_CONTROLS,
    CALIBRATION_WINDOW,
    FALLBACK_READ_CHUNK,
    FORBIDDEN_CONTROLS,
    IDENTITY_ANCHORS,
} from './layout';
import { assertReadOnly, Smg2ReadError, Smg2ReadLink, type Smg2LinkOptions } from './link';
import { probeAddressSpace, readTwiceAndCompare } from './probe';
import { STATUS, SimulatedSmg2, accepted, memoryRequest, type SimulatorOptions } from './simulator';

/** The reference car, from the recorded capture: ZB 7843260, HW 2F, SW 10. */
const ZB_NUMBER = '7843260';
const TRUE_SEGMENT = 0x00;
const TRUE_BASE = 0x000000;

/**
 * An SMG II with addressable memory.
 *
 * The image is the full 512 KiB, filled with a position-derived pattern so a chunking mistake
 * shows up as wrong data rather than as plausible zeros, and with the identity strings planted at
 * the addresses the definition says they live at.
 */
function makeEcuImage(): Uint8Array {
    const image = new Uint8Array(0x80000);
    for (let i = 0; i < image.length; i++) image[i] = (i * 31 + (i >> 8)) & 0xff;

    const put = (address: number, text: string, length: number) => {
        for (let i = 0; i < length; i++) {
            image[address + i] = i < text.length ? text.charCodeAt(i) : 0x20;
        }
    };
    // Laid out the way the real ECU is, measured in dump `5c5a0c857acd`. The ZB number appears
    // ONLY in the zbBlock anchor — ident0 and ident1 do not contain it. A fixture that put the
    // ZB in ident0 was what let the "the probe can never confirm" defect pass every test.
    put(0x2ff70, '0549T0510510'.repeat(3), 36);
    put(0x2ff94, ZB_NUMBER.repeat(6), 42);
    put(0x2ffbe, '--+', 3);
    put(IDENTITY_ANCHORS.ident0.address, '0549T05105100570'.repeat(3), IDENTITY_ANCHORS.ident0.length);
    put(IDENTITY_ANCHORS.ident1.address, '0.0252.00-HW_622.0.0248.00-PR_622.P.B100.50', IDENTITY_ANCHORS.ident1.length);
    return image;
}

type Answer = SimulatorOptions['answer'];

const refuse: Answer = () => Uint8Array.of(STATUS.wrongParameter);

/** Only the true segment decodes; everything else answers "unmapped" as 0xFF, as a decode gap does. */
function ecu(image: Uint8Array): Answer {
    return (request) => {
        const memory = memoryRequest(request);
        if (memory) {
            const { segment, address, count } = memory;
            if (segment !== TRUE_SEGMENT || address + count > image.length) {
                return accepted(new Uint8Array(count).fill(0xff));
            }
            return accepted(image.subarray(address, address + count));
        }
        if (request[0] === 0x53) return accepted(new TextEncoder().encode(`FEP ${ZB_NUMBER}`));
        return accepted();
    };
}

async function connect(answer: Answer, options: Smg2LinkOptions & Pick<SimulatorOptions, 'script' | 'late' | 'still'> = {}) {
    const port = new SimulatedSmg2({ answer, script: options.script, late: options.late, still: options.still });
    const smg2 = new Smg2ReadLink(new WebSerialCable(DS2_LINE, { requestPort: async () => port }), options);
    await smg2.connect();
    return { port, smg2 };
}

/** Lets the simulated clock run until the work is done. */
async function run<T>(work: Promise<T>): Promise<T> {
    let done = false;
    const outcome = work.finally(() => { done = true; });
    outcome.catch(() => { /* the caller gets it below */ });
    while (!done) await vi.advanceTimersByTimeAsync(50);
    return outcome;
}

const controls = (port: SimulatedSmg2) => new Set(port.requests.map((r) => r[0]));
const counts = (port: SimulatedSmg2) => port.requests.map((r) => memoryRequest(r)!.count);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('read-only guarantee', () => {
    it('holds at load time', () => {
        expect(() => assertReadOnly()).not.toThrow();
    });

    it('keeps every mutating control off the allow list', () => {
        for (const control of FORBIDDEN_CONTROLS.keys()) {
            expect(ALLOWED_CONTROLS.has(control)).toBe(false);
        }
        // Write memory, drive an output, clear adaptations.
        for (const control of [0x07, 0x0c, 0x43]) expect(ALLOWED_CONTROLS.has(control)).toBe(false);
    });

    it('talks to the gearbox and to nothing else', async () => {
        const { port, smg2 } = await connect(ecu(makeEcuImage()));
        await run(probeAddressSpace(smg2));
        await run(smg2.readManufacturerData());
        expect(new Set(port.telegrams.map((t) => t[0]))).toEqual(new Set([0x32]));
    });
});

describe('chunked reads', () => {
    it('reads the whole calibration window byte-exactly', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image), { chunkSize: 120 });

        const progress: number[] = [];
        const result = await run(smg2.readCalibrationWindow(
            TRUE_SEGMENT, TRUE_BASE + CALIBRATION_WINDOW.start, p => progress.push(p.bytesDone)));

        expect(result.bytes).toHaveLength(CALIBRATION_WINDOW.length);
        expect(Array.from(result.bytes)).toEqual(
            Array.from(image.subarray(CALIBRATION_WINDOW.start, CALIBRATION_WINDOW.end)));

        // The trace proves the chunk size actually used, which a byte-comparison alone does not:
        // 0x6000 / 120 = 204.8, so 205 telegrams with a 96-byte remainder on the last.
        expect(result.exchanges).toBe(205);
        expect(port.requests).toHaveLength(205);
        expect(progress[progress.length - 1]).toBe(CALIBRATION_WINDOW.length);

        expect(new Set(counts(port).slice(0, -1))).toEqual(new Set([120]));
        expect(counts(port).at(-1)).toBe(0x6000 % 120);

        // Every request is a read. Nothing else reached the device.
        expect(controls(port)).toEqual(new Set([0x06]));
    });

    it('asks the device for a chunk size instead of assuming one', async () => {
        const image = makeEcuImage();
        // A device that refuses anything over 64 bytes — a limit no constant in this repo knows.
        const { port, smg2 } = await connect((request) => {
            const { address, count } = memoryRequest(request)!;
            if (count > 64) return Uint8Array.of(STATUS.wrongParameter);
            return accepted(image.subarray(address, address + count));
        });

        expect(await run(smg2.negotiateChunkSize(TRUE_SEGMENT, 0x32000))).toBe(64);

        // The trace is what proves it negotiated rather than picked: 120 and 96 were tried and
        // refused before 64 was accepted.
        expect(counts(port)).toEqual([120, 96, 64]);
    });

    it('falls back to the floor when nothing is accepted, and says so by using it', async () => {
        const { smg2 } = await connect(refuse);
        expect(await run(smg2.negotiateChunkSize(TRUE_SEGMENT, 0x32000))).toBe(FALLBACK_READ_CHUNK);
    });

    it('negotiates once and reuses the answer', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image));
        const first = await run(smg2.negotiateChunkSize(TRUE_SEGMENT, 0x32000));
        const exchangesAfterFirst = port.requests.length;
        expect(await run(smg2.negotiateChunkSize(TRUE_SEGMENT, 0x32000))).toBe(first);
        expect(port.requests).toHaveLength(exchangesAfterFirst);
    });

    it('walks addresses without gaps or overlaps', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image), { chunkSize: 64 });
        await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 1000));

        let expected = 0x32000;
        for (const request of port.requests) {
            const { address, count } = memoryRequest(request)!;
            expect(address).toBe(expected);
            expected += count;
        }
        expect(expected).toBe(0x32000 + 1000);
    });

    it('recovers from a dropped telegram and says how many retries it took', async () => {
        const image = makeEcuImage();
        // One silent exchange: the request never landed, so re-sending the same bytes is correct
        // and idempotent. This is the failure class that SHOULD be retried.
        const { smg2 } = await connect(ecu(image), { chunkSize: 64, script: ['silence'] });

        const result = await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 256));
        expect(Array.from(result.bytes)).toEqual(Array.from(image.subarray(0x32000, 0x32000 + 256)));
        expect(result.exchanges).toBe(4);
        expect(result.retries).toBe(1);
    });

    it('reports no retries, and sends nothing extra, when every answer comes', async () => {
        const { port, smg2 } = await connect(ecu(makeEcuImage()), { chunkSize: 64 });
        const result = await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 256));
        expect(result.retries).toBe(0);
        expect(port.requests).toHaveLength(4);
        // Nor does it wait between telegrams: the simulated line and ECU take no time at all.
        expect(result.elapsedMs).toBe(0);
    });

    // An answer is given up on after 2 s, and the request is asked again 300 ms later. 2.1 s: the
    // late answer meets that pause. 2.6 s and 4 s: it meets a repeat. 6.8 s: every try has failed.
    it.each([2100, 2600, 4000, 6800])('never takes an answer that is %i ms late for another one', async (lateMs) => {
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64, late: { request: 1, ms: lateMs } });
        const first = await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 512).catch((e: Smg2ReadError) => e));
        const bytes = first instanceof Smg2ReadError ? first.partial : first.bytes;
        expect(first.retries).toBeGreaterThan(0);
        expect(Array.from(bytes)).toEqual(Array.from(image.subarray(0x32000, 0x32000 + bytes.length)));
        // Nor does the next read get what the last one was owed.
        const next = await run(smg2.readRange(TRUE_SEGMENT, 0x36000, 512));
        expect(Array.from(next.bytes)).toEqual(Array.from(image.subarray(0x36000, 0x36000 + 512)));
    });

    it('keeps the bytes that did arrive when a long read dies late', async () => {
        // A full-image read is ~4,370 telegrams and roughly 18 minutes. Discarding all of it
        // because the last telegram failed wastes a session for nothing — and the bytes that
        // landed are still bytes off the ECU. They come back marked, never zero-padded to length.
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64, script: ['answer', 'answer', 'answer', 'dead', 'dead', 'dead', 'dead'] });

        try {
            await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 1024));
            expect.unreachable('the read should have failed');
        } catch (error) {
            const failure = error as Smg2ReadError;
            expect(failure).toBeInstanceOf(Smg2ReadError);
            expect(failure.partial).toHaveLength(192);
            expect(failure.bytesDone).toBe(192);
            // Exactly the bytes that arrived — not the buffer, which would carry a zero tail that
            // decodes as data.
            expect(Array.from(failure.partial))
                .toEqual(Array.from(image.subarray(0x32000, 0x32000 + 192)));
        }
    }, 20_000);

    it('stops when asked and hands back what arrived', async () => {
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64 });

        // Stop after the third telegram. The read must end at a telegram boundary, not mid-frame,
        // and must return the bytes already in hand rather than nothing.
        let seen = 0;
        try {
            await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 4096, () => {
                if (++seen === 3) smg2.abort();
            }));
            expect.unreachable('the read should have stopped');
        } catch (error) {
            const failure = error as Smg2ReadError;
            expect(failure.cancelled).toBe(true);
            expect(failure.partial).toHaveLength(192);
            expect(Array.from(failure.partial))
                .toEqual(Array.from(image.subarray(0x32000, 0x32000 + 192)));
        }

        // The latch must not survive into the next read. The reference tool records a session
        // lost to exactly this: a stale cancel failed every later operation, including a verify.
        const after = await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 256));
        expect(after.bytes).toHaveLength(256);
    }, 30_000);

    it('reads the whole 512 KiB image', async () => {
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 120 });

        const result = await run(smg2.readFullImage(TRUE_SEGMENT, 0x000000));
        expect(result.bytes).toHaveLength(0x80000);
        expect(Array.from(result.bytes.subarray(0x32000, 0x32000 + 64)))
            .toEqual(Array.from(image.subarray(0x32000, 0x32000 + 64)));
        // 0x80000 / 120 = 4369.06 -> 4370 telegrams. This is the number that makes it 18 minutes.
        expect(result.exchanges).toBe(4370);
    }, 120_000);

    it('fails a short answer instead of padding it', async () => {
        // A device that answers fewer bytes than asked. Accepting it would shift every
        // subsequent offset and produce a dump that opens and is wrong.
        const { smg2 } = await connect(() => accepted(new Uint8Array(4)), { chunkSize: 64 });
        await expect(run(smg2.readRange(TRUE_SEGMENT, 0x32000, 256))).rejects.toThrow(/asked for 64 byte\(s\) and got 4\./);
    });

    it('reports where a failed read died rather than just failing', async () => {
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64, script: ['answer', 'answer', 'dead', 'dead', 'dead', 'dead'] });
        try {
            await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 1024));
            expect.unreachable('the read should have failed');
        } catch (error) {
            expect(error).toBeInstanceOf(Smg2ReadError);
            const failure = error as Smg2ReadError;
            expect(failure.bytesDone).toBe(128);
            expect(failure.message).toMatch(/after 128 bytes/);
        }
    });
});

describe('address-space probe', () => {
    it('confirms from the block that actually holds the ZB number', async () => {
        // The regression this pins is not "the probe scores badly". It is that on a real car,
        // with a correct ZB typed in, `identified` was permanently null: the ZB lives at 0x2FF94
        // and the probe only ever read 0x37715 and 0x37FC0. Practice hid it, because the practice
        // image planted the ZB in ident0 — a simulator kinder than the hardware.
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64 });

        const report = await run(probeAddressSpace(smg2, { expectedZbNumber: ZB_NUMBER }));
        expect(report.confidence).toBe('confirmed');
        expect(report.identified).not.toBeNull();
        expect(report.identified!.segment).toBe(TRUE_SEGMENT);
        expect(report.identified!.baseAddress).toBe(TRUE_BASE);
        expect(report.summary).toMatch(new RegExp(`found the expected ZB number ${ZB_NUMBER}`));
    }, 30_000);

    it('does not claim a confirmation from ident0 and ident1, which do not carry the ZB', async () => {
        // Drop the zbBlock anchor and the same ECU must fall back to `unconfirmed` — proving the
        // confirmation above comes from the new anchor and not from somewhere else in the read.
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 64 });

        const report = await run(probeAddressSpace(smg2, {
            expectedZbNumber: ZB_NUMBER, anchors: ['ident0', 'ident1'],
        }));
        expect(report.confidence).toBe('unconfirmed');
        expect(report.identified).toBeNull();
        expect(report.best).not.toBeNull();
        expect(report.best!.segment).toBe(TRUE_SEGMENT);
    }, 30_000);

    it('identifies the segment and base from the identity anchors alone', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image));

        const report = await run(probeAddressSpace(smg2, { expectedZbNumber: ZB_NUMBER }));

        expect(report.identified).toEqual({ segment: TRUE_SEGMENT, baseAddress: TRUE_BASE });
        expect(report.summary).toMatch(/found the expected ZB number 7843260/);

        // Exactly one candidate may score strongly; if two did, the probe must refuse to choose.
        expect(report.candidates.filter(c => c.score >= 0.75)).toHaveLength(1);

        // The whole probe is small reads. Nothing else was sent.
        expect(controls(port)).toEqual(new Set([0x06]));
        expect(counts(port).every((count) => count <= 60)).toBe(true);
    });

    it('still yields a usable address space when no ZB number is supplied', async () => {
        // THE regression. Without a ZB number to match, scoring caps at 0.6 against a 0.75
        // threshold, so `identified` is null on every real vehicle. An earlier build gated the
        // READ face on `identified`, which made the app unable to read a car at all while passing
        // every practice run — because practice supplied the number internally.
        //
        // A read is read-only and harmless. Certainty is worth REPORTING, not worth blocking on.
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image));

        const report = await run(probeAddressSpace(smg2)); // no expectedZbNumber, as on a real car

        expect(report.identified).toBeNull();
        expect(report.best).toEqual({ segment: TRUE_SEGMENT, baseAddress: TRUE_BASE });
        expect(report.confidence).toBe('unconfirmed');
        expect(report.summary).toMatch(/Reading from it is safe/);
    });

    it('reports ambiguity instead of picking one', async () => {
        const image = makeEcuImage();
        // A device that aliases every segment onto the same memory: two candidates now look
        // equally right, and "equally right" must not be laundered into an answer.
        const { smg2 } = await connect((request) => {
            const { address, count } = memoryRequest(request)!;
            if (address + count > image.length) return accepted(new Uint8Array(count).fill(0xff));
            return accepted(image.subarray(address, address + count));
        });
        const report = await run(probeAddressSpace(smg2, {
            expectedZbNumber: ZB_NUMBER,
            segments: [0x00, 0x01],
            bases: [0x000000],
        }));
        expect(report.identified).toBeNull();
        expect(report.summary).toMatch(/Ambiguous/);
    });

    it('finds nothing when nothing is there, and says so', async () => {
        const { smg2 } = await connect((request) => accepted(new Uint8Array(memoryRequest(request)!.count).fill(0xff)));
        const report = await run(probeAddressSpace(smg2, { expectedZbNumber: ZB_NUMBER }));
        expect(report.identified).toBeNull();
        expect(report.best).toBeNull();
        expect(report.confidence).toBe('none');
        expect(report.summary).toMatch(/Nothing answered with data/);
    });
});

describe('read twice and compare', () => {
    it('passes on a stable device', async () => {
        const image = makeEcuImage();
        const { smg2 } = await connect(ecu(image), { chunkSize: 120 });
        const check = await run(readTwiceAndCompare(smg2, TRUE_SEGMENT, 0x32000, 512));
        expect(check.identical).toBe(true);
        expect(check.firstDifference).toBeNull();
    });

    it('catches a device that answers differently the second time', async () => {
        const image = makeEcuImage();
        let call = 0;
        const { smg2 } = await connect((request) => {
            const { address, count } = memoryRequest(request)!;
            const slice = Uint8Array.from(image.subarray(address, address + count));
            // Flip one byte once the second pass has started.
            if (call++ >= 5) slice[0] ^= 0xff;
            return accepted(slice);
        }, { chunkSize: 120 });
        const check = await run(readTwiceAndCompare(smg2, TRUE_SEGMENT, 0x32000, 512));
        expect(check.identical).toBe(false);
        expect(check.firstDifference).not.toBeNull();
    });
});

describe('keep-alive', () => {
    it('is one telegram, and a silence is not repeated or thrown', async () => {
        const { port, smg2 } = await connect(ecu(makeEcuImage()), { script: ['answer', 'silence'] });
        expect(await run(smg2.keepAlive())).toBe(true);
        expect(await run(smg2.keepAlive())).toBe(false);
        expect(port.requests.map((r) => [...r])).toEqual([[0x9e], [0x9e]]);
    });

    it('does not pile up behind one that is still waiting', async () => {
        const { port, smg2 } = await connect(ecu(makeEcuImage()), { script: ['silence'] });
        const first = smg2.keepAlive();
        expect(await smg2.keepAlive()).toBe(false);
        await run(first);
        expect(port.requests).toHaveLength(1);
    });
});

describe('manufacturer data', () => {
    it('is returned raw', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image));
        const data = await run(smg2.readManufacturerData());
        expect(new TextDecoder().decode(data)).toContain(ZB_NUMBER);
        expect(port.requests[0][0]).toBe(0x53);
    });

    it('surfaces a negative response instead of returning empty bytes', async () => {
        const { smg2 } = await connect(refuse);
        await expect(run(smg2.readManufacturerData())).rejects.toThrow(/answered DS2 status/);
    });
});

describe('the guard leaves no trace', () => {
    it('sends nothing when a forbidden control is attempted', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image));
        // Reach past the public surface on purpose: the point is that the refusal happens before
        // any byte leaves, not that no public method offers it.
        const send = (body: number[]) => (smg2 as unknown as {
            ask: (body: Uint8Array, what: string) => Promise<Uint8Array>;
        }).ask(Uint8Array.from(body), 'test');

        await expect(run(send([0x07, 2, 0, 0, 0, 0]))).rejects.toThrow(/no write path/);
        await expect(run(send([0x43, 0x80]))).rejects.toThrow(/no write path/);
        await expect(run(send([0xaa]))).rejects.toThrow(/not on the SMG II read-only allow list/);
        expect(port.requests).toHaveLength(0);
    });

    it('sends the telegram that the description file of the ECU has', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image), { chunkSize: 33 });
        await run(smg2.readRange(TRUE_SEGMENT, 0x000000, 33));
        // The SGBD's own SPEICHER_LESEN template is `32 09 06 01 00 00 00 21 1d` — same shape,
        // count 0x21 = 33. Ours differs only in the segment byte, which is what the probe settles.
        const bytes = Array.from(port.telegrams[0]);
        expect(bytes.slice(0, 3)).toEqual([0x32, 0x09, 0x06]);
        expect(bytes[7]).toBe(0x21);
        // The check byte is the XOR of all the bytes before it.
        expect(bytes.reduce((sum, b) => sum ^ b, 0)).toBe(0);
    });
});

describe('what the link does by itself', () => {
    it('asks again after a damaged answer and after "busy", and still reads the right bytes', async () => {
        const image = makeEcuImage();
        const { port, smg2 } = await connect(ecu(image), { chunkSize: 64, script: ['damaged', 'busy', 'busy'] });
        const result = await run(smg2.readRange(TRUE_SEGMENT, 0x32000, 128));
        expect(result.bytes).toEqual(image.slice(0x32000, 0x32000 + 128));
        expect(port.requests).toHaveLength(5);
    });

    it('reads on behind a computer or a cable that stood still, and takes no late answer for another', async () => {
        const image = makeEcuImage();
        for (const ms of [1000, 3000, 5000, 6000, 6500]) {
            const { smg2 } = await connect(ecu(image), { chunkSize: 120, still: { request: 3, ms } });
            const { bytes } = await run(smg2.readRange(TRUE_SEGMENT, CALIBRATION_WINDOW.start, 1200));
            expect(bytes, `${ms} ms`).toEqual(image.slice(CALIBRATION_WINDOW.start, CALIBRATION_WINDOW.start + 1200));
        }
    });

    it('does not ask a silent ECU, or one whose answer is short, more often than its tries', async () => {
        const silent = await connect(ecu(makeEcuImage()), { chunkSize: 120, script: Array(40).fill('silence') });
        await expect(run(silent.smg2.readBlock(TRUE_SEGMENT, 0, 120))).rejects.toThrow();
        expect(silent.port.requests).toHaveLength(3);
        const short = await connect(() => accepted(new Uint8Array(100)), { chunkSize: 120 });
        await expect(run(short.smg2.readBlock(TRUE_SEGMENT, 0, 120))).rejects.toThrow(/asked for 120 byte\(s\) and got 100/);
        expect(short.port.requests).toHaveLength(3);
    });

    it('sends nothing of its own accord: the app decides when to keep the session open', async () => {
        const { port, smg2 } = await connect(ecu(makeEcuImage()), { chunkSize: 64 });
        await run(smg2.readBlock(TRUE_SEGMENT, 0x32000, 16));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(port.requests).toHaveLength(1);
    });
});
