#!/usr/bin/env node
/**
 * Code that comes from karter16's MSS54 DS2 Tool stays in its folder, with its credit.
 *
 *     npm run verify:ported
 *
 * It reads names and comments, so it finds a file that says where it comes from and a ported definition
 * that was copied out. It cannot recognise ported code that says nothing: whoever ports more, says so.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const FOLDER = 'packages/ds2-smg2/src/ported/ds2-tool';
const readme = readFileSync(`${FOLDER}/README.md`, 'utf8');
const listed = new Set([...readme.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]));

/** How a comment says that code follows the tool. */
const FOLLOWS = /Mss54Ds2Tool|what the reference tool does/;

const problems = [];
const files = readdirSync(FOLDER).filter((f) => f !== 'README.md');
const names = new Map();
for (const f of files) {
    if (!listed.has(f)) problems.push(`${FOLDER}/${f} has no row in the README`);
    const text = readFileSync(join(FOLDER, f), 'utf8');
    if (!/karter16's Mss54Ds2Tool/.test(text)) problems.push(`${FOLDER}/${f} does not say what it is ported from`);
    for (const m of text.matchAll(/^export (?:async )?(?:const|function|class|interface|type|enum) (\w+)/gm)) names.set(m[1], f);
}
for (const f of listed) if (!files.includes(f)) problems.push(`the README lists ${f}, which is not in the folder`);
for (const word of ['karter16', 'https://github.com/karter16/MSS54-DS2-Tool-Public', 'not covered by the MIT']) {
    if (!readme.includes(word)) problems.push(`the README no longer says "${word}"`);
}

const sources = ['packages', 'src'].flatMap((root) => readdirSync(root, { recursive: true })
    .map((f) => `${root}/${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('node_modules/') && !f.startsWith(`${FOLDER}/`)));
for (const f of sources) {
    const text = readFileSync(f, 'utf8');
    const follows = text.match(FOLLOWS);
    if (follows) problems.push(`${f} says it follows the tool ("${follows[0]}"): move that part into ${FOLDER}`);
    for (const m of text.matchAll(/^(?:export )?(?:async )?(?:const|function|class|interface|type|enum) (\w+)/gm)) {
        if (names.has(m[1])) problems.push(`${f} defines ${m[1]} again; it is in ${FOLDER}/${names.get(m[1])}`);
    }
}

for (const p of problems) console.log(`  FAIL ${p}`);
console.log(problems.length ? `verify-ported: ${problems.length} problem(s)`
    : `verify-ported: ${files.length} ported files in their folder`);
process.exit(problems.length ? 1 : 0);
