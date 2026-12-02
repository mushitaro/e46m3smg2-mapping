'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink } from 'lucide-react';

import { FillButton, LABEL } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { privacyUrl } from '@/lib/links';
import { DISCLAIMER, NOTICE_TITLE, PREVIEW_NOTICE } from '@/lib/previewNotice';

/**
 * The gate in front of the ACW build: the disclaimer, and what the build sends — in front of
 * everyone, signed in or not, because the app is open to everyone.
 *
 * The family's one shape (TUNER's `DisclaimerDialog`, tsunagi-m-ux §6): the five lines, the note that
 * pressing the button accepts them, and the notice UNDER that note, so that "the above" stays the
 * five lines. No ×, no scrim click, no Escape; the one way on is 同意して続ける, and while this is up
 * the page behind it is `inert` (page.tsx). What the answer unlocks, and what is kept, is
 * `previewNotice.ts`; this is the words, the box and the button.
 *
 * ## The shape on screen
 *
 * 560 wide, as TUNER's gate is; the height is the text's, not φ. This is a list that has to be read
 * whole, and a φ 346 would scroll it on every screen there is — so the text decides, and the
 * viewport clamps it 16px clear of every edge. The title and the button are the frame and only the
 * words between them scroll, so on a head unit (≈683×400 CSS px) the button is on screen before a
 * line has been scrolled.
 *
 * It opens in the reader's language — their browser's, resolved once in `i18n.ts` (tsunagi-m-ux
 * §13) — so there is no switch here, as there is none in the header it covers.
 */
export function PreviewNoticeDialog({ onConfirm }: { onConfirm: (dontShowAgain: boolean) => void }) {
    const { lang } = useLang();
    const d = DISCLAIMER[lang];
    const n = PREVIEW_NOTICE[lang];
    const [dontShowAgain, setDontShowAgain] = useState(false);
    const words = useRef<HTMLDivElement>(null);

    // Focus starts on the words: a screen reader begins inside the dialog, and the arrow keys scroll
    // what has to be read. The page behind is inert, so Tab cannot leave.
    useEffect(() => {
        words.current?.focus();
    }, []);

    return (
        <>
            {/* No onClick: the scrim is not a way out. Blur only where it is cheap (tsunagi-m-design). */}
            <div aria-hidden="true" className="fixed inset-0 z-[100] bg-slate-950/70 min-[900px]:backdrop-blur-sm" />
            <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="disclaimer-title"
                    aria-describedby="disclaimer-intro"
                    lang={lang}
                    className="flex max-h-full w-full max-w-[560px] flex-col rounded-lg border border-slate-700 bg-slate-900 shadow-xl"
                >
                    <div className="flex min-h-[44px] flex-none items-center gap-3 border-b border-slate-800 px-4">
                        <AlertTriangle className="size-4 shrink-0 text-red-400" aria-hidden="true" />
                        <h2 id="disclaimer-title" className={`${LABEL} min-w-0 flex-1 py-2 text-slate-300`}>
                            {d.title}
                        </h2>
                    </div>

                    <div
                        ref={words}
                        tabIndex={-1}
                        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs leading-relaxed text-slate-300 outline-none"
                    >
                        <p id="disclaimer-intro">{d.intro}</p>
                        <ul className="space-y-2">
                            {d.lines.map((line, i) => (
                                <Dash key={i}>
                                    {line.map((part, j) => (typeof part === 'string'
                                        ? part
                                        : <span key={j} className="font-bold text-slate-100">{part.b}</span>))}
                                </Dash>
                            ))}
                        </ul>
                        <p className="text-[11px] text-slate-500">{d.agreeNote}</p>

                        <div className="space-y-2 border-t border-slate-800 pt-3">
                            <h3 className="font-bold text-slate-100">{NOTICE_TITLE}</h3>
                            <p>{n.open}</p>
                            <p>{n.limits}</p>
                            <p>{n.ai}</p>
                            <p>{n.lead}</p>
                            <ul className="space-y-2">
                                <Dash title={n.sessionsTitle} small={n.sessionsWhen}>{n.sessions}</Dash>
                                <Dash title={n.recordsTitle} small={n.recordsWhen}>{n.records}</Dash>
                            </ul>
                            <p className="text-slate-400">{n.alsoSent}</p>
                            <ul className="space-y-2">
                                <Dash title={n.purposeTitle}>{n.purpose}</Dash>
                                <Dash title={n.whereTitle}>{n.where}</Dash>
                                <Dash title={n.deleteTitle}>{n.deleteBody}</Dash>
                            </ul>
                            {/* A new tab, so a read already in hand is never navigated away from. */}
                            <p>
                                <a
                                    href={privacyUrl(lang)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="-my-2 inline-flex items-center gap-1.5 py-2 text-blue-400 underline underline-offset-2 transition-colors hover:text-blue-300"
                                >
                                    {n.policy}
                                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                                </a>
                            </p>
                        </div>
                    </div>

                    <div className="flex min-h-[52px] flex-none items-center justify-between gap-4 border-t border-slate-800 px-4">
                        <label className="-my-3 flex cursor-pointer select-none items-center gap-2 py-3 text-[11px] uppercase tracking-wider text-slate-400">
                            <input
                                type="checkbox"
                                checked={dontShowAgain}
                                onChange={e => setDontShowAgain(e.target.checked)}
                                className="size-3 rounded border-none bg-slate-700 accent-blue-500"
                            />
                            <span>{d.dontShow}</span>
                        </label>
                        <FillButton Icon={Check} onClick={() => onConfirm(dontShowAgain)}>{d.agree}</FillButton>
                    </div>
                </div>
            </div>
        </>
    );
}

/**
 * One line of either list: a dash, then the words — under a heading where there is one, with when
 * it goes a step quieter. Not the app's usual slate-500 note: it is half of what is being told, and
 * at 12px on this card slate-500 is about 4:1.
 */
function Dash({ title, small, children }: { title?: string; small?: string; children: React.ReactNode }) {
    return (
        <li className="flex gap-2">
            <span className="shrink-0 text-slate-600" aria-hidden="true">—</span>
            <span>
                {title && <span className="block font-bold text-slate-100">{title}</span>}
                {children}
                {small && <span className="block text-slate-400">{small}</span>}
            </span>
        </li>
    );
}
