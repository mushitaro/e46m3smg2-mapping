/**
 * The desktop path: the simulated SMG II behind the real `WebSerialCable`, the tracing around it and
 * `Smg2ReadLink`. The phone path is in webUsbFtdi.test.ts.
 */
import { expect, it } from 'vitest';

import { SimulatedSmg2, Smg2ReadLink, accepted, memoryRequest, type Scripted, type Smg2LinkOptions } from '@tsunagi/ds2-smg2';
import { WebSerialCable } from '@tsunagi/mate';

import { DS2_LINE, ds2Wire } from './line';
import { TracingCable, formatTrace } from './tracingCable';

const image = Uint8Array.from({ length: 0x80000 }, (_, i) => (i * 31 + (i >> 8)) & 0xff);

async function connect(script: Scripted[] = [], options: Smg2LinkOptions = {}) {
    const port = new SimulatedSmg2({
        script,
        answer: (request) => {
            const memory = memoryRequest(request);
            return accepted(memory ? image.subarray(memory.address, memory.address + memory.count) : []);
        },
    });
    const cable = new TracingCable(new WebSerialCable(DS2_LINE, { requestPort: async () => port }));
    const smg2 = new Smg2ReadLink(cable, { wire: { ...ds2Wire('web-serial'), deliveryMs: 0 }, ...options });
    await smg2.connect();
    return { port, cable, smg2 };
}

it('opens at 9600 8E1 and reads the calibration window byte for byte', async () => {
    const { port, smg2 } = await connect([], { chunkSize: 120 });
    expect(port.opened[0]).toMatchObject({ baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1 });
    const result = await smg2.readCalibrationWindow(0, 0x32000);
    expect(result.exchanges).toBe(205);
    expect(result.bytes).toEqual(image.slice(0x32000, 0x38000));
    await smg2.disconnect();
}, 20_000);

it('records one entry for what was sent, what the wire returned, and what the ECU said', async () => {
    const { cable, smg2 } = await connect();
    await smg2.readBlock(0, 0x32000, 4);
    const { entries, txBytes, rxBytes, dropped } = cable.snapshot();
    const request = '32 09 06 00 03 20 00 04 1a';
    expect(entries.map(({ dir, hex }) => [dir, hex])).toEqual([
        ['tx', request],
        ['rx', request],
        ['rx', expect.stringMatching(/^32 08 a0( [0-9a-f]{2}){5}$/)],
    ]);
    expect([txBytes, rxBytes, dropped]).toEqual([9, 17, 0]);
    await smg2.disconnect();
});

it('says in the trace what the link made of a silence', async () => {
    const { port, cable, smg2 } = await connect(['silence'], {
        onEvent: (event) => { if (event.kind === 'repeat') cable.note(event.after); },
    });
    expect(await smg2.readBlock(0, 0x32000, 16)).toEqual(image.slice(0x32000, 0x32010));
    expect(port.requests).toHaveLength(2);
    expect(formatTrace(cable.snapshot())).toContain('!! no-answer');
    await smg2.disconnect();
});

it('keeps the beginning and the end of a long session and counts what is missing', async () => {
    const { smg2, cable, port } = await connect();
    const short = new TracingCable(new WebSerialCable(DS2_LINE, { requestPort: async () => port }), { head: 3, tail: 3 });
    await smg2.disconnect();
    const again = new Smg2ReadLink(short, { wire: { ...ds2Wire('web-serial'), deliveryMs: 0 } });
    await again.connect();
    for (let i = 0; i < 4; i++) await again.readBlock(0, 0x32000 + i, 1);
    expect(cable.snapshot().entries).toHaveLength(0);
    const { entries, dropped } = short.snapshot();
    expect(dropped).toBe(6);
    expect(entries).toHaveLength(6);
    expect(entries[3].hex).toMatch(/03 20 03 01/);
    await again.disconnect();
});
