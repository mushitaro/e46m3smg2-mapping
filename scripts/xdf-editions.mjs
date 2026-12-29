#!/usr/bin/env node
/**
 * Which definition files the app accepts: the hashes of the two in public/xdf/, written to
 * src/lib/material/editions.json. The files themselves are not in git; a hash says nothing of what
 * is in them.
 *
 *   node scripts/xdf-editions.mjs           write
 *   node scripts/xdf-editions.mjs --check   compare, exit 1 when they differ (npm run deploy)
 *
 * Run it on the machine that has the files, after `npm test` has passed there with them in place.
 * The hash is taken without a byte-order mark and without carriage returns: a browser drops the first
 * when it reads a file as text, and xdfSha256() in xdfFile.ts drops the second.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = path => fileURLToPath(new URL(`../${path}`, import.meta.url));
const FILES = ['Siemens_SMG_II_510_24K.xdf', 'Siemens_SMG_II_510_512K.xdf'];
const LIST = at('src/lib/material/editions.json');

let hashes;
try {
    hashes = FILES.map(name => createHash('sha256')
        .update(readFileSync(at(`public/xdf/${name}`), 'utf8').replace(/^\uFEFF/, '').replaceAll('\r', ''), 'utf8').digest('hex'));
} catch (error) {
    console.error(`[xdf] ${error.message}`);
    process.exit(1);
}
if (process.argv.includes('--check')) {
    const listed = JSON.parse(readFileSync(LIST, 'utf8'));
    if (!hashes.every(hash => listed.includes(hash))) {
        console.error('[xdf] src/lib/material/editions.json does not list the files in public/xdf/. Run '
            + '`npm run xdf:editions` and commit it: without it the app accepts files nobody has compared.');
        process.exit(1);
    }
    console.log('  ok    the two XDFs are the editions the app accepts');
} else {
    writeFileSync(LIST, `${JSON.stringify(hashes, null, 4)}\n`);
    console.log(`[xdf] wrote ${hashes.length} hashes to src/lib/material/editions.json`);
}
