# E46M3SMG2 /// MAPPING

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
[English](README.md) | 日本語
<!-- END:readme-switch -->

<!-- readme: reviewed 0.3.0, english d07bda4ada86 -->

BMW E46 M3 の SMG II 変速機 ECU（Siemens SMG2、software 510、DS2 `0x32`）の較正を車から読み出し、名前の付いた値として見せ、編集したものをファイルに書き出します。TSUNAGI///M の MAPPING のツールです。

## 使う

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- ACW 版（AGENTS Co-WORKS）：<https://e46m3smg2-mapping-preview.pages.dev/>
- 誰でも、無償で、サインインせずに使えます。
<!-- END:readme-open -->

- 動くところ：PC（Chrome か Edge。Web Serial）か Android（Chrome。WebUSB）。iOS はどちらも無いので動きません。自分の端末の経路は、アプリの `/link-check` で分かります。
- 要るもの：K+DCAN ケーブル（イグニッション ON、エンジン停止）。手元にファイルがあれば、ファイルだけでも。
- サインインしていないときにできるのは、車からの読み出しとファイルへの書き出しまでです。XDF での解読・編集と、STOCK との比較は、サインインすると使えます。
- 車が無くても、ハブの PRACTICE MODE で、模擬の ECU を相手に全部の経路を試せます。

