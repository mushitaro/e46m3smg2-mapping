/**
 * The first-run dialog — the disclaimer and the notice — and what it holds back.
 *
 * The operator's decision of 2026-09-24 moved "what this preview sends, and why" from a page on m3
 * into the app; since the build opened (2026-12-02) the disclaimer stands with it, in front of
 * everyone. What makes it more than a dialog is that nothing is sent before it is answered — and that production, which sends nothing at all, shows nothing new. Both are pinned here
 * against the real send paths: this app's sync code and the canonical outbox behind it, with
 * `fetch` and IndexedDB replaced by recorders.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DiagnosticInput } from './diagnostics';
import type { SyncPayload } from './sync';

// Every test imports the modules afresh: the confirmation is module state, and so is the outbox.
beforeEach(() => {
    vi.resetModules();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

/** A page whose `app-variant` says `preview` — or, for production, a page that says nothing. */
function page(variant: 'preview' | null) {
    vi.stubGlobal('document', {
        querySelector: (selector: string) =>
            variant !== null && selector === 'meta[name="app-variant"]'
                ? { getAttribute: (name: string) => (name === 'content' ? variant : null) }
                : null,
    });
}

/** localStorage in memory, every read and write recorded. */
function storage(initial: Record<string, string> = {}) {
    const items = new Map(Object.entries(initial));
    const store = {
        getItem: vi.fn((key: string) => items.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => void items.set(key, String(value))),
        removeItem: vi.fn((key: string) => void items.delete(key)),
        clear: () => items.clear(),
        key: (index: number) => [...items.keys()][index] ?? null,
        get length() {
            return items.size;
        },
    };
    vi.stubGlobal('localStorage', store);
    return store;
}

/** localStorage as a locked-down browser can leave it: every call throws. */
function refusingStorage() {
    const refuse = () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, clear: refuse, key: refuse, length: 0 });
}

/**
 * Every request the page makes, as `METHOD path`. The gate answers as an active session for #TEST.
 * The device's clock, which the status call carries as `t` (the gate extends the session only with
 * it), is recorded as `t=<clock>`: that it is sent is pinned, what it reads is not.
 */
function network(state: 'active' | 'expired' = 'active') {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
        requests.push(`${init?.method ?? 'GET'} ${input.replace(/([?&]t=)\d+/, '$1<clock>')}`);
        const body = input.split('?')[0] === '/_gate/status' ? (state === 'active' ? { state, account_label: '#TEST' } : { state }) : { id: 'row' };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    return requests;
}

/** Just enough IndexedDB for the canonical outbox: a database per name, one autoincrement store. */
function indexedDb() {
    const databases = new Map<string, Map<number, Record<string, unknown>>>();
    let nextKey = 1;
    const request = <T,>(run: () => T) => {
        const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
        queueMicrotask(() => {
            try {
                req.result = run();
                req.onsuccess?.();
            } catch (error) {
                req.error = error;
                req.onerror?.();
            }
        });
        return req;
    };
    vi.stubGlobal('indexedDB', {
        open(name: string) {
            const req: { result?: unknown; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
                const fresh = !databases.has(name);
                if (fresh) databases.set(name, new Map());
                const rows = databases.get(name)!;
                const store = {
                    add: (value: Record<string, unknown>) => request(() => {
                        const key = nextKey++;
                        rows.set(key, { ...value, key });
                        return key;
                    }),
                    getAll: () => request(() => [...rows.values()]),
                    getAllKeys: () => request(() => [...rows.keys()]),
                    delete: (key: number) => request(() => void rows.delete(key)),
                    count: () => request(() => rows.size),
                };
                req.result = { createObjectStore: () => store, transaction: () => ({ objectStore: () => store }), close: () => {} };
                if (fresh) req.onupgradeneeded?.();
                req.onsuccess?.();
            });
            return req;
        },
    });
    return { rows: (name: string) => [...(databases.get(name)?.values() ?? [])] };
}

const SESSION: SyncPayload = {
    id: 'session-1', createdAt: 0, label: null, transport: 'practice', practice: true, appBuild: 'test',
    variant: 'partial-24k', byteLength: 0, sha256: '0'.repeat(64), segment: null, baseAddress: null,
    zbNumber: null, manufacturerData: null, checksumStored: null, chunkSize: null, exchanges: null,
    retries: null, elapsedMs: null, verifiedReread: null, imageGzB64: '', editsJson: null, logText: null,
};

