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
   XDF が届くアカウントとして開くには、同じ UUID を `OWN_DEVICE_ACCOUNTS=` にも書きます。書かなければ、
   XDF が届かない人（`/xdf/*` と `/api/definitions` が 404）として開きます。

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
| `public/xdf/Siemens_SMG_II_510_24K.xdf`<br>`public/xdf/Siemens_SMG_II_510_512K.xdf` | MS4X Dev Team の TunerPro XDF（Olza 提供） | アプリで自分のファイルをセットするまで、較正を**解読できない**（読み取りと EXPORT はできる）。XDF に依存するテストは skip。配信するマシンでは要る |
| `packages/xdf-engine/fixtures/` に同じ 2 本 | 上と同じファイル（パーサのテストが中身を固定している） | `smg2-510.test.ts` が skip |
| `public/factory/Y7843256.0DA` … `Y7843259.0DA` | BMW SP-DATEN（`E46_v74/data/GDSMG2/`）の較正データ 4 本 | STOCK / 他 ZB の参照が出ない（「工場参照なし」と表示、アプリは動く） |
| `E46_v74/` | BMW SP-DATEN 一式 | 工場データと実車の照合テスト（`factory.test.ts`）が skip |
| `data/extractions/5c5a0c857acd.bin` ほか | 実車から読んだイメージ | 実車に対するテスト（CRC・逆アセンブル・消去表）が skip |

どれも**自分で入手したものを置く**前提です。ここから配布はしません。運営者のビルドが載せる `/factory/*` と
`/xdf/*` は、サインインした持ち主にだけ出します（`functions/_middleware.ts` の `OWNER_ONLY`）。
ただし `/xdf/*` は、そのうち `OWN_DEVICE_ACCOUNTS` に書いたアカウントだけです。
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
（`WebSerialTransport` / `Ds2Link` / `Smg2ReadLink` は本番クラスがそのまま動きます）。

## 画面の操作で通す試験

`npm run e2e` は、ビルドしたアプリを Chromium で開き、画面のボタンだけで操作します。車、定義ファイル、ゲートは作り物です。
XDF が無い端末で、読み取りと EXPORT ができること、CALIBRATION が一度だけファイルを求めること、違うファイルを断ること、選んだ
その場所に値が出ること、開き直しても残ること、ファイルについて何も送らないことを、PC と電話機で確かめます。流れは
`tools/e2e/scenarios/`、報告は `e2e-report/`。

## 構成

```
packages/
  ds2-core/         E46M3-Diagnosis からのベンダーコピー（一次ソースは向こう）
                    verify:ds2-core-sync がハッシュ不一致でビルドを落とす
  ds2-smg2/         SMG II 固有: メモリ配置・読取専用リンク・アドレス空間 PROBE
  ds2-transport/    バイトトランスポート2種と経路判定。Tuner の byteTransport.ts 系を移植
  xdf-engine/       XDF パーサ / バリデータ / コーデック（ECU 非依存、エンディアンは定義から）
functions/          Cloudflare Pages Functions: ゲート（_middleware.ts・_owner-gate/）と
                    SYNC API（/api/extractions・/api/diagnostics。持ち主ごとに分けて保存・一覧・取得・削除）
migrations/         D1 スキーマ
scripts/            ビルド順序 / プレビューのブランド付け / SW 生成 / ds2-core 同期検査 /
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

`ds2-core` は**編集しないこと**。直すなら上流（`E46M3-Diagnosis/packages/ds2-core`）を直して
コピーし直す。あのファイル群のコメントは実車で取った測定値と、各ガードが生まれた事故の記録です。

## XDF を届ける仕組み

XDF は MS4X Dev Team のもので、アプリからは配りません。読む順は次の三つで、先にあったものを使います（`src/lib/material/sources.ts`）。

1. アカウントから届いた写し（端末の IndexedDB `smg2-material`）
2. 利用者がセットした自分のファイル（同じ所。どこにも送らない）
3. `/xdf/*`（`OWN_DEVICE_ACCOUNTS` に書いたアカウントにだけ答える）

書いたアカウントでサインインすると、最初の端末が `/xdf/*` の 2 本を D1 の `definitions` に入れ、ほかの端末は開いたときに
そこから受け取ります（`ownDevices.ts`、`/api/definitions`）。押すものはなく、一度届けば圏外でも開きます。

どのファイルも、開く前に確かめます（`xdfFile.ts` の `openXdf`）。`editions.json` に載ったハッシュと一致し、項目の数、
アドレスの範囲、このプロジェクトの訂正が前提にする値がすべて合うものだけを開きます。

**配信の前に、運営者がすること：**

1. XDF を置いたマシンで `npm test` を通し、`npm run xdf:editions` を実行して `editions.json` をコミットする。空のままだと `npm run deploy` が拒否する
2. `migrations/0005_definitions.sql` をリモートの D1 に当てる
3. Pages の secret `OWN_DEVICE_ACCOUNTS` に、自分のアカウントの番号を入れる。無いと、運営者の端末にも XDF が届かない
4. 取得先の案内を決めたら、`xdfFile.ts` の `XDF_SOURCE` に書く。`null` のあいだ、画面はファイル名だけを出す