## AI と一緒に

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **無料の MCP サーバー（MAPPING）**：渡したファイルを AI が読み、計算します。自分の PC で動き、サインインは要りません：`npx -y matrix-tsunagi mcp mapping`
- MOROMI について：[MESH](https://m3.tsunagi.app/mesh)
<!-- END:readme-ai -->

- 無料のサーバーは、SMG II の読み出したファイルを読み（ZB 番号、チェックサム）、お手持ちの XDF で較正を解読し、二つのファイルを比べます。中身はこのリポジトリのコードです：`npx matrix-tsunagi mapping smg2 read smg.bin --xdf Siemens_SMG_II_510_512K.xdf`

## できること

どなたでも、サインインせずに：

- **較正の範囲（24 KiB）を読み出す。** 必ず 2 回読んで照合します。約 2 分。
- **フラッシュ全体（512 KiB）を読み出す。** 約 18 分、もう一度読んで照合すれば約 36 分。止めても途中で切れても、届いた分は残り、書き出せます。
- **較正の場所を探す（PROBE）。** 候補ごとに識別を読み、見つけたものを報告します。セグメントとベースは手でも決められます。
- **手元の `.bin` を開く**（24 KiB か 512 KiB）。チェックサムを確かめます。
- **ファイルに書き出す（EXPORT）。** 読み出したもの、開いたものを。
- **読み込んだファイルを全部、端末に残す。** 後で開き直せます。

MOROMI を仕込んだ方は、サインインすると、加えて：

- **MS4X の定義の全項目を名前で見る**（111 項目。全部編集できます）。表、グラフ、ビット、変速点で見られ、このプロジェクトが直した所には印が付きます。
- **編集する。** 値はフラッシュに入る生の数のまま持ち、入らない値は断るか、範囲に収めます。EXPORT は、チェックサムを直した編集済みの `.bin` と、変えた所の一覧のテキストになります。編集したセルとチェックサムの外は、1 バイトも動きません。
- **STOCK と比べる。** 編集を、読み出したままのファイルと BMW の工場較正 4 本とに、項目ごとに比べます。
- **定義が説明していない所を見る。** 512 KiB のファイルからは、逆アセンブルしたプログラムも見られます（どの関数がどの項目を読むか）。
- **書き込みの前提を先に確かめる（FLASH）。** 満たすべき条件と、消える範囲を出します。書き込みはしません。
- **SYNC** で、セッション（ファイル、読み出し方、編集）を自分のアカウントに保存し、別の端末で開く。読み出しと失敗のたびに記録を送り、不具合を調べられます。

XDF と工場較正は他の方のものなので、サインインした持ち主にだけ配ります。

## 安全

- 車に書くもの：ありません。送るのは読み取りのテレグラムだけです。リンクのパッケージは、書き込みを持つとロードに失敗します（`packages/ds2-smg2` の `assertReadOnly`）。`CAPABILITIES.canWriteToEcu` は `false` です。
- 戻せないもの：このツールの中にはありません。書き出したファイルを別の道具で ECU に書くときは別です。消去に失敗した SMG2 を戻す手段は、今のところ知られていません（[理由](docs/measured-facts.md)）。
- 読み出したままのファイルを、必ずバックアップとして保管してください。すべて自己責任でお使いください。アプリは、開く前にこの同意をお願いします。
- PRACTICE が模擬するのは機器で、リンクではありません。同じコードが話します。できたものには、作り物の印が付きます。
- 新しい機器の許可は、人が画面で行います。AI は行いません。

## 仕組み

- `packages/ds2-smg2`：メモリの配置、読み取り専用のリンク、PROBE。`packages/ds2-smg2-write`：FLASH の確認のために書き込みのテレグラムを組み立てます。送る経路はアプリにありません。
- `packages/ds2-transport`：DS2 の回線の設定、Web Serial と WebUSB（FTDI）の選び方、通信の記録。
- `packages/mate`：二つのケーブルと、その上で待ち、読み取りを聞き直し、順番を守るリンク。`mate-tsunagi` リポジトリの複製です。直すのは向こうで、直したら `scripts/vendor.mjs` で写します。
- `packages/ds2-smg2/src/ported/ds2-tool`：電文のうち、karter16 さんの MSS54 DS2 Tool から移した部分。アプリ独自のコードと分けて置いています。
- `packages/xdf-engine`：TunerPro XDF のパーサ、検査、コーデック。`packages/c166`：逆アセンブラ。
- `src/app/page.tsx`：シェル。ハブの面は状態から導きます。`src/lib/ownerApi.ts`：API への唯一の経路。
- `functions/`：ゲート（tsunagi-m3 の正本のバイト単位の写し）と SYNC の API。問い合わせは全部、持ち主で絞ります。

長い話：[測定で確定した事実と、書き込みが無い理由](docs/measured-facts.md)、[編集面](docs/tuning-tool.md)、[PWA・電話・SYNC・配信](docs/pwa-and-sync.md)、[手元で動かす](docs/development.md)、[実車の手順](docs/vehicle-session.md)、[フラッシュ全体の解析](docs/full-image-analysis.md)、[書き込みプロトコル](docs/smg2-write-protocol.md)。

## 開発

```bash
npm install
npm run hooks:install      # 最初に一度：コミット前に check-public-tree
npm run dev                # http://localhost:5047（画面だけ）
npm test
npm run e2e                # 接続から保存まで、画面のボタンで通す（模擬の車）
npm run typecheck          # アプリと functions/
npm run gate:verify        # ゲートが正本と同じか
npm run check:public-tree  # 入れてはいけないものが git に無いか
npm run build              # 端末だけで動くビルド
npm run build:preview      # ACW 版のビルド
npm run preview            # ACW 版をゲート・Functions・D1 込みで（5048）
```

このリポジトリに無いもの：MS4X の XDF（`public/xdf/`、`packages/xdf-engine/fixtures/`）、BMW の工場較正（`public/factory/`、`E46_v74/`）、実車から読んだもの（`data/`）。要るテストは skip します。skip は合格ではありません。何をどこに置くか：[docs/development.md](docs/development.md)。

## リリース

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| 環境 | 住所 | 中身 |
|---|---|---|
| ACW | <https://e46m3smg2-mapping-preview.pages.dev/> | 開発ブランチ |

リリースは、TSUNAGI///M の `tsunagi-m-release` に従います。
<!-- END:readme-release -->

配信は `npm run deploy` だけです。ゲート、公開ツリー、作業ツリー、`origin/main`、ビルドのどれかが違えば断ります（`scripts/deploy.mjs`）。

## プライバシー

サインインしていなければ、ACW 版は何も送りません。読み出したもの、編集、書き出したものは、端末の中だけにあります。通信は、アプリの取得、新しい版の確認、サインインしているかどうかの確認だけです。サインインしていれば、SYNC で保存したセッションと、読み出しと失敗のたびの記録を送ります。どちらもアプリの中で消せます。何を、いつ、なぜ送るかを最初の画面で示し、それに答えるまでは何も送りません。端末だけで動くビルドは、何も送りません。[プライバシーポリシー](https://m3.tsunagi.app/privacy-policy#preview)

端末に保存するもの：読み込んだファイルとその編集。サインインしたことのある端末では、送信待ちの記録も。

## ライセンスとクレジット

MIT（[LICENSE](LICENSE)）。ただし、下に書く移植したフォルダを除きます。XDF の定義は **MS4X Dev Team**（Olza 提供）のもの、工場較正は BMW のもので、どちらもこのリポジトリにはありません（[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)）。`packages/ds2-smg2/src/ported/ds2-tool` は **karter16** さんの [MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public) から移したもので、MIT の範囲に入りません。自分のプロジェクトで使いたい方は、karter16 さんに確認してください。土台になった方々の名前は、アプリの CREDITS にあります。
