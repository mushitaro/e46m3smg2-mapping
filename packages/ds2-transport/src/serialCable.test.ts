import { describe, expect, it } from 'vitest';

import { Ds2Address, Ds2Link, buildDs2Frame, parseDs2Frame } from '@tsunagi/ds2-core';
import { Smg2ReadLink } from '@tsunagi/ds2-smg2';

import { isCableGone } from './bufferedByteTransport';
import { SerialCable } from './serialCable';

/** A gearbox behind a Web Serial port whose stream ends, at request `at`, with `ending`. */
async function connect(at: number, ending: string) {
    let out: ReadableStreamDefaultController<Uint8Array>;
    let requests = 0;
    const open = () => new ReadableStream<Uint8Array>({ start: c => { out = c; } });
    const port = {
        readable: open(),
        writable: new WritableStream<Uint8Array>({
            write: chunk => {
                if (++requests === at) {
                    out.error(new DOMException('gone', ending));
                    port.readable = open();
                    return;
                }
                const frame = parseDs2Frame(Uint8Array.from(chunk))!;
                out.enqueue(Uint8Array.from(chunk));
                out.enqueue(buildDs2Frame(Ds2Address.SMG, 0xa0, new Uint8Array(frame.payload[4])));
            },
        }),
        open: async () => {},
        close: async () => {},
        setSignals: async () => {},
    };
    const link = new Ds2Link(new SerialCable({ requestPort: async () => port }), {
        address: Ds2Address.SMG, timings: { responseTimeoutMs: 200 },
    });
    await link.connect();
    return { smg2: new Smg2ReadLink(link, { chunkSize: 100, isGone: isCableGone }), sent: () => requests };
}

describe('SerialCable', () => {
    it('says at once that the cable left, and asks nothing again', async () => {
        const { smg2, sent } = await connect(3, 'NetworkError');
        const t0 = Date.now();
        await expect(smg2.readRange(0, 0, 1000)).rejects.toMatchObject({ bytesDone: 200, retries: 0 });
        expect(Date.now() - t0).toBeLessThan(300);
        expect(sent()).toBe(3);
        await expect(smg2.readBlock(0, 0, 10)).rejects.toSatisfy(isCableGone);
        expect(sent()).toBe(3);
    });

    it('still rides over a break on the line', async () => {
        const { smg2 } = await connect(3, 'BreakError');
        await expect(smg2.readRange(0, 0, 1000)).resolves.toMatchObject({ retries: 1 });
    });
});
