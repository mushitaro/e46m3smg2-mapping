#!/usr/bin/env node
/**
 * The app as a person uses it: the built site in Chromium, pressed through its buttons, with a simulated
 * car behind the browser's own cable API. Each step checks the data on its way: the telegrams on the
 * line, the numbers on the screen, the file that is saved, the row in the owner's cloud.
 *
 *     npm run e2e                  builds both variants, runs everything
 *     npm run e2e -- phone late    only the scenarios whose name has one of these words
 *
 * The car, its image, the definition and the gate are stand-ins (car.js, madeUpXdf.ts, server.mjs), so a
 * pass says that the app is whole, not that a vehicle answers. Screenshots and result.json: e2e-report/.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correctChecksum, verifyChecksum } from '@tsunagi/ds2-smg2';
import { parseXdf } from '@tsunagi/xdf-engine';
import { buildPracticeImage } from '@/lib/practiceEcu.ts';
import { madeUpXdf } from './madeUpXdf.ts';
import { serve } from './server.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPORT = join(ROOT, 'e2e-report');
const PORT = Number(process.env.E2E_PORT) || 4350;

// Playwright is not a dependency of the app: the one on the machine is used.
let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
    console.error('Playwright is not on this machine: npm i -g playwright && npx playwright install chromium');
    process.exit(2);
}

/** The practice image with every free byte of the window filled, so that no two blocks are alike. */
function makeImage() {
    const image = buildPracticeImage();
    let x = 0x2545f491;
    for (let i = 0x320e0; i < 0x37680; i++) {
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        image[i] = x & 0xff;
    }
    return correctChecksum(image, 'calibration').bytes;
}

const scenarios = [];
for (const file of readdirSync(new URL('./scenarios', import.meta.url)).sort()) {
    scenarios.push(...(await import(`./scenarios/${file}`)).scenarios);
}
const words = process.argv.slice(2).map((w) => w.toLowerCase());
const wanted = scenarios.filter((s) => !words.length || words.some((w) => s.name.toLowerCase().includes(w)));
const image = makeImage();
const item = parseXdf(madeUpXdf('full-512k')).items.find((i) => i.uniqueId === '0xD003');
const table = { address: item.z.data.address, count: item.z.data.rows * item.z.data.cols };
const carScript = `(${readFileSync(new URL('./car.js', import.meta.url), 'utf8')
    .replace(/^\/\*\*[\s\S]*?\*\/\s*/, '').replace(/;?\s*$/, '')})(${JSON.stringify(Buffer.from(image).toString('base64'))});`;

rmSync(REPORT, { recursive: true, force: true });
mkdirSync(REPORT, { recursive: true });
const sites = mkdtempSync(join(tmpdir(), 'smg2-e2e-'));
const browser = await chromium.launch();
const results = [];

for (const variant of ['production', 'preview']) {
    const list = wanted.filter((s) => (s.variant ?? 'production') === variant);
    if (!list.length) continue;
    const built = spawnSync(process.execPath, ['scripts/build.mjs', ...(variant === 'preview' ? ['--variant', 'preview'] : [])], { cwd: ROOT, encoding: 'utf8' });
    if (built.status !== 0) { console.error(built.stdout + built.stderr); process.exit(1); }
    const dir = join(sites, variant);
    cpSync(join(ROOT, 'out'), dir, { recursive: true });

    // Side by side: each has its own server, database, browser profile and car. Four at a time, because a
    // machine that is short of time answers late, and lateness is one of the things tested.
    const run = async (scenario) => {
        const number = wanted.indexOf(scenario) + 1;
        const port = PORT + number;
        const server = await serve({ root: ROOT, site: { dir, variant }, xdf: madeUpXdf, port });
        server.state.signedIn = scenario.signedIn === true;
        const contexts = [];
        const problems = [];
        const notes = [];
        const id = String(number).padStart(2, '0');
        const device = async () => {
            const context = await browser.newContext({
                locale: 'en-US', serviceWorkers: 'block', acceptDownloads: true,
                ...(scenario.phone ? {
                    viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true,
                    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
                } : { viewport: { width: 1440, height: 900 } }),
            });
            contexts.push(context);
            await context.addInitScript({ content: carScript });
            const page = await context.newPage();
            page.on('pageerror', (e) => problems.push(e.message));
            await page.goto(`http://localhost:${port}/`);
            return {
                page, image, table, xdf: madeUpXdf, phone: scenario.phone === true, server: server.state, anotherDevice: device,
                checksumOk: (bytes) => verifyChecksum(new Uint8Array(bytes), 'calibration', 0x32000)?.ok === true,
                say: (line) => notes.push(line),
                shot: (name) => page.screenshot({ path: join(REPORT, `${id}-${name}.png`) }),
            };
        };
        const at = Date.now();
        let error = null;
        let main = null;
        try {
            main = await device();
            await scenario.run(main);
            if (problems.length) throw new Error(`the page threw: ${problems.join('; ')}`);
        } catch (e) {
            error = e.message;
            await main?.shot('FAILED').catch(() => {});
        }
        for (const c of contexts) await c.close();
        server.close();
        results.push({ name: scenario.name, ok: !error, seconds: Math.round((Date.now() - at) / 100) / 10, notes, error });
        console.log(`${error ? 'FAIL' : 'ok  '} ${scenario.name}${notes.length ? ` (${notes.join('; ')})` : ''}${error ? `\n     ${error.split('\n').slice(0, 12).join('\n     ')}` : ''}`);
    };
    const queue = [...list];
    await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await run(queue.shift()); }));
}

await browser.close();
rmSync(sites, { recursive: true, force: true });
writeFileSync(join(REPORT, 'result.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(`e2e: ${results.length - failed} of ${results.length} passed`);
process.exit(failed || !results.length ? 1 : 0);
