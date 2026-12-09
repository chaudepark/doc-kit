# doc-kit

[English](README.md) | 日本語

**Markdown・PDF・Confluence を 1 ページ約 5 ms（Python の起動を含むコマンド 1 回では約 50 ms）でつなぐ、ゼロ依存・低認知負荷ドキュメント基盤 ＆ 約 1.5 MB の完全オフラインネイティブエディタ。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)
![Air-Gapped Offline](https://img.shields.io/badge/Network-0%20Outbound-0f5cc0.svg)

**[▶ オンライン Studio（インストール不要）](https://chaudepark.github.io/doc-kit/playground.html)** · **[ライブデモ](https://chaudepark.github.io/doc-kit/)** · **[書き方ガイド](docs/syntax.md)** · **[セキュリティ設計](SECURITY.md)**

![doc-kit 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## 特徴

- **約 5 ms ビルド・依存ゼロ**: Python 3.9+ 標準ライブラリのみ（`node_modules` 不要）。CSS・SVG・画像をすべて内包する 1 枚のオフライン HTML を生成します。約 5 ms は 1 つのプロセス内でのコンパイル・組み立て・WCAG 検証の時間で、シェルから `dockit html` を 1 回実行すると Python の起動（約 11 ms）と import を含めて約 50 ms かかります（Apple M3・Python 3.15 で実測。計測方法は [CONTRIBUTING.md](CONTRIBUTING.md#maintainer-commands)）。
- **超軽量デスクトップアプリ（約 1.5 MB）**: Electron 不使用・純 Rust **Tauri v2 製「doc-kit Studio」**（macOS / Windows / Linux）。OS ネイティブメニューバー、Finder / エクスプローラー / Dock からのフォルダ D&D、行頭 `/` スラッシュ挿入、`⌘K` コマンドパレット、200 ステップ Undo/Redo、ファイル内検索/置換（`⌘F`）、プロジェクト横断検索（`⇧⌘F`）、ドラッグ幅調整を備えています。
- **HTML・PDF・Confluence をローカル完結で相互変換**: 1 つの Markdown から印刷用 PDF（`dockit pdf`）を作り、Atlassian Confluence とも双方向に変換できます（`dockit confluence`）。
- **社外秘・貸与端末でも安心の完全オフライン設計**: 外部通信ゼロ（厳格な CSP）、Rust 側最小権限ファイルサンドボックス（`AuthorizedScope`）、認証情報不要、デスクトップ版での `localStorage` 平文下書き非保存を徹底しています。詳細は [SECURITY.md](SECURITY.md) をご覧ください。
- **自動 SVG フロー図 ＆ 永続チェックリスト**: `:::flow` に `A -> B -> C` と書くだけでテーマ連動 SVG を描画。`- [ ]` で進捗バー付きチェックリストを生成します。
- **ゼロ LLM 可読性コーチ（`dockit check`）**: 約 1 ms の解析で長文の壁・未定義の頻出略語・見出し飛び・要約不足を診断し、100 点満点で改善案を提示します。
- **WCAG AA（4.5:1 以上）を数理保証**: 無彩色ダークグレー基調と低眩光ライト（読み手が選ぶまでは OS の設定に従い、JS なしでも有効）をビルド時に自動検証。`:::glossary` の `?` バルーン＆用語集ドロワー（`g`）、`/` 即時検索、`かんたん / くわしく` 切替（`:::deep`）、`{漢字|ふりがな}`、`A/A+/A++` 拡大、Web Speech 音声読み上げを標準装備。

## デスクトップアプリ ＆ クイックスタート

ほとんどの人はターミナルを使いません。デスクトップアプリの **doc-kit Studio** か、インストール不要のブラウザ版 Studio で書けます。

### 1. デスクトップアプリ（`doc-kit Studio` — macOS / Windows / Linux）
- [GitHub Releases](https://github.com/chaudepark/doc-kit/releases) からインストーラ（`.dmg` 約 1.5 MB / `.exe` 約 1.2 MB / `.deb`・`.rpm` 約 1.7 MB）を入手するか、手元でワンコマンドビルド（macOS: `make app` / 各 OS 開発起動: `make studio`）できます。
- 詳しい使い方・ダウンロード検証（`SHA256SUMS.txt` / SLSA 来歴）・macOS 初回起動ガイドは [desktop/README.md](desktop/README.md) をご覧ください。

### 2. ブラウザ版 Studio（インストール不要）
- **[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)** でそのまま試せます。

### 3. コマンドライン（Python 3.9+）

> **準備版（`0.9.0`）**: `v1.0.0` を PyPI（パッケージ名 `doc-kit`）へ公開するまでは Git から直接導入します（公開後は `uv tool install doc-kit` または `@v1.0.0` 固定を利用してください。PyPI の `dockit` は無関係の別パッケージです）。

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# または: pipx install git+https://github.com/chaudepark/doc-kit
```

あとは `dockit` と打つだけです。番号つきのメニューが、やりたいこと（Studio を開く・HTML や PDF にする・Confluence と変換する・新しい文書を作る・文章をチェックする）と対象のファイルを聞いてくれます。覚えることはありません。

コマンドで使う場合も 7 つだけで、オプションは `-o OUT`（出力先）ひとつです。指定しなければ元のファイルの隣に出力します。

| コマンド | すること |
| --- | --- |
| `dockit guide.md` | `dockit html guide.md` と同じ |
| `dockit new` | 雛形から `doc.md` を作る（上書きせず `doc-2.md` に） |
| `dockit html guide.md` | `guide.html`（WCAG AA を検証した 1 枚のオフライン HTML）。フォルダを渡すと章立ての本に、手書きの HTML 断片は 1 枚のページに |
| `dockit pdf guide.md` | `guide.pdf`（手元の Chrome / Edge を使用） |
| `dockit confluence guide.md` | Confluence Storage Format へ。Confluence の `.html` / `.xml` を渡すと Markdown に戻す |
| `dockit check guide.md` | `.md` は可読性スコア（100 点満点）、`.html` はページ検査 |
| `dockit studio .` | ブラウザで Studio を開き、ファイルに直接保存 |
| `dockit preview guide.md` | 保存するたびに自動で再読み込みするプレビュー |

スクリプト・CI・AI エージェントから実行したとき（端末がない、または `CI` が設定されている）は、質問もブラウザ起動もしません。終了コード: 0 成功、1 検査失敗、2 使い方の誤り、130 中断。

**Claude Code プラグイン**としてもそのまま使えます（現在は準備版 `0.9.0` が入ります。旧版からの更新が反映されない場合は一度 `claude plugin uninstall doc-kit@doc-kit` してから入れ直してください）：

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## リポジトリ構成

```text
crates/dockit-core/      # 純 Rust ドメインロジック（フォルダ走査・横断検索・AuthorizedScope サンドボックス）
desktop/src-tauri/       # 薄い Tauri v2 OS アダプタ（ネイティブメニュー・ダイアログ・Info.plist・厳格 CSP）
doc_kit/                 # ゼロ依存 Python パッケージ（dockit CLI の本体: コンパイラ・ページ組み立て・チェック・サーバ）
doc_kit/assets/          # ビルド済み kit.css（src/kit.css から生成）＆ ページ用スクリプト（enhance.js）
doc_kit/studio/          # モジュール分割済み Studio UI（HTML / CSS / 10 JS モジュール・Node.js 不要）
skills/doc-kit/          # Claude Code スキル（SKILL.md）＆ 起動用 scripts/dockit
src/                     # コアデザインシステム CSS のソース（kit.css）＆ 公式サンプル（sample.md）
docs/ & showcase/        # 画像付き日英文法ガイド ＆ ジャンル別ショーケース
```

## ドキュメント・ライブデモ

- **オンライン Studio**: [chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)
- **ライブデモ（GitHub Pages）**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **画像つき書き方・UI 文法ガイド**: [docs/syntax.md](docs/syntax.md)（[English](docs/syntax.en.md)）
- **セキュリティ＆完全オフライン設計書**: [SECURITY.md](SECURITY.md)
- **ジャンル別ショーケース**: [iPod classic 早見表](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [基本の味噌汁レシピ](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## コントリビュート・ライセンス

[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。[MIT ライセンス](LICENSE) で公開しています。
