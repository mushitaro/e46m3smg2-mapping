'use client';

import React, { useState } from 'react';
import { ExternalLink, FileCode } from 'lucide-react';

import { C } from '@/lib/chrome';
import { useLang } from '@/lib/i18n';
import { setXdfFile } from '@/lib/material/sources';
import { XDF_FILES, XDF_SOURCE, XdfFileError, type DefinitionVariant } from '@/lib/material/xdfFile';
import { DropZone, Section } from '@/components/ui';

/**
 * DEFINITION, on a device that holds none: which file is missing, where it is from, and the one
 * control that sets it. It stands where the definition itself is shown once there is one.
 *
 * `wanted` is the file for the image in hand, or both when no image is open and neither is here.
 */
export function XdfSetup({ wanted, onSet }: { wanted: readonly DefinitionVariant[]; onSet: () => void }) {
    const { t, lang } = useLang();
    const [said, setSaid] = useState<{ text: string; problem: boolean } | null>(null);

    const take = async (file: File) => {
        setSaid(null);
        try {
            const variant = await setXdfFile(file);
            if (!wanted.includes(variant)) setSaid({ text: t.xdfOtherLength(XDF_FILES[wanted[0]]), problem: false });
            onSet();
        } catch (error) {
            setSaid({
                text: error instanceof XdfFileError ? t.xdfProblem[error.problem] : t.xdfNotKept((error as Error).message),
                problem: true,
            });
        }
    };

    return (
        <Section title={C.secDefinition} note={t.xdfNote}>
            {XDF_SOURCE && (
                <a
                    href={XDF_SOURCE.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mb-2 inline-flex items-center gap-1 text-[11px] text-blue-400 transition-colors hover:text-blue-300"
                >
                    {XDF_SOURCE.label[lang]}
                    <ExternalLink className="size-3" />
                </a>
            )}
            {/* No accept list: a phone's picker greys out a type it does not know, and .xdf is one. */}
            <DropZone
                Icon={FileCode}
                label={C.bChooseXdf}
                hint={wanted.map(variant => XDF_FILES[variant]).join(' / ')}
                accept=""
                onFile={file => void take(file)}
            />
            {/* The height is kept while there is nothing to say, so nothing below moves. */}
            <p role="alert" className={`mt-2 min-h-[36px] max-w-[70ch] text-[11px] leading-relaxed ${said?.problem ? 'text-red-400' : 'text-slate-400'}`}>{said?.text}</p>
        </Section>
    );
}
