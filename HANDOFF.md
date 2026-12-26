# 引き継ぎ

別のPCやAIコーディングツールで、このリポジトリの作業を続けるための資料です。利用者向けの説明は[ガイド](docs/guide.md)、構成と公開手順の詳細は[開発者向けの説明](docs/development.md)にあります（どちらも英語）。

AIに引き継ぐときは、最初に次のように伝えてください。

> HANDOFF.mdとdocs/development.mdを読み、ルールに従って作業を続けてください。

## 1. 目的と進行

### 目的

VRChatの公式サイトに、ワールド（VRCW）、アバター（VRCA）、所持アイテムなどのダウンロード操作と検索欄を追加します。配布形態は2つで、中身は同じスクリプトです。

- **Tampermonkey版**: `vrcwDownloader.user.js`
- **拡張機能版**: `chrome/`、`edge/`、`opera/`、`firefox/`、`mv2/`

### 現在の状態（2026年12月26日）

| バージョン | 状態 |
| --- | --- |
| v6.0.0 | `main`で公開中。4つの検索欄、IDでのダウンロード、コード引き換えリンク。 |
| v6.1.0 | ブランチ`claude/amazing-cray-t6n4zc`で完成。`main`への取り込みは所有者の承認待ち。 |

v6.1.0の内容は次のとおりです。

- **検索の高速化**: インベントリ検索の照合をRust/Wasmで書き直し、並べ替えの結果を使い回すようにしました。Wasmが使えない環境ではJavaScriptで同じ結果を返します。
- **並列ダウンロード**: Tampermonkey版は自動、Firefox版はポップアップのスイッチで、ファイルを分割して読み込みます。Chrome、Opera、Thoriumの拡張機能では、ブラウザーのflagsの設定がそのまま効きます。
- **ショップの商品の検索**: インベントリ検索で、クリエイター作のアクセサリーなど、ショップの商品も商品名と作者名で探せるようにしました。
- **容量表示の高速化**: HTTP/2かHTTP/3の接続では、カードの容量を同時に4件まで調べます（以前は2件）。429が返ったら2件に戻します。

### 計測結果

すべてサンプルデータと手元のサーバーでの値です。

| 対象 | 以前 | v6.1.0 |
| --- | --- | --- |
| 検索1文字あたり（1,000件） | 0.7〜2.4ミリ秒 | 0.05〜0.08ミリ秒 |
| 検索1文字あたり（5,000件） | 3.7〜17ミリ秒 | 0.3〜0.5ミリ秒 |
| 48MBのダウンロード、Opera GX＋Tampermonkey | 6.8秒 | 2.0秒 |
| 48MBのダウンロード、Firefox＋Tampermonkey | 未計測 | 2.0秒 |
| 48MBのダウンロード、Firefox（スイッチON） | 6.1秒 | 1.4秒 |
| 48MBのダウンロード、Chrome（flags有効） | 2.3秒 | 2.3秒（変更なし） |

- 検索が速くなった主な理由は並べ替えと照合の見直しで、JavaScriptのままでも0.5〜1.2ミリ秒（5,000件）になります。Rustはそこからさらに約2倍です。
- ダウンロードは、サーバーが1リクエストを毎秒8MBに制限する条件です。自分の回線が上限なら速くなりません。

### 確認できていないこと

- ショップの一覧（`economy/store/shelves`）に、アイテムのID（`invt_`）が含まれるかどうか。含まれる前提で作っており、含まれなければ商品は検索に出ません。
- ログインした本物のVRChatでの動作と速度
- WindowsとmacOSの実機（確認はすべてLinux版のブラウザー）
- Edge：flagsを有効にしても、Edge本体がダウンロードを分割しませんでした（バージョン159、Linux版）。
- VRChatのサイトの規則が、Tampermonkey版でWasmを許可するかどうか。禁止ならJavaScriptで動きます。

### 残っている作業

所有者が行うもの：

