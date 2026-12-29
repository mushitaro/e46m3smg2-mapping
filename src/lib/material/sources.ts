import { signedInBefore } from '../ownerApi';
import { isPreviewBuild } from '../owner-sync';
import type { MaterialSource } from './port';
import { readXdf, writeXdf, type XdfOrigin } from './store';
import { openXdf, XDF_FILES, type DefinitionVariant, type OpenedXdf } from './xdfFile';

/**
 * The copy kept on this device, or null. One that no longer checks out (damaged, or of an edition this
 * build does not accept) counts as none: trying again cannot mend it, and a new file or the next sync
 * takes its place. A database that cannot be read still throws.
 */
export async function keptXdf(origin: XdfOrigin, variant: DefinitionVariant): Promise<OpenedXdf | null> {
    const stored = await readXdf(origin, variant);
    if (!stored) return null;
    const opened = await openXdf(stored.text).catch(() => null);
    return opened && opened.sha256 === stored.sha256 && opened.variant === variant ? opened : null;
}

function kept(origin: XdfOrigin, variant: DefinitionVariant): MaterialSource<OpenedXdf> {
    return {
        from: origin,
        async read() {
            const opened = await keptXdf(origin, variant);
            return opened && { value: opened, edition: opened.sha256.slice(0, 12) };
        },
    };
}

/**
 * The server answers only the accounts named in its settings (`functions/_ownDevices.ts`), so a device
 * nobody has signed in on does not ask: it could only be refused, and with no signal the refusal would
 * look like a failure and hide the way to set a file.
 */
function served(variant: DefinitionVariant): MaterialSource<OpenedXdf> {
    return {
        from: 'served',
        async read() {
            const local = process.env.NODE_ENV === 'development';
            if (!local && !(isPreviewBuild() && signedInBefore())) return null;
            const response = await fetch(`/xdf/${XDF_FILES[variant]}`);
            if (response.status === 401) return 'sign-in';
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(`${XDF_FILES[variant]} could not be loaded (HTTP ${response.status})`);
            const opened = await openXdf(await response.text());
            if (opened.variant !== variant) throw new Error(`${XDF_FILES[variant]} is not the ${variant} definition.`);
            return { value: opened, edition: opened.sha256.slice(0, 12) };
        },
    };
}

export const servedXdf = (variant: DefinitionVariant) => served(variant).read();

/**
 * Where a definition is read from, in this order: the copy the account brought to this device, the
 * file a person set here, the app's own server. Each checks its copy again as it reads it.
 */
export const xdfSources = (variant: DefinitionVariant): readonly MaterialSource<OpenedXdf>[] =>
    [kept('account', variant), kept('file', variant), served(variant)];

/** SET: checks the file and keeps it on this device. It is sent nowhere. */
export async function setXdfFile(file: Blob): Promise<DefinitionVariant> {
    const { variant, sha256, text } = await openXdf(await file.text());
    await writeXdf('file', variant, { sha256, revision: 0, text });
    return variant;
}
