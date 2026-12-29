import { SMG2_OVERLAY } from '@/lib/smg2-catalog/index.ts';
import type { DefinitionVariant } from '@/lib/definitions.ts';

/**
 * A made-up definition with the outline of the real one, for tests: as many items, the same first and
 * last address and number of bytes, and at every item this project corrects, the value the correction
 * expects to find. The titles, layouts and everything between are invented; the real files are not in
 * this repository.
 */
const FIRST = 0x32080, END = 0x37ff0, BYTES = 5477, CONSTANTS = 56, TABLES = 55;

interface Run { address?: number; rows?: number; cols?: number; indexCount?: number; units?: string | null }
type Target = 'value' | 'x' | 'y';

const hex = (n: number) => `0x${n.toString(16).toUpperCase()}`;

function embedded(run: Run): string {
    return `<EMBEDDEDDATA mmedaddress="${hex(run.address!)}" mmedelementsizebits="8" mmedrowcount="${run.rows ?? 1}" mmedcolcount="${run.cols ?? 1}" />`
        + (run.units ? `<units>${run.units}</units>` : '')
        + (run.indexCount ? `<indexcount>${run.indexCount}</indexcount>` : '');
}

export function madeUpXdf(variant: DefinitionVariant): string {
    const items = new Map<string, Partial<Record<Target, Run>>>();
    const tables = new Set<string>();
    const run = (id: string, target: Target): Run => {
        const item = items.get(id) ?? {};
        items.set(id, item);
        return (item[target] ??= {});
    };
    const invented = new Set(SMG2_OVERLAY.entries.flatMap(e => (e.op === 'add' ? [e.uniqueId] : [])));
    for (const entry of SMG2_OVERLAY.entries) {
        if (entry.op === 'add') { run(entry.modelledOn, 'value'); tables.add(entry.modelledOn); continue; }
        for (const id of entry.op === 'alias' ? entry.uniqueIds : [entry.uniqueId]) {
            if (invented.has(id)) continue;
            run(id, 'value');
            if (entry.op === 'patch' || entry.op === 'units') {
                Object.assign(run(id, entry.target), entry.was);
                if (entry.target !== 'value' || 'cols' in entry.was || 'rows' in entry.was) tables.add(id);
            }
        }
    }
    for (let i = 0; tables.size < TABLES - 1; i++) { run(`0xF${100 + i}`, 'value'); tables.add(`0xF${100 + i}`); }
    for (let i = 0; items.size - tables.size < CONSTANTS - 2; i++) run(`0xE${100 + i}`, 'value');
    run('0xD001', 'value').address = FIRST;
    run('0xD002', 'value').address = END - 1;

    // Every byte claimed so far, then an address for each run the corrections leave open.
    const claimed = new Set<number>();
    const claim = (r: Run) => {
        for (let i = 0; i < Math.max((r.rows ?? 1) * (r.cols ?? 1), 1); i++) claimed.add(r.address! + i);
    };
    const runs = [...items.values()].flatMap(item => Object.values(item) as Run[]);
    for (const r of runs) if (r.address !== undefined) claim(r);
    let next = FIRST;
    for (const r of runs) {
        if (r.address !== undefined) continue;
        const size = (r.rows ?? 1) * (r.cols ?? 1);
        while (Array.from({ length: size }, (_, i) => claimed.has(next + i)).some(Boolean)) next++;
        r.address = next;
        claim(r);
    }
    // The rest in one table, in the first run of free bytes that holds it.
    const rest = BYTES - claimed.size;
    let at = next;
    for (let free = 0; free < rest; at++) free = claimed.has(at) ? 0 : free + 1;
    items.set('0xD003', { value: { address: at - rest, rows: rest } });
    tables.add('0xD003');

    const body = [...items].map(([id, item]) => (tables.has(id)
        ? `<XDFTABLE uniqueid="${id}"><title>Made up ${id}</title>`
            + (['x', 'y'] as const).map(axis => (item[axis] ? `<XDFAXIS id="${axis}">${embedded(item[axis])}</XDFAXIS>` : '')).join('')
            + `<XDFAXIS id="z">${embedded(item.value!)}</XDFAXIS></XDFTABLE>`
        : `<XDFCONSTANT uniqueid="${id}"><title>Made up ${id}</title>${embedded(item.value!)}</XDFCONSTANT>`)).join('\n');
    const base = variant === 'partial-24k' ? '<BASEOFFSET offset="204800" subtract="1" />' : '<BASEOFFSET offset="0" subtract="0" />';
    return `<!-- made up -->\n<XDFFORMAT version="1.60">\n<XDFHEADER><deftitle>Made up</deftitle>${base}</XDFHEADER>\n${body}\n</XDFFORMAT>\n`;
}
