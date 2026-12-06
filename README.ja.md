# doc-kit v2

[English](README.md) | 日本語

Markdown を **約 3ms** で自己完結 HTML に変える、ゼロ依存・低認知負荷ドキュメント生成エンジンです（Python 3.9+ 標準ライブラリのみ、`node_modules` 不要）。

## 特徴

- **迷わないデザイン**: 無彩色ダークグレー基調（＋低眩光ライト切替）、操作 UI 専用アクセント、全テキスト **WCAG AA（4.5:1 以上）** を自動数理検証。
- **整った空間と文字組み**: 4/8px 倍数の相対余白（セクション間は 2 文字分以上）、Optical Alignment、同心角丸、`150ms ease-out` モーション。
- **誰でも読める仕組み**: `:::glossary` による専門用語 `?` バルーン、`{漢字|ふりがな}`、`:::tldr`（3行まとめ）、`:::analogy`（たとえ話）、`:::deep`（かんたん/くわしく切替）、文字拡大（`A/A+/A++`）、Web Speech 音声読み上げ。

## 使い方

```sh
# ビルド（WCAG AA 検証込み・数ミリ秒）
python3 skills/doc-kit/scripts/dockit build src/sample.md -o skills/doc-kit/sample.html

# ライブプレビュー（保存で即時リロード）
python3 skills/doc-kit/scripts/dockit dev src/sample.md

# テスト & ベンチマーク
python3 tests/test.py
python3 skills/doc-kit/scripts/dockit bench src/sample.md
```

## ドキュメント・見本

- **書き方・UI 文法ガイド（画像つき）**: [docs/syntax.md](docs/syntax.md)（HTML 版: `docs/syntax.html`）
- **コンポーネント見本 HTML**: `skills/doc-kit/sample.html`
- **ジャンル別ショーケース**: `showcase/dist/index.html`（iPod 早見表・Git ガイド・味噌汁レシピ）

## ライセンス

[MIT](LICENSE)