const FAILED_READ: DiagnosticInput = {
    kind: 'read', ok: false, error: 'no answer at telegram 140', logLines: ['12:00:00.000  read'], trace: null,
};

describe('the preview notice', () => {
    it('stands in front of the preview until confirmed, and the confirmation is kept under a versioned key', async () => {
        page('preview');
        const kept = storage();
        const notice = await import('./previewNotice');
        expect(notice.NOTICE_KEY).toBe('preview-notice:v3');
        expect(notice.noticeRequired()).toBe(true);
        expect(notice.syncAllowed()).toBe(false);

        notice.confirmNotice();
        expect(kept.setItem).toHaveBeenCalledWith('preview-notice:v3', expect.any(String));
        expect(notice.noticeRequired()).toBe(false);
        expect(notice.syncAllowed()).toBe(true);
    });

    it('is not asked again while both keys are there — and is, for any other version of either', async () => {
        page('preview');
        storage({ 'preview-notice:v3': '2026-12-02T00:00:00.000Z', 'disclaimer:v1': '2026-12-02T00:00:00.000Z' });
        expect((await import('./previewNotice')).noticeRequired()).toBe(false);

        // Confirmed before the XDF became the reader's own to set: the new text has not been read.
        vi.resetModules();
        storage({ 'preview-notice:v2': '2026-12-02T00:00:00.000Z', 'disclaimer:v1': '2026-12-02T00:00:00.000Z' });
        expect((await import('./previewNotice')).noticeRequired()).toBe(true);
    });

    it('keeps the disclaimer only when asked to, so without the box it comes back next time', async () => {
        page('preview');
        const kept = storage();
        let notice = await import('./previewNotice');
        notice.confirmNotice();
        expect(notice.noticeRequired()).toBe(false);
        expect(kept.getItem('disclaimer:v1')).toBeNull();

        vi.resetModules();
        notice = await import('./previewNotice');
        expect(notice.noticeRequired()).toBe(true);
        expect(notice.syncAllowed()).toBe(false);
        notice.confirmNotice(true);

        vi.resetModules();
        expect((await import('./previewNotice')).noticeRequired()).toBe(false);
    });

    it('shows when storage cannot be read, and a confirmation still lets the owner through for the page', async () => {
        page('preview');
        refusingStorage();
        const notice = await import('./previewNotice');
        expect(notice.noticeRequired()).toBe(true);
        expect(() => notice.confirmNotice()).not.toThrow();
        expect(notice.noticeRequired()).toBe(false);
        expect(notice.syncAllowed()).toBe(true);
    });
});

describe('production', () => {
    it('shows nothing, allows nothing, and does not even read the key', async () => {
        page(null);
        const kept = storage();
        const notice = await import('./previewNotice');
        expect(notice.noticeRequired()).toBe(false);
        expect(notice.syncAllowed()).toBe(false);
        expect(kept.getItem).not.toHaveBeenCalled();
    });

    it('shows nothing when storage refuses, either', async () => {
        page(null);
        refusingStorage();
        expect((await import('./previewNotice')).noticeRequired()).toBe(false);
    });

    it('is the only condition the page puts the dialog up on', () => {
        // The dialog is drawn by one hook whose prerender answer is "no" and whose page answer is
        // noticeRequired() — false on production, tested above. Pinned at the source, the way the
        // chrome tests pin the copy rules, because a second mount or a different condition is
        // exactly the change that would put it on production without failing anything else.
        const notice = readFileSync(join(__dirname, 'previewNotice.ts'), 'utf8');
        expect(notice).toContain('useSyncExternalStore(subscribe, noticeRequired, () => false)');

        const source = readFileSync(join(__dirname, '..', 'app', 'page.tsx'), 'utf8');
        expect(source).toContain('const noticeOpen = usePreviewNoticeOpen();');
        expect(source.match(/<PreviewNoticeDialog\b/g)).toHaveLength(1);
        expect(source).toContain('{noticeOpen && <PreviewNoticeDialog onConfirm={confirmNotice} />}');
        expect(source).toMatch(/<main inert=\{noticeOpen\}/);
        expect(source).toContain('useCloud(preview && !noticeOpen)');
    });
});

