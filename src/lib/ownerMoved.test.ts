import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { onRequestGet as listExtractions, onRequestPost as saveExtraction } from '../../functions/api/extractions/index';
import { onRequestGet as getExtraction } from '../../functions/api/extractions/[id]';
import { onRequestGet as listDiagnostics } from '../../functions/api/diagnostics/index';

/**
 * The operator's rows are found under the account id the gate gives today (migrations/0004).
 *
 * Since identity moved to M's platform (2026-11-27) the gate puts the platform's id on every
 * request, and the operator's m3 account was joined onto it; the rows saved before were filed under
 * the m3 id (0003), and every handler asks `owner = ?`. Nothing failed loudly: the cloud list was
 * empty, a restore was a 404, saving the same session again a 409.
 *
 * The store is filled as it stood before 0004 (the operator's rows under the old id, someone
 * else's beside them, one with the same calibration), the migrations from 0004 on are applied, and
 * the real handlers are asked as the gate would ask them. Without 0004 every check below fails.
 */

/** The operator's account on m3 until 2026-11-27, and the one on the platform it was joined onto. */
const OLD = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
const NEW = '50e199f8-22c8-4201-b3d8-ea2b15d0d715';
const OTHER = 'other000-0000-4000-8000-000000000001';
const FIRST = '0004';

interface Statement {
    all(...v: unknown[]): Record<string, unknown>[];
    get(...v: unknown[]): Record<string, unknown> | undefined;
    run(...v: unknown[]): { changes: number | bigint };
}
interface Database {
    exec(sql: string): void;
    prepare(sql: string): Statement;
}
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => Database };

const DIR = new URL('../../migrations/', import.meta.url);
const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const before = files.filter((f) => f < FIRST);
const rest = files.filter((f) => f >= FIRST);
const apply = (db: Database, list: string[]) => { for (const f of list) db.exec(readFileSync(new URL(f, DIR), 'utf8')); };

/**
 * D1's shape over node:sqlite: prepare → bind → all / first / run (RETURNING rows included).
 * node:sqlite binds a list only to bare `?`, and the handlers number theirs (`?1`), so a numbered
 * statement is bound by name instead: `?3` becomes `$p3`, the third value.
 */
function d1(db: Database) {
    const bound = (raw: string, list: unknown[]) => {
        const numbered = /\?\d/.test(raw);
        const sql = numbered ? raw.replace(/\?(\d+)/g, '$$p$1') : raw;
        const v: unknown[] = numbered ? [Object.fromEntries(list.map((x, i) => [`p${i + 1}`, x]))] : list;
        return boundTo(sql, v);
    };
    const boundTo = (sql: string, v: unknown[]) => ({
        async all() { return { results: db.prepare(sql).all(...v), meta: { changes: 0 } }; },
        async first() { return db.prepare(sql).get(...v) ?? null; },
        async run() {
            if (/\bRETURNING\b/i.test(sql)) {
                const rows = db.prepare(sql).all(...v);
                return { results: rows, meta: { changes: rows.length } };
            }
            return { results: [], meta: { changes: Number(db.prepare(sql).run(...v).changes) } };
        },
    });
    return { prepare: (sql: string) => ({ bind: (...v: unknown[]) => bound(sql, v), ...bound(sql, []) }) };
}

const image = Buffer.from('SMG2 calibration image, stock');
const SHA = createHash('sha256').update(image).digest('hex');
const B64 = Buffer.from(gzipSync(image)).toString('base64');
const T0 = Date.UTC(2026, 9, 1);

