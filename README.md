# doc-kit

English | [日本語](README.ja.md)

**Markdown to one checked, self-contained HTML page or a PDF, and doc-kit Studio, a ~1.5 MB offline desktop reader and editor.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 26.15+](https://img.shields.io/badge/Node.js-26.15%2B-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[▶ Online Studio (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security](SECURITY.md)**

![doc-kit header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## When it helps

Documents are scattered across folders, the text is long and hard to read, and there is never enough time. Sound familiar?

LLMs now write documents and Markdown files faster than anyone can read them, and it is hard to keep up. Reading every document in a project yourself is harder still: even the most diligent people wear out.

Then a new developer joins, of any skill level and age, and the project has to be explained in a way they can follow.

doc-kit helps you take the next step. It is a Markdown editor for reading and writing on the spot, it gathers scattered documents into one book, and it turns them into explanations that work for you and for anyone else. You can also have an AI agent read the project and write the onboarding guide with `dockit`.

## Why doc-kit?

- **One offline HTML file** with its CSS, SVGs and images inside. `dockit html` builds the 92 KB sample page in ~70 ms (Apple M3, measured with `dockit bench`).
- **doc-kit Studio (~1.5 MB)** for macOS, Windows and Linux, built with Tauri v2; its interface is in Japanese. A file opens as a page, and `⌘E` brings the editor beside it. Native menus, folder drag-and-drop, a `/` block menu, a `⌘K` command palette, find and replace (`⌘F`) and project search (`⇧⌘F`).
- **HTML and PDF from one source**: `dockit pdf` makes a print-ready PDF on your machine.
- **Offline by design**: a strict WebView CSP, and a Rust `AuthorizedScope` limits the desktop app to the files you open. See [SECURITY.md](SECURITY.md).
- **SVG flows and checklists**: `A -> B -> C` inside `:::flow` draws a diagram in the page's theme; `- [ ]` / `- [x]` lists become checklists with a progress bar.
- **Readability findings by line**: a summary first, glossary terms, `:::deep` on long pages, short paragraphs, heading levels, leftover template text. `dockit check` exits 1 until they are fixed, and Studio underlines the lines.
- **WCAG AA (≥ 4.5:1) on dark and light, checked on every build**, following the OS theme. Jargon balloons and a glossary drawer (`g`), `/` search, a `Simple | Full` switch (`:::deep`), `{ruby|furigana}`, `A / A+ / A++` text size and read-aloud.

## Install

### Desktop app

Installers (`.dmg`, `.exe`, `.deb`, `.rpm`) are on [GitHub Releases](https://github.com/chaudepark/doc-kit/releases). [desktop/README.md](desktop/README.md) covers verifying a download and the first launch on macOS.

### Browser Studio

Open **[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)**.

### Command line (Node.js 26.15.0 or later)

```sh
npm install -g doc-kit-studio
```

### Claude Code plugin

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## Command line

Type `dockit` for a numbered menu, or run a command. A document takes four steps:

```sh
dockit new              # writes doc.md from a template
                        # edit doc.md in any editor, or in Studio
dockit check doc.md     # lists what to fix, by line; exits 1 until nothing is left
dockit html doc.md      # writes doc.html, one offline page
dockit --help           # every command, option and exit code
```

| Command | What it does |
| --- | --- |
| `dockit guide.md` | Same as `dockit html guide.md` |
| `dockit new` | Start `doc.md` from a template (`doc-2.md` if `doc.md` exists) |
| `dockit html guide.md` | `guide.html`: one offline page, checked for WCAG AA |
| `dockit html docs/ -o site/` | Every page in `docs/` as a linked book in `site/` |
| `dockit pdf guide.md` | `guide.pdf`, printed by your local Chrome or Edge |
| `dockit check guide.md` | What to fix, by line, for `.md` (exit 1 while any remain); page check for `.html` |
| `dockit studio .` | Studio in your browser, saving to your files |
| `dockit preview guide.md` | Live preview that reloads when you save |

`-o OUT` sets where output goes; by default it lands next to the input.

## With an AI agent

Give the agent this repository's URL and a prompt like this one:

```text
Install the doc-kit CLI with `npm install -g doc-kit-studio`.
Write <your topic> as report.md, following
https://github.com/chaudepark/doc-kit/blob/main/docs/syntax.en.md.
Run `dockit check report.md` and fix every finding until it exits 0,
then run `dockit html report.md`.
```

Run by an agent, `dockit` starts its output with a short brief on what a doc-kit page needs (a summary first, a glossary, `:::deep` for the Simple | Full switch), and each finding comes with a snippet to paste. In Claude Code, the plugin above gives the agent the same guide as a skill.

## Repository Layout

```text
crates/dockit-core/      # Rust domain logic (workspace scan, project search, AuthorizedScope)
desktop/src-tauri/       # Tauri v2 desktop app (menus, dialogs, Info.plist, CSP)
doc_kit/                 # The dockit npm package: the CLI (bin/, cli/) over the Studio compiler
doc_kit/assets/          # Built kit.css (from src/kit.css) and the page script (enhance.js)
doc_kit/studio/          # Studio frontend (HTML, CSS, and the JS modules js/manifest.json lists)
skills/doc-kit/          # Claude Code skill (SKILL.md) and its scripts/dockit launcher
src/                     # Design system CSS source (kit.css) and the sample page (sample.md)
docs/ & showcase/        # Syntax guides (English and Japanese) and example pages
```

## Examples

[iPod classic](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [Miso Soup Recipe](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## Contributing & License

```sh
make setup   # once: enable the Git hooks
make ci      # everything CI checks, run here
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
