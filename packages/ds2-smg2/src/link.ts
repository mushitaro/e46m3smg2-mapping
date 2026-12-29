/**
 * The SMG II link: identity, block length, and chunked memory reads.
 *
 * This class can only read. The guard that makes that true is `assertReadOnly()` at the bottom of
 * this file, which runs at MODULE SCOPE — adding a write control to `ALLOWED_CONTROLS`, or
 * removing one from `FORBIDDEN_CONTROLS`, fails the build rather than throwing on a car. A
 * constant that is only checked when it is used gets checked after the erase.
 *
 * Three parts, each with one job: the cable and the link (waiting, repeating, the order of things)
 * are `@tsunagi/mate`; the telegrams and what counts as an answer are `protocol.ts`; what is asked
 * for, and what must never be sent, is here. The link repeats a read when the line failed and never
 * when the ECU said no.
 */

import { Link, LinkError, type CablePort, type Gate, type LinkEvent, type Peer, type Steps, type Timing } from '@tsunagi/mate';

import { classifyEchoMismatch } from './echo';
import {
    ALLOWED_CONTROLS,
    CALIBRATION_WINDOW,
    FALLBACK_READ_CHUNK,
    FULL_IMAGE,
    FORBIDDEN_CONTROLS,
    READ_CHUNK_CANDIDATES,
    SMG2_ADDRESS,
} from './layout';
import { Ds2Control } from './ported/ds2-tool/frame';
import { buildReadMemoryPayload } from './ported/ds2-tool/memory';
import { ds2Framing, smg2Peer } from './protocol';

/**
 * The waits this app has always used on a vehicle. Requests follow each other without a rest: a gap
 * of up to 40 ms was swept on the car and changed nothing, at the price of its length per telegram.
 */
const TIMING: Timing = {
    answerMs: 2000,
    restMs: 0,
    // A busy ECU is working. It is asked 13 times more, without using up a try.
    busy: { everyMs: 150, forMs: 1950 },
};
const STEPS: Steps = {
    againAfterMs: 300,
    // Longer after a line fault, and longer every round: the line needs real silence to come back.
    faultRestMs: 400,
    faultRounds: 3,
    settleMs: 30,
    quietMs: 150,
    quietRounds: 8,
    resumeMs: 100,
    source: 'measured on a vehicle with the DS2 link this app used before Mate (docs/link.md)',
};
const TRIES = 3;
/**
 * How often a read is asked again after its tries, while bytes keep coming that are not its answer.
 * A computer or a cable that stood still hands over late what the ECU sent in time, and each try
 * that meets those bytes is used up on them. The link this app used before Mate did not count such
 * tries, up to the same number. A line that stays silent is not asked again: its tries were used
 * on the ECU.
 */
const TRIES_BEHIND_LATE_BYTES = 6;
const BAUD_RATE = 9600;

/** Whether what failed the read was bytes from before it, and not the ECU's answer to it. */
function metLateBytes(error: unknown): boolean {
    if (!(error instanceof LinkError)) return false;
    if (error.code === 'not-returned') return error.returned !== 'nothing';
    if (error.code === 'line-disturbed') return true;
    // A whole answer of another length is what the ECU says to this request, and stays its answer.
    return error.code === 'broken-answer' && !(error.received && ds2Framing.examine(error.received, SMG2_ADDRESS).kind === 'frame');
}

/** Every send of the link passes here, repeats, markers and keep-alives included. */
const readOnly: Gate = (_peer, body) => {
    const control = body[0];
    const forbidden = FORBIDDEN_CONTROLS.get(control);
    if (forbidden) return { refused: `refusing to send ${forbidden}: this tool has no write path` };
    if (!ALLOWED_CONTROLS.has(control)) {
        return { refused: `control 0x${control.toString(16)} is not on the SMG II read-only allow list` };
    }
    return 'read';
};

export interface ReadProgress {
    readonly bytesDone: number;
    readonly bytesTotal: number;
    readonly exchanges: number;
    readonly retries: number;
    /**
     * Milliseconds since this read started.
     *
     * Here so the caller can report a rate and a finish time it MEASURED. A full image is roughly
     * 4,370 telegrams; the theoretical 9600 figure is a fine thing to write in a document and a
     * bad thing to put on screen while somebody sits in a car deciding whether to keep waiting.
     */
    readonly elapsedMs: number;
}

export interface ReadResult {
    readonly bytes: Uint8Array;
    /** Where the read started in the ECU's own address space. */
    readonly baseAddress: number;
    readonly segment: number;
    readonly chunkSize: number;
    readonly exchanges: number;
    readonly retries: number;
    readonly elapsedMs: number;
}

