/**
 * The definition files: which a device accepts, where it reads them from, and whom the server gives
 * them to.
 *
 * What a wrong answer costs: an address one item off still decodes to a plausible number, and the file
 * saved from it goes into a gearbox; a server that answers the wrong account hands out work that is not
 * ours. The XDFs here are made up. With the real ones in public/xdf/ the last test opens them too.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet, onRequestPost } from '../../../functions/api/definitions/index';
import { madeUpXdf } from '../../../tools/e2e/madeUpXdf';
import type { StoredXdf } from './store';

const ROOT = join(__dirname, '..', '..', '..');
const SMALL = madeUpXdf('partial-24k');
const FULL = madeUpXdf('full-512k');
/** Which definitions this device cannot open. */
const missing = async (defs: typeof import('../definitions')) => (await Promise.all((['partial-24k', 'full-512k'] as const).map(
    async v => (await defs.loadDefinition(v).then(() => null, (e: Error) => e))?.name === 'DefinitionMissing' ? [v] : []))).flat();
const ME = 'account-0001', OTHER = 'account-0002';

// One device's storage, in place of IndexedDB.
let device: Map<string, StoredXdf>;
vi.mock('./store', () => ({
    readXdf: async (origin: string, variant: string) => device.get(`${origin}:${variant}`) ?? null,
    writeXdf: async (origin: string, variant: string, record: object) => {
        device.set(`${origin}:${variant}`, { ...record, key: `${origin}:${variant}`, savedAt: 0 } as StoredXdf);
    },
}));

// The list of real editions is filled on the machine that has the files; the files here are made up.
vi.mock('./editions.json', () => ({ default: [] }));

interface Statement { all(...v: unknown[]): unknown[]; get(...v: unknown[]): unknown; run(...v: unknown[]): { changes: number | bigint } }
interface Database { exec(sql: string): void; prepare(sql: string): Statement }
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => Database };

type Api = (owner: string | null, url: string, init?: RequestInit) => Promise<Response>;

/** The real migration and the real handlers, behind the few D1 calls they make. */
function server(accounts = `account-9999, ${ME}`): Api {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(join(ROOT, 'migrations', '0005_definitions.sql'), 'utf8'));
    const env = {
        OWN_DEVICE_ACCOUNTS: accounts,
        RUNS_DB: {
            prepare: (sql: string) => ({
                bind: (...v: unknown[]) => ({
                    all: async () => ({ results: db.prepare(sql).all(...v) }),
                    first: async () => db.prepare(sql).get(...v) ?? null,
                    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...v).changes) } }),
                }),
            }),
        },
    };
    return (owner, url, init = {}) => (init.method === 'POST' ? onRequestPost : onRequestGet)({
        request: new Request(`https://x${url}`, init), env, data: owner ? { owner: { id: owner, label: '#TEST' } } : {},
    } as never) as Promise<Response>;
}

/** This device in the ACW build, as `account`, against `api`. `carried`: the build has the files. */
function open(api: Api, account: string | null, { carried = false, offline = false } = {}) {
    const asked: string[] = [];
    vi.stubGlobal('document', { querySelector: () => ({ getAttribute: () => 'preview' }) });
    const items = new Map<string, string>([['preview-notice:v3', 'x'], ['disclaimer:v1', 'x']]);
    if (account) items.set('owner-sync:account', '#TEST');
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit): Promise<Response> => {
        asked.push(`${init?.method ?? 'GET'} ${url.split('&')[0].replace(/\?t=\d+/, '')}`);
        if (offline) throw new TypeError('Failed to fetch');
        if (url.startsWith('/_gate/')) return Response.json(account ? { state: 'active', account_label: '#TEST' } : { state: 'expired' });
        if (url.startsWith('/xdf/')) {
            if (!account) return new Response('', { status: 401 });
            if (!carried || account !== ME) return new Response('', { status: 404 });
            return new Response(url.includes('24K') ? SMALL : FULL);
        }
        return api(account, url, init);
    });
    return asked;
}

beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    device = new Map();
});

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const post = (part: string, text: string, revision = 1) => ({
    method: 'POST', body: JSON.stringify({ part, revision, sha256: sha(text), dataGz: Buffer.from(gzipSync(text)).toString('base64') }),
});

describe('the port', () => {
    it('is the shared one, byte for byte (canonical copy: src/lib/material/port.ts of the TUNER)', () => {
        expect(sha(readFileSync(join(__dirname, 'port.ts'), 'utf8').replaceAll('\r', '')))
            .toBe('c3a38be515575788e2597a8afdde318cbcbc6b0a7aed20915ae9c9c09efebfa2');
    });
});

