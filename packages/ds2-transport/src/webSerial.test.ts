/**
 * The desktop path: the simulated SMG II behind the real `WebSerialCable`, `Ds2Link` and
 * `Smg2ReadLink`. The phone path is in webUsbFtdi.test.ts.
 */
import { expect, it } from 'vitest';

import { Ds2Address, Ds2Link, simulatedPort, type LinkTiming } from '@tsunagi/ds2-core';
import { Smg2ReadLink } from '@tsunagi/ds2-smg2';
import { WebSerialCable } from '@tsunagi/vehicle-link';

import { CableTransport, DS2_LINE } from './cableTransport';

const image = Uint8Array.from({ length: 0x80000 }, (_, i) => (i * 31 + (i >> 8)) & 0xff);

async function connect(script: Parameters<typeof simulatedPort>[0]['script'] = [], timing?: LinkTiming) {
    const { port, requestPort } = simulatedPort({
        address: Ds2Address.SMG,
        script,
        respond: ({ payload: [, a2, a1, a0, count] }) => {
            const address = (a2 << 16) | (a1 << 8) | a0;
            return { payload: image.subarray(address, address + count) };
        },
    });
    const transport = new CableTransport(new WebSerialCable(DS2_LINE, { requestPort }));
    const link = new Ds2Link(transport, { address: Ds2Address.SMG, timing, timings: { responseTimeoutMs: 100 } });
    await link.connect();
    return { port, link };
}

it('opens at 9600 8E1 and reads the calibration window byte for byte', async () => {
    const { port, link } = await connect();
    expect(port.opens[0]).toMatchObject({ baudRate: 9600, dataBits: 8, parity: 'even', stopBits: 1 });
    const result = await new Smg2ReadLink(link, { chunkSize: 120 }).readCalibrationWindow(0, 0x32000);
    expect(result.exchanges).toBe(205);
    expect(result.bytes).toEqual(image.slice(0x32000, 0x38000));
    await link.disconnect();
});

it('asks again when an answer does not come', async () => {
    const { port, link } = await connect([{ kind: 'silent' }]);
    const block = await new Smg2ReadLink(link).readBlock(0, 0x32000, 16);
    expect(block).toEqual(image.slice(0x32000, 0x32010));
    expect(port.trace.map((t) => t.behavior)).toEqual(['silent', 'respond']);
});

it('tells the link when bytes moved', async () => {
    const seen = new Set<string>();
    const timing = new Proxy({}, { get: (_, name) => () => void seen.add(String(name)) }) as LinkTiming;
    const { link } = await connect([], timing);
    await new Smg2ReadLink(link).readBlock(0, 0x32000, 16);
    expect([...seen]).toEqual(expect.arrayContaining(['rx', 'writeStart', 'writeEnd']));
});
