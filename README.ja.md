# doc-kit

[English](README.md) | 日本語

**Markdown・PDF・Confluence を約 3ms でつなぐ、ゼロ依存・低認知負荷ドキュメント基盤。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)

**[▶ オンライン Playground（インストール不要）](https://chaudepark.github.io/doc-kit/playground.html)** · **[ライブデモ](https://chaudepark.github.io/doc-kit/)** · **[書き方ガイド](docs/syntax.md)**

![doc-kit v2 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## 特徴

- **約 3ms ビルド・依存ゼロ**: Python 3.9+ 標準ライブラリのみ（`node_modules` 不要）。CSS・SVG・画像をすべて内包する 1 枚のオフライン HTML を生成します。
- **HTML・PDF・Confluence をシームレスに相互変換**: 1 枚の文章から印刷用 PDF（`dockit pdf`）や Atlassian Confluence Storage Format（`dockit export --to confluence` / `dockit import`）へ変換できます。
- **自動 SVG フロー図＆永続チェックリスト**: `:::flow` に `A -> B -> C` と書くだけでテーマ連動 SVG を自動描画。`- [ ]` で `localStorage` 保存つきの進捗バー付きチェックリストを生成します。
- **ゼロ LLM 可読性コーチ（`dockit doctor`）**: 5ms 未満で長文の壁・未定義の専門略語・要約不足などを診断し、100 点満点で改善点を提案します。
- **WCAG AA（4.5:1 以上）を数理保証**: 無彩色ダークグレー基調（＋低眩光ライト切替）の全文字コントラストをビルド時に自動検証します。
- **老若男女だれでも読める**: `:::glossary` の `?` バルーン＋どこでも開ける用語集ドロワー（`g`）、ページ内即時検索（`/`）、`かんたん / くわしく` 切替（`:::deep`）、`:::tldr`、`:::analogy`、`:::picker`、`{漢字|ふりがな}`、`A/A+/A++` 拡大、Web Speech 音声読み上げを標準装備。

## デスクトップアプリ（Mac / Win / Linux）＆ クイックスタート

- **デスクトップアプリ（macOS / Windows / Linux）**: Electron 不使用・Node.js 不要の純 Rust **Tauri v2 製「doc-kit Studio」**（約 5〜8 MB）を同梱しています。ビルド・配布手順は [desktop/README.md](desktop/README.md) をご覧ください。CLI から `dockit studio` でもすぐ起動できます。
- **ブラウザ版 Studio（インストール不要）**: **[オンライン Studio / Playground](https://chaudepark.github.io/doc-kit/playground.html)** ですぐ試せます。
- **CLI 導入**（Python 3.9+）：

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# または: pipx install git+https://github.com/chaudepark/doc-kit
```

数秒でドキュメント編集・診断・HTML / PDF / Confluence 出力ができます：

```sh
dockit studio .                                    # ローカルフォルダを doc-kit Studio で開く
dockit init guide.md --ja
dockit doctor guide.md                             # 可読性スコアを 5ms 未満で診断
dockit dev guide.md                                # 保存で即時リロード（< 10ms）
dockit build guide.md -o guide.html                # 単一 HTML ビルド ＋ WCAG AA 検証
dockit pdf guide.md -o guide.pdf                   # 印刷・配布用 PDF を出力
dockit export guide.md --to confluence -o out.xml  # Confluence Storage Format へ出力
dockit import confluence-export.html -o guide.md   # Confluence から Markdown へ取込
```

**Claude Code プラグイン**としてもそのまま使えます：

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## ドキュメント・ライブデモ

- **オンライン Playground（ブラウザだけで編集・PDF・Confluence 変換）**: [chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)
- **ライブデモ（GitHub Pages）**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **画像つき書き方・UI 文法ガイド**: [docs/syntax.md](docs/syntax.md)（[English](docs/syntax.en.md)）
- **ジャンル別ショーケース**: [iPod classic 早見表](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [基本の味噌汁レシピ](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## コントリビュート・ライセンス

[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。[MIT ライセンス](LICENSE) で公開しています。
