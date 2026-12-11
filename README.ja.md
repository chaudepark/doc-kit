<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg">
    <img alt="doc-kit" src="docs/images/logo-light.svg" height="44">
  </picture>
</h1>

[English](README.md) | 日本語

**Markdown から、検査済みで 1 枚に完結した HTML と PDF を作ります。doc-kit Studio は約 1.5 MB のオフラインで動くデスクトップ用リーダー兼エディタです。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 22 | 24 | 26 LTS](https://img.shields.io/badge/Node.js-22%20%7C%2024%20%7C%2026%20LTS-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[▶ オンライン Studio（インストール不要）](https://chaudepark.github.io/doc-kit/playground.html)** · **[ライブデモ](https://chaudepark.github.io/doc-kit/)** · **[書き方ガイド](docs/syntax.md)** · **[セキュリティ](SECURITY.md)**

![doc-kit 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## こんなときに

気づけば、フォルダは Markdown であふれています。

AI が書いた設計書、議事録、調査レポート、手順書。どれも大事なはずなのに、開くたびに長い文章が続き、読み終える前に次のファイルが増えていく。全部に目を通そうとするほど、真面目な人から先に疲れていきます。

そして来週、新しい仲間がやってくる。経験も、年齢も、得意なことも人それぞれ。「とりあえずこれ読んでおいて」と、資料の山を渡すことになりそうです。

**doc-kit は、その山を「読める 1 冊」に変えます。**

- 結論が最初に来る。3 行の要約から読み始められる。
- 分からない言葉には `?` が付き、その場で意味が分かる。
- 「かんたん / くわしく」を、読む人が選べる。
- 散らばった Markdown が、目次付きの 1 冊になる。
- AI に「dockit でまとめて」と頼めば、新しい仲間のための説明書ができあがる。

読む人を置いていかない資料を、今日から。

## 特徴

- **1 枚のオフライン HTML**: CSS・SVG・画像をすべて内包します。92 KB のサンプルページを `dockit html` で約 70 ms で作ります（Apple M3、`dockit bench` で実測）。
- **doc-kit Studio（約 1.5 MB）**: Tauri v2 製のデスクトップアプリ（macOS / Windows / Linux）。Studio とそのメニュー、ターミナルの `dockit` はシステムの言語（英語か日本語。Studio のステータスバーで切り替え可）で表示し、スクリプト・CI・AI エージェントには英語で出力します。開いたファイルはページとして表示され、`⌘E` で横にエディタが開きます。OS ネイティブメニュー、フォルダのドラッグ＆ドロップ、行頭 `/` のブロック挿入、`⌘K` コマンドパレット、検索・置換（`⌘F`）、プロジェクト横断検索（`⇧⌘F`）。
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

### コマンドライン（Node.js 22.24.0 以降。LTS の 22・24・26 系）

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

新しい仲間のための説明書は、AI エージェントに書いてもらえます。Claude Code などのコーディングエージェントでプロジェクトを開き、次のプロンプトを渡します（英語のほうが LLM によく効きます）：

```text
Read this project's README, docs/ and source, and write an onboarding guide
for a new developer as docs/onboarding.md, following
https://github.com/chaudepark/doc-kit/blob/main/docs/syntax.en.md.
Run `npx -y doc-kit-studio check docs/onboarding.md` and fix every finding
until it exits 0, then run `npx -y doc-kit-studio html docs/onboarding.md`.
```

エージェントはプロジェクトを読んで説明書を書き、`dockit check` の指摘がなくなるまで直します。できあがるのは、結論から始まり、言葉にはその場で説明が付き、「かんたん / くわしく」を読む人が選べる 1 冊です。エージェントが `dockit` を実行すると、出力の冒頭に doc-kit のページに必要なものの短い説明が付き、指摘ごとに貼り付け用の例が出ます。Claude Code では、上のプラグインを入れると同じ内容をスキルとして読めます。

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