describe('nothing is sent before the owner confirms', () => {
    it('makes no request from SYNC, SEND, the automatic record, the outbox or the cloud lists', async () => {
        page('preview');
        storage({ 'owner-sync:account': '#TEST' });
        const requests = network();
        const idb = indexedDb();
        const sync = await import('./sync');
        const diagnostics = await import('./diagnostics');

        expect(await sync.saveExtraction(SESSION)).toMatchObject({ ok: false, notSent: true, uploadedBytes: 0 });
        await diagnostics.recordDiagnostic(FAILED_READ);
        expect(await diagnostics.sendDiagnostic(FAILED_READ)).toMatchObject({ ok: false, queued: true });
        expect(await diagnostics.flushDiagnostics()).toBe(0);
        expect((await sync.listCloudSessions()).rows).toBeNull();
        expect((await sync.fetchCloudSession('session-1')).row).toBeNull();
        expect((await sync.deleteCloudSession('session-1')).ok).toBe(false);
        expect((await diagnostics.listCloudDiagnostics()).rows).toBeNull();
        expect((await diagnostics.deleteCloudDiagnostic('record-1')).ok).toBe(false);

        expect(requests).toEqual([]);
        // The two records wait where a record that could not go already waits.
        expect(idb.rows('smg2-outbox')).toHaveLength(2);
    });

    it('once confirmed, SYNC goes, and the record that waited goes with the first flush', async () => {
        page('preview');
        storage({ 'owner-sync:account': '#TEST' });
        const requests = network();
        const idb = indexedDb();
        const notice = await import('./previewNotice');
        const sync = await import('./sync');
        const diagnostics = await import('./diagnostics');

        await diagnostics.recordDiagnostic(FAILED_READ);
        expect(requests).toEqual([]);

        notice.confirmNotice();
        expect((await sync.saveExtraction(SESSION)).ok).toBe(true);
        expect(await diagnostics.flushDiagnostics()).toBe(1);
        // The gate is asked before each one: `ownerApi`, the outbox, `ownerApi`.
        expect(requests).toEqual([
            'GET /_gate/status?t=<clock>', 'POST /api/extractions',
            'GET /_gate/status?t=<clock>', 'GET /_gate/status?t=<clock>', 'POST /api/diagnostics',
        ]);
        expect(idb.rows('smg2-outbox')).toHaveLength(0);
    });

    it('never sends a record filed before any account was confirmed on this device', async () => {
        // A fresh device: no account was ever confirmed here, so there is nobody the record could
        // later go to, and it is not kept (`keep` in diagnostics.ts).
        page('preview');
        storage();
        const requests = network();
        const idb = indexedDb();
        const notice = await import('./previewNotice');
        const diagnostics = await import('./diagnostics');

        await diagnostics.recordDiagnostic(FAILED_READ);
        expect(idb.rows('smg2-outbox')).toHaveLength(0);
        notice.confirmNotice();
        expect(await diagnostics.flushDiagnostics()).toBe(0);
        expect(requests).toEqual(['GET /_gate/status?t=<clock>']);
        expect(idb.rows('smg2-outbox')).toHaveLength(0);
    });
});

