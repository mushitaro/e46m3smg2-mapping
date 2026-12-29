import { gunzipB64, gzipB64 } from '../owner-sync';
import { ownerApi } from '../ownerApi';
import { keptXdf, servedXdf } from './sources';
import { readXdf, writeXdf } from './store';
import { openXdf, VARIANTS, type DefinitionVariant } from './xdfFile';

/**
 * One account's definitions, the same on every device it is signed in on, with nothing to press.
 *
 * Runs when the gate says who is signed in. A device with an older copy, or none, takes the stored one
 * and keeps it for when there is no signal. While builds still carry the files, the first device to
 * open such a build also puts them in the store. Files a person sets are never sent.
 *
 * An account the server does not name gets a 404 to the first question, and nothing more is asked.
 */

/** Raise when the files under /xdf/ are replaced: a higher number replaces the stored copy. */
export const XDF_REVISION = 1;

interface StoredPart { part: string; revision: number; sha256: string }

export type OwnDevicesResult = 'not-named' | 'unreachable' | 'current' | 'updated';

async function send(variant: DefinitionVariant): Promise<boolean> {
    const copy = await servedXdf(variant).catch(() => null);
    if (!copy || copy === 'sign-in') return false;
    const r = await ownerApi<{ stored: boolean }>('/api/definitions', {
        method: 'POST',
        body: { part: variant, revision: XDF_REVISION, sha256: copy.value.sha256, dataGz: await gzipB64(copy.value.text) },
    });
    return r.ok;
}

async function take(variant: DefinitionVariant, stored: StoredPart): Promise<boolean> {
    const here = await readXdf('account', variant);
    if (here && here.revision >= stored.revision && await keptXdf('account', variant)) return false;
    const r = await ownerApi<StoredPart & { dataGz: string }>(`/api/definitions?part=${variant}`);
    if (!r.ok || !r.data) throw new Error('unreachable');
    const { text, sha256, variant: found } = await openXdf(new TextDecoder().decode(await gunzipB64(r.data.dataGz)));
    // A copy cut short, or of the other length, must not take the place of a whole one.
    if (sha256 !== r.data.sha256 || found !== variant) throw new Error('damaged');
    await writeXdf('account', variant, { sha256, revision: r.data.revision, text });
    return true;
}

export async function syncOwnDevices(): Promise<OwnDevicesResult> {
    const list = () => ownerApi<{ parts: StoredPart[] }>('/api/definitions');
    let r = await list();
    if (r.status === 404) return 'not-named';
    if (!r.ok || !r.data) return 'unreachable';
    try {
        const have = new Map(r.data.parts.map(p => [p.part, p.revision]));
        let sent = false;
        for (const variant of VARIANTS) {
            if ((have.get(variant) ?? 0) < XDF_REVISION) sent = await send(variant) || sent;
        }
        if (sent) r = await list();
        if (!r.ok || !r.data) return 'unreachable';
        let changed = false;
        for (const variant of VARIANTS) {
            const stored = r.data.parts.find(p => p.part === variant);
            if (stored) changed = await take(variant, stored) || changed;
        }
        return changed ? 'updated' : 'current';
    } catch {
        return 'unreachable';
    }
}
