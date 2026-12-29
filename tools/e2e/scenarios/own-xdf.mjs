/** The definition file is the person's own: asked for once, where the values will be. */
import assert from 'node:assert/strict';
import {
    TABLE, chooseXdf, connectAndProbe, expected, exportFiles, openTable, press, readDone, sees, shown, windowOf, xdfZone,
} from '../steps.mjs';

/** Nothing about the file may leave the device, and the app does not hold one to hand out. */
const askedFor = (t) => t.server.requests.filter((r) => /xdf|definition/.test(r));

export const scenarios = [
    {
        name: 'own XDF, computer: read without one, choose the wrong files, then the right one, and not be asked again',
        async run(t) {
            await connectAndProbe(t);
            await press(t, 'READ');
            await xdfZone(t).waitFor({ timeout: 60_000 });
            await sees(t, 'AWAITING XDF');
            await t.shot('asks');
            const { bin } = await exportFiles(t, 1);
            assert.ok(bin.bytes.equals(windowOf(t)), 'reading and saving work without it');

            await chooseXdf(t, '<!doctype html><html></html>');
            await sees(t, 'That is a web page. Choose the file itself.');
            await t.shot('web-page');
            await chooseXdf(t, t.xdf('full-512k'));
            await sees(t, /for the other image size/);
            assert.equal(await xdfZone(t).count(), 1);

            // The right one is dropped, on the empty part of the pane and not on the line.
            await xdfZone(t).evaluate((input, text) => {
                const pane = input.parentElement.parentElement;
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(new File([text], 'definition.xdf'));
                for (const type of ['dragover', 'drop']) pane.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
            }, t.xdf('partial-24k'));
            await xdfZone(t).waitFor({ state: 'detached' });
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), 'the values are there, in the same place');
            await t.shot('values');

            await t.page.reload();
            await t.page.getByRole('button', { name: /#1/ }).or(t.page.getByRole('button', { name: 'OPEN', exact: true })).first().click();
            await t.page.getByPlaceholder(/search/i).first().waitFor();
            assert.equal(await xdfZone(t).count(), 0, 'it is kept');
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t));
            assert.deepEqual(askedFor(t), []);
        },
    },
    {
        name: 'own XDF, phone: read, and choose the file on the way to the values',
        phone: true,
        async run(t) {
            await press(t, 'HUB');
            await connectAndProbe(t);
            await press(t, 'READ');
            await sees(t, 'AWAITING XDF', 60_000);
            await readDone(t);
            await t.shot('hub');
            await openTable(t);
            assert.deepEqual(await shown(t), expected(t), TABLE);
            assert.deepEqual(askedFor(t), []);
        },
    },
];