/**
 * A failure that says what actually happened, because "the read failed" is not a report.
 *
 * A read that died at chunk 300 of 205 tells you something about the ECU or the cable; a bare
 * rejection tells you nothing and invites a blind retry.
 */
export class Smg2ReadError extends Error {
    readonly bytesDone: number;
    readonly exchanges: number;
    readonly retries: number;
    /**
     * What HAD been read when it died.
     *
     * A full-image read is roughly 18 minutes. Throwing away 90% of it because the last telegram
     * failed turns a recoverable session into a wasted one — and the bytes that did arrive are
     * still bytes off the ECU. The caller decides whether a partial image is useful; this class
     * only refuses to destroy it.
     */
    readonly partial: Uint8Array;
    /**
     * True when the caller stopped this read, false when the ECU or the cable did.
     *
     * Carried as a flag rather than left for the caller to match on the sentence: "the operator
     * pressed stop" and "the ECU went quiet" are different events, and only one of them is a
     * fault worth showing in red or reporting as a diagnostic.
     */
    readonly cancelled: boolean;
    constructor(
        message: string,
        progress: {
            bytesDone: number; exchanges: number; retries: number;
            partial?: Uint8Array; cancelled?: boolean;
        },
    ) {
        super(`${message} (after ${progress.bytesDone} bytes / ${progress.exchanges} exchanges, ` +
            `${progress.retries} retr${progress.retries === 1 ? 'y' : 'ies'})`);
        this.name = 'Smg2ReadError';
        this.bytesDone = progress.bytesDone;
        this.exchanges = progress.exchanges;
        this.retries = progress.retries;
        this.partial = progress.partial ?? new Uint8Array(0);
        this.cancelled = progress.cancelled ?? false;
    }
}

export interface Smg2LinkOptions {
    /** Override the read chunk. Normally left alone: the ECU is asked instead. */
    readonly chunkSize?: number;
    /** What the link had to deal with: a repeat, a silent ECU. */
    readonly onEvent?: (event: LinkEvent) => void;
}

export class Smg2ReadLink {
    private readonly cable: CablePort;
    private readonly link: Link;
    private readonly peer: Peer = smg2Peer(TIMING);
    private readonly options: Smg2LinkOptions;
    /** Requests that were sent again since the cable was connected. */
    private repeats = 0;
    /** null until the ECU has answered; never guessed from a constant. */
    private negotiatedChunk: number | null = null;
    /**
     * Latched by `abort()`, cleared at the start of every read.
     *
     * The clearing is not tidiness. The reference tool records a bug where this latch stayed set
     * after a cancel, so every later operation in the session failed immediately with "cancelled"
     * — including a verify pass, which then reported a write as unverified. A latch that is only
     * ever set is a trap for the operation after the one it was meant for.
     */
    private aborted = false;
    private keepingAlive = false;

    constructor(cable: CablePort, options: Smg2LinkOptions = {}) {
        this.cable = cable;
        this.options = options;
        // Without `writeRuns` this link cannot change a device, whatever the gate says.
        this.link = new Link({
            cable,
            baudRate: BAUD_RATE,
            // One wire for both directions: whatever is sent comes back first.
            returnsOwnBytes: true,
            steps: STEPS,
            gate: readOnly,
            readTries: TRIES,
            onEvent: (event) => {
                if (event.kind === 'repeat') this.repeats++;
                options.onEvent?.(event);
            },
        });
    }

    /** There is no handshake on DS2: open the cable and ask. Call it from a click. */
    connect(): Promise<void> {
        return this.cable.connect();
    }

    async disconnect(): Promise<void> {
        this.link.close();
        await this.cable.disconnect();
    }

    /**
     * Stop the read in progress at the next chunk boundary.
     *
     * Safe at any time; a stop with nothing running is discarded by the next read's clear. The
     * read rejects with a cancelled `Smg2ReadError` carrying the bytes that did arrive, so
     * stopping an eighteen-minute dump at minute ten hands back ten minutes of flash rather than
     * nothing. Stopping between telegrams is safe here for a reason that will not survive into a
     * write path: a read leaves no state in the ECU to be half-finished.
     */
    abort(): void {
        this.aborted = true;
    }

    /** What the ECU agreed to, or null if it has not been asked yet. Never a guess. */
    get chunkSize(): number | null {
        return this.negotiatedChunk;
    }

