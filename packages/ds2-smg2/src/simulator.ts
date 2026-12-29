/**
 * A serial port with a simulated SMG II behind it.
 *
 * It takes the place of what the browser hands to `WebSerialCable`, so the cable, the link and the
 * telegrams above it are the production ones. It answers at once: it has no line speed and no
 * thinking time, so nothing about speed can be read off it.
 */
import type { SerialPortLike } from '@tsunagi/mate';

import { SMG2_ADDRESS } from './layout';
import { ds2Framing } from './protocol';

/** What a simulated line does with one request. Requests beyond the script are answered. */
export type Scripted =
    | 'answer'
    /** The request came back on the wire, and the ECU said nothing. */
    | 'silence'
    /** Not even the request came back: no cable in the car, or no ignition. */
    | 'dead'
    /** The ECU says that it is still working. */
    | 'busy'
    /** One bit of the answer is wrong. */
    | 'damaged';

export interface SimulatorOptions {
    /** The body of the answer, status byte first, for the body of a request. */
    readonly answer: (request: Uint8Array) => Uint8Array;
    readonly script?: readonly Scripted[];
    /**
     * One answer comes late. Requests that arrive meanwhile wait their turn, so theirs come late
     * too: the ECU answers everything, in the order it was asked.
     */
    readonly late?: { readonly request: number; readonly ms: number };
    /**
     * The computer or the cable stands still, from when one request came back: the ECU goes on
     * hearing and answering, and all of it reaches the page at once when it is over.
     */
    readonly still?: { readonly request: number; readonly ms: number };
}

export const STATUS = { ok: 0xa0, busy: 0xa1, wrongParameter: 0xb0 } as const;

export const accepted = (data: ArrayLike<number> = []): Uint8Array => Uint8Array.from([STATUS.ok, ...Array.from(data)]);

export interface MemoryRequest { readonly segment: number; readonly address: number; readonly count: number }

/** What a request asks to read, or null when it is not a memory read. */
export function memoryRequest(body: Uint8Array): MemoryRequest | null {
    if (body[0] !== 0x06) return null;
    return { segment: body[1], address: (body[2] << 16) | (body[3] << 8) | body[4], count: body[5] };
}

/** Between one late answer and the next. Made up, near what the car takes (docs/link.md). */
const THINKING_MS = 70;

export class SimulatedSmg2 implements SerialPortLike {
    /** The bodies of the requests that reached the wire, in order. */
    readonly requests: Uint8Array[] = [];
    /** The same requests as whole telegrams. */
    readonly telegrams: Uint8Array[] = [];
    readonly opened: Parameters<SerialPortLike['open']>[0][] = [];
    readable: ReadableStream<Uint8Array> | null = null;
    writable: WritableStream<Uint8Array> | null = null;

    private readonly options: SimulatorOptions;
    private readonly script: Scripted[];
    /** Set once an answer is late: what follows queues up behind it. */
    private turn: Promise<void> | null = null;

    constructor(options: SimulatorOptions) {
        this.options = options;
        this.script = [...(options.script ?? [])];
    }

    async open(options: Parameters<SerialPortLike['open']>[0]): Promise<void> {
        this.opened.push(options);
        let page: ReadableStreamDefaultController<Uint8Array>;
        this.readable = new ReadableStream({ start: (controller) => { page = controller; } });
        let kept: Uint8Array[] | null = null;
        const toPage = { enqueue: (bytes: Uint8Array) => { if (kept) kept.push(bytes); else page.enqueue(bytes); } };
        this.writable = new WritableStream({
            write: (telegram) => {
                const [returned, answer] = this.receive(telegram);
                if (returned) toPage.enqueue(returned);
                const { still } = this.options;
                if (still && !kept && this.requests.length - 1 === still.request) {
                    kept = [];
                    setTimeout(() => { const all = kept!; kept = null; for (const bytes of all) page.enqueue(bytes); }, still.ms);
                }
                if (!answer) return;
                const { late } = this.options;
                if (late && this.requests.length - 1 === late.request) {
                    this.turn = new Promise((done) => { setTimeout(done, late.ms); });
                }
                if (this.turn) {
                    this.turn = this.turn.then(() => {
                        toPage.enqueue(answer);
                        return new Promise((done) => { setTimeout(done, THINKING_MS); });
                    });
                }
                else toPage.enqueue(answer);
            },
        });
    }

    async close(): Promise<void> {
        this.readable = null;
        this.writable = null;
    }

    private receive(telegram: Uint8Array): Uint8Array[] {
        const step = ds2Framing.examine(telegram);
        if (step.kind !== 'frame' || step.frame.address !== SMG2_ADDRESS) return [telegram.slice()];
        const request = step.frame.body;
        this.requests.push(request);
        this.telegrams.push(telegram.slice());

        const behaviour = this.script.shift() ?? 'answer';
        if (behaviour === 'dead') return [];
        if (behaviour === 'silence') return [telegram.slice()];
        const body = behaviour === 'busy' ? Uint8Array.of(STATUS.busy) : this.options.answer(request);
        const answer = ds2Framing.encode(SMG2_ADDRESS, body);
        if (behaviour === 'damaged') answer[answer.length >> 1] ^= 0x01;
        return [telegram.slice(), answer];
    }
}