describe('nothing is sent without a sign-in', () => {
    /** Everything the page calls, in the order a run through PRACTICE reaches it. */
    async function everything() {
        const sync = await import('./sync');
        const diagnostics = await import('./diagnostics');
        return {
            list: await sync.listCloudSessions(),
            records: await diagnostics.listCloudDiagnostics(),
            recorded: await diagnostics.recordDiagnostic(FAILED_READ),
            saved: await sync.saveExtraction(SESSION),
            sent: await diagnostics.sendDiagnostic(FAILED_READ),
            flushed: await diagnostics.flushDiagnostics(),
            fetched: await sync.fetchCloudSession('session-1'),
            deleted: await sync.deleteCloudSession('session-1'),
            deletedRecord: await diagnostics.deleteCloudDiagnostic('record-1'),
        };
    }

    it('makes no /api/ request at all, asks only the gate, and says that a sign-in is what it takes', async () => {
        page('preview');
        storage();
        const requests = network('expired');
        const idb = indexedDb();
        (await import('./previewNotice')).confirmNotice();

        const r = await everything();
        expect(requests.filter(q => !/^GET \/_gate\/status/.test(q))).toEqual([]);
        expect(requests.length).toBeGreaterThan(0);
        expect(r.saved).toMatchObject({ ok: false, expired: true, uploadedBytes: 0 });
        expect(r.sent).toMatchObject({ ok: false, expired: true, queued: false, uploadedBytes: 0 });
        expect(r.list).toEqual({ rows: null, expired: true });
        // Nobody ever signed in here: nothing is left waiting for whoever signs in first.
        expect(idb.rows('smg2-outbox')).toHaveLength(0);
    });

    it('keeps a lapsed owner’s records for them, still sending nothing', async () => {
        page('preview');
        storage({ 'owner-sync:account': '#TEST' });
        const requests = network('expired');
        const idb = indexedDb();
        (await import('./previewNotice')).confirmNotice();

        const r = await everything();
        expect(requests.filter(q => q.includes('/api/'))).toEqual([]);
        expect(r.sent).toMatchObject({ ok: false, queued: true });
        expect(idb.rows('smg2-outbox').map(row => row.account)).toEqual(['#TEST', '#TEST']);
    });

    it('signed in, the same run sends', async () => {
        page('preview');
        storage({ 'owner-sync:account': '#TEST' });
        const requests = network('active');
        indexedDb();
        (await import('./previewNotice')).confirmNotice();

        const r = await everything();
        expect(r.saved.ok).toBe(true);
        expect(r.sent.ok).toBe(true);
        expect(requests.filter(q => q.startsWith('POST /api/')).length).toBeGreaterThanOrEqual(3);
    });

    it('has one way out: only ownerApi.ts calls the API, and everything else goes through it', async () => {
        const { readdirSync } = await import('node:fs');
        const src = join(__dirname, '..');
        const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
            .filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f))
            .map(f => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join(src, f), 'utf8') }));
        const importsApi = files.filter(f => /import\s*\{[^}]*\bapi\b[^}]*\}\s*from\s*'[^']*owner-sync'/.test(f.text));
        expect(importsApi.map(f => f.name)).toEqual(['lib/ownerApi.ts']);
        // A path to the API written in code is either handed to ownerApi or it is a second way out.
        for (const f of files.filter(x => x.name !== 'lib/owner-sync.ts')) {
            for (const line of f.text.split('\n')) {
                if (/^\s*(\*|\/\/|\/\*)/.test(line) || !/['"`]\/api\//.test(line)) continue;
                expect(line, f.name).toMatch(/\bownerApi(<[^(]*>)?\(/);
            }
        }
    });

    it('is deployed open, and the first-run dialog does not depend on a sign-in', () => {
        const config = readFileSync(join(__dirname, '..', '..', 'wrangler.jsonc'), 'utf8');
        expect(config).toMatch(/"GATE_MODE"\s*:\s*"open"/);
        const notice = readFileSync(join(__dirname, 'previewNotice.ts'), 'utf8');
        expect(notice).not.toMatch(/gateStatus/);
    });
});

