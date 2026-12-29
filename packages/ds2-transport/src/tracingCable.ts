/**
 * A cable decorator that records what actually went over the wire.
 *
 * **Why a decorator, and why at this layer.** The bytes the link writes and the bytes it reads back
 * are the only complete account of a DS2 session. Prose log lines say "read failed"; a telegram
 * trace says which frame, what came back instead, and how long the ECU took before it stopped
 * answering. Sitting between the link and the real cable means it captures BOTH routes
 * identically — a phone's trace and a laptop's trace are comparable because they are produced by
 * the same code.
 *
 * **What it records is what the link saw**, not what the driver received: `take` returns bytes
 * as the protocol layer consumes them, so a trace entry boundary is a protocol boundary (echo,
 * header, body). That is the useful framing for reading a failure back.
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

export class TracingCable implements CablePort {
    readonly kind: CablePort['kind'];
    readonly keepsLineOnBaudChange: boolean;
    /** Only where the cable has them: the link asks whether they are there. */
    readonly reopen?: () => Promise<void>;
    readonly setLatency?: (ms: number) => Promise<void>;
    readonly endWait?: () => void;

    private readonly inner: CablePort;
    private readonly headCap: number;
    private readonly tailCap: number;
    private readonly head: TraceEntry[] = [];
    /** A ring, so a long run costs a bounded amount of memory rather than a growing array. */
    private readonly tail: TraceEntry[] = [];
    private tailNext = 0;
    private dropped = 0;
    private txBytes = 0;
    private rxBytes = 0;
    private readonly startedAt = Date.now();
    private readonly origin = performance.now();

    constructor(inner: CablePort, options: TracingOptions = {}) {
        this.inner = inner;
        this.kind = inner.kind;
        this.keepsLineOnBaudChange = inner.keepsLineOnBaudChange;
        if (inner.reopen) this.reopen = () => inner.reopen!();
        if (inner.setLatency) this.setLatency = (ms) => inner.setLatency!(ms);
        if (inner.endWait) this.endWait = () => inner.endWait!();
        this.headCap = options.head ?? DEFAULT_HEAD;
        this.tailCap = options.tail ?? DEFAULT_TAIL;
    }

    private add(dir: 'tx' | 'rx', hex: string): void {
        const entry: TraceEntry = { t: Math.round(performance.now() - this.origin), dir, hex };
        if (this.head.length < this.headCap) { this.head.push(entry); return; }
        if (this.tail.length < this.tailCap) { this.tail.push(entry); return; }
        // The ring is full: the entry being overwritten is the one that gets counted as dropped.
        this.dropped++;
        this.tail[this.tailNext] = entry;
        this.tailNext = (this.tailNext + 1) % this.tailCap;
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
        return this.inner.send(bytes);
    }

    async take(count: number, timeoutMs: number): Promise<Uint8Array> {
        try {
            const bytes = await this.inner.take(count, timeoutMs);
            this.rxBytes += bytes.length;
            if (bytes.length > 0) this.add('rx', toHex(bytes));
            return bytes;
        } catch (error) {
            // A failed read is the most informative entry in the whole trace, and it has no bytes:
            // the reason goes in, at the place where it happened.
            this.add('rx', `!! ${(error as Error).message.replace(/\s+/g, ' ').slice(0, 160)}`);
            throw error;
        }
    }

    get queued(): number { return this.inner.queued; }
    discard(): Uint8Array | void { return this.inner.discard(); }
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