function store() {
    const db = new DatabaseSync(':memory:');
    apply(db, before);
    const put = db.prepare(
        `INSERT INTO extractions (id, owner, created_at, synced_at, label, transport, practice, variant, byte_length, sha256, image_gz_b64)
         VALUES (?,?,?,?,?,?,0,?,?,?,?)`,
    );
    put.run('sess-phone-0001', OLD, T0, T0 + 1, 'From the phone', 'usb', 'partial-24k', image.length, SHA, B64);
    // Someone else read the same stock calibration: their own row, which must stay theirs.
    put.run('sess-other-0001', OTHER, T0 + 10, T0 + 11, 'Someone else', 'usb', 'partial-24k', image.length, SHA, B64);
    db.prepare('INSERT INTO diagnostics (id, owner, created_at, synced_at, kind, ok, practice) VALUES (?,?,?,?,?,?,0)')
        .run('diag-phone-0001', OLD, T0, T0 + 1, 'read', 0);
    return db;
}

const asNew = (db: Database, url: string, extra: Record<string, unknown> = {}) =>
    ({ request: new Request(`https://e46m3smg2-mapping-preview.pages.dev${url}`), env: { RUNS_DB: d1(db) }, data: { owner: { id: NEW, label: '#TEST' } }, params: {}, ...extra }) as never;

const count = (db: Database, sql: string, ...v: unknown[]) => Number(db.prepare(sql).get(...v)!.n);
const TABLES = ['extractions', 'diagnostics'];

describe('migrations/0004: the operator\'s rows under the id the gate gives today', () => {
    it('is there, after 0003', () => {
        expect(rest.length).toBeGreaterThan(0);
    });

    it('lets the cloud list, restore and save again what was saved before the move', async () => {
        const db = store();
        apply(db, rest);

        const list = (await (await listExtractions(asNew(db, '/api/extractions'))).json()) as { extractions: { id: string }[] };
        expect(list.extractions.map((e) => e.id)).toEqual(['sess-phone-0001']);

        const restore = await getExtraction(asNew(db, '/api/extractions/sess-phone-0001', { params: { id: 'sess-phone-0001' } }));
        expect(restore.status).toBe(200);

        const again = await saveExtraction(asNew(db, '/api/extractions', {
            request: new Request('https://e46m3smg2-mapping-preview.pages.dev/api/extractions', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ id: 'sess-phone-0001', transport: 'usb', variant: 'partial-24k', byteLength: image.length, sha256: SHA, imageGzB64: B64, label: 'saved again' }),
            }),
        }));
        expect(again.status).toBe(201);
        expect(count(db, 'SELECT count(*) AS n FROM extractions WHERE sha256 = ? AND owner = ?', SHA, NEW)).toBe(1);

        const diags = (await (await listDiagnostics(asNew(db, '/api/diagnostics'))).json()) as Record<string, { id: string }[]>;
        expect(JSON.stringify(diags)).toContain('diag-phone-0001');
    });

    it('leaves nothing under the old id, touches no one else\'s row, and adds or loses none', () => {
        const db = store();
        const totals = TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t}`));
        apply(db, rest);
        expect(TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t} WHERE owner = ?`, OLD))).toEqual([0, 0]);
        expect(db.prepare('SELECT owner FROM extractions WHERE id = ?').get('sess-other-0001')!.owner).toBe(OTHER);
        expect(TABLES.map((t) => count(db, `SELECT count(*) AS n FROM ${t}`))).toEqual(totals);
    });

    it('changes nothing more when applied twice', () => {
        expect(rest.some((f) => f.startsWith(FIRST))).toBe(true);
        const db = store();
        apply(db, rest);
        const snap = () => JSON.stringify(TABLES.map((t) => db.prepare(`SELECT id, owner FROM ${t} ORDER BY id`).all()));
        const once = snap();
        apply(db, rest.filter((f) => f.startsWith(FIRST)));
        expect(snap()).toBe(once);
    });

    it('stops, rather than drops a row, if the new id already holds the same calibration', () => {
        const db = store();
        db.prepare(
            `INSERT INTO extractions (id, owner, created_at, synced_at, transport, practice, variant, byte_length, sha256, image_gz_b64)
             VALUES (?,?,?,?,?,0,?,?,?,?)`,
        ).run('sess-after-0001', NEW, T0 + 20, T0 + 21, 'usb', 'partial-24k', image.length, SHA, B64);
        expect(() => apply(db, rest)).toThrow(/UNIQUE/);
    });
});
