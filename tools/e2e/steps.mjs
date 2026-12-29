/** What a person does on the screen, one step each. The scenarios put them in order. */
import { readFileSync } from 'node:fs';

/** The made-up table that shows 5,357 bytes of the window one by one: a wrong block cannot hide in it. */
export const TABLE = 'Made up 0xD003';
export const WINDOW = 0x32000;

export const press = (t, name) => t.page.getByRole('button', { name, exact: true }).locator('visible=true').first().click({ timeout: 15_000 });
export const sees = (t, text, ms = 30_000) => t.page.getByText(text).locator('visible=true').first().waitFor({ timeout: ms });
export const car = (t, set) => t.page.evaluate((s) => Object.assign(window.__car, s), set);
export const carSays = (t) => t.page.evaluate(() => ({ telegrams: window.__car.telegrams, reads: window.__car.reads, cable: window.__car.cable, opened: window.__car.opened }));

export async function connectAndProbe(t) {
    await press(t, 'CONNECT');
    await press(t, 'PROBE');
    await t.page.getByRole('button', { name: 'READ', exact: true }).locator('visible=true').first().waitFor({ timeout: 15_000 });
}
export const readDone = (t, face = 'RE-READ') => t.page.getByRole('button', { name: face, exact: true }).locator('visible=true').first().waitFor({ timeout: 60_000 });

/** RE-READ, and wait for the new image: until then the old one is still on the screen. */
export async function reRead(t) {
    const before = (await carSays(t)).reads;
    await press(t, 'RE-READ');
    await t.page.waitForFunction((n) => window.__car.reads >= n + 410, before, { timeout: 60_000 });
    await readDone(t);
}

/** Where the app asks for the definition file, on a device that has none. */
export const xdfZone = (t) => t.page.locator('input[aria-label="CHOOSE .XDF"]');
export const chooseXdf = (t, text) => xdfZone(t).setInputFiles({ name: 'definition.xdf', mimeType: '', buffer: Buffer.from(text) });

export async function openTable(t) {
    // A phone shows one pane at a time: the list of items is behind MAP, the values in front of it.
    // MAP is also the name of a view of the values, above; the pane switch is the last on the page.
    if (t.phone) await t.page.getByRole('button', { name: 'MAP', exact: true }).locator('visible=true').last().click();
    // Picking an item folds the list there; this is the strip that brings it back.
    const folded = t.page.locator('button[title=TREE]:visible').first();
    if (t.phone && await folded.isVisible() && !(await t.page.getByPlaceholder(/search/i).first().isVisible())) await folded.click();
    const search = t.page.getByPlaceholder(/search/i).locator('visible=true').first();
    if (!(await search.isVisible()) && !(await xdfZone(t).count())) await press(t, 'CALIBRATION');
    // Where the app takes the person's own definition, that is asked for once, here.
    const own = xdfZone(t);
    if (await own.count()) await chooseXdf(t, t.xdf('partial-24k'));
    await search.fill(TABLE);
    await t.page.getByRole('button', { name: new RegExp(TABLE) }).locator('visible=true').first().click();
    if (t.phone) await press(t, 'HUB');
}
/** The table's numbers as the screen has them. */
export async function shown(t) {
    await t.page.locator('td.cursor-cell').first().waitFor({ timeout: 15_000 });
    return t.page.locator('td.cursor-cell').allInnerTexts().then((all) => all.map(Number));
}
export const expected = (t) => [...t.image.subarray(t.table.address, t.table.address + t.table.count)];

/** Presses EXPORT and gives back the files the browser saved. */
export async function exportFiles(t, count) {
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
export async function editFirstCell(t, value) {
    const cell = t.page.locator('td.cursor-cell').first();
    await cell.click();
    await cell.click();
    await t.page.keyboard.press('ControlOrMeta+a');
    await t.page.keyboard.type(String(value));
    await t.page.keyboard.press('Enter');
    await t.page.waitForTimeout(900); // the edit store writes a moment after the last edit
}
export const windowOf = (t) => Buffer.from(t.image.subarray(WINDOW, WINDOW + 0x6000));