    /**
     * Tells the ECU that the tester is still there. Never throws, and nothing should branch on the
     * result: it is a heartbeat, and the next real request reports the state of the link.
     */
    async keepAlive(): Promise<boolean> {
        if (this.keepingAlive) return false;
        this.keepingAlive = true;
        try {
            await this.link.read(this.peer, Uint8Array.of(Ds2Control.KEEP_ALIVE), { tries: 1 });
            return true;
        } catch {
            return false;
        } finally {
            this.keepingAlive = false;
        }
    }

    /** A read, asked again behind bytes that are late. The link asks its marker in front of each. */
    private async readBehindLateBytes(body: Uint8Array): Promise<Uint8Array> {
        let failed: unknown;
        for (let again = 0; again <= TRIES_BEHIND_LATE_BYTES; again++) {
            if (again > 0) {
                this.repeats++;
                await new Promise((done) => setTimeout(done, STEPS.againAfterMs));
            }
            try {
                return await this.link.read(this.peer, body, again > 0 ? { tries: 1 } : {});
            } catch (error) {
                failed = error;
                if (this.aborted || !metLateBytes(error)) break;
            }
        }
        throw failed;
    }

    /**
     * The one place a request leaves this class, the keep-alive aside. Returns the data after the
     * status byte. `count` is how many bytes of data the request asked for, where it says so.
     */
    private async ask(body: Uint8Array, what: string, count?: number): Promise<Uint8Array> {
        try {
            return (await this.readBehindLateBytes(body)).subarray(1);
        } catch (error) {
            if (!(error instanceof LinkError)) throw error;
            // The ECU received the request and declined it. Which status it gave is the finding.
            if (error.reply?.length) {
                throw new Error(`${what} answered DS2 status 0x${error.reply[0].toString(16)}`, { cause: error });
            }
            const came = error.code === 'broken-answer' && error.received ? ds2Framing.examine(error.received, SMG2_ADDRESS) : null;
            if (count !== undefined && came?.kind === 'frame') {
                throw new Error(`asked for ${count} byte(s) and got ${came.frame.body.length - 1}. A short answer is not a short read: ` +
                    'the offsets after it would be wrong and the dump would look complete.', { cause: error });
            }
            // A damaged line and a stale answer need opposite advice, and the bytes tell which it was.
            if (error.code === 'not-returned' && error.received) {
                const { verdict } = classifyEchoMismatch(ds2Framing.encode(SMG2_ADDRESS, body), error.received, SMG2_ADDRESS);
                throw new Error(`${error.message}: ${verdict}`, { cause: error });
            }
            throw error;
        }
    }

    /**
     * Establish how long a read this ECU will actually answer, by asking it.
     *
     * BMW's own `FLASH_LESEN` job uses 120 and the reference DME tool defaults to 122, but both
     * are facts about other software. The SGBD does publish a `BLOCKLAENGE_MAX` job — except that
     * job is itself a memory read at an address patched in at run time, which is one of the very
     * things the probe has to settle. So it cannot be the first question.
     *
     * What can be asked without knowing anything: try the largest candidate and see whether a
     * full-length answer comes back. A read is idempotent and non-destructive, so probing costs
     * one exchange per candidate and nothing else. The first size that answers in full wins.
     *
     * This matters for more than tidiness. At the 32-byte floor a 24 KiB window is 768 telegrams
     * per pass; at 120 it is 205. Two passes at 9600 is the difference between about two minutes
     * and about eight.
     */
    async negotiateChunkSize(segment: number, probeAddress: number): Promise<number> {
        if (this.options.chunkSize !== undefined) {
            this.negotiatedChunk = this.options.chunkSize;
            return this.negotiatedChunk;
        }
        if (this.negotiatedChunk !== null) return this.negotiatedChunk;

        for (const candidate of READ_CHUNK_CANDIDATES) {
            try {
                const payload = await this.readBlock(segment, probeAddress, candidate);
                if (payload.length === candidate) {
                    this.negotiatedChunk = candidate;
                    return candidate;
                }
            } catch {
                // A refusal or a short answer at this size is information, not a failure: it means
                // try smaller. Only running out of candidates is a failure, and the floor is small
                // enough that an ECU refusing it has a different problem.
            }
        }

        this.negotiatedChunk = FALLBACK_READ_CHUNK;
        return this.negotiatedChunk;
    }

    /**
     * One read-memory exchange. Resolves with exactly `count` bytes: an answer of another length is
     * not taken for this read. A short answer is not a short read — the offsets after it would be
     * wrong and the dump would look complete.
     */
    readBlock(segment: number, address: number, count: number): Promise<Uint8Array> {
        return this.ask(
            Uint8Array.of(Ds2Control.READ_MEMORY, ...buildReadMemoryPayload(segment, address, count)),
            `read of ${count} byte(s) at segment 0x${segment.toString(16)} address 0x${address.toString(16)}`,
            count);
    }

