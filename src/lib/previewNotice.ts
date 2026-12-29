'use client';

/**
 * The ACW build's first-run dialog: the disclaimer, and what the build sends, when, what for, who can
 * see it and how it goes — in front of everyone, signed in or not.
 *
 * Two things in one dialog, as TUNER's is (tsunagi-m-ux §6): five lines that are agreed to, and under
 * them the notice, which is told and not agreed to. `syncAllowed()` is the first question every
 * request path in this app asks (`ownerApi.ts`, `useCloud`), so nothing is sent until the dialog has
 * been answered on this browser — and, since the build is open to everyone (GATE_MODE=open), not then
 * either unless the gate says this browser is signed in.
 *
 * **The notice's words** began as m3's page (2026-09-24). Since the build opened (operator,
 * 2026-12-02) they start from the privacy policy's `#preview`: open to everyone, nothing sent while
 * not signed in, the AI features with a sign-in and MOROMI. The family's sentences are
 * `acwCopy.ts`; what is below is this app's. The lists describe what `buildPayload` (sync.ts) and
 * `diagnosticPayload` (diagnostics.ts) put in a request, plus the user agent the API records beside
 * each row; the policy lists the same things at length. A change to either payload is a change to
 * this text and to that list, and a new key below.
 *
 * **Confirmed once per browser, under a versioned key.** `v3` since the XDF became the
 * reader's own to set (operator, 2026-12-29): everyone reads the new text once. A key that is missing — or storage that refuses to be read — means not
 * confirmed. A key that cannot be WRITTEN still lets the reader through for this page's life.
 *
 * **The disclaimer's answer is kept only when asked to.** 今後表示しない, ticked, keeps it under its own
 * versioned key; unticked, it holds for this page and the dialog comes back next time (operator,
 * 2026-10-28, for every tool of the family). The notice's confirmation is kept either way.
 *
 * **Production never sees it.** Everything here starts from `isPreviewBuild()`, so a build with no
 * `app-variant` draws no dialog, reads no key and — as before — sends nothing.
 */

import { useSyncExternalStore } from 'react';

import { ACW_COPY } from './acwCopy';
import type { Lang } from './i18n';
import { isPreviewBuild } from './owner-sync';

/** Where the confirmation is kept. The version is in the name, so a new notice is a new key. */
export const NOTICE_KEY = 'preview-notice:v3';

/** Where the disclaimer's answer is kept, when 今後表示しない was ticked. A changed text is a new key. */
export const DISCLAIMER_KEY = 'disclaimer:v1';

/** The notice's heading: the app as the preview names itself — the gate's page, the branded manifest. */
export const NOTICE_TITLE = 'E46M3SMG2 /// MAPPING — ACW';

/** This app's AI features, by name, for the family's sentences (acwCopy.ts). */
export const AI_FEATURES: Record<Lang, string> = { ja: 'SYNC、記録の送信', en: 'SYNC and the records' };

export interface DisclaimerText {
    title: string;
    intro: string;
    /** Each line in parts, the ones to set bold marked. */
    lines: readonly (readonly (string | { b: string })[])[];
    agreeNote: string;
    dontShow: string;
    /** The one way on. Named by `agreeNote`, so it is in the reader's language. */
    agree: string;
}

