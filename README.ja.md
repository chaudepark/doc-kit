<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg">
    <img alt="doc-kit" src="docs/images/logo-light.svg" height="44">
  </picture>
</h1>

[English](README.md) | 日本語

**Markdown の山を、読む人を置いていかない「1 冊」に変えます。検査済みで 1 枚に完結した HTML・PDF と、約 1.5 MB のオフライン Studio。**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 22 | 24 | 26 LTS](https://img.shields.io/badge/Node.js-22%20%7C%2024%20%7C%2026%20LTS-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[オンラインエディタ](https://doc-kit.app/playground.html)** · **[Web サイト](https://doc-kit.app/)** · **[書き方ガイド](docs/syntax.md)** · **[セキュリティ](SECURITY.md)**

<p align="center"><img src="docs/images/studio-split.ja.gif" width="880" alt="doc-kit Studio。左に Markdown、右にできあがったページ。「台帳」の後ろの ? を押すと意味を説明する吹き出しが開き、「かんたん」を押すと技術的な詳しい説明が 1 行に折りたたまれる。"></p>

<p align="center"><sub>左が書く Markdown、右が読む人に届くページ。専門用語の <code>?</code> バルーンと <code>かんたん / くわしく</code> 切替付き。</sub></p>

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

## すぐ試す

以下で使うのは `dockit` というコマンド 1 つです。npm では **`doc-kit-studio`** という名前で公開しています（PyPI が `doc-kit` を受け付けなかったときからの名前です）。`npm install -g doc-kit-studio` で `dockit` が使えるようになり、`npx -y doc-kit-studio` ならインストールせずに実行できます。

### AI エージェントに書いてもらう

新しい仲間のための説明書は、Claude Code などのコーディングエージェントにそのまま任せられます。プロジェクトを開いて次のプロンプトを渡してください：

```text
Read this project's README, docs/ and source, and write an onboarding guide
for a new developer as docs/onboarding.md, following the syntax guide
that `npx -y doc-kit-studio guide` prints.
Run `npx -y doc-kit-studio check docs/onboarding.md` and fix every finding
until it exits 0, then run `npx -y doc-kit-studio html docs/onboarding.md`.
```

エージェントは `dockit check` の指摘（貼り付け用の修正例付き）が 0 になるまで直し、1 枚のオフライン HTML を仕上げます。Claude Code ではプラグインとして入れておくと、同じ手順をスキルとして使えます：

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

Codex・GitHub Copilot CLI・Gemini CLI もこのリポジトリから同じスキルを入れられます。ほかのエージェントには `gh skill install` でスキルをコピーします：

| エージェント | コマンド | 補足 |
| --- | --- | --- |
| Codex | `codex plugin marketplace add chaudepark/doc-kit` のあと `codex plugin add doc-kit@doc-kit` | Codex の `/plugins` から選んでも入ります |
| Copilot CLI | `copilot plugin marketplace add chaudepark/doc-kit` のあと `copilot plugin install doc-kit@doc-kit` | Claude Code と同じマーケットプレイスを読みます |
| Gemini CLI | `gemini extensions install https://github.com/chaudepark/doc-kit` | 最新のリリースが入ります |
| ほかのエージェント | `gh skill install chaudepark/doc-kit doc-kit --agent cursor` | `gh` 2.90.0 以降が必要です。`--agent` に渡せる名前は `gh skill install --help` に一覧があります。スキルは `dockit`、PATH になければ `npx -y doc-kit-studio` を使います |

### ブラウザ・デスクトップアプリで開く

- **ブラウザ版 Studio（インストール不要）**: [doc-kit.app/playground.html](https://doc-kit.app/playground.html)
- **デスクトップアプリ（macOS / Windows / Linux）**: [GitHub Releases](https://github.com/chaudepark/doc-kit/releases) から `.dmg`・`.exe`・`.deb`・`.rpm` を入手できます。ダウンロード検証と macOS の初回起動は [apps/desktop/README.md](apps/desktop/README.md) をご覧ください。

### コマンドラインで使う（Node.js 22.24.0 以降。LTS の 22・24・26 系）

```sh
npm install -g doc-kit-studio
```

ほかのパッケージマネージャでも同じパッケージを入れられます（`make smoke-installed` がそれぞれで入れて動かしています）：

| パッケージマネージャ | コマンド | 補足 |
| --- | --- | --- |
| pnpm | `pnpm add -g doc-kit-studio` | 先に一度 `pnpm setup` を実行し、pnpm のグローバル bin フォルダを PATH に入れておきます |
| yarn 1 | `yarn global add doc-kit-studio` | yarn 2 以降にはグローバルインストールがありません |
| bun | `bun add -g doc-kit-studio` | `dockit` 自体は Node.js で動くため、Node.js も必要です |

入るコマンドは `dockit` です。`dockit` だけで番号つきメニューが出ます。コマンドなら 4 ステップです：

```sh
dockit new              # 雛形から doc.md を作る
                        # doc.md を好きなエディタか Studio で書く
dockit check doc.md     # 直すところを行ごとに出す（残っているあいだは終了コード 1）
dockit html doc.md      # 1 枚のオフライン HTML、doc.html を作る
```

## 主な特徴

- **読む人に合わせた表示**: ダーク・ライトとも WCAG AA（4.5:1 以上）をビルドごとに検証し、OS のテーマに合わせます。`?` 用語バルーンと用語集ドロワー（`g`）、`/` 検索、`かんたん / くわしく` 切替（`:::deep`）、`{漢字|ふりがな}`、`A/A+/A++` の文字拡大、読み上げに対応。
- **行ごとの読みやすさ検査**: 冒頭の要約、用語集、2 つの意味で使われた略語、長いページの `:::deep`、短い段落、見出し階層、雛形の消し忘れを指摘します。`dockit check` は直るまで終了コード 1 を返し、Studio は該当行に波線を引きます。
- **1 枚のオフライン HTML と PDF**: CSS・SVG・画像をすべて内包します。1 ページの生成と検査の処理は約 3 ms、Node.js の起動を含む `dockit html` 1 回では約 80 ms です（12 KB の[サンプル](apps/web/sample.md)、Apple M3。`make dockit ARGS=bench` で両方を計測）。`:::flow` の SVG フロー図や進捗バー付きチェックリストも描け、`dockit pdf` で同じ原稿から印刷用 PDF を作れます。
- **約 1.5 MB のデスクトップ Studio**: Tauri v2 製。Studio とそのメニュー、ターミナルの `dockit` はシステムの言語（英語か日本語。Studio のステータスバーで切り替え可）で表示し、スクリプト・CI・AI エージェントには英語で出力します。開いたファイルはページとして表示され、`⌘E` で横にエディタが開きます。OS ネイティブメニュー、フォルダのドラッグ＆ドロップ、行頭 `/` のブロック挿入、`⌘K` コマンドパレット、検索・置換（`⌘F`）、プロジェクト横断検索（`⇧⌘F`）。
- **オフライン前提のセキュリティ**: 厳格な WebView CSP と、デスクトップ版が触れるファイルを開いたものに限る Rust の `AuthorizedScope`。詳細は [SECURITY.md](SECURITY.md)。

## 中身は素の Markdown

doc-kit のファイルは Markdown ファイルです。doc-kit の記法を 1 つも使っていないファイルも、そのまま生成でき `dockit check` も通ります。`:::` のブロックやインラインの記法は上乗せです。ほかのツールで開いても失われるものはなく、見出し・リスト・表・リンク・コード・画像・タスクリストはいつも通り表示され、doc-kit の追加分は読めるテキストのまま残ります。GitHub の Markdown レンダラーと Obsidian 1.15（閲覧モード）で確かめた結果です：

| 書いたもの | GitHub | Obsidian |
| --- | --- | --- |
| `:::tldr 見出し` … `:::`（`:::deep`・`:::steps` なども） | `:::` の行は文字のまま、間の Markdown はいつも通り。リストの直後の閉じ `:::` はリストの最後の項目につながる | 同じ |
| `[台帳]{tip="すべての支払いの記録"}` | 用語と説明が、書いたとおりに | 同じ |
| `{錯視\|さくし}` | 書いたとおりに | 書いたとおりに |
| `==mark==` | 書いたとおりに | ハイライト |
| `[[K]]`（doc-kit ではキーの表示） | 書いたとおりに | 「K」という名前のノートへのリンク |
| frontmatter（`title:`・`lead:`） | 冒頭に小さな表 | プロパティ欄 |

ほかの違いは[一般的な Markdown との違い](docs/syntax.md#一般的な-markdowncommonmarkとの違い)にまとめています。

## コマンド一覧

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
| `dockit guide` | 書き方ガイド（すべてのディレクティブと frontmatter）を表示。ターミナルの言語で、スクリプトやエージェントには英語 |

`-o OUT` で出力先を指定できます（省略時は元のファイルの隣）。すべてのオプションと終了コードは `dockit --help` で確認できます。

## リポジトリ構成

3 つのランタイムは役割が分かれています。**Node.js** が doc-kit 本体（CLI・コンパイラ・Studio の画面。依存パッケージなし）で、使う人に必要なのはこれだけです。**Rust** はデスクトップアプリをビルドします。**Python** はリポジトリの開発用ツールだけ（`tests/test.py`。ruff と uncomment は `uv.lock` で固定。Node へ移行中: [#149](https://github.com/chaudepark/doc-kit/issues/149)）で、doc-kit が配布するものは Python を使いません。`scripts/` のスクリプトと Git フックは Node です（フックは TypeScript、`scripts/hooks/`）。どの変更に何が要るかは [CONTRIBUTING.md](CONTRIBUTING.md#prerequisites) にあります。

```text
apps/desktop/src-tauri/  # Tauri v2 のデスクトップアプリ（メニュー・ダイアログ・Info.plist・CSP）
apps/web/                # Pages サイト専用のソース（make site）：サンプルページ（sample.md）＆ ジャンル別の例（showcase/）
crates/dockit-core/      # Rust のドメインロジック（フォルダ走査・横断検索・AuthorizedScope）
packages/cli/            # dockit の npm パッケージ：CLI（bin/・cli/）と、その下で動く Studio のコンパイラ
packages/cli/src/        # デザインシステム CSS（kit.css）＆ ページ用スクリプト（enhance.js）の読めるソース
packages/cli/assets/     # ページに埋め込む kit.css・enhance.js（make build が src/ から minify）
packages/cli/studio/     # Studio の画面（HTML・CSS、js/manifest.json に並ぶ JS モジュールと、その minify 版 scripts.min.json）
skills/doc-kit/          # エージェント用スキル（SKILL.md）＆ Claude Code プラグインの起動用 scripts/dockit
docs/                    # 日英の書き方ガイド
scripts/                 # make のターゲットが動かす CI・リリース・デスクトップのビルド用スクリプト
scripts/hooks/           # Git フック（TypeScript）。.githooks/ が動かす（make setup で有効になる）
```

## コントリビュート・ライセンス

```sh
make setup   # 最初に 1 回: 開発ツールを入れ、Git フックを有効にする
make ci      # CI と同じ検査を手元で
```

[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。[MIT ライセンス](LICENSE) で公開しています。
