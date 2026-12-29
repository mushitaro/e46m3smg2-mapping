/**
 * A serial port with a simulated SMG II behind it.
 *
 * It takes the place of what the browser hands to `WebSerialCable`, so the cable, the link and the
 * telegrams above it are the production ones. It answers at once: it has no line speed and no
 * thinking time, so nothing about speed can be read off it.
 */
import type { SerialPortLike } from '@tsunagi/mate';
import { ds2Framing } from 'ds2-next/ds2/framing.ts';

/** The DS2 address of the gearbox control unit. */
const SMG2_ADDRESS = 0x32;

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
}

export const STATUS = { ok: 0xa0, busy: 0xa1, wrongParameter: 0xb0 } as const;

export const accepted = (data: ArrayLike<number> = []): Uint8Array => Uint8Array.from([STATUS.ok, ...Array.from(data)]);

export interface MemoryRequest { readonly segment: number; readonly address: number; readonly count: number }

/** What a request asks to read, or null when it is not a memory read. */
export function memoryRequest(body: Uint8Array): MemoryRequest | null {
    if (body[0] !== 0x06) return null;
    return { segment: body[1], address: (body[2] << 16) | (body[3] << 8) | body[4], count: body[5] };
}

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

    constructor(options: SimulatorOptions) {
        this.options = options;
        this.script = [...(options.script ?? [])];
    }

    async open(options: Parameters<SerialPortLike['open']>[0]): Promise<void> {
        this.opened.push(options);
        let toPage: ReadableStreamDefaultController<Uint8Array>;
        this.readable = new ReadableStream({ start: (controller) => { toPage = controller; } });
        this.writable = new WritableStream({
            write: (telegram) => { for (const bytes of this.receive(telegram)) toPage.enqueue(bytes); },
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