export const DISCLAIMER: Record<Lang, DisclaimerText> = {
    ja: {
        title: '免責事項',
        intro: '本ソフトウェア（以下「本ツール」）は、BMW E46 M3 の SMG II 変速機 ECU の較正を読み出し、解読し、編集してファイルに書き出す実験的なツールです。ご利用の前に、以下すべてにご同意ください。',
        lines: [
            ['本ツールは ECU に書き込みません。書き出したファイルを別の道具で ECU に書き込むと、変速機・駆動系・車両その他に', { b: '重大な損傷' }, 'を与える可能性があります。すべて', { b: '自己責任' }, 'でご利用ください。'],
            ['本ツールは', { b: '現状有姿・無保証' }, 'で提供されます。作者および貢献者は、本ツールの使用または使用不能に起因するいかなる損害についても', { b: '一切責任を負いません' }, '。'],
            ['チューニングは競技・オフロード等、', { b: '法令で認められた用途' }, 'に限られます。公道走行・排出ガス・保安基準その他の', { b: '法令適合は利用者の責任' }, 'です。'],
            ['読み出したままのファイルを、必ず', { b: 'バックアップ' }, 'として保管してください。'],
            ['読み出しは、イグニッション ON・エンジン停止で、', { b: 'バッテリー電圧と通信が安定した環境' }, 'で行ってください。'],
        ],
        agreeNote: '「同意して続ける」を押した場合、上記に同意したものとみなします。',
        dontShow: '今後表示しない',
        agree: '同意して続ける',
    },
    en: {
        title: 'DISCLAIMER',
        intro: 'This software (the "Tool") is an experimental utility for reading, decoding and editing the calibration of the BMW E46 M3’s SMG II transmission ECU, and saving it to a file. Before using it, you must agree to all of the following.',
        lines: [
            ['The Tool does not write to the ECU. Putting a file it saved into an ECU with another tool may cause ', { b: 'serious damage' }, ' to the transmission, drivetrain, vehicle, and beyond. Use it entirely ', { b: 'at your own risk' }, '.'],
            ['This Tool is provided ', { b: 'as-is, without warranty' }, '. The author and contributors accept ', { b: 'no liability whatsoever' }, ' for any damage arising from its use or inability to be used.'],
            ['Tuning is limited to ', { b: 'legally permitted uses' }, ' such as competition and off-road. ', { b: 'Legal compliance' }, ' for public-road use, emissions, and safety standards is the user’s responsibility.'],
            ['Always keep the file exactly as it was read as a ', { b: 'backup' }, '.'],
            ['Read with the ignition on and the engine stopped, with ', { b: 'stable battery voltage and a stable connection' }, '.'],
        ],
        agreeNote: 'Clicking “Agree & Continue” is taken as your acceptance of the above.',
        dontShow: 'Don’t show again',
        agree: 'Agree & Continue',
    },
};

export interface PreviewNoticeText {
    /** Open to everyone; nothing sent while not signed in. */
    open: string;
    /** What works as it is, what takes the reader's own XDF, and what a sign-in adds. */
    limits: string;
    /** Who the AI features are for. */
    ai: string;
    /** Leads the list: what goes while signed in, and why. */
    lead: string;
    sessionsTitle: string;
    /** What one saved session holds. */
    sessions: string;
    sessionsWhen: string;
    recordsTitle: string;
    /** What one error record holds. */
    records: string;
    recordsWhen: string;
    alsoSent: string;
    purposeTitle: string;
    purpose: string;
    whereTitle: string;
    where: string;
    deleteTitle: string;
    deleteBody: string;
    /** The link to the privacy policy's preview section. */
    policy: string;
}

