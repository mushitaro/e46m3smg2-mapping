import { applyOverlay, coverageOf, parseXdf, spansOf, type XdfDefinition } from '@tsunagi/xdf-engine';
import { SMG2_OVERLAY } from '../smg2-catalog';
import EDITIONS from './editions.json';

/**
 * The SMG II 510 definition files (XDF): what they are called, and how a file is known to be one.
 *
 * They are the MS4X Dev Team's. This app does not hand them out: a person sets their own file on the
 * device (`XdfSetup.tsx`), and only the devices of an account named in the deployment's settings get
 * a copy by themselves (`ownDevices.ts`).
 */
export type DefinitionVariant = 'partial-24k' | 'full-512k';

export const VARIANTS: readonly DefinitionVariant[] = ['partial-24k', 'full-512k'];

export const XDF_FILES: Readonly<Record<DefinitionVariant, string>> = {
    'partial-24k': 'Siemens_SMG_II_510_24K.xdf',
    'full-512k': 'Siemens_SMG_II_510_512K.xdf',
};

/**
 * Where a person gets the files. NOT DECIDED: the operator chooses what to say here. While it is null
 * the screen names the files and shows no link. This is the only place to fill in.
 */
export const XDF_SOURCE: { readonly url: string; readonly label: { readonly ja: string; readonly en: string } } | null = null;

export type XdfProblem = 'web-page' | 'other-edition' | 'not-a-definition';

export class XdfFileError extends Error {
    constructor(readonly problem: XdfProblem) { super(problem); this.name = 'XdfFileError'; }
}

export interface OpenedXdf {
    readonly variant: DefinitionVariant;
    readonly text: string;
    readonly sha256: string;
    /** As its author wrote it: this project's corrections are not applied yet. */
    readonly vendor: XdfDefinition;
}

/**
 * Of the text with its carriage returns removed: moving a file between systems may change the line
 * ends, and nothing else about it.
 */
export async function xdfSha256(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text.replaceAll('\r', ''));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * What the two files were measured to hold (`xdf-engine/src/smg2-510.test.ts`, docs/measured-facts.md).
 * Together with the values every correction expects to find (`applyOverlay`), this is what makes a
 * file the definition this app was checked with.
 */
function variantOf(def: XdfDefinition): DefinitionVariant | null {
    const { offset, subtract } = def.header.baseOffset;
    const variant = offset === 0 ? 'full-512k' : offset === 0x32000 && subtract ? 'partial-24k' : null;
    if (!variant) return null;
    const constants = def.items.filter(item => item.kind === 'constant').length;
    if (constants !== 56 || def.items.length !== 111) return null;
    const base = variant === 'partial-24k' ? 0x32000 : 0;
    const spans = def.items.flatMap(item => spansOf(def, item));
    if (Math.min(...spans.map(s => s.start)) + base !== 0x32080) return null;
    if (Math.max(...spans.map(s => s.end)) + base !== 0x37ff0) return null;
    if (coverageOf(def).definedBytes !== 5477) return null;
    applyOverlay(def, SMG2_OVERLAY);
    return variant;
}

/**
 * Checks a file and reads it; keeps nothing. Throws `XdfFileError`.
 *
 * Any other edition is refused, not opened with a warning: an address that moved still reads as a
 * plausible number, and the file saved from it goes into a gearbox. `editions` lists the hashes of the
 * files the corrections were made against (`npm run xdf:editions` writes them, and a deploy refuses
 * without them). With none listed, as in a fresh clone, the measured facts alone decide.
 */
export async function openXdf(text: string, editions: readonly string[] = EDITIONS): Promise<OpenedXdf> {
    const head = text.slice(0, 4096);
    if (/<!doctype html|<html/i.test(head)) throw new XdfFileError('web-page');
    if (!/<XDFFORMAT/.test(head)) throw new XdfFileError('not-a-definition');
    const sha256 = await xdfSha256(text);
    if (editions.length && !editions.includes(sha256)) throw new XdfFileError('other-edition');
    let vendor: XdfDefinition;
    let variant: DefinitionVariant | null;
    try {
        vendor = parseXdf(text);
        variant = variantOf(vendor);
    } catch {
        throw new XdfFileError('other-edition');
    }
    if (!variant) throw new XdfFileError('other-edition');
    return { variant, text, sha256, vendor };
}