describe('which file is accepted', () => {
    const problem = async (text: string, editions: string[] = []) => {
        const { openXdf } = await import('./xdfFile');
        return openXdf(text, editions).then(o => o.variant, (e: { problem?: string }) => e.problem ?? e);
    };
    it('tells the two lengths apart by what is in the file, not by its name', async () => {
        expect(await problem(SMALL)).toBe('partial-24k');
        expect(await problem(FULL)).toBe('full-512k');
    });
    it('is the listed edition, whatever its line ends; one changed address is another', async () => {
        expect(await problem(SMALL.replaceAll('\n', '\r\n'), [sha(SMALL)])).toBe('partial-24k');
        expect(await problem(SMALL.replace('Made up 0xD001', 'Made up 0xD009'), [sha(SMALL)])).toBe('other-edition');
    });
    it('without a list, refuses a file that is not the definition the corrections were made for', async () => {
        const { SMG2_OVERLAY } = await import('../smg2-catalog');
        const patch = SMG2_OVERLAY.entries.find(e => e.op === 'patch' && e.was.address !== undefined);
        const at = patch?.op === 'patch' ? patch.was.address! : 0;
        expect(at).toBeGreaterThan(0);
        const moved = SMALL.replaceAll(`mmedaddress="0x${at.toString(16).toUpperCase()}"`, `mmedaddress="0x${(at + 1).toString(16).toUpperCase()}"`);
        expect(moved).not.toBe(SMALL);
        expect(await problem(moved)).toBe('other-edition');
        expect(await problem(SMALL.replace(/<XDFCONSTANT uniqueid="0xE100">.*\n/, ''))).toBe('other-edition');
        expect(await problem(SMALL.replace('offset="204800"', 'offset="204801"'))).toBe('other-edition');
        expect(await problem(SMALL.slice(0, -40))).toBe('other-edition');
    });
    it('names a saved web page as one, and anything else as not a definition', async () => {
        expect(await problem('<!DOCTYPE html><html>')).toBe('web-page');
        expect(await problem('hello')).toBe('not-a-definition');
    });
});

describe('a device with nobody signed in', () => {
    it('is told which file is missing, asks the server nothing, and opens it once set', async () => {
        const asked = open(server(), null);
        const definitions = await import('../definitions');
        const { loadDefinition } = definitions;
        const { setXdfFile } = await import('./sources');
        expect(await missing(definitions)).toEqual(['partial-24k', 'full-512k']);
        await expect(loadDefinition('partial-24k')).rejects.toMatchObject({ name: 'DefinitionMissing' });

        expect(await setXdfFile(new Blob([SMALL]))).toBe('partial-24k');
        expect(await missing(definitions)).toEqual(['full-512k']);
        const loaded = await loadDefinition('partial-24k');
        expect(loaded.definition.items.length).toBeGreaterThan(111);
        expect(loaded.file).toBe('Siemens_SMG_II_510_24K.xdf');
        expect(asked).toEqual([]);
    });
    it('keeps nothing of a file it refuses', async () => {
        open(server(), null);
        const { setXdfFile } = await import('./sources');
        await expect(setXdfFile(new Blob(['hello']))).rejects.toMatchObject({ problem: 'not-a-definition' });
        expect(device.size).toBe(0);
    });
    it('does not open a damaged copy, and asks for the file again', async () => {
        open(server(), null);
        const { setXdfFile } = await import('./sources');
        await setXdfFile(new Blob([SMALL]));
        device.set('file:partial-24k', { ...device.get('file:partial-24k')!, text: SMALL.replace('Made up 0xD001', 'Made up 0xD009') });
        const definitions = await import('../definitions');
        expect(await missing(definitions)).toContain('partial-24k');
        await setXdfFile(new Blob([SMALL]));
        expect(await missing(definitions)).not.toContain('partial-24k');
    });
});

