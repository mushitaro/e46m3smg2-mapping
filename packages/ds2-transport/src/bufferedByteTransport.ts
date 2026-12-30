/**
 * The receive buffer, the parked waiter, and `readExact` — everything a byte transport does *after*
 * bytes have arrived, independent of how they arrived.
 *
 * Ported from the MSS54HP CSL Convert Tuner's `bufferedByteTransport.ts`, which lifted it verbatim
 * out of its Web Serial transport when the WebUSB backend was added rather than copying it in. The
 * waiter semantics below are the most subtle thing in the transport layer; two copies would drift,
 * and the drift would show up as an intermittent framing fault in a car rather than as a failing
 * check on a desk.
 *
 * This app learned that the expensive way. Its first WebUSB path went through a `SerialPortLike`
 * adapter feeding a stream-based transport, so the two backends had different buffering, different
 * fault propagation and different recovery — and the routing bug that came with that arrangement
 * (Android sent to a Web Serial that cannot see USB) reached a vehicle. One contract, two backends.
 *
 * Subclasses own the wire: they call `receive()` as bytes land and `latch()` when the stream faults.
 */

import { Ds2Error, type LinkTiming } from '@tsunagi/ds2-core';

export class TransportError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TransportError';
    }
}

/** The cable is no longer in the computer or the phone. Asking again cannot help; plugging it in can. */
export class CableGoneError extends TransportError {
    constructor() {
        super('The cable was unplugged');
        this.name = 'CableGoneError';
    }
}

/**
 * Whether a failure was the cable leaving, on either route.
 *
 * WebUSB has an event for it (`CableGoneError`). Web Serial ends the port's streams with a
 * NetworkError, and afterwards has no stream to read at all; a break, a framing or a parity error each
 * has its own name and leaves the port open.
 */
export function isCableGone(error: unknown): boolean {
    if (error instanceof CableGoneError) return true;
    if (!(error instanceof Ds2Error)) return false;
    const name = (error.detail as { errorName?: unknown } | undefined)?.errorName
        ?? (error.cause as { name?: unknown } | undefined)?.name;
    if (error.code === 'WRITE_FAILED') return name === 'NetworkError';
    return error.code === 'READ_FAILED' && (name === undefined || name === 'NetworkError');
}

export abstract class BufferedByteTransport {
    protected buffer: number[] = [];
    protected pumpActive = false;
    protected pumpError: Error | null = null;
    /**
     * A single reader parked in `readExact`, woken by the pump the moment enough bytes have arrived.
     *
     * Replaces a polling loop. Browsers clamp nested timers to ~4 ms, so a poll could sit on data
     * that had already arrived for up to a full clamp period — three times per DS2 exchange (echo,
     * header, body). At 9600 the wire dominates and it hides; the faster the rate, the larger that
     * fixed cost looms, which is why raising the baud stopped producing a speed-up.
     *
     * One waiter is enough: the transport is serialised by the link's command gate, so `readExact`
     * is never re-entered concurrently.
     */
    private waiter: { need: number; wake: () => void } | null = null;
    /** Optional per-chunk instrument, so the uninstrumented path costs one null check. */
    protected timing: LinkTiming | null = null;

    setTiming(timing: LinkTiming | null): void {
        this.timing = timing;
    }

    /** Wakes the parked reader once its byte count is satisfiable — or once it can only fail. */
    private signalWaiter(): void {
        const w = this.waiter;
        if (w && (this.buffer.length >= w.need || this.pumpError)) {
            this.waiter = null;
            w.wake();
        }
    }

    /**
     * Releases a parked reader unconditionally.
     *
     * Used wherever the pump it is waiting on is about to be torn down: after that point no byte can
     * arrive to wake it, so leaving it parked would cost a full timeout for nothing.
     */
    protected releaseWaiter(): void {
        const w = this.waiter;
        if (w) { this.waiter = null; w.wake(); }
    }