describe('the gate, as this app builds it', () => {
    /** One request through every handler in functions/_middleware.ts; the last `next` is the file. */
    async function through(path: string, env: Record<string, string>, cookie?: string) {
        // A variable path: the functions have their own tsconfig, and are not this project's to check.
        const module = '../../functions/_middleware';
        const { onRequest } = await import(/* @vite-ignore */ module) as { onRequest: ((ctx: unknown) => Promise<Response>)[] };
        vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
        const request = new Request(`http://localhost:5048${path}`, cookie ? { headers: { cookie } } : {});
        const data: Record<string, unknown> = {};
        const run = (i: number): Promise<Response> => (i === onRequest.length
            ? Promise.resolve(new Response('the file', { status: 200 }))
            : onRequest[i]({
                request, data, env: { M3_CLIENT_SECRET: 'x'.repeat(40), ...env },
                next: () => run(i + 1), waitUntil: () => {}, params: {}, functionPath: '',
            }));
        return (await run(0)).status;
    }
    const OPEN = { GATE_MODE: 'open' };
    const ANYONE = { GATE_DEV_ACCOUNT: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    /** Signed in, and named for the XDFs too. */
    const OWNER = { ...ANYONE, OWN_DEVICE_ACCOUNTS: ANYONE.GATE_DEV_ACCOUNT };

    it('opens the app to everyone, and only with the setting', async () => {
        expect(await through('/', OPEN)).toBe(200);
        expect(await through('/sw.js', OPEN)).toBe(200);
        expect(await through('/sw.js', {})).toBe(401);
    });

    const NOT_OURS = [
        ...['56', '57', '58', '59'].map(n => `/factory/Y78432${n}.0DA`),
        '/xdf/Siemens_SMG_II_510_24K.xdf', '/xdf/Siemens_SMG_II_510_512K.xdf',
        // The same files, spelled other ways.
        '/FACTORY/Y7843259.0DA', '//factory/Y7843259.0DA', '/%66actory/Y7843259.0DA', '/factory%2FY7843259.0DA',
        '/./xdf/Siemens_SMG_II_510_24K.xdf', '/%78df/Siemens_SMG_II_510_24K.xdf', '/xdf/Siemens_SMG_II_510_24K.xdf?x=1',
    ];

    it('gives the files that are not ours to a signed-in owner, and to nobody who opens their address', async () => {
        for (const path of NOT_OURS) {
            expect(await through(path, OPEN), path).toBe(401);
            expect(await through(path, { ...OPEN, ...OWNER }), path).toBe(200);
        }
    });

    it('gives the XDFs to the accounts named for them only; to any other signed-in owner they are not there', async () => {
        for (const path of [...NOT_OURS, ...SPELLED_AROUND]) {
            const xdf = /xdf|%78df|%58df|%58%44%46/i.test(path);
            for (const accounts of ['', 'aaaaaaaa, somebody-else']) {
                expect(await through(path, { ...OPEN, ...ANYONE, OWN_DEVICE_ACCOUNTS: accounts }), path).toBe(xdf ? 404 : 200);
            }
        }
    });

    // The same folders, spelled so that a prefix test on the decoded path does not see them. Each its own
    // test, so a failing guard says which spellings it lets out.
    const SPELLED_AROUND = [
        // A backslash, which the asset server reads as a slash.
        '/%5cfactory/Y7843259.0DA', '/%5Cxdf/a.xdf', '/%5c%5cfactory%5cY7843259.0DA', '/xdf%5ca.xdf', '/factory%5CY7843259.0DA',
        // Another folder first, and back out of it.
        '/x%2f..%2ffactory%2fY7843259.0DA', '/x/..%5cfactory%5cY7843259.0DA', '/x/..%2fxdf%2fa.xdf', '/.%2ffactory/Y7843259.0DA',
        // Case and escapes together.
        '/%5c%46aCt%4fRy%2FY7843259.0DA', '/x%2F%2e%2e%2F%58Df%5Ca.xdf', '/%58%44%46%5Ca.xdf',
        // An escape that is none: the rest of the path still says where it is.
        '/%zz/factory/Y7843259.0DA', '/factory/%', '/%66actory/%', '/%66actory/%zz', '/%5cxdf/%E3%81',
    ];
    for (const path of SPELLED_AROUND) {
        it(`keeps ${path} to a signed-in owner`, async () => {
            expect(await through(path, OPEN)).toBe(401);
            expect(await through(path, { ...OPEN, ...OWNER })).toBe(200);
        });
    }

    it('decodes once, as the asset server does: an escaped escape names no file and is left to its 404', async () => {
        for (const path of ['/%255cfactory/Y7843259.0DA', '/xdf%255ca.xdf']) expect(await through(path, OPEN), path).toBe(200);
    });

    it('nor to a sign-in without the right, one m3 ended, or while m3 cannot be asked', async () => {
        const answers: [string, () => Response | Promise<Response>, number][] = [
            ['the right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['owner_preview'] }), 200],
            ['no right', () => Response.json({ active: true, account_id: OWNER.GATE_DEV_ACCOUNT, scopes: ['account'] }), 401],
            ['ended', () => Response.json({ active: false }), 401],
            ['m3 down', () => Promise.reject(new Error('down')), 401],
        ];
        let n = 0;
        for (const [what, answer, status] of answers) {
            vi.stubGlobal('fetch', vi.fn(async () => answer()));
            // A token of its own each time: the gate remembers the ones it let in for a minute.
            const cookie = `__Host-owner=${'abcd'[n++].repeat(43)}`;
            expect(await through('/xdf/Siemens_SMG_II_510_24K.xdf', { ...OPEN, OWN_DEVICE_ACCOUNTS: OWNER.OWN_DEVICE_ACCOUNTS }, cookie), what).toBe(status);
            expect(await through('/factory/Y7843259.0DA', OPEN, cookie), what).toBe(status);
            expect(await through('/', OPEN, cookie), `${what}: the app itself`).toBe(200);
        }
    });

    it('lists every local file the deploy puts in, so none is served without being thought of', () => {
        const deploy = readFileSync(join(__dirname, '..', '..', 'scripts', 'deploy.mjs'), 'utf8');
        const block = /REQUIRED_LOCAL = \[([^\]]*)\]/.exec(deploy)![1];
        const files = [...block.matchAll(/'([^']+)'/g)].map(m => `/${m[1]}`);
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) expect(NOT_OURS, file).toContain(file);
    });
});

