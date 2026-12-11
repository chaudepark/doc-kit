# doc-kit

English | [日本語](README.ja.md)

**Markdown to one checked, self-contained HTML page or a PDF, and doc-kit Studio, a ~1.5 MB offline desktop reader and editor.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 26.15+](https://img.shields.io/badge/Node.js-26.15%2B-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[▶ Online Studio (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security](SECURITY.md)**

![doc-kit header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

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

Type `dockit` for a numbered menu (open Studio, make HTML or PDF, start a document, check a document), or run a command. `-o OUT` sets where output goes; by default it lands next to the input.

| Command | What it does |
| --- | --- |
| `dockit guide.md` | Same as `dockit html guide.md` |
| `dockit new` | Start `doc.md` from a template (`doc-2.md` if `doc.md` exists) |
| `dockit html guide.md` | `guide.html`: one offline page, checked for WCAG AA; a folder becomes a linked book, a hand-written HTML fragment a full page |
| `dockit pdf guide.md` | `guide.pdf`, printed by your local Chrome or Edge |
| `dockit check guide.md` | Findings by line for `.md` (exit 1 while any remain); page check for `.html` |
| `dockit studio .` | Studio in your browser, saving to your files |
| `dockit preview guide.md` | Live preview that reloads when you save |

In scripts, CI and AI agents, `dockit` runs non-interactively. `dockit --help` lists the exit codes.

### Claude Code plugin

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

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
