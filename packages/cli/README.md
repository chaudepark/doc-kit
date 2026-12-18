# doc-kit

**Turn a stack of Markdown into one book that leaves no reader behind: checked, self-contained HTML or PDF.**

This package installs `dockit`, the doc-kit command line. It builds Markdown into one offline HTML page (or a PDF), and checks the page for readers before you share it: contrast on both themes, a summary up front, every abbreviation explained, no wall of text.

<p align="center"><img src="https://raw.githubusercontent.com/chaudepark/doc-kit/main/docs/images/studio-split.en.gif" width="880" alt="doc-kit Studio with Markdown on the left and the built page on the right. Clicking the ? after the word ledger opens a balloon that explains it; clicking Simple folds the technical block into one line."></p>

**[Website](https://doc-kit.app/)** · **[Online Editor](https://doc-kit.app/playground.html)** · **[Syntax Guide](https://github.com/chaudepark/doc-kit/blob/main/docs/syntax.en.md)** · **[GitHub](https://github.com/chaudepark/doc-kit)** · **[日本語](https://github.com/chaudepark/doc-kit/blob/main/README.ja.md)**

## Install

Node.js 22.24.0, 24.24.0, 26.15.1 or later on the 22, 24 and 26 LTS lines:

```sh
npm install -g doc-kit-studio
```

Or run it without installing: `npx -y doc-kit-studio`. pnpm, yarn 1 and bun install the same package (`pnpm add -g`, `yarn global add`, `bun add -g`).

## Four steps

```sh
dockit new              # writes doc.md from a template
                        # edit doc.md in any editor, or in Studio (dockit studio .)
dockit check doc.md     # lists what to fix, by line; exits 1 until nothing is left
dockit html doc.md      # writes doc.html, one offline page
```

Type `dockit` alone for a numbered menu.

## What a page gets

- **A `?` for jargon**: `[ledger]{tip="The one record of every payment"}` opens a balloon right where the word appears, and every term lands in a glossary drawer (`g`).
- **Simple or Full**: readers fold the technical parts (`:::deep`) into one line.
- **A summary first**: `:::tldr` puts the conclusion at the top, and `dockit check` flags a page without one.
- **One file, offline**: CSS, SVG diagrams (`:::flow`) and images are inside the page. Search (`/`), text size and dark mode work without a network.
- **Plain Markdown underneath**: a file without any doc-kit syntax builds as it is, and doc-kit's additions stay readable on GitHub and in Obsidian.

Building and checking a page takes about 3 ms; one `dockit html` run takes about 80 ms, Node.js start-up included.

## Commands

| Command | What it does |
| --- | --- |
| `dockit new` | Start `doc.md` from a template |
| `dockit html guide.md` | `guide.html`: one offline page, checked for WCAG AA |
| `dockit html docs/ -o site/` | Every page in `docs/` as a linked book in `site/` |
| `dockit pdf guide.md` | `guide.pdf`, printed by your local Chrome or Edge |
| `dockit check guide.md` | What to fix, by line (exit 1 while any remain) |
| `dockit studio .` | Studio in your browser, saving to your files |
| `dockit preview guide.md` | Live preview that reloads when you save |
| `dockit guide` | The full syntax guide, in your language |

`dockit --help` lists every option and exit code.

## With an AI agent

Give a coding agent such as Claude Code this prompt in your project:

```text
Read this project's README, docs/ and source, and write an onboarding guide
for a new developer as docs/onboarding.md, following the syntax guide
that `npx -y doc-kit-studio guide` prints.
Run `npx -y doc-kit-studio check docs/onboarding.md` and fix every finding
until it exits 0, then run `npx -y doc-kit-studio html docs/onboarding.md`.
```

Claude Code, Codex, GitHub Copilot CLI and Gemini CLI can also install doc-kit as a skill: see [the README on GitHub](https://github.com/chaudepark/doc-kit#with-an-ai-agent).

## Desktop app

doc-kit Studio, the editor in the picture above, is also a desktop app for macOS, Windows and Linux (about 1.5 MB): [GitHub Releases](https://github.com/chaudepark/doc-kit/releases).

## License

[MIT](https://github.com/chaudepark/doc-kit/blob/main/LICENSE). The libraries bundled into this package keep their own licences, next to each in `vendor/`.
