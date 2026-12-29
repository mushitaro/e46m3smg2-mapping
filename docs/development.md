# 手元で動かす

README の「開発」の続き。2026-12-02 に README から移し、ACW 版（ゲートを開いた形）に合わせて直した。

## ACW 版をゲート・Functions・D1 込みで動かす

`npm run dev` は画面だけです。SYNC まで動かすには、ACW 版をビルドして `wrangler pages dev` で開きます。

1. リポジトリ直下に `.dev.vars` を作る（gitignore 済み。コミットしない）:

   ```
   M3_CLIENT_SECRET=<32 文字以上のランダムな文字列。手元用なので何でもよい>
   GATE_DEV_ACCOUNT=<任意の UUID。例 aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa>
   ```

   `GATE_DEV_ACCOUNT` は m3 を経由せずに「この UUID のアカウントとしてサインイン済み」とみなす手元用の
   抜け道で、**ホストが localhost / 127.0.0.1 のときだけ効きます**（配信先では無視される）。
   UUID を変えて起動し直すと、別のオーナーとして分離を確かめられます。
   **この行を消すと、サインインしていない人として開きます**（`wrangler.jsonc` の `GATE_MODE` が `open` なので、
   アプリはそのまま使え、`/api/*`・`/factory/*`・`/xdf/*` だけが 401 になる）。

2. ローカルの D1 にマイグレーションを当てる: `npx wrangler d1 migrations apply smg2-tuner-runs --local`
3. `npm run build:preview && npm run preview` → http://localhost:5048

リモートの D1 に当てる操作（`--remote`）と配信は運営者だけが行います。

## ゲートを開く・閉じる

`wrangler.jsonc` の `vars.GATE_MODE` が `open` のときだけ開きます。行を消して配信し直すと、前と同じに閉じます。
開いても、m3 が利用権（`owner_preview`）を確かめた人にだけ持ち主が付き、SYNC と記録の送信はその人だけのものです。
送る経路は `src/lib/ownerApi.ts` の `ownerApi()` の一つだけで、ゲートが `active` と答えなければ要求そのものを作りません。

## 手元に必要なファイル（このリポジトリには入っていないもの）

このリポジトリは公開です。次の 3 種類は**他者のもの、または 1 台の車のもの**なので入っていません
（`.gitignore` 済み。`npm run check:public-tree` がコミット前（pre-commit フック）と `npm run deploy` で検査します）。
理由と出所は [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md)。

| 置き場所 | 中身 | 無いとどうなるか |
|---|---|---|
| `public/xdf/Siemens_SMG_II_510_24K.xdf`<br>`public/xdf/Siemens_SMG_II_510_512K.xdf` | MS4X Dev Team の TunerPro XDF（Olza 提供） | 読み取りと EXPORT はできるが、較正を**解読できない**（CALIBRATION タブが開かない）。XDF に依存するテストは skip |
| `packages/xdf-engine/fixtures/` に同じ 2 本 | 上と同じファイル（パーサのテストが中身を固定している） | `smg2-510.test.ts` が skip |
| `public/factory/Y7843256.0DA` … `Y7843259.0DA` | BMW SP-DATEN（`E46_v74/data/GDSMG2/`）の較正データ 4 本 | STOCK / 他 ZB の参照が出ない（「工場参照なし」と表示、アプリは動く） |
| `E46_v74/` | BMW SP-DATEN 一式 | 工場データと実車の照合テスト（`factory.test.ts`）が skip |
| `data/extractions/5c5a0c857acd.bin` ほか | 実車から読んだイメージ | 実車に対するテスト（CRC・逆アセンブル・消去表）が skip |

どれも**自分で入手したものを置く**前提です。ここから配布はしません。運営者のビルドが載せる `/factory/*` と
`/xdf/*` は、サインインした持ち主にだけ出します（`functions/_middleware.ts` の `OWNER_ONLY`）。
`npm test` は新しい clone でも通ります（該当するテストは skip と表示されます）。
変更を信じる前には、ファイルを置いた状態で一度通してください — skip は合格ではありません。


**経路判定は Tuner に準拠**。Android は名前で判定して WebUSB に回します —
Chrome for Android は `navigator.serial` を持つのに Bluetooth しか列挙せず、
USB の K+DCAN はピッカーに出ないためです。`/link-check` で自分の端末の経路を確認できます。

