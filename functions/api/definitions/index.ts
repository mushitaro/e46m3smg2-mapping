/// <reference types="@cloudflare/workers-types" />

import {
    json, MAX_ROW_BYTES, ownerOf, readJson, rowBytes, tooLarge, unauthorized, type Env,
} from '../../_shared';
import { named, type OwnDevicesEnv } from '../../_ownDevices';

/** The definition files an account keeps for its own devices (migrations/0005). Who may: _ownDevices.ts. */
type DefinitionsEnv = Env & OwnDevicesEnv;

const PARTS = ['partial-24k', 'full-512k'];

const absent = () => json({ error: 'not found' }, 404);

/** GET /api/definitions: what is stored. With `?part=`, that part itself, gzipped. */
export const onRequestGet: PagesFunction<DefinitionsEnv> = async ({ request, env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();

    const part = new URL(request.url).searchParams.get('part');
    if (part === null) {
        const { results } = await env.RUNS_DB
            .prepare('SELECT part, revision, sha256 FROM definitions WHERE owner = ?1 ORDER BY part')
            .bind(owner.id)
            .all();
        return json({ parts: results });
    }
    const row = await env.RUNS_DB
        .prepare('SELECT part, revision, sha256, data_gz_b64 AS dataGz FROM definitions WHERE owner = ?1 AND part = ?2')
        .bind(owner.id, part)
        .first();
    return row ? json(row) : absent();
};

interface StoreBody { part?: string; revision?: number; sha256?: string; dataGz?: string }

/** POST /api/definitions: store one part. An older revision never replaces a newer one. */
export const onRequestPost: PagesFunction<DefinitionsEnv> = async ({ request, env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();

    const parsed = await readJson<StoreBody | null>(request);
    if (parsed.error) return parsed.error;
    const { part, revision, sha256, dataGz } = parsed.body ?? {};
    if (!part || !PARTS.includes(part)) return json({ error: 'unknown part' }, 400);
    if (!Number.isInteger(revision) || revision! < 1) return json({ error: 'revision must be a whole number from 1' }, 400);
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return json({ error: 'sha256 is not a SHA-256' }, 400);
    // H4sI: a gzip header in base64.
    if (typeof dataGz !== 'string' || !/^H4sI[A-Za-z0-9+/]+=*$/.test(dataGz)) return json({ error: 'dataGz is not gzip data' }, 400);

    const values = [owner.id, part, revision!, sha256, Date.now(), dataGz];
    const bytes = rowBytes(values);
    if (bytes > MAX_ROW_BYTES) return tooLarge(bytes);

    // One statement, so two devices sending at once cannot both read "older" and both write.
    const result = await env.RUNS_DB.prepare(
        `INSERT INTO definitions (owner, part, revision, sha256, stored_at, data_gz_b64) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(owner, part) DO UPDATE SET
            revision = excluded.revision, sha256 = excluded.sha256,
            stored_at = excluded.stored_at, data_gz_b64 = excluded.data_gz_b64
          WHERE excluded.revision > definitions.revision`,
    ).bind(...values).run();
    return json({ stored: result.meta.changes > 0 });
};
