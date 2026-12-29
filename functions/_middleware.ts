/**
 * The owner gate, in front of everything this origin serves — and, behind it, the files that are not
 * ours to hand to everyone.
 *
 * The ACW build is open to everyone: `GATE_MODE` is `open` in wrangler.jsonc, so `createGate` (a
 * byte-for-byte copy of tsunagi-m3/tools/owner-gate/server/gate.ts; `npm run gate:verify` checks it)
 * lets every browser through and puts an owner on the request only when m3 confirms one. The API
 * answers 401 without an owner. Without the setting the gate is closed: a browser without a session
 * goes to m3 and back, and nothing else is let through.
 *
 * `publicPaths` is for the closed gate: the web app manifest and the icons it and the page name —
 * browsers fetch those without cookies, and an install prompt with a broken icon is how an owner
 * learns the app is "not installable". Both sets are listed, production and -dev-, because the source
 * names the former and the branded preview build names the latter.
 */

import { createGate } from './_owner-gate/gate';
import { json, ownerOf, unauthorized } from './_owner-gate/owner';
import { named, type OwnDevicesEnv } from './_ownDevices';

const ICON_SIZES = ['512', '256', '192', '32', 'maskable-512', 'maskable-192'];

const gate = createGate({
    clientId: 'smg2-preview',
    canonicalHost: 'e46m3smg2-mapping-preview.pages.dev',
    name: 'E46M3SMG2 /// MAPPING — ACW',
    publicPaths: [
        '/manifest.webmanifest',
        ...ICON_SIZES.map(size => `/icons/mapping-${size}.png`),
        ...ICON_SIZES.map(size => `/icons/mapping-dev-${size}.png`),
    ],
});

/**
 * Other people's files, never for everyone, whether the gate is open or closed (operator, 2026-12-02;
 * §2 of THIRD-PARTY-NOTICES.md). BMW's factory calibrations go to a signed-in owner. The MS4X Dev
 * Team's XDFs go only to the accounts named for it (`_ownDevices.ts`; operator, 2026-12-29); everyone
 * else sets their own file, and to them the address is a 404.
 */
const OWNER_ONLY = ['/factory/', '/xdf/'];
const NAMED_ONLY = '/xdf/';

const ownerOnlyFiles: PagesFunction<OwnDevicesEnv, string, Record<string, unknown>> = async context => {
    // Decoded, backslashes read as slashes, case folded, and the folder looked for anywhere in the path:
    // the asset server is more forgiving than a prefix test (`/%5cfactory/...` and
    // `/x%2f..%2ffactory/...` reached the file under `wrangler pages dev`). No other address of this app
    // has a folder of these names.
    const path = new URL(context.request.url).pathname
        // Byte by byte, not decodeURIComponent: that gives up on the whole path over one bad escape.
        .replace(/%([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replaceAll('\\', '/').replace(/\/{2,}/g, '/').toLowerCase();
    if (OWNER_ONLY.some(dir => path.includes(dir))) {
        const owner = ownerOf(context.data);
        if (!owner) return unauthorized();
        if (path.includes(NAMED_ONLY) && !named(context.env, owner.id)) return json({ error: 'not found' }, 404);
    }
    return context.next();
};

export const onRequest = [gate, ownerOnlyFiles];
