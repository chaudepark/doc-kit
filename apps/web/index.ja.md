---
badge: doc-kit
lead: 散らばった Markdown を、読む人を置いていかない 1 冊に。doc-kit は検査済みの自己完結した HTML と PDF を作り、Studio ではオフラインのまま Markdown を読み書きできます。
lang: ja
---

# 読む人を置いていかない資料を

[English](index.html) | 日本語

[ブラウザで Studio を開く](playground.html){.btn-primary} [できあがりのページを見る](sample.html){.btn} [インストール](#インストール){.btn}

## こんなときに

気づけば、フォルダは Markdown であふれています。AI が書いた設計書、議事録、調査レポート、手順書。どれも大事なはずなのに、開くたびに長い文章が続きます。

そして来週、新しい仲間がやってくる。「とりあえずこれ読んでおいて」と、資料の山を渡すことになりそうです。

**doc-kit は、その山を「読める 1 冊」に変えます。**

:::cards 2
### 結論が最初に来る
どのページも 3 行の要約から始まるので、どこへ向かう話かがすぐ分かります。

### 分からない言葉はその場で
専門用語には `?` が付き、出てきたその場で意味が分かります。

### かんたん / くわしく
どこまで読むかを読む人が選べます。細かい話はワンクリック先に残ります。

### 散らばったファイルを 1 冊に
Markdown のフォルダが、目次と検索の付いた 1 冊になります。
:::

## 試してみる

:::cards 3
### [Studio](playground.html)
ブラウザで Markdown を読み書きできます。どこにもアップロードされません。

### [作例](showcase/index.html)
doc-kit で作ったページです。料理のレシピ、Git の手引き、製品の歴史。

### [書き方ガイド](syntax.html)
すべての書き方を例つきで。英語版もあります。
:::

## インストール

:::steps
1. **デスクトップ版** --- macOS・Windows・Linux 用は [GitHub Releases](https://github.com/chaudepark/doc-kit/releases) にあります。
2. **コマンドライン** --- Node.js 22.24.0 以降で `npm install -g doc-kit-studio` を実行し、`dockit` と打つとメニューが開きます。
3. **AI エージェントと** --- Claude Code・Codex・Copilot CLI・Gemini CLI に `npx -y doc-kit-studio` で資料を書いてもらえます。[README](https://github.com/chaudepark/doc-kit/blob/main/README.ja.md) に、そのまま使えるプロンプトがあります。
:::

doc-kit は MIT ライセンスのオープンソースです。ソース・Issue・リリースは [github.com/chaudepark/doc-kit](https://github.com/chaudepark/doc-kit) にあります。
