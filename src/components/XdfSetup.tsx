'use client';

import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';

import { C } from '@/lib/chrome';
import { useLang } from '@/lib/i18n';
import { setXdfFile } from '@/lib/material/sources';
import { XDF_FILES, XDF_SOURCE, XdfFileError, type DefinitionVariant } from '@/lib/material/xdfFile';
import { DropZone } from '@/components/ui';

/**
 * What CALIBRATION shows while the file that names the values is not on this device: one place to put
 * it, where the values appear once it is there.
 *
 * One line under it. It says why the file is needed, and gives way to what was wrong with the last one.
 */
export function XdfSetup({ wanted, onSet }: { wanted: DefinitionVariant; onSet: () => void }) {
    const { t, lang } = useLang();
    const [problem, setProblem] = useState<string | null>(null);

    const take = async (file: File) => {
        try {
            const variant = await setXdfFile(file);
            // The other length is kept, for the day an image of that length is open.
            if (variant === wanted) onSet();
            else setProblem(t.xdfOtherLength);
        } catch (error) {
            setProblem(error instanceof XdfFileError ? t.xdfProblem[error.problem] : t.xdfNotKept((error as Error).message));
        }
    };

    return (
        // The pane takes the drop, not only the line. No accept list: a phone's picker greys out a type
        // it does not know, and .xdf is one.
        <DropZone
            className="mx-auto h-full w-full max-w-[420px] justify-center px-4"
            label={C.bChooseXdf}
            name={XDF_FILES[wanted]}
            note={t.xdfNote}
            problem={problem}
            accept=""
            onFile={file => void take(file)}
        >
            {XDF_SOURCE && (
                <a
                    href={XDF_SOURCE.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-blue-400 transition-colors hover:text-blue-300"
                >
                    {XDF_SOURCE.label[lang]}
                    <ExternalLink className="size-3" />
                </a>
            )}
        </DropZone>
    );
}
