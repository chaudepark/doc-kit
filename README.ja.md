# doc-kit

[English](README.md) | 日本語

**Markdown から、検査済みで 1 枚に完結した HTML と PDF を作ります。デスクトップエディタ doc-kit Studio（約 1.5 MB）は外部と一切通信しません。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 26.15+](https://img.shields.io/badge/Node.js-26.15%2B-3c873a.svg)
![Air-Gapped Offline](https://img.shields.io/badge/Network-0%20Outbound-0f5cc0.svg)

**[▶ オンライン Studio（インストール不要）](https://chaudepark.github.io/doc-kit/playground.html)** · **[ライブデモ](https://chaudepark.github.io/doc-kit/)** · **[書き方ガイド](docs/syntax.md)** · **[セキュリティ](SECURITY.md)**

![doc-kit 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## 特徴

- **1 枚のオフライン HTML**: CSS・SVG・画像をすべて内包します。92 KB のサンプルページのコンパイル・組み立て・検査は 1 プロセス内で約 3 ms、シェルから `dockit html` を 1 回実行すると Node.js の起動（約 25 ms）と import を含めて約 70 ms です（Apple M3・Node.js 26.15 で `dockit bench` により実測。[CONTRIBUTING.md](CONTRIBUTING.md#maintainer-commands)）。
- **デスクトップアプリ（約 1.5 MB）**: Tauri v2 製の **doc-kit Studio**（macOS / Windows / Linux）。OS ネイティブメニュー、Finder / エクスプローラー / Dock からのフォルダ D&D、行頭 `/` のブロック挿入、`⌘K` コマンドパレット、200 ステップの Undo、ファイル内検索・置換（`⌘F`）、プロジェクト横断検索（`⇧⌘F`）、ペインの幅調整を備えています。
- **HTML・PDF を手元で変換**: 同じ Markdown から印刷用 PDF（`dockit pdf`）も作れます。すべて手元で完結します。
- **通信なし・認証情報なし**: 外部通信ゼロ（厳格な CSP）、デスクトップ版は開いたファイルにだけ触れる Rust の `AuthorizedScope`、下書きを `localStorage` に平文で残しません。詳細は [SECURITY.md](SECURITY.md)。
- **SVG フロー図 ＆ チェックリスト**: `:::flow` に `A -> B -> C` と書くとテーマに合わせた図になり、`- [ ]` / `- [x]` はチェック状態を覚える進捗バー付きのチェックリストになります。
- **LLM を使わない可読性チェック（`dockit check`）**: 要約不足・説明のない略語・長いページの `:::deep` 不足・長文の壁・見出し飛び・ひな形の消し忘れを、行番号つき（`guide.md:12: …`）で指摘します。指摘が残るあいだは終了コード 1 です。`dockit html` / `pdf` も同じ指摘を貼り付け用のスニペットつきで表示し、Studio は該当行に波線を引きます。
- **ダーク・ライトとも WCAG AA（4.5:1 以上）をビルドのたびに検証**: 読み手が選ぶまでは OS の設定に従い、JS なしでも有効です。`:::glossary` の `?` バルーンと用語集ドロワー（`g`）、`/` 検索、`かんたん / くわしく` 切替（`:::deep`）、`{漢字|ふりがな}`、`A/A+/A++` の文字拡大、ブラウザの Web Speech による読み上げ。

## デスクトップアプリ ＆ クイックスタート

ほとんどの人はターミナルを使いません。デスクトップアプリの **doc-kit Studio** か、インストール不要のブラウザ版 Studio で書けます。

### 1. デスクトップアプリ（`doc-kit Studio` — macOS / Windows / Linux）
- [GitHub Releases](https://github.com/chaudepark/doc-kit/releases) からインストーラ（`.dmg` 約 1.5 MB / `.exe` 約 1.2 MB / `.deb`・`.rpm` 約 1.7 MB）を入手できます。チェックアウトからは `make app` で macOS アプリをビルド、`make studio` で各 OS の開発起動ができます。
- ビルド・ダウンロードの検証（`SHA256SUMS.txt` / SLSA 来歴）・macOS の初回起動は [desktop/README.md](desktop/README.md) をご覧ください。

### 2. ブラウザ版 Studio（インストール不要）
- **[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)** でそのまま試せます。

### 3. コマンドライン（Node.js 26.15+）

`dockit` に必要なのは Node.js 26.15.0 以降だけです。依存パッケージもインストールスクリプトもありません。

```sh
npm install -g doc-kit-studio
```

npm パッケージはまだ公開していません（[#133](https://github.com/chaudepark/doc-kit/issues/133)）。それまではチェックアウトから入れてください：

```sh
git clone https://github.com/chaudepark/doc-kit.git
npm install -g ./doc-kit/doc_kit
```

PyPI の Python パッケージ `doc-kit-studio` は 0.11.0 のまま残し、今後は開発しません。`uv tool uninstall doc-kit-studio` または `pipx uninstall doc-kit-studio` で削除できます。

あとは `dockit` と打つだけです。番号つきのメニューが、やりたいこと（Studio を開く・HTML や PDF にする・新しい文書を作る・文章をチェックする）と対象のファイルを聞いてくれます。覚えることはありません。

コマンドで使う場合、オプションは `-o OUT`（出力先）ひとつです。指定しなければ元のファイルの隣に出力します。

| コマンド | すること |
| --- | --- |
| `dockit guide.md` | `dockit html guide.md` と同じ |
| `dockit new` | 雛形から `doc.md` を作る（上書きせず `doc-2.md` に） |
| `dockit html guide.md` | `guide.html`（WCAG AA を検証した 1 枚のオフライン HTML）。フォルダを渡すと章立ての本に、手書きの HTML 断片は 1 枚のページに |
| `dockit pdf guide.md` | `guide.pdf`（手元の Chrome / Edge を使用） |
| `dockit check guide.md` | `.md` は行ごとの指摘（残っていれば終了コード 1）、`.html` はページ検査 |
| `dockit studio .` | ブラウザで Studio を開き、ファイルに直接保存 |
| `dockit preview guide.md` | 保存するたびに自動で再読み込みするプレビュー |

スクリプト・CI・AI エージェントから実行したとき（端末がない、または `CI` が設定されている）は、質問もブラウザ起動もしません。終了コードは `dockit --help` に載っています。

**Claude Code プラグイン**としても使えます（旧版からの更新が反映されない場合は一度 `claude plugin uninstall doc-kit@doc-kit` してから入れ直してください）：

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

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