export const PREVIEW_NOTICE: Record<Lang, PreviewNoticeText> = {
    ja: {
        open: ACW_COPY.ja.open,
        limits: '車からの読み出しとファイルへの書き出しは、そのまま使えます。較正の解読と編集には、ご自身で用意した定義ファイル（XDF）が要ります。STOCK との比較は、サインインすると使えます。',
        ai: ACW_COPY.ja.ai(AI_FEATURES.ja),
        lead: ACW_COPY.ja.sentWhenSignedIn,
        sessionsTitle: '保存したセッション',
        sessions: 'SMG II ECU から読み出したイメージ、ZB 番号、製造者データ、編集した値、読み出しの記録',
        sessionsWhen: 'SYNC を押して保存したときに送ります。',
        recordsTitle: 'エラーの記録',
        records: '読み出しごとの結果とエラーの文面、通信記録の抜粋、ZB 番号',
        recordsWhen: '読み出しのたびと、失敗したときに自動で送ります。通信できないときは端末に残し、次に送ります。',
        alsoSent: 'どちらにも、アプリの版とブラウザの種類が付きます。',
        purposeTitle: '使いみち',
        purpose: 'ご本人が別の端末で記録を開くため、そして不具合を調べてツールを直すためだけに使います。',
        whereTitle: '保存先と、見られる人',
        where: 'Cloudflare のデータベース（アジア太平洋地域）に、アカウントごとに分けて保存します。見られるのは、ご本人と運営者だけです。',
        deleteTitle: '削除',
        deleteBody:
            '保存したセッションとエラーの記録は、アプリの中でいつでも削除できます。まとめて削除したいときは、Discord からご連絡ください。',
        policy: '詳しくはプライバシーポリシー',
    },
    en: {
        open: ACW_COPY.en.open,
        limits: 'It reads from the car and saves to a file as it is. Decoding and editing the calibration takes a definition file (XDF) of your own. Comparing with STOCK is there once you sign in.',
        ai: ACW_COPY.en.ai(AI_FEATURES.en),
        lead: ACW_COPY.en.sentWhenSignedIn,
        sessionsTitle: 'Sessions you save',
        sessions: 'the image read from the SMG II ECU, the ZB number, the manufacturer data, your edits and the read log',
        sessionsWhen: 'Sent when you press SYNC to save one.',
        recordsTitle: 'Error records',
        records: 'the outcome and any error text of each read, an excerpt of the communication, and the ZB number',
        recordsWhen: 'Sent automatically after each read, and whenever something fails. Without a connection they wait on the device and go next time.',
        alsoSent: 'Both carry the app version and the browser type.',
        purposeTitle: 'What it is for',
        purpose: 'Only for opening your records on your other devices, and for finding and fixing faults in the tool.',
        whereTitle: 'Where it is kept, and who can see it',
        where: 'In a Cloudflare database (Asia-Pacific), kept separately per account. Only you and the operator can see it.',
        deleteTitle: 'Deleting it',
        deleteBody: 'You can delete saved sessions and error records in the app at any time. To have everything deleted at once, contact us on Discord.',
        policy: 'Privacy policy, in full',
    },
};

/** Answered on this page — all there is when storage would not keep it, or was not asked to. */
let confirmedHere = false;
const listeners = new Set<() => void>();

/** Whether the owner has confirmed the notice on this browser. Storage that cannot be read is "no". */
export function noticeConfirmed(): boolean {
    if (confirmedHere) return true;
    try {
        return localStorage.getItem(NOTICE_KEY) !== null;
    } catch {
        return false;
    }
}

/** Whether the disclaimer has been agreed to: on this page, or kept by 今後表示しない. */
export function disclaimerAgreed(): boolean {
    if (confirmedHere) return true;
    try {
        return localStorage.getItem(DISCLAIMER_KEY) !== null;
    } catch {
        return false;
    }
}

/**
 * 同意して続ける. The notice's confirmation is kept when storage allows, the disclaimer's only when
 * 今後表示しない is ticked; either way both hold until the page goes.
 */
export function confirmNotice(dontShowAgain = false): void {
    confirmedHere = true;
    const now = new Date().toISOString();
    try {
        localStorage.setItem(NOTICE_KEY, now);
        if (dontShowAgain) localStorage.setItem(DISCLAIMER_KEY, now);
    } catch {
        // Private mode, or a full quota: answered for this page, asked again on the next.
    }
    listeners.forEach(listener => listener());
}

/** The dialog stands in front of the app: an ACW build, not yet answered — signed in or not. */
export function noticeRequired(): boolean {
    return isPreviewBuild() && !(noticeConfirmed() && disclaimerAgreed());
}

/**
 * Whether this page may ask the gate anything at all, let alone send: a preview build whose reader
 * has answered the dialog. The gate's own answer comes after this one (`ownerApi.ts`).
 */
export function syncAllowed(): boolean {
    return isPreviewBuild() && !noticeRequired();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    // Answered in another tab of this browser, for good: this tab's dialog goes too, rather than
    // asking twice.
    const onStorage = (event: StorageEvent) => {
        if (event.key === NOTICE_KEY || event.key === DISCLAIMER_KEY || event.key === null) listener();
    };
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', onStorage);
    };
}

/**
 * Whether the notice is up.
 *
 * `useSyncExternalStore` for the reason `usePreviewBuild` uses it: the prerender cannot know, and
 * says `false`, so the export carries no dialog; the first client render reads the page and the
 * storage and puts it up.
 */
export function usePreviewNoticeOpen(): boolean {
    return useSyncExternalStore(subscribe, noticeRequired, () => false);
}
