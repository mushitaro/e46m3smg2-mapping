#!/usr/bin/env node
/**
 * packages/mate is a copy out of another repository. packages/VENDOR.json says which commit it is. To
 * change the version, run --update, then put the version it asks for in the package.json files and
 * run npm install, which writes it to the lock file.
 *
 *   node scripts/vendor.mjs                           compare the copies with packages/VENDOR.json
 *   node scripts/vendor.mjs --update <name> <clone>   copy again from a clean checkout
 *
 * A copy that was edited here fails the build: the edit would be lost at the next update and
 * missing in the other apps. The comparison needs no checkout, so it also runs in the cloud.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = fileURLToPath(new URL('../packages/', import.meta.url));
const manifestPath = join(packages, 'VENDOR.json');
/** `taken` is what this app needs, and the record of where it comes from. */
const SOURCES = {
    mate: {
        repository: 'mate-tsunagi',
        folder: '.',
        taken: ['LICENSE', 'PROVENANCE.md', 'package.json', 'src'],
    },
};

function hashes(name) {
    const copy = join(packages, name);
    const files = readdirSync(copy, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(copy.length + 1).replaceAll('\\', '/'))
        .sort();
    // Line endings are evened out: Git may check the same file out with CRLF on Windows.
    return Object.fromEntries(files.map((file) => [
        file,
        createHash('sha256').update(readFileSync(join(copy, file), 'utf8').replaceAll('\r\n', '\n')).digest('hex'),
    ]));
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const [flag, name, clone] = process.argv.slice(2);
if (flag === '--update') {
    const source = SOURCES[name];
    if (!source || !clone) throw new Error(`usage: --update <${Object.keys(SOURCES).join(' | ')}> <clone>`);
    const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
    if (git('status', '--porcelain')) throw new Error(`${clone} has uncommitted changes, so no commit describes the copy`);
    const copy = join(packages, name);
    const from = join(clone, source.folder);
    const missing = source.taken.filter((item) => !existsSync(join(from, item)));
    if (missing.length > 0) throw new Error(`${from} has no ${missing.join(', ')}`);
    rmSync(copy, { recursive: true, force: true });
    for (const item of source.taken) cpSync(join(from, item), join(copy, item), { recursive: true });
    manifest['//'] = 'Written by scripts/vendor.mjs --update. Change the other repository, not the copy.';
    manifest[name] = { repository: source.repository, folder: source.folder, commit: git('rev-parse', 'HEAD'), files: hashes(name) };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

let failed = false;
for (const each of Object.keys(SOURCES)) {
    const expected = manifest[each]?.files ?? {};
    const actual = hashes(each);
    const wrong = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter((f) => expected[f] !== actual[f]);
    if (!manifest[each] || wrong.length > 0) {
        failed = true;
        console.error(`[vendor] ${each} differs from packages/VENDOR.json:\n  ${wrong.join('\n  ')}`);
    } else {
        console.log(`[vendor] ${each}: ${Object.keys(actual).length} files match commit ${manifest[each].commit.slice(0, 7)}.`);
    }
}

// npm uses the copy only where the version asked for is the copy's own. Any other sends a fresh
// checkout to the registry, where the package is not, while an installed one goes on working.
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const lock = read(join(packages, '../package-lock.json')).packages;
const asking = [['package.json', read(join(packages, '../package.json'))]];
for (const folder of readdirSync(packages)) {
    const path = join(packages, folder, 'package.json');
    if (existsSync(path)) asking.push([`packages/${folder}/package.json`, read(path)]);
}
for (const [where, entry] of Object.entries(lock)) asking.push([`package-lock.json (${where || 'root'})`, entry]);
for (const each of Object.keys(SOURCES)) {
    const own = read(join(packages, each, 'package.json'));
    const stale = asking.filter(([, entry]) => {
        const asked = entry.dependencies?.[own.name] ?? entry.devDependencies?.[own.name];
        return asked !== undefined && asked !== own.version;
    }).map(([where]) => where);
    if (lock[`packages/${each}`]?.version !== own.version) stale.push(`package-lock.json (packages/${each})`);
    if (stale.length > 0) {
        failed = true;
        console.error(`[vendor] ${own.name} is ${own.version} here, and these say another version:\n  ${stale.join('\n  ')}`);
    }
}
if (failed) process.exit(1);
