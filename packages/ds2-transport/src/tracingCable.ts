/**
 * A cable that records what actually went over the wire.
 *
 * **Why around the cable.** The bytes the link sends and the bytes it takes back are the only
 * complete account of a DS2 session. Prose log lines say "read failed"; a telegram trace says which
 * telegram, what came back instead, and how long the ECU took before it stopped answering. Sitting
 * between the link and the real cable means it captures BOTH routes identically — a phone's trace
 * and a laptop's trace are comparable because they are produced by the same code.
 *
 * **One entry per telegram, not per arrival.** The link takes bytes as they come, in pieces of the
 * browser's choosing. After a send, the first bytes back are the wire returning it, and they get an
 * entry of their own; everything after them is the answer. A silence is no entry, because the link
 * listens into the silence after every answer: what went wrong is written by `note`, from the link.
 *
 * **Retention is bounded and the truncation is stated.** A failed 512 KiB read is thousands of
 * exchanges; keeping all of them would make an upload that never completes on a phone tether. The
 * head is kept because that is where setup goes wrong, and the tail because that is where the run
 * died. `dropped` is carried out with the trace so a reader is never shown a gap that looks like
 * silence on the wire.
 */

import type { CableObserver, CablePort } from '@tsunagi/mate';

export interface TraceEntry {
    /** Milliseconds since the trace started. Relative on purpose: it is a duration, not a clock. */
    readonly t: number;
    readonly dir: 'tx' | 'rx';
    /** Space-separated lowercase hex, the form every DS2 document in this repo uses. */
    readonly hex: string;
}

export interface TraceSnapshot {
    readonly entries: readonly TraceEntry[];
    /** Entries discarded between head and tail. Zero means the trace is complete. */
    readonly dropped: number;
    readonly txBytes: number;
    readonly rxBytes: number;
    readonly startedAt: number;
}

export interface TracingOptions {
    /** Entries kept from the start of the session. Setup faults live here. */
    readonly head?: number;
    /** Entries kept from the end. A failure lives here. */
    readonly tail?: number;
}

const DEFAULT_HEAD = 200;
const DEFAULT_TAIL = 400;

function toHex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += (i ? ' ' : '') + bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

type Recording = { -readonly [K in keyof TraceEntry]: TraceEntry[K] };

export class TracingCable implements CablePort {
    readonly kind: CablePort['kind'];
    readonly keepsLineOnBaudChange: boolean;
    /** Only where the cable has them: the link asks whether they are there. */
    readonly reopen?: () => Promise<void>;
    readonly setLatency?: (ms: number) => Promise<void>;

    private readonly inner: CablePort;
    private readonly headCap: number;
    private readonly tailCap: number;
    private readonly head: Recording[] = [];
    /** A ring, so a long run costs a bounded amount of memory rather than a growing array. */
    private readonly tail: Recording[] = [];
    private tailNext = 0;
    private dropped = 0;
    private txBytes = 0;
    private rxBytes = 0;
    private readonly startedAt = Date.now();
    private readonly origin = performance.now();
    /** How many bytes of the last send the wire has not returned yet. */
    private returning = 0;
    /** The entry that arriving bytes still belong to. */
    private arriving: Recording | null = null;

    constructor(inner: CablePort, options: TracingOptions = {}) {
        this.inner = inner;
        this.kind = inner.kind;
        this.keepsLineOnBaudChange = inner.keepsLineOnBaudChange;
        if (inner.reopen) this.reopen = () => inner.reopen!();
        if (inner.setLatency) this.setLatency = (ms) => inner.setLatency!(ms);
        this.headCap = options.head ?? DEFAULT_HEAD;
        this.tailCap = options.tail ?? DEFAULT_TAIL;
    }

    private now(): number { return Math.round(performance.now() - this.origin); }

    private add(dir: 'tx' | 'rx', hex: string): Recording {
        const entry: Recording = { t: this.now(), dir, hex };
        if (this.head.length < this.headCap) this.head.push(entry);
        else if (this.tail.length < this.tailCap) this.tail.push(entry);
        else {
            // The ring is full: the entry being overwritten is the one that gets counted as dropped.
            this.dropped++;
            this.tail[this.tailNext] = entry;
            this.tailNext = (this.tailNext + 1) % this.tailCap;
        }
        return entry;
    }

    private arrived(bytes: Uint8Array): void {
        if (bytes.length === 0) return;
        if (this.arriving) {
            this.arriving.hex += ` ${toHex(bytes)}`;
            this.arriving.t = this.now();
        } else {
            this.arriving = this.add('rx', toHex(bytes));
        }
    }

    /** Writes what the link made of the bytes, at the place where it happened. */
    note(text: string): void {
        this.arriving = null;
        this.add('rx', `!! ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    }

    /** The trace so far, head first, tail in chronological order. */
    snapshot(): TraceSnapshot {
        const ordered = this.tail.length < this.tailCap
            ? this.tail.slice()
            : [...this.tail.slice(this.tailNext), ...this.tail.slice(0, this.tailNext)];
        return {
            entries: [...this.head, ...ordered],
            dropped: this.dropped,
            txBytes: this.txBytes,
            rxBytes: this.rxBytes,
            startedAt: this.startedAt,
        };
    }

    connect(): Promise<void> { return this.inner.connect(); }
    disconnect(): Promise<void> { return this.inner.disconnect(); }

    send(bytes: Uint8Array): Promise<void> {
        this.txBytes += bytes.length;
        this.add('tx', toHex(bytes));
        this.arriving = null;
        this.returning = bytes.length;
        return this.inner.send(bytes);
    }

    async take(count: number, timeoutMs: number): Promise<Uint8Array> {
        const bytes = await this.inner.take(count, timeoutMs);
        this.rxBytes += bytes.length;
        const returned = Math.min(this.returning, bytes.length);
        this.arrived(bytes.subarray(0, returned));
        this.returning -= returned;
        if (returned > 0 && this.returning === 0) this.arriving = null;
        this.arrived(bytes.subarray(returned));
        return bytes;
    }

    get queued(): number { return this.inner.queued; }
    discard(): void { this.inner.discard(); }
    get fault(): Error | null { return this.inner.fault; }
    resume(quietMs?: number): Promise<void> { return this.inner.resume(quietMs); }
    changeBaudRate(baudRate: number): Promise<void> { return this.inner.changeBaudRate(baudRate); }
    observe(observer: CableObserver | null): void { this.inner.observe(observer); }
}

/** Render a snapshot as the text form used in the repo's docs and in an uploaded report. */
export function formatTrace(snapshot: TraceSnapshot): string {
    const lines = snapshot.entries.map(e => `${String(e.t).padStart(7)}ms ${e.dir.toUpperCase()} ${e.hex}`);
    if (snapshot.dropped > 0) {
        // Stated in place, not in a footnote: a reader scanning the middle of a trace must not
        // mistake a truncation for a gap on the wire.
        const at = Math.min(snapshot.entries.length, DEFAULT_HEAD);
        lines.splice(at, 0, `        ---- ${snapshot.dropped} entries omitted (head/tail retention) ----`);
    }
    return lines.join('\n');
}