**PWA / モバイル / SYNC**: Android Chrome から WebUSB(FTDI) で吸い出せます。ACW 版では
SYNC で自分のアカウントに保存でき、運営者は `npm run pull` で手元に落とせます。詳細は
[pwa-and-sync.md](pwa-and-sync.md)。iOS は Web Serial も WebUSB も無いため**非対応**。

ハードウェア無しで全経路を試すには、ハブの **PRACTICE MODE**。
シミュレートされるのは**デバイス**であって、リンクではありません
（`WebSerialCable` / `Link` / `Smg2ReadLink` は本番クラスがそのまま動きます）。

## 画面の操作で通す試験

`npm run e2e` は、二つの版をビルドし、Chromium で画面のボタンを押して、接続から保存まで通します。ケーブルの口（Web Serial と
WebUSB）の向こうに模擬の SMG II を置き、データが通る所ごとに中身を確かめます：回線の電文、画面の値、保存したファイル、
SYNC の行。報告と画面の写しは `e2e-report/`。名前の一部を渡すと、その分だけ走ります（`npm run e2e -- phone`）。
Playwright は依存に入れず、機械にあるものを使います。

| 通すこと | 確かめること |
|---|---|
| PC：接続、PROBE、二度読み、値の表示、編集、EXPORT、読み直して開く | 読む命令だけが出る。表の 5,357 個の値が車のバイトと同じ。ファイルは車のバイトと編集とチェックサムだけ。開き直しても編集が残る |
| 一つの答えが 2.6 秒遅れる | どの値も別の番地のものにならない |
| 途中で STOP | 届いた分だけが残り、名前が RAW になる。赤い文は出ない。もう一度読める |
| イグニッションが切れる | 答えが無いことが画面に出る。一バイトも来ない時も出る。戻せばもう一度読める |
| ケーブルが抜ける（読んでいる間、何もしていない間） | 抜けたことが画面に出て、ボタンが CONNECT になる。差し直して押せば読み取りに戻れる |
| 電話機（WebUSB） | 答えの遅れと、抜いて差し直すことも含めて、値が車のバイトと同じ |
| ACW 版、サインインなし | `/api/` へ何も送らない |
| ACW 版、サインインあり | SYNC の行が読んだままのバイトと編集を持ち、別の端末で開ける |

作り物：車のイメージと答える速さ、定義（XDF）、ゲート（だれがサインインしているかだけを決める）、D1（`node:sqlite`）。
通っても、実車で動いた証拠にはなりません。FLASH は対象外です。

## 構成

```
packages/
  mate/             ケーブル（Web Serial・WebUSB + FTDI）と、その上のリンク（待ち・聞き直し・順番）。複製で、
                    verify:vendor が packages/VENDOR.json と違えばビルドを落とす
  ds2-transport/    DS2 の回線の設定・経路判定と画面の文・通信の記録
  ds2-smg2/         SMG II 固有: メモリ配置・送ってよい命令・待ち時間・答えの見分け・アドレス空間 PROBE・模擬の SMG II
                    src/ported/ds2-tool は karter16 さんの MSS54 DS2 Tool から移した部品（MIT の範囲の外）
  xdf-engine/       XDF パーサ / バリデータ / コーデック（ECU 非依存、エンディアンは定義から）
functions/          Cloudflare Pages Functions: ゲート（_middleware.ts・_owner-gate/）と
                    SYNC API（/api/extractions・/api/diagnostics。持ち主ごとに分けて保存・一覧・取得・削除）
migrations/         D1 スキーマ
scripts/            ビルド順序 / プレビューのブランド付け / SW 生成 / 複製と移植の検査 /
                    ゲート・公開ツリー・ブランドの検査 / 配信の関門 / D1 からの取り出し
public/icons/       M ICON の mapping セット（製品版）と -dev- セット（ACW 版）。
                    tsunagi-m3 の scripts/m-icons.mjs --word mapping で生成
src/
  app/page.tsx        シェル。hub は hubConfig() で導出
  components/         ui.tsx・Hub.tsx・MMark.tsx は ///M 共通プリミティブ
  hooks/useSmg2Link   ケーブルの状態だけを持つ（ワークスペースの有無は持たない）
  hooks/usePwa        SW 登録・更新通知・インストールプロンプト
  lib/                定義の選択・ワークスペース・PRACTICE デバイス・SYNC（owner-sync.ts は正本の複製）
```

`mate` は**編集しないこと**。元のリポジトリを直して `node scripts/vendor.mjs --update mate <clone>` で写し直し、検査が言う所の版をそろえて `npm install` をします。
通信の作りと、載せ替えたときの新旧の比較は [link.md](link.md)。
