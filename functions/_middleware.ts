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
import { ownerOf, unauthorized } from './_owner-gate/owner';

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
 * Served to a signed-in owner only, whether the gate is open or closed (operator, 2026-12-02; §2 of
 * THIRD-PARTY-NOTICES.md): BMW's factory calibrations and the MS4X Dev Team's XDFs. Nobody else gets
 * them by opening the address either. The app says what a sign-in adds.
 */
const OWNER_ONLY = ['/factory/', '/xdf/'];

const ownerOnlyFiles: PagesFunction<unknown, string, Record<string, unknown>> = async context => {
    const { pathname } = new URL(context.request.url);
    // Decoded, and case folded: the asset server may be more forgiving than a prefix test.
    let path = pathname;
    try { path = decodeURIComponent(pathname); } catch { /* not a path any file has */ }
    path = path.replace(/\/{2,}/g, '/').toLowerCase();
    if (OWNER_ONLY.some(prefix => path.startsWith(prefix)) && !ownerOf(context.data)) return unauthorized();
    return context.next();
};

export const onRequest = [gate, ownerOnlyFiles];
