/** What a person does, in the order they do it, and what has to have happened to the data by then. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** The made-up table that shows 5,357 bytes of the window one by one: a wrong block cannot hide in it. */
const TABLE = 'Made up 0xD003';
const WINDOW = 0x32000;

const press = (t, name) => t.page.getByRole('button', { name, exact: true }).locator('visible=true').first().click({ timeout: 15_000 });
const sees = (t, text, ms = 30_000) => t.page.getByText(text).locator('visible=true').first().waitFor({ timeout: ms });
const car = (t, set) => t.page.evaluate((s) => Object.assign(window.__car, s), set);
const carSays = (t) => t.page.evaluate(() => ({ telegrams: window.__car.telegrams, reads: window.__car.reads, cable: window.__car.cable, opened: window.__car.opened }));

async function connectAndProbe(t) {
    await press(t, 'CONNECT');
    await press(t, 'PROBE');
    await t.page.getByRole('button', { name: 'READ', exact: true }).locator('visible=true').first().waitFor({ timeout: 15_000 });
}
const readDone = (t, face = 'RE-READ') => t.page.getByRole('button', { name: face, exact: true }).locator('visible=true').first().waitFor({ timeout: 60_000 });

/** RE-READ, and wait for the new image: until then the old one is still on the screen. */
async function reRead(t) {
    const before = (await carSays(t)).reads;
    await press(t, 'RE-READ');
    await t.page.waitForFunction((n) => window.__car.reads >= n + 410, before, { timeout: 60_000 });
    await readDone(t);
}

async function openTable(t) {
    // A phone shows one pane at a time: the list of items is behind MAP, the values in front of it.
    // MAP is also the name of a view of the values, above; the pane switch is the last on the page.
    if (t.phone) await t.page.getByRole('button', { name: 'MAP', exact: true }).locator('visible=true').last().click();
    // Picking an item folds the list there; this is the strip that brings it back.
    const folded = t.page.locator('button[title=TREE]:visible').first();
    if (t.phone && !(await t.page.getByPlaceholder(/search/i).first().isVisible())) await folded.click({ timeout: 5000 });
    const search = t.page.getByPlaceholder(/search/i).locator('visible=true').first();
    if (!(await search.isVisible().catch(() => false))) await press(t, 'CALIBRATION');
    await search.fill(TABLE);
    await t.page.getByRole('button', { name: new RegExp(TABLE) }).locator('visible=true').first().click();
    if (t.phone) await press(t, 'HUB');
}
/** The table's numbers as the screen has them. */
async function shown(t) {
    await t.page.locator('td.cursor-cell').first().waitFor({ timeout: 15_000 });
    return t.page.locator('td.cursor-cell').allInnerTexts().then((all) => all.map(Number));
}
const expected = (t) => [...t.image.subarray(t.table.address, t.table.address + t.table.count)];

/** Presses EXPORT and gives back the files the browser saved. */
async function exportFiles(t, count) {
    const files = [];
    const got = new Promise((done) => {
        t.page.on('download', async (d) => {
            files.push({ name: d.suggestedFilename(), bytes: readFileSync(await d.path()) });
            if (files.length === count) done();
        });
    });
    await press(t, 'EXPORT');
    await Promise.race([got, new Promise((_, no) => { setTimeout(() => no(new Error(`EXPORT saved ${files.length} of ${count} files`)), 15_000); })]);
    t.page.removeAllListeners('download');
    return { bin: files.find((f) => f.name.endsWith('.bin')), txt: files.find((f) => f.name.endsWith('.txt')) };
}
async function editFirstCell(t, value) {
    const cell = t.page.locator('td.cursor-cell').first();
    await cell.click();
    await cell.click();
    await t.page.keyboard.press('ControlOrMeta+a');
    await t.page.keyboard.type(String(value));
    await t.page.keyboard.press('Enter');
    await t.page.waitForTimeout(900); // the edit store writes a moment after the last edit
}
const windowOf = (t) => Buffer.from(t.image.subarray(WINDOW, WINDOW + 0x6000));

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
        name: 'computer: STOP half way, keep what came, read again',
        async run(t) {
            await connectAndProbe(t);
            await car(t, { answerMs: 25 });
            await press(t, 'READ');
            await t.page.waitForTimeout(1500);
            await press(t, 'STOP');
            await readDone(t);
            await sees(t, /Stopped\. [\d,]+ bytes arrived and were kept/);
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
            await sees(t, /The SMG II did not answer.*bytes arrived and were kept/, 40_000);
            await t.shot('silent');
            // Still off: not one byte comes, and that has to be said too.
            await t.page.getByRole('button', { name: 'DISMISS' }).click();
            await press(t, 'RE-READ');
            await sees(t, /The SMG II did not answer/, 40_000);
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
            await sees(t, /The cable was unplugged.*bytes arrived and were kept/);
            await t.shot('unplugged');
            await t.page.evaluate(() => window.__car.replug());
            await press(t, 'CONNECT');
            await press(t, 'PROBE');
            await reRead(t);
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t));

            // And with nothing being read: the keep-alive finds out, and the image stays on the screen.
            await t.page.evaluate(() => window.__car.unplug());
            await sees(t, /The cable was unplugged/);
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
            await sees(t, /The cable was unplugged.*bytes arrived and were kept/);
            await t.shot('unplugged');
            await t.page.evaluate(() => window.__car.replug());
            await press(t, 'HUB');
            await press(t, 'CONNECT');
            await press(t, 'PROBE');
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
