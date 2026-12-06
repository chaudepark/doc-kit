# doc-kit

[English](README.md) | 日本語

**Markdown を約 3ms で自己完結 HTML に変える、ゼロ依存・低認知負荷ドキュメント生成エンジン。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)

![doc-kit v2 表紙ヘッダー・操作バー・3行まとめの表示例](docs/images/01-header-tldr.png)

## 特徴

- **約 3ms ビルド・依存ゼロ**: Python 3.9+ 標準ライブラリのみ（`node_modules` 不要）。CSS・SVG・画像をすべて内包する 1 枚のオフライン HTML を生成します。
- **迷わないデザイン**: 無彩色ダークグレー基調（＋低眩光ライト切替）、操作 UI 専用アクセント、4/8px 相対余白、Optical Alignment、`150ms ease-out` モーション。
- **WCAG AA（4.5:1 以上）を数理保証**: ダーク・ライト両テーマの全文字コントラストをビルド時に自動検証します。
- **老若男女だれでも読める**: `:::glossary` による専門用語 `?` バルーン、`かんたん / くわしく` 切替（`:::deep`）、`:::tldr`、`:::analogy`、`{漢字|ふりがな}`、`A/A+/A++` 拡大、Web Speech 音声読み上げを標準装備。

## クイックスタート

ワンコマンドでグローバル導入できます（Python 3.9+）：

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# または: pipx install git+https://github.com/chaudepark/doc-kit
```

数秒でドキュメントを作成・ライブプレビューできます：

```sh
dockit init guide.md --ja
dockit dev guide.md                  # 保存で即時リロード（< 10ms）
dockit build guide.md -o guide.html  # 単一 HTML ビルド ＋ WCAG AA 検証
```

**Claude Code プラグイン**としてもそのまま使えます：

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## ドキュメント・ライブデモ

- **ライブデモ（GitHub Pages）**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **画像つき書き方・UI 文法ガイド**: [docs/syntax.md](docs/syntax.md)（[English](docs/syntax.en.md)）
- **ジャンル別ショーケース**: [iPod classic 早見表](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [基本の味噌汁レシピ](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## コントリビュート・ライセンス

[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。[MIT ライセンス](LICENSE) で公開しています。