describe('the one line about MOROMI', () => {
    it('is in the CLOUD section, with the link to MESH, and nowhere else on screen', async () => {
        const { readdirSync } = await import('node:fs');
        const src = join(__dirname, '..');
        const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
            .filter(f => /\.tsx$/.test(f) && /\bacw\.work\(|\.work\(/.test(readFileSync(join(src, f), 'utf8')))
            .map(f => f.replaceAll('\\', '/'));
        expect(users).toEqual(['components/CloudPanel.tsx']);
        // Prose that names it: the notice (who the AI features are for) and this line. Not i18n.
        expect(readFileSync(join(__dirname, 'i18n.ts'), 'utf8')).not.toMatch(/MOROMI/);
    });
});

describe('the dialog', () => {
    it('says all of it, with one way on and the policy in a new tab', async () => {
        const { PreviewNoticeDialog } = await import('@/components/PreviewNoticeDialog');
        const { DISCLAIMER, NOTICE_TITLE, PREVIEW_NOTICE } = await import('./previewNotice');
        const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
        // Rendered as the prerender would, which is English (i18n's server snapshot).
        const html = renderToStaticMarkup(createElement(PreviewNoticeDialog, { onConfirm: () => {} }));

        expect(html).toContain('role="dialog"');
        expect(html).toContain('aria-modal="true"');
        expect(html).toContain(NOTICE_TITLE);
        for (const line of Object.values(PREVIEW_NOTICE.en)) expect(html).toContain(line);
        expect(html).toContain(DISCLAIMER.en.title);
        expect(html).toContain(escaped(DISCLAIMER.en.intro));
        for (const parts of DISCLAIMER.en.lines) {
            for (const part of parts) expect(html).toContain(typeof part === 'string' ? part : part.b);
        }
        // "The above" is the five lines: the notice is under the agree note, never over it.
        expect(html.indexOf(escaped(DISCLAIMER.en.agreeNote))).toBeGreaterThan(0);
        expect(html.indexOf(PREVIEW_NOTICE.en.open)).toBeGreaterThan(html.indexOf(escaped(DISCLAIMER.en.agreeNote)));
        expect(html).toContain(DISCLAIMER.en.dontShow);

        // The one way on, and nothing else: nothing closes it, and there is no language switch —
        // the browser decides (tsunagi-m-ux §13).
        const buttons = html.match(/<button\b[^>]*>.*?<\/button>/g) ?? [];
        expect(buttons).toHaveLength(1);
        expect(buttons[0]).toContain(escaped(DISCLAIMER.en.agree));
        expect(html).toMatch(
            /<a href="https:\/\/m3\.tsunagi\.app\/en\/privacy-policy#preview" target="_blank" rel="noopener noreferrer"/);
    });

    it('speaks of reads only, because this build cannot write', async () => {
        // m3's copy, shared by all five apps, said records follow "each read and write". This build
        // has no write path, and the notice may not claim to send records of something the app
        // cannot do. The day a write path lands this fails, and the notice, the policy's #preview
        // list and the key's version change together.
        const { CAPABILITIES } = await import('./version');
        const { PREVIEW_NOTICE } = await import('./previewNotice');
        expect(CAPABILITIES.canWriteToEcu).toBe(false);
        expect(Object.values(PREVIEW_NOTICE.ja).join('\n')).not.toMatch(/書き込|書込/);
        expect(Object.values(PREVIEW_NOTICE.en).join('\n')).not.toMatch(/\bwrit/i);
    });
});
