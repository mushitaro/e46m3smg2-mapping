/** From CONNECT to the saved file and the owner's cloud, and everything that can happen to the line. */
import assert from 'node:assert/strict';
import {
    TABLE, WINDOW, press, sees, car, carSays, connectAndProbe, readDone, reRead, openTable, shown, expected, exportFiles, editFirstCell, windowOf,
} from '../steps.mjs';

export const scenarios = [
    {
        name: 'computer: connect, probe, read twice, see the values, edit, save the file, open it again tomorrow',
        async run(t) {
            await connectAndProbe(t);
            await press(t, 'READ');
            await readDone(t);
            const { telegrams, reads, cable, opened } = await carSays(t);
            t.say(`${telegrams.length} telegrams, ${reads} of them reads`);
            assert.equal(cable, 'serial');
            assert.deepEqual([opened[0].baudRate, opened[0].dataBits, opened[0].parity, opened[0].stopBits], [9600, 8, 'even', 1]);
            assert.ok(telegrams.every((x) => ['06', '53', '9e'].includes(x.slice(4, 6))), 'only reads, the maker\'s data and keep-alives went out');
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), 'the screen shows the bytes of the car');
            await t.shot('values');

            const before = telegrams.length;
            await t.page.waitForTimeout(4500);
            const idle = (await carSays(t)).telegrams.slice(before);
            assert.ok(idle.length >= 2 && idle.every((x) => x === '32049ea8'), `the session is kept open while nothing is asked: ${idle}`);

            const edited = (t.image[t.table.address] + 7) % 200;
            await editFirstCell(t, edited);
            assert.equal((await shown(t))[0], edited);
            const { bin, txt } = await exportFiles(t, 2);
            const want = windowOf(t);
            want[t.table.address - WINDOW] = edited;
            const differs = [...bin.bytes].flatMap((b, i) => (b === want[i] ? [] : [i]));
            assert.equal(bin.bytes.length, 0x6000);
            assert.ok(differs.every((i) => i === 0x80 || i === 0x81), `the file is the car's bytes, the edit and the checksum: ${differs}`);
            assert.ok(t.checksumOk(bin.bytes), 'the checksum in the file is right');
            assert.match(bin.name, /PARTIAL24K.*CRCOK\.bin$/);
            assert.ok(txt.bytes.toString().includes(TABLE), 'the note beside it names what was edited');

            await press(t, 'DISCONNECT');
            const closed = (await carSays(t)).telegrams.length;
            await t.page.waitForTimeout(3000);
            assert.equal((await carSays(t)).telegrams.length, closed, 'nothing is sent after DISCONNECT');

            await t.page.reload();
            await press(t, 'STARTUP');
            await sees(t, '#1');
            await t.page.getByRole('button', { name: /#1/ }).or(t.page.getByRole('button', { name: 'OPEN', exact: true })).first().click();
            await openTable(t);
            const again = await shown(t);
            assert.equal(again[0], edited, 'the edit is there after a reload');
            assert.deepEqual(again.slice(1), expected(t).slice(1));
        },
    },
    {
        name: 'computer: one answer comes 2.6 s late in the middle of a read',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { late: { read: (await carSays(t)).reads + 90, ms: 2600 } });
            await press(t, 'READ');
            await readDone(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), 'no value belongs to another address');
            const { bin } = await exportFiles(t, 2);
            assert.ok(bin.bytes.equals(windowOf(t)), 'the file is the car\'s bytes');
            await press(t, 'STARTUP');
            await sees(t, /\(\d+ exchanges, [1-9]\d* retr/);
        },
    },
    {
        name: 'computer: it stands still for 6 s in the middle of a read, and reads on',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { still: { read: (await carSays(t)).reads + 90, ms: 6000 } });
            await press(t, 'READ');
            await readDone(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), 'no value belongs to another address');
            const { bin } = await exportFiles(t, 2);
            assert.ok(bin.bytes.equals(windowOf(t)), 'the file is the car\'s bytes');
        },
    },
    {
        name: 'computer: STOP half way, keep what came, read again',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { answerMs: 25 });
            await press(t, 'READ');
            await t.page.waitForTimeout(1500);
            await press(t, 'STOP');
            await readDone(t);
            // A decision, not a fault: what was kept is on the screen, and nothing is red.
            await sees(t, /[\d,]+ bytes\. Neither MS4X definition/);
            assert.equal(await t.page.locator('.text-red-400:visible', { hasText: /\w{3,} \w+ \w+/ }).count(), 0);
            await t.shot('stopped');
            const { bin } = await exportFiles(t, 1);
            t.say(`${bin.bytes.length} bytes kept`);
            assert.ok(bin.bytes.length > 0 && bin.bytes.length < 0x6000 && bin.bytes.length % 120 === 0);
            assert.ok(bin.bytes.equals(windowOf(t).subarray(0, bin.bytes.length)), 'what came is right');
            assert.match(bin.name, /RAW\d+B/, 'and the name says that it is not a whole image');
            await car(t, { answerMs: 2 });
            await reRead(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t));
        },
    },
    {
        name: 'computer: the ignition goes off during a read, and on again',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { silentFrom: (await carSays(t)).reads + 50 });
            await press(t, 'READ');
            await sees(t, /No answer from the SMG II/, 40_000);
            await t.shot('silent');
            // Still off: not one byte comes, and that has to be said too.
            await press(t, 'RE-READ');
            await sees(t, 'READING');
            await sees(t, /No answer from the SMG II/, 40_000);
            await t.shot('still-silent');
            await car(t, { silentFrom: Infinity });
            await reRead(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), 'the next read is not touched by the failed one');
        },
    },
    {
        name: 'computer: the cable is pulled out during a read, and put back',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { unplugAt: (await carSays(t)).reads + 50 });
            await press(t, 'READ');
            await sees(t, /The cable came loose/);
            await t.shot('unplugged');
            await t.page.evaluate(() => window.__car.replug());
            // Two presses: the car has not changed, so it is not probed again.
            await press(t, 'CONNECT');
            await reRead(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t));

            // And with nothing being read: the keep-alive finds out, and the image stays on the screen.
            await t.page.evaluate(() => window.__car.unplug());
            await sees(t, /The cable came loose/);
            await t.page.getByRole('button', { name: 'CONNECT', exact: true }).locator('visible=true').first().waitFor();
            assert.deepEqual(await shown(t), expected(t));
        },
    },
    {
        name: 'phone: the same over WebUSB, with one late answer, and the cable pulled out',
        phone: true,
        async run(t) {
            await press(t, 'HUB');
            await connectAndProbe(t);
            await car(t, { late: { read: (await carSays(t)).reads + 90, ms: 2600 } });
            await press(t, 'READ');
            await t.page.waitForFunction(() => window.__car.reads > 430, null, { timeout: 60_000 });
            assert.equal((await carSays(t)).cable, 'usb', 'Android goes to WebUSB although Web Serial is there');
            await t.shot('read');
            await openTable(t);
            await t.shot('table');
            assert.deepEqual(await shown(t), expected(t));

            await car(t, { unplugAt: (await carSays(t)).reads + 50 });
            await press(t, 'RE-READ');
            await sees(t, /The cable came loose/);
            await t.shot('unplugged');
            await t.page.evaluate(() => window.__car.replug());
            await press(t, 'HUB');
            // Two presses: the car has not changed, so it is not probed again.
            await press(t, 'CONNECT');
            await reRead(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t));
        },
    },
    {
        name: 'ACW, not signed in: read and save the file, and nothing is sent',
        variant: 'preview',
        async run(t) {
            await t.page.getByRole('button', { name: /Agree & Continue/ }).click();
            await connectAndProbe(t);
            await press(t, 'READ');
            await t.page.getByRole('button', { name: 'EXPORT', exact: true }).locator('visible=true').first().waitFor({ timeout: 60_000 });
            const { bin } = await exportFiles(t, 1);
            assert.ok(bin.bytes.equals(windowOf(t)));
            await t.page.waitForTimeout(1500);
            assert.deepEqual(t.server.requests.filter((r) => r.includes('/api/')), []);
        },
    },
    {
        name: 'ACW, signed in: read, edit, SYNC, and open it on another device',
        variant: 'preview',
        signedIn: true,
        async run(t) {
            await t.page.getByRole('button', { name: /Agree & Continue/ }).click();
            await connectAndProbe(t);
            await press(t, 'READ');
            await readDone(t, 'SYNC');
            await openTable(t);
            const edited = (t.image[t.table.address] + 7) % 200;
            await editFirstCell(t, edited);
            await press(t, 'SYNC');
            await readDone(t);
            const row = t.server.db.prepare('SELECT * FROM extractions').get();
            const { gunzipSync } = await import('node:zlib');
            assert.equal(row.owner, 'test-owner');
            assert.ok(gunzipSync(Buffer.from(row.image_gz_b64, 'base64')).equals(windowOf(t)), 'the row holds the bytes as they came off the car');
            assert.deepEqual([row.exchanges, row.retries, row.verified_reread, row.byte_length], [205, 0, 1, 0x6000]);
            assert.ok(JSON.parse(row.edits_json)[0].cells.length === 1, 'and the edit beside them');

            const other = await t.anotherDevice();
            await other.page.getByRole('button', { name: /Agree & Continue/ }).click();
            await press(other, 'RESTORE');
            await openTable(other);
            const there = await shown(other);
            assert.equal(there[0], edited);
            assert.deepEqual(there.slice(1), expected(t).slice(1));
            await other.shot('restored');
        },
    },
];