1. v6.1.0を`main`に取り込むかを決める
2. 本物のVRChatで、4つの検索欄とダウンロードを試す
3. ストア4つにパッケージを提出する（[手順](docs/development.md#packages)）。PAWへの送信と`search.wasm`の説明も必要です。
4. GitHubのプレリリースに`mv2.zip`を載せる
5. GitHub Pagesを有効にする（Settings > Pages、`main`の`/docs`）
6. Social previewの画像を登録する（`icons/repository/social-preview.jpg`）
7. `item.md`を完成させる（ログインした状態でしか取れないIDが残っています）

## 2. ルール

### 守ること

- **VRChatの判断に従う**: VRChatがURLを返さない、または403を返すファイルは取得しません。アクセス制限やボット対策を回避するコードは書きません。
- **未購入の販売アバターと有料のショップ商品は、検索には出してもダウンロードさせない**: 「未購入」と表示します。クリエイターが販売している作品だからです。
- **削除済み、非公開、データが欠けた公開アバターは検索結果に出さない**
- **外部への送信は最小限にする**: コミュニティDB「PAW」は初期設定でオフです。検索文字を送る前に利用者がオンにします。Firefoxの拡張機能には入れません（Mozillaの同意の規則）。
- **avtrDBは使わない**: 規約がAIコーディングツールによる利用を禁じています。APIにも接続しないでください。
- **権限を増やさない**: 増やすと、更新時にブラウザーが拡張機能を止めて確認を求めることがあります。
- **秘密のファイルを公開しない**: `secrets/opera.pem`はコミットも共有もしません。
- **`main`への取り込みは所有者の承認後に行う**: 取り込むと、全利用者へ自動更新で届きます。

### 変更の手順

1. `vrcwDownloader.user.js`、`src/`、`wasm/`などの元ファイルを直します。`chrome/`などの生成フォルダーは直接編集しません。
2. 文言は英語、日本語、中国語、ロシア語をそろえて変えます。
3. 公開する変更では、`@version`、`SCRIPT_VERSION`、`package.json`の番号を上げ、`RELEASE_NOTES`の先頭に4言語で書きます。`tests/public-surface.test.cjs`の番号も変えます。
4. `wasm/`を変えたら`npm run wasm`を実行します。
5. `npm run build`、`npm run verify`の順に実行し、すべて成功してからコミットします。
6. 実際のブラウザーでも確認します。テストだけでは見つからない不具合が何度もありました。

### 設計上の約束

- **検索は2つの実装をそろえる**: `wasm/src/lib.rs`の`rank_of()`と、スクリプトの`matchRank()`は同じ結果を返す必要があります。
- **拡張機能にBase64の埋め込みを入れない**: Chromeウェブストアが難読化とみなします。`tools/build.cjs`が`search.wasm`に分けます。
- **Tampermonkeyの通信に`timeout: 0`を渡さない**: 即座にタイムアウトします。時間制限をなくすときは、項目自体を省きます。
- **Firefoxの背景処理から受け取ったBlobは、すぐにコピーする**: 時間がたつと、`size`はそのままで中身だけが消えます。大きさの確認だけでは壊れたファイルに気づけません（`keepPart()`）。
- **Firefoxの背景処理は30秒で止まる**: 長い通信の間は、`src/background.js`の`readPart()`のように定期的にブラウザーのAPIを呼びます。
- **レート制限を尊重する**: 429が返ったら60秒待ちます。所持していないアイテムの読み込みは1秒に1件です。

### 報告の書き方

- 進行状況、回答、結果は日本語で書きます。
- 必要なツール、ソフトウェア、Claude Skills、MCPを必ず示します。
- AIコーディング向けのマークダウンは、「目的と進行」「ルール」「ライブラリ・ツール・ソフトウェア・Claude Skills・MCP」の3段階に分けます。

## 3. ライブラリ・ツール・ソフトウェア・Claude Skills・MCP

### 必要なもの

| 種類 | 名前 | 用途 |
| --- | --- | --- |
| ソフトウェア | [Git](https://git-scm.com/) | 取得とコミット |
| ソフトウェア | [Node.js](https://nodejs.org/) 18以上 | ビルドとテスト。追加のnpmパッケージは不要です。 |
| ソフトウェア | [rustup](https://rustup.rs/) | `wasm/`を変えるときだけ。Rust 1.97.0を自動で入れます。Linuxで確認済みで、Windowsでは未確認です。 |
| ブラウザー | Chrome 150、Edge 150、Opera 134、Firefox 150以上 | 動作確認 |
| 拡張機能 | [Tampermonkey](https://www.tampermonkey.net/) | Tampermonkey版の動作確認 |
| ライブラリ | なし | 実行時も開発時も、外部ライブラリを使いません。 |
| Claude Skills | なし | 任意：変更の点検に`/code-review`と`/security-review` |
| MCP | なし | 任意：GitHubの操作にGitHub MCPか`gh`コマンド |

### 新しいPCでの準備

```bash
git clone https://github.com/mel1242/vrcw-download-script.git
```

```bash
cd vrcw-download-script
```

```bash
git switch claude/amazing-cray-t6n4zc
```

```bash
npm run verify
```

最後のコマンドで`fail 0`と表示されれば準備完了です。v6.1.0を`main`に取り込んだ後は、`git switch`の行は不要です。

**手で移すもの:** `secrets/opera.pem`（Opera用パッケージの署名鍵）はGitに含まれません。リポジトリの直下に`secrets`フォルダーを作り、以前受け取ったファイルを入れてください。置かずに`npm run package`を実行すると新しい鍵が作られ、Operaでは別の拡張機能として扱われます。

### コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run build` | 拡張機能のフォルダーを作り直す |
| `npm run verify` | 構文の確認と全テスト |
| `npm run wasm` | Rustをコンパイルしてスクリプトに書き込む |
| `npm run wasm -- --check` | スクリプト内のWasmが`wasm/`と一致するか確かめる |
| `npm run package` | ストア用のパッケージを`dist/`に作る |

### ダウンロードを速くするブラウザーの設定

| 環境 | 設定 |
| --- | --- |
| Chrome、Thorium | `chrome://flags/#enable-parallel-downloading`を「Enabled」 |
| Opera、Opera GX | `opera://flags/#enable-parallel-downloading`を「Enabled」 |
| Firefoxの拡張機能 | ポップアップの「並列ダウンロード」をオン |
| Tampermonkey | 設定は不要 |

- **`network.http.max-persistent-connections-per-server`**（Firefox）が効くのは、HTTP/1.1で接続したときだけです。VRChatはHTTP/2なので、通常は変化しません。
- **QUIC**: VRChatのサーバーが対応していないため、現在は効果がありません。対応すれば、変更なしで使われます。