    /**
     * Hands received bytes to the buffer and wakes anyone waiting on them.
     *
     * Timestamped HERE, not in `readExact`: `readExact` only ever learns that enough bytes exist,
     * never when each arrived. Arrival times are what separate "the ECU was thinking" from "the
     * bytes were here and we were slow to notice".
     *
     * Callers must not invoke this for a zero-length arrival. That matters on the WebUSB backend,
     * where the chip emits a status packet on every latency-timer expiry whether or not it carries
     * data.
     */
    protected receive(bytes: Uint8Array): void {
        if (bytes.length === 0) return;
        this.timing?.rx(performance.now());
        for (let i = 0; i < bytes.length; i++) this.buffer.push(bytes[i]);
        this.signalWaiter();
    }

    /**
     * Latches a stream error.
     *
     * A latched error must wake the reader too, or it waits out its whole timeout for bytes that can
     * no longer arrive — turning a break into a multi-second stall.
     */
    protected latch(error: Error): void {
        this.pumpError = error;
        this.signalWaiter();
    }

    protected clearBuffer(): void {
        this.buffer = [];
    }

    /**
     * Discards buffered received bytes — used to resynchronise after a timeout before retrying.
     *
     * Synchronous by contract: `Ds2Link.resync` calls it without awaiting and reads
     * `bufferedLength()` straight afterwards expecting zero.
     */
    purge(): void {
        // No waiter can be parked here: purge runs between exchanges, and the link's command gate
        // makes those strictly sequential. Emptying the buffer under a parked reader would strand it
        // until its deadline, so if that invariant ever changes this needs a signalWaiter().
        this.buffer = [];
    }

    /** How many received bytes are waiting. Lets a caller tell whether the line has gone quiet. */
    bufferedLength(): number {
        return this.buffer.length;
    }

    /** True if the background read pump has latched an error — most often a serial break. */
    hasReadError(): boolean {
        return this.pumpError !== null;
    }

    /**
     * The latched error, WITHOUT clearing it, so a caller can name the cause in its own message.
     *
     * Deliberately non-consuming: clearing the latch here would make `hasReadError()` report false,
     * and the link's resync would then `purge()` instead of `recoverRead()` — leaving the dead pump
     * unrestarted, which is strictly worse than not looking at all.
     */
    peekReadError(): Error | null {
        return this.pumpError;
    }

    /**
     * Reads exactly `length` bytes, waiting up to `timeoutMs`.
     *
     * Surplus bytes received alongside are retained for the next call — never dropped. A DS2
     * response and the echo of the next request can land in one chunk.
     */
    async readExact(length: number, timeoutMs: number): Promise<Uint8Array> {
        const deadline = Date.now() + timeoutMs;
        while (this.buffer.length < length) {
            // Name the error class too: a BreakError/FramingError (recoverable, and the signature of
            // a disturbed K-line) and a NetworkError (device gone) otherwise read identically.
            if (this.pumpError instanceof CableGoneError) throw this.pumpError;
            if (this.pumpError) {
                throw new TransportError(
                    `Read failed: ${this.pumpError.name} (${this.pumpError.message}); ` +
                    `${this.buffer.length} of ${length} byte(s) received`);
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw new TransportError(
                    `Timed out waiting for ${length} byte(s) (received ${this.buffer.length})`);
            }

            // Park until the pump says the bytes are here, or the deadline passes — whichever is
            // first. The loop re-checks afterwards, so a spurious wake costs one comparison.
            //
            // Parked time is measured because it is the honest accounting of "waiting for the wire"
            // versus "us being slow": if parked time is close to the total, the bytes genuinely were
            // not here yet and no host-side change helps.
            this.timing?.parkStart(performance.now());
            await new Promise<void>(resolve => {
                // `wake` is written before `timer` and closes over it. That is safe rather than
                // clever: the only way `wake` can be called is through `this.waiter`, which is
                // assigned on the last line — by which point `timer` holds the handle. Writing it in
                // this order is what lets `timer` be a const, and a const is what says out loud that
                // there is exactly one timer per park.
                const wake = () => { clearTimeout(timer); resolve(); };
                const timer = setTimeout(() => {
                    if (this.waiter?.wake === wake) this.waiter = null;
                    resolve();
                }, remaining);
                this.waiter = { need: length, wake };
            });
            this.timing?.parkEnd(performance.now());
        }
        return Uint8Array.from(this.buffer.splice(0, length));
    }
}