describe('one account, several devices', () => {
    const fresh = async (...args: Parameters<typeof open>) => {
        vi.resetModules();
        const asked = open(...args);
        const { syncOwnDevices } = await import('./ownDevices');
        return { asked, result: await syncOwnDevices(), definitions: await import('../definitions') };
    };

    it('the first device fills the store from the build; the next gets both files with nothing pressed, and opens them offline', async () => {
        const api = server();
        expect((await fresh(api, ME, { carried: true })).result).toBe('updated');

        device = new Map();
        const phone = await fresh(api, ME);
        expect(phone.result).toBe('updated');
        expect([...device.keys()].sort()).toEqual(['account:full-512k', 'account:partial-24k']);
        expect(await missing(phone.definitions)).toEqual([]);

        const again = await fresh(api, ME);
        expect(again.result).toBe('current');
        expect(again.asked.filter(a => a.includes('part=') || a.startsWith('POST'))).toEqual([]);

        const garage = await fresh(api, ME, { offline: true });
        expect(garage.result).toBe('unreachable');
        expect(await missing(garage.definitions)).toEqual([]);
        expect((await garage.definitions.loadDefinition('full-512k')).variant).toBe('full-512k');
    });

    it('an account that is not named gets nothing, sends nothing, and can set its own file', async () => {
        const api = server();
        await fresh(api, ME, { carried: true });
        device = new Map();
        const other = await fresh(api, OTHER, { carried: true });
        expect(other.result).toBe('not-named');
        expect(device.size).toBe(0);
        expect(await missing(other.definitions)).toEqual(['partial-24k', 'full-512k']);
        expect(other.asked.filter(a => a.startsWith('POST'))).toEqual([]);
    });

    it('never sends a file a person set', async () => {
        open(server(), ME);
        await (await import('./sources')).setXdfFile(new Blob([SMALL]));
        const mine = await fresh(server(), ME);
        expect(mine.result).toBe('current');
        expect(mine.asked.filter(a => a.startsWith('POST'))).toEqual([]);
    });

    it('brings the account’s copy again when the one here is damaged', async () => {
        const api = server();
        await fresh(api, ME, { carried: true });
        device.set('account:full-512k', { ...device.get('account:full-512k')!, text: FULL.slice(0, 5000) });
        const again = await fresh(api, ME);
        expect(again.result).toBe('updated');
        expect(await missing(again.definitions)).toEqual([]);
    });

    it('does not let a damaged download take the place of anything', async () => {
        const api = server();
        await api(ME, '/api/definitions', { ...post('partial-24k', SMALL), body: JSON.stringify({ part: 'partial-24k', revision: 1, sha256: sha('x'), dataGz: Buffer.from(gzipSync(SMALL)).toString('base64') }) });
        expect((await fresh(api, ME)).result).toBe('unreachable');
        expect(device.size).toBe(0);
    });
});

describe('whom the server answers', () => {
    it('nobody signed in: 401; an account not named: 404, to read and to store', async () => {
        const api = server();
        for (const init of [{}, post('partial-24k', SMALL)]) {
            expect((await api(null, '/api/definitions', init)).status).toBe(401);
            expect((await api(OTHER, '/api/definitions', init)).status).toBe(404);
            expect((await api('account-000', '/api/definitions', init)).status).toBe(404);
            expect((await server('')(ME, '/api/definitions', init)).status).toBe(404);
        }
    });
    it('keeps one account’s copy from another named one', async () => {
        const api = server(`${ME},${OTHER}`);
        await api(ME, '/api/definitions', post('partial-24k', SMALL));
        expect(await (await api(OTHER, '/api/definitions')).json()).toEqual({ parts: [] });
        expect((await api(OTHER, '/api/definitions?part=partial-24k')).status).toBe(404);
    });
    it('never puts an older revision over a newer one, and refuses what is not a definition part', async () => {
        const api = server();
        const stored = async (init: RequestInit) => (await (await api(ME, '/api/definitions', init)).json() as { stored: boolean }).stored;
        expect(await stored(post('partial-24k', SMALL, 2))).toBe(true);
        expect(await stored(post('partial-24k', FULL, 1))).toBe(false);
        expect(await (await api(ME, '/api/definitions?part=partial-24k')).json()).toMatchObject({ sha256: sha(SMALL) });
        expect((await api(ME, '/api/definitions', post('factory', SMALL))).status).toBe(400);
        expect((await api(ME, '/api/definitions', { method: 'POST', body: 'null' })).status).toBe(400);
    });
});

const REAL = ['24K', '512K'].map(size => join(ROOT, 'public', 'xdf', `Siemens_SMG_II_510_${size}.xdf`));
describe.skipIf(!REAL.every(existsSync))('the real files, where this machine has them', () => {
    it('are accepted by what was measured of them', async () => {
        const { openXdf } = await import('./xdfFile');
        const found = await Promise.all(REAL.map(async path => (await openXdf(readFileSync(path, 'utf8'), [])).variant));
        expect(found).toEqual(['partial-24k', 'full-512k']);
    });
});
