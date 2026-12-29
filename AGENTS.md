# E46M3SMG2 /// MAPPING

<!-- BEGIN:tsunagi-m — tsunagi-m の scripts/check.mjs --write が書く。手で直さない -->
## TSUNAGI///M

このリポジトリは **E46M3SMG2 /// MAPPING**。TSUNAGI///M の MAPPING カテゴリのアプリ（ACW 群）。

- TSUNAGI///M は、ツール（七つのカテゴリのアプリ）、M の土台、土台の上の Mainstay、M の接点でできている（運営者、2026-11-12。七つ目の MANA は 2026-12-21 に足した）。**土台**は、本人・利用権・委任とエンジンの口を、全部の Mainstay に同じ口で出す。本番は `tsunagi-m.pages.dev` で本人・利用権・委任を持ち、m3 は 2026-11-28 からそのクライアント（住所 `m.tsunagi.app` はまだ向けていない）。**Mainstay** は、M の道具を自分の事業で回す会社（今は **m3** と **GREN BLUE**）。m3 に特別な入口は無い。**接点**は二つ：**Matrix** は LLM とツール、**Manifold** は車とオーナーをつなぐ。
- カテゴリごとに PUBLIC 群と ACW 群（AGENTS Co-WORKS）があり、どちらも誰でもサインインせずに使える（運営者、2026-12-02）。見える所では「ACW 版」と呼び、識別子（`preview`、`owner_preview`、`/mcp/works`）は変えない。AI を使える機能（Matrix コネクタ、SYNC、記録の送信）は、MESH で MOROMI を仕込んでサインインした人のもの（利用権 `owner_preview`）。Matrix の public はログイン不要のロジックだけで、Matrix コネクタはその人が開いている ACW 版をその人の AI と動かす。
- 書き込み・フラッシュと、新しい機器の接続の許可は、アプリの画面で人が行う。LLM のツールにしない。画面で一度許可したケーブルのつなぎ直しと切断、ACW 版どうしの切り替えは、オーナーが声で頼めばよい（運営者、2026-10-28）。
- 開発の規範は tsunagi-m リポジトリの Skill で、正本はそこだけ。最初に `tsunagi-m` を読み、その索引から場面の Skill を選ぶ。Claude ではプラグイン `tsunagi-m`、ほかのクライアントでは `../tsunagi-m/skills/<名前>/SKILL.md`（手元に無ければ GitHub の `mushitaro/tsunagi-m`、private）を読む。このリポジトリに Skill の写しを置かない。
- 仕事を終える前に、`tsunagi-m-project` の「終わった、と言える条件」を通す（コード、コメント、README、この AGENTS.md、docs、Skill、法務文書、カタログ、検査、リリース）。
- ずれの検査：`node ../tsunagi-m/scripts/check.mjs e46m3smg2-mapping`
<!-- END:tsunagi-m -->

E46 M3 の SMG II（DS2 `0x32`）を読み、マップを書くツール。
Next.js 16 / React 19 / Tailwind v4、`output: 'export'`。dev は 5047（`wrangler pages dev` は 5048）。
製品版（`npm run build`）はブラウザだけで動き、どこにも送らない。ACW 版（AGENTS Co-WORKS。
`npm run build:preview`、Pages プロジェクト `e46m3smg2-mapping-preview`）は誰でも使え、
Pages Functions（`functions/`）、ゲート（`functions/_middleware.ts`。`GATE_MODE=open` で開いている）、
D1（`smg2-tuner-runs`、binding `RUNS_DB`、`migrations/`）がある。

## 参照するスキル

指示が無くても、手を動かす前に読む。

| 何を決めるとき | スキル |
|---|---|
| 意匠・レイアウト・ハブ・z-index・文言 | `tsunagi-m-design` |
| 技術選定・リポジトリ構成・検査列・ポート | `tsunagi-m-stack` |
| 環境・配信・命名・アイコン | `tsunagi-m-release` |
| スマホでの実装 | `tsunagi-m-mobile` |

## この repo の決まり

- **読み取りと書き込みはパッケージで分かれている。**`@tsunagi/ds2-smg2` は読むだけで、
  書き込みは `@tsunagi/ds2-smg2-write` にしか無い。前者に書き込みを足さない。
- `packages/mate`（ケーブルと、一往復ずつ運ぶリンク）は `mushitaro/mate-tsunagi` の**複製**。ここで編集しない。向こうを直して
  `node scripts/vendor.mjs --update mate <clone>`。版の記録は `packages/VENDOR.json` 一つで、違えばビルドが落ちる。
- karter16 さんの MSS54 DS2 Tool から移した部品は `packages/ds2-smg2/src/ported/ds2-tool` にだけ置く（電文の枠と
  チェックサム、命令と状態の番号、メモリ読み取りの中身）。根の MIT の範囲の外で、使いたい人は karter16 さん本人に確認する。
  足すときは、その README に一行足す。外へ写すと `npm run verify:ported` でビルドが落ちる。
- 待ち時間と聞き直しの数は `packages/ds2-smg2/src/link.ts` の `TIMING` と `STEPS` 一か所。SMG II に送ってよい命令も同じファイルの
  `readOnly` が決め、リンクは送るたびに（聞き直し・目印・生存確認も）そこを通る。答えの見分けと目印は `protocol.ts`。
- 普段の電文と時間は、載せ替える前と同じに保つ（`docs/link.md`）。
- 画面か通信を変えたら `npm run e2e`（画面のボタンで接続から保存まで通す。`docs/development.md`）。流れを足したら `tools/e2e/scenarios.mjs` に足す。
- `scripts/deploy.mjs` は `out/sw.js` の `SOURCE_ID` が現在のソースと一致しなければ拒む。
  この砦を迂回しない。
- `src/components/ui.tsx` がこの系で最も揃ったプリミティブ集。新しい部品はここに足す。
- `functions/_owner-gate/*` と `src/lib/owner-sync.ts` は tsunagi-m3 の `tools/owner-gate` の
  **バイト単位の複製**で、ここでは決して編集しない。直すのは正本の側で、直したら複製し直して
  `npm run gate:verify` で一致を確かめる。
- `/api/*` のクエリはすべてオーナーで絞る（`owner = ?`）。オーナーはゲートが渡したもの
  （`ownerOf(context.data)`）だけから取り、リクエストの中身からは取らない。
- ACW 版が送るのは、初回の画面に答えたあとで、サインインしているときだけ。`/api/*` を呼ぶのは
  `ownerApi()`（`src/lib/ownerApi.ts`）だけで、`syncAllowed()` とゲートの `active` を確かめてから要求を作る。
  新しく足す経路もこれを通す（`previewNotice.test.ts` が見る）。送る中身を変えたら、お知らせの文面と
  プライバシーポリシーの `#preview` を一緒に直し、キーの版を上げる。
- MOROMI の案内は STARTUP › CLOUD（サインインの所）の一行だけ。ほかの所に置かない。
- `/factory/*` と `/xdf/*` は、ゲートが開いていても持ち主にだけ出す（`functions/_middleware.ts` の `OWNER_ONLY`）。
- デプロイは `npm run deploy` だけ。`wrangler pages deploy` を直接叩かない。
- `public/factory/`（BMW の工場較正）と `public/xdf/`（第三者の XDF）は手元にだけ置くファイルで、
  git に入れない（`.gitignore` 済み、`npm run check:public-tree` とデプロイの砦が検査する）。