    /**
     * Read a contiguous range, chunked.
     *
     * The whole range is read into one buffer and only returned if every chunk landed. A partial
     * dump that is silently padded is the worst possible artifact — it opens, it looks like a
     * calibration, and the parts that were never read decode as zeros.
     */
    async readRange(
        segment: number,
        baseAddress: number,
        length: number,
        onProgress?: (p: ReadProgress) => void,
    ): Promise<ReadResult> {
        // Every read starts un-cancelled, and this is the only place that says so.
        this.aborted = false;
        const chunkSize = this.negotiatedChunk ?? await this.negotiateChunkSize(segment, baseAddress);
        const bytes = new Uint8Array(length);
        const startedAt = Date.now();

        let bytesDone = 0;
        let exchanges = 0;
        const repeatsBefore = this.repeats;
        const retriesSoFar = () => this.repeats - repeatsBefore;

        while (bytesDone < length) {
            if (this.aborted) {
                throw new Smg2ReadError('read stopped by the operator', {
                    bytesDone, exchanges, retries: retriesSoFar(),
                    partial: bytes.slice(0, bytesDone), cancelled: true,
                });
            }
            const count = Math.min(chunkSize, length - bytesDone);
            try {
                const payload = await this.readBlock(segment, baseAddress + bytesDone, count);
                bytes.set(payload, bytesDone);
            } catch (error) {
                throw new Smg2ReadError((error as Error).message, {
                    bytesDone, exchanges, retries: retriesSoFar(),
                    // Only what actually landed. Handing back the zero-filled tail would be an
                    // image that opens and is silently wrong past the failure point.
                    partial: bytes.slice(0, bytesDone),
                });
            }
            exchanges++;
            bytesDone += count;
            onProgress?.({
                bytesDone, bytesTotal: length, exchanges, retries: retriesSoFar(),
                elapsedMs: Date.now() - startedAt,
            });
        }

        return {
            bytes,
            baseAddress,
            segment,
            chunkSize,
            exchanges,
            retries: retriesSoFar(),
            elapsedMs: Date.now() - startedAt,
        };
    }

    /** The calibration window the MS4X definition describes, at a probed segment and base. */
    async readCalibrationWindow(
        segment: number,
        windowBase: number,
        onProgress?: (p: ReadProgress) => void,
    ): Promise<ReadResult> {
        return this.readRange(segment, windowBase, CALIBRATION_WINDOW.length, onProgress);
    }

    /**
     * The whole 512 KiB flash.
     *
     * `imageBase` is the base the probe established — the same one the window read uses, without
     * the window offset. The program area is what makes this worth 18 minutes: it holds the code
     * that indexes the calibration tables, and the range the stored checksum actually covers.
     */
    async readFullImage(
        segment: number,
        imageBase: number,
        onProgress?: (p: ReadProgress) => void,
    ): Promise<ReadResult> {
        return this.readRange(segment, imageBase, FULL_IMAGE.length, onProgress);
    }

    /**
     * Manufacturer data (DS2 0x53). Returns the raw data.
     *
     * The SGBD describes this as returning the FEP area start plus the addresses of the BMW
     * assembly number, the Siemens hardware number, the SG software number and the serial. Those
     * addresses are the cheapest independent check on any address-space theory, which is why this
     * is read before anything else and kept raw.
     */
    readManufacturerData(): Promise<Uint8Array> {
        return this.ask(Uint8Array.of(0x53), 'manufacturer data read');
    }
}

/**
 * Load-time invariant.
 *
 * Proving it fires is part of owning it: set `ALLOWED_CONTROLS` to include `Ds2Control.WRITE_MEMORY`,
 * confirm `npm run build` fails with the message below, then put it back. An unproven guard is
 * decoration.
 */
function assertReadOnly(): void {
    for (const [control, name] of FORBIDDEN_CONTROLS) {
        if (ALLOWED_CONTROLS.has(control)) {
            throw new Error(
                `@tsunagi/ds2-smg2 is a READ-ONLY package and ${name} is on its allow list. ` +
                `This ECU has no bench recovery route available here; a failed erase means ` +
                `replacing it. Remove the control, or move this package to one that owns a ` +
                `verified write path.`);
        }
    }
    if (ALLOWED_CONTROLS.has(Ds2Control.WRITE_MEMORY)) {
        throw new Error('@tsunagi/ds2-smg2 must never allow WRITE_MEMORY (0x07)');
    }
}

assertReadOnly();

export { assertReadOnly };
