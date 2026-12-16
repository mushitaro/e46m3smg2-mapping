/**
 * The ADDRESS-SPACE PROBE's result in the reader's language.
 *
 * `probeAddressSpace` (@tsunagi/ds2-smg2) writes its summary and each candidate's reasons as English
 * sentences, and the screen printed them as they came: a Japanese reader got the one result that says
 * whether the read is safe, and why each candidate was dismissed, in English (2026-12-16). The read
 * package stays as it is — it is the read-only layer, and its sentences are what the link log keeps —
 * so the screen rebuilds the same sentences here from the report's fields, in either language.
 *
 * The English catalog says exactly what the package says. `probeText.test.ts` runs the real probe
 * against a stand-in ECU in every branch and checks that the English rebuilt here is the package's
 * summary letter for letter, and that every reason it produced has a Japanese form — so a sentence
 * changed or added in the package fails a test instead of reaching a Japanese screen in English.
 */
import { STRONG_MATCH, type ProbeCandidate, type ProbeReport } from '@tsunagi/ds2-smg2';

/** The words, one set per language (lib/i18n `Catalog.probe`). */
export interface ProbeWords {
    /** One candidate found the ZB number: where, and why. */
    confirmed: (segment: string, base: string, reasons: readonly string[]) => string;
    /** More than one candidate scored strongly; the probe does not choose. */
    ambiguous: (count: number, places: readonly string[]) => string;
    /** Nothing confirmed, one candidate returned structured data. */
    best: (place: string, percent: number, reason: string) => string;
    noData: string;
    noCandidates: string;
    reason: {
        noneRead: string;
        someFailed: (failed: number, total: number) => string;
        allZero: string;
        allFf: string;
        data: string;
        zbFound: (zb: string) => string;
        zbMissing: (zb: string) => string;
        ascii: (percent: string, text: string) => string;
        asciiPartial: (percent: string) => string;
        notText: string;
    };
}

const hex = (n: number) => n.toString(16);
const seg2 = (n: number) => hex(n).padStart(2, '0');

/**
 * One reason sentence of the package, read back into its parts and said in `w`'s language.
 * Null for a sentence this file does not know (the test fails on one).
 */
export function reasonIn(reason: string, w: ProbeWords): string | null {
    const r = w.reason;
    let m: RegExpMatchArray | null;
    if (reason === 'no anchor could be read') return r.noneRead;
    if ((m = reason.match(/^(\d+) of (\d+) anchors failed to read$/))) return r.someFailed(Number(m[1]), Number(m[2]));
    if (reason === 'every anchor read as all-zero — unmapped or wrong base') return r.allZero;
    if (reason === 'every anchor read as all-0xFF — erased or unmapped') return r.allFf;
    if (reason === 'anchors returned data that is neither all-0x00 nor all-0xFF') return r.data;
    if ((m = reason.match(/^found the expected ZB number (\S+) at an identity anchor$/))) return r.zbFound(m[1]);
    if ((m = reason.match(/^the expected ZB number (\S+) is not present$/))) return r.zbMissing(m[1]);
    if ((m = reason.match(/^(\d+)% of an anchor is printable ASCII \("([\s\S]*)"\)$/))) return r.ascii(m[1], m[2]);
    if ((m = reason.match(/^(\d+)% printable ASCII — structured, but not obviously identity$/))) return r.asciiPartial(m[1]);
    if (reason === 'anchors do not look like text') return r.notText;
    return null;
}

/** A reason for the screen: in the reader's language, or as the package wrote it if unknown. */
export function reasonText(reason: string, w: ProbeWords): string {
    return reasonIn(reason, w) ?? reason;
}

const place = (c: ProbeCandidate, padSegment: boolean) =>
    `seg 0x${padSegment ? seg2(c.segment) : hex(c.segment)}/base 0x${hex(c.baseAddress)}`;

/** The report's summary, rebuilt from its fields in `w`'s language. */
export function probeSummary(report: ProbeReport, w: ProbeWords): string {
    const { candidates } = report;
    const strong = candidates.filter(c => c.score >= STRONG_MATCH);
    if (strong.length === 1) {
        const c = strong[0];
        return w.confirmed(`0x${seg2(c.segment)}`, `0x${hex(c.baseAddress)}`, c.reasons.map(x => reasonText(x, w)));
    }
    if (strong.length > 1) return w.ambiguous(strong.length, strong.map(c => place(c, false)));
    if (candidates.length === 0) return w.noCandidates;
    if (!report.best) return w.noData;
    const top = candidates[0];
    return w.best(place(top, true), (top.score * 100) | 0, reasonText(top.reasons[top.reasons.length - 1], w));
}
