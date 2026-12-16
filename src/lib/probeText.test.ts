/**
 * The probe's result, said by the screen in both languages, against what the read package says.
 *
 * Every branch of `probeAddressSpace` is driven by a stand-in ECU (only `readBlock` is asked for), and
 * for each report: the English the screen builds is the package's summary letter for letter, every
 * reason the package wrote has a Japanese form, and the Japanese summary carries no English sentence.
 */
import { describe, expect, it } from 'vitest';
import { probeAddressSpace, type ProbeOptions, type ProbeReport, type Smg2ReadLink } from '@tsunagi/ds2-smg2';
import { STRINGS } from './i18n';
import { probeSummary, reasonIn } from './probeText';

type Answer = (segment: number, address: number, length: number) => Uint8Array;

const ascii = (text: string, length: number) => {
    const out = new Uint8Array(length).fill(0x20);
    for (let i = 0; i < Math.min(text.length, length); i++) out[i] = text.charCodeAt(i);
    return out;
};
const fill = (value: number) => (_s: number, _a: number, length: number) => new Uint8Array(length).fill(value);
/** 40% printable, the rest control bytes: structured, not identity. */
const partial = (_s: number, _a: number, length: number) =>
    Uint8Array.from({ length }, (_, i) => (i % 5 < 2 ? 0x41 : 0x01));
/** Varied, below 30% printable. */
const noise = (_s: number, _a: number, length: number) => Uint8Array.from({ length }, (_, i) => (i % 10 === 0 ? 0x41 : 0x02));

/** Base 0 of segment 0 answers with `at`, everything else with `rest`. `both` makes segment 1 alias segment 0. */
function ecu(at: Answer, rest: Answer = fill(0xff), opts: { both?: boolean; throwAt?: number } = {}): Smg2ReadLink {
    let reads = 0;
    return {
        async readBlock(segment: number, address: number, length: number) {
            reads++;
            if (opts.throwAt !== undefined && reads === opts.throwAt) throw new Error('no answer');
            const base = address & ~0xfffff;
            return base === 0 && (segment === 0 || opts.both) ? at(segment, address, length) : rest(segment, address, length);
        },
    } as unknown as Smg2ReadLink;
}

const ZB = '7843260';
const cases: [string, Smg2ReadLink, ProbeOptions][] = [
    ['confirmed by the ZB number', ecu((_s, _a, n) => ascii(`0549T0510510${ZB}`, n)), { expectedZbNumber: ZB }],
    ['ambiguous: two segments alias', ecu((_s, _a, n) => ascii(`0549T0510510${ZB}`, n), fill(0xff), { both: true }), { expectedZbNumber: ZB }],
    ['unconfirmed, no ZB number', ecu((_s, _a, n) => ascii('051078432607843260784326', n)), {}],
    ['unconfirmed, ZB number not present', ecu((_s, _a, n) => ascii('051078432607843260784326', n)), { expectedZbNumber: '1111111' }],
    ['structured but not identity', ecu(partial), {}],
    ['not text: nothing plausible', ecu(noise, fill(0x00)), {}],
    ['all zero everywhere', ecu(fill(0x00), fill(0x00)), {}],
    ['one anchor failed to read', ecu((_s, _a, n) => ascii('051078432607843260784326', n), fill(0xff), { throwAt: 2 }), {}],
    ['no anchor could be read', { readBlock: async () => { throw new Error('no answer'); } } as unknown as Smg2ReadLink, {}],
    ['no candidates', ecu(fill(0xff)), { segments: [] }],
];

describe('the probe result in the reader’s language', () => {
    const reports: ProbeReport[] = [];

    it.each(cases)('%s: the English is the package’s, the Japanese has every part', async (_name, link, options) => {
        const report = await probeAddressSpace(link, options);
        reports.push(report);
        expect(probeSummary(report, STRINGS.en.probe)).toBe(report.summary);
        for (const c of report.candidates) {
            for (const r of c.reasons) {
                expect(reasonIn(r, STRINGS.en.probe), r).toBe(r);
                expect(reasonIn(r, STRINGS.ja.probe), r).not.toBeNull();
            }
        }
        const ja = probeSummary(report, STRINGS.ja.probe);
        expect(ja).not.toMatch(/\b[a-z]{3,} [a-z]{3,}\b/i);
    });

    it('reaches every branch and every reason the package writes', () => {
        const confidences = new Set(reports.map(r => r.confidence));
        expect(confidences).toEqual(new Set(['confirmed', 'unconfirmed', 'none']));
        const reasonKinds = new Set(
            reports.flatMap(r => r.candidates.flatMap(c => c.reasons)).map(r => r.replace(/\d+|"[^"]*"/g, '#')),
        );
        // noneRead, someFailed, allZero, allFf, data, zbFound, zbMissing, ascii, asciiPartial, notText
        expect(reasonKinds.size).toBe(10);
        expect(reports.some(r => /Ambiguous/.test(r.summary))).toBe(true);
        expect(reports.some(r => r.summary === 'no candidates were tried')).toBe(true);
        expect(reports.some(r => /^Nothing answered with data/.test(r.summary))).toBe(true);
    });
});
