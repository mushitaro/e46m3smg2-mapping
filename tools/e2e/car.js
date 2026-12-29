/**
 * The car and its cable, inside the page: a stand-in for `navigator.serial` and `navigator.usb` with an
 * SMG II behind it. The app under test is untouched. It asks the browser for a cable, and gets this one.
 *
 * Made up: the image, how fast the ECU answers (a few milliseconds instead of a quarter of a second) and
 * when things go wrong. Taken from the app's own records: the form of the telegrams, the line that
 * returns every byte that is sent, and that an answer does not say which request it is for.
 *
 * The runner calls this with the image as base64 and drives it through `window.__car`.
 */
(imageB64) => {
    if (window.__car) return;
    const image = Uint8Array.from(atob(imageB64), (c) => c.charCodeAt(0));
    const car = window.__car = {
        /** Every telegram that reached the line, as hex, and which cable carried it. */
        telegrams: [], cable: null, opened: [],
        /** Memory reads so far. The faults below count in these, from 1. */
        reads: 0,
        /** { read, ms }: that read is answered so much later, and what follows waits behind it. */
        late: null,
        /** { read, ms }: from that read on the computer stands still so long, and then gets everything at once. */
        still: null,
        /** From this read on, nothing answers although the wire returns what is sent: ignition off. */
        silentFrom: Infinity,
        /** The cable leaves the computer when this read is sent. */
        unplugAt: Infinity,
        /** What each answer takes. The runner slows the car down to have time to press something. */
        answerMs: 2,
        /** The cable leaves the computer now, with nothing being read. */
        unplug() { gone = true; sink?.lost(); },
        replug() { car.unplugAt = Infinity; gone = false; },
    };
    let gone = false;
    let sink = null;
    let turn = Promise.resolve();
    const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
    const framed = (body) => {
        const t = [0x32, body.length + 3, ...body];
        return Uint8Array.from([...t, t.reduce((x, b) => x ^ b, 0)]);
    };

    function answerTo(body) {
        if (body[0] === 0x06) {
            const [, segment, a, b, c, count] = body;
            const at = (a << 16) | (b << 8) | c;
            const mapped = segment === 0 && at + count <= image.length;
            return framed([0xa0, ...(mapped ? image.subarray(at, at + count) : new Uint8Array(count).fill(0xff))]);
        }
        if (body[0] === 0x53) return framed([0xa0, ...new TextEncoder().encode('FEP 7843260 SIEMENS 2F')]);
        return framed([0xa0]);
    }

    function receive(bytes) {
        car.telegrams.push([...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''));
        if (bytes[0] !== 0x32 || bytes[1] !== bytes.length || bytes.reduce((x, b) => x ^ b, 0) !== 0) {
            throw new Error(`the app sent something that is not a telegram: ${car.telegrams.at(-1)}`);
        }
        const body = bytes.subarray(2, -1);
        if (body[0] === 0x06) car.reads++;
        if (body[0] === 0x06 && car.reads === car.unplugAt) {
            gone = true;
            sink?.lost();
            return;
        }
        sink?.bytes(bytes);
        if (body[0] === 0x06 && car.still?.read === car.reads && sink) {
            const { bytes: hand } = sink;
            const mine = sink;
            const kept = [];
            mine.bytes = (b) => kept.push(b.slice());
            setTimeout(() => { mine.bytes = hand; for (const b of kept) hand(b); }, car.still.ms);
        }
        if (car.reads >= car.silentFrom) return;
        const delay = body[0] === 0x06 && car.late?.read === car.reads ? car.late.ms : car.answerMs;
        const to = sink;
        turn = turn.then(() => wait(delay)).then(() => {
            if (to !== sink) return;
            const answer = answerTo(body);
            // In two pieces, as a cable hands them over.
            to?.bytes(answer.subarray(0, 5));
            to?.bytes(answer.subarray(5));
        });
    }

    const lostError = () => new DOMException('The device has been lost.', 'NetworkError');

    /* The cable as a serial port: a computer. */
    const port = {
        readable: null, writable: null,
        async open(options) {
            if (gone) throw new DOMException('Failed to open serial port.', 'NetworkError');
            car.cable = 'serial';
            car.opened.push(options);
            port.readable = new ReadableStream({
                start(controller) {
                    sink = {
                        bytes: (b) => controller.enqueue(b.slice()),
                        lost: () => { sink = null; controller.error(lostError()); },
                    };
                },
            });
            port.writable = new WritableStream({ write: (chunk) => receive(new Uint8Array(chunk)) });
        },
        async close() { sink = null; port.readable = port.writable = null; },
        async setSignals() {},
        getInfo: () => ({ usbVendorId: 0x0403, usbProductId: 0x6001 }),
        addEventListener() {}, removeEventListener() {},
    };
    Object.defineProperty(navigator, 'serial', {
        configurable: true,
        value: { requestPort: async () => port, getPorts: async () => [], addEventListener() {}, removeEventListener() {} },
    });

    /* The same cable as an FTDI chip over WebUSB: a phone. */
    let held = [];
    let wake = null;
    const listeners = new Set();
    const device = {
        vendorId: 0x0403, productId: 0x6001, deviceVersionMajor: 6, opened: false,
        configuration: { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [
            { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 64 },
            { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 64 },
        ] } }] },
        async open() {
            if (gone) throw lostError();
            car.cable = 'usb';
            device.opened = true;
            sink = {
                bytes: (b) => { held.push(...b); wake?.(); },
                lost: () => { sink = null; wake?.(); for (const f of listeners) f({ device }); },
            };
        },
        async close() { device.opened = false; sink = null; held = []; },
        async selectConfiguration() {}, async claimInterface() {}, async releaseInterface() {}, async clearHalt() {},
        async controlTransferOut(setup) {
            car.opened.push(setup);
            if (setup.request === 0 && setup.value !== 2) held = [];
            return { status: 'ok' };
        },
        async transferOut(_endpoint, data) {
            if (gone) throw lostError();
            receive(new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data));
            return { status: 'ok' };
        },
        /** The chip answers when it has bytes, or with its two status bytes alone after 16 ms. */
        async transferIn() {
            if (gone) throw lostError();
            if (!held.length) await new Promise((done) => { wake = done; setTimeout(done, 16); });
            wake = null;
            if (gone) throw lostError();
            return { status: 'ok', data: new DataView(Uint8Array.from([0x01, 0x60, ...held.splice(0, 62)]).buffer) };
        },
    };
    Object.defineProperty(navigator, 'usb', {
        configurable: true,
        value: {
            getDevices: async () => [], requestDevice: async () => device,
            addEventListener: (_t, f) => listeners.add(f), removeEventListener: (_t, f) => listeners.delete(f),
        },
    });
}
