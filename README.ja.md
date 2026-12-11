# doc-kit

[English](README.md) | 日本語

**Markdown から、検査済みで 1 枚に完結した HTML と PDF を作ります。doc-kit Studio は約 1.5 MB のオフラインで動くデスクトップ用リーダー兼エディタです。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 26.15+](https://img.shields.io/badge/Node.js-26.15%2B-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[▶ オンライン Studio（インストール不要）](https://chaudepark.github.io/doc-kit/playground.html)** · **[ライブデモ](https://chaudepark.github.io/doc-kit/)** · **[書き方ガイド](docs/syntax.md)** · **[セキュリティ](SECURITY.md)**

![doc-kit 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## こんなときに

資料があちこちに散らばっている。文章が長くて読みづらい。読む時間もない。そんな経験はありませんか。

いまは LLM がドキュメントや Markdown ファイルを次々に作ってくれます。便利な反面、増え続けるファイルを気にせずにいるのは難しいものです。プロジェクトの資料をすべて自分で読み込むのはさらに大変で、どんなに真面目な人でも疲れ果ててしまいます。

そこへ新しい開発者が加わると、経験も年齢もさまざまな人に、プロジェクトを説明して理解してもらう必要が出てきます。

doc-kit は、そんなときに一歩前へ進むためのツールです。Markdown をその場で読み書きできるエディタになり、散らばった資料を 1 冊にまとめ、自分にもほかの誰かにも伝わる説明資料に仕上げます。AI エージェントにプロジェクトを読ませて、新しいメンバー向けの説明資料を `dockit` で書かせることもできます。

## 特徴

- **1 枚のオフライン HTML**: CSS・SVG・画像をすべて内包します。92 KB のサンプルページを `dockit html` で約 70 ms で作ります（Apple M3、`dockit bench` で実測）。
- **doc-kit Studio（約 1.5 MB）**: Tauri v2 製のデスクトップアプリ（macOS / Windows / Linux）。開いたファイルはページとして表示され、`⌘E` で横にエディタが開きます。OS ネイティブメニュー、フォルダのドラッグ＆ドロップ、行頭 `/` のブロック挿入、`⌘K` コマンドパレット、検索・置換（`⌘F`）、プロジェクト横断検索（`⇧⌘F`）。
- **HTML と PDF を 1 つの原稿から**: `dockit pdf` で印刷用 PDF を手元で作れます。
- **オフライン前提の設計**: 厳格な WebView CSP と、デスクトップ版が触れるファイルを開いたものに限る Rust の `AuthorizedScope`。詳細は [SECURITY.md](SECURITY.md)。
- **SVG フロー図とチェックリスト**: `:::flow` に `A -> B -> C` と書くとテーマに合わせた図になり、`- [ ]` / `- [x]` は進捗バー付きのチェックリストになります。
- **行ごとの読みやすさの指摘**: 冒頭の要約、用語集、長いページの `:::deep`、短い段落、見出しの階層、ひな形の消し忘れ。`dockit check` は直るまで終了コード 1 を返し、Studio は該当行に波線を引きます。
- **ダーク・ライトとも WCAG AA（4.5:1 以上）をビルドのたびに検証**し、OS のテーマに合わせて表示します。`?` バルーンと用語集ドロワー（`g`）、`/` 検索、`かんたん / くわしく` 切替（`:::deep`）、`{漢字|ふりがな}`、`A/A+/A++` の文字拡大、読み上げ。

## インストール

### デスクトップアプリ

インストーラ（`.dmg`・`.exe`・`.deb`・`.rpm`）は [GitHub Releases](https://github.com/chaudepark/doc-kit/releases) にあります。ダウンロードの検証と macOS の初回起動は [desktop/README.md](desktop/README.md) を見てください。

### ブラウザ版 Studio

**[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)** を開きます。

### コマンドライン（Node.js 26.15.0 以降）

```sh
npm install -g doc-kit-studio
```

### Claude Code プラグイン

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## コマンドライン

`dockit` と打つと番号つきのメニューが出ます。コマンドでも使えます。文書は 4 ステップで作れます：

```sh
dockit new              # 雛形から doc.md を作る
                        # doc.md を好きなエディタか Studio で書く
dockit check doc.md     # 直すところを行ごとに出す（残っているあいだは終了コード 1）
dockit html doc.md      # 1 枚のオフライン HTML、doc.html を作る
dockit --help           # すべてのコマンド・オプション・終了コード
```

| コマンド | すること |
| --- | --- |
| `dockit guide.md` | `dockit html guide.md` と同じ |
| `dockit new` | 雛形から `doc.md` を作る（`doc.md` があれば `doc-2.md`） |
| `dockit html guide.md` | `guide.html`（WCAG AA を検証した 1 枚のオフライン HTML） |
| `dockit html docs/ -o site/` | `docs/` の全ページを、リンクでつながった本として `site/` に |
| `dockit pdf guide.md` | `guide.pdf`（手元の Chrome / Edge で印刷） |
| `dockit check guide.md` | `.md` は直すところを行ごとに（残っていれば終了コード 1）、`.html` はページ検査 |
| `dockit studio .` | ブラウザで Studio を開き、ファイルに直接保存 |
| `dockit preview guide.md` | 保存するたびに自動で再読み込みするプレビュー |

`-o OUT` で出力先を指定できます。指定しなければ元のファイルの隣に出力します。

## AI エージェントと使う

エージェントにこのリポジトリの URL と、次のようなプロンプトを渡します（英語のほうが LLM によく効きます）：

```text
Install the doc-kit CLI with `npm install -g doc-kit-studio`.
Write <your topic> as report.md, following
https://github.com/chaudepark/doc-kit/blob/main/docs/syntax.en.md.
Run `dockit check report.md` and fix every finding until it exits 0,
then run `dockit html report.md`.
```

エージェントが `dockit` を実行すると、出力の冒頭に doc-kit のページに必要なもの（冒頭の要約、用語集、かんたん / くわしく切替の `:::deep`）の短い説明が付き、指摘ごとに貼り付け用の例が出ます。Claude Code では、上のプラグインを入れると同じ内容をスキルとして読めます。

## リポジトリ構成

```text
crates/dockit-core/      # Rust のドメインロジック（フォルダ走査・横断検索・AuthorizedScope）
desktop/src-tauri/       # Tauri v2 のデスクトップアプリ（メニュー・ダイアログ・Info.plist・CSP）
doc_kit/                 # dockit の npm パッケージ：CLI（bin/・cli/）と、その下で動く Studio のコンパイラ
doc_kit/assets/          # ビルド済み kit.css（src/kit.css から生成）＆ ページ用スクリプト（enhance.js）
doc_kit/studio/          # Studio の画面（HTML・CSS と js/manifest.json に並ぶ JS モジュール）
skills/doc-kit/          # Claude Code スキル（SKILL.md）＆ 起動用 scripts/dockit
src/                     # デザインシステム CSS のソース（kit.css）＆ サンプルページ（sample.md）
docs/ & showcase/        # 日英の書き方ガイド ＆ ジャンル別の例
```

## 例

[iPod classic 早見表](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [基本の味噌汁レシピ](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## コントリビュート・ライセンス

```sh
make setup   # 最初に 1 回: Git フックを有効にする
make ci      # CI と同じ検査を手元で
```

[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。[MIT ライセンス](LICENSE) で公開しています。
