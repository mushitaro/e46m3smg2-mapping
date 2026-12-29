import type { DefinitionVariant } from './xdfFile';

/**
 * The definition files kept on this device, so an image opens with no signal.
 *
 * A database of its own: adding a store to the session database means raising its version, and an
 * upgrade that another open tab blocks would leave the app without its sessions.
 *
 * Unlike the session store this one throws. "It could not be read" and "there is none" lead to
 * different screens.
 */
const DB_NAME = 'smg2-material';
const STORE = 'xdf';

/** `file`: set here by a person. `account`: brought to this device from their account. */
export type XdfOrigin = 'file' | 'account';

export interface StoredXdf {
    readonly key: `${XdfOrigin}:${DefinitionVariant}`;
    readonly sha256: string;
    /** The stored copy's revision for `account`; 0 for `file`. */
    readonly revision: number;
    readonly savedAt: number;
    readonly text: string;
}

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'key' }); };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function readXdf(origin: XdfOrigin, variant: DefinitionVariant): Promise<StoredXdf | null> {
    const db = await open();
    try {
        return await new Promise((resolve, reject) => {
            const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(`${origin}:${variant}`);
            request.onsuccess = () => resolve((request.result as StoredXdf | undefined) ?? null);
            request.onerror = () => reject(request.error);
        });
    } finally {
        db.close();
    }
}

/** Resolves once the transaction is on disk, not when the request is accepted. */
export async function writeXdf(
    origin: XdfOrigin, variant: DefinitionVariant, record: Omit<StoredXdf, 'key' | 'savedAt'>,
): Promise<void> {
    const db = await open();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put({ ...record, key: `${origin}:${variant}`, savedAt: Date.now() } satisfies StoredXdf);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('The browser did not keep the file.'));
        });
    } finally {
        db.close();
    }
}
