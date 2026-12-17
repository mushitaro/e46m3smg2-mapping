import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from './version';

/**
 * The version is written in two places: the header (APP_VERSION) and package.json, which the
 * README marks and the release notes read. They drifted once (0.3.0 on screen, 0.1.0 in
 * package.json, through every deploy until 2026-12-18), so both are bumped together or not at all.
 */
describe('version', () => {
    it('the header and package.json name the same version', () => {
        const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
        expect(APP_VERSION).toBe(pkg.version);
    });
});
