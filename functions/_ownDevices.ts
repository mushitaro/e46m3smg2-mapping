/// <reference types="@cloudflare/workers-types" />

/**
 * The accounts whose devices get the definition files by themselves.
 *
 * Holding `owner_preview` is not enough here, unlike everywhere else in this API: that right belongs to
 * everyone who bought MOROMI, and the files are the MS4X Dev Team's, which this app does not hand out.
 * So the accounts are named one by one, and with the setting absent nobody is. An account that is not
 * named gets a plain 404.
 */
export interface OwnDevicesEnv {
    /** Account ids, separated by commas. A Pages secret, so no account id sits in a public file. */
    OWN_DEVICE_ACCOUNTS?: string;
}

export function named(env: OwnDevicesEnv, ownerId: string): boolean {
    return (env.OWN_DEVICE_ACCOUNTS ?? '').split(',').map(s => s.trim()).filter(Boolean).includes(ownerId);
}
