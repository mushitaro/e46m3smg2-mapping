'use client';

import React, { useState } from 'react';
import { ExternalLink, FileCode } from 'lucide-react';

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
        <div className="mx-auto flex h-full w-full max-w-[420px] flex-col justify-center px-4">
            {/* No accept list: a phone's picker greys out a type it does not know, and .xdf is one. */}
            <DropZone Icon={FileCode} label={C.bChooseXdf} hint={XDF_FILES[wanted]} accept="" onFile={file => void take(file)} />
            <p role="status" className={`mt-3 min-h-[36px] text-center text-[11px] leading-relaxed ${problem ? 'text-red-400' : 'text-slate-400'}`}>
                {problem ?? t.xdfNote}
            </p>
            {XDF_SOURCE && (
                <a
                    href={XDF_SOURCE.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 text-[11px] text-blue-400 transition-colors hover:text-blue-300"
                >
                    {XDF_SOURCE.label[lang]}
                    <ExternalLink className="size-3" />
                </a>
            )}
        </div>
    );
}
