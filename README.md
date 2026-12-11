# doc-kit

English | [日本語](README.ja.md)

**Markdown to one checked, self-contained HTML page or a PDF — and doc-kit Studio, a ~1.5 MB desktop editor that makes no network connection.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 26.15+](https://img.shields.io/badge/Node.js-26.15%2B-3c873a.svg)
![Air-Gapped Offline](https://img.shields.io/badge/Network-0%20Outbound-0f5cc0.svg)

**[▶ Online Studio (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security](SECURITY.md)**

![doc-kit header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## Why doc-kit?

- **One offline HTML file**, with its CSS, SVGs and images inside. Compiling, assembling and checking the 92 KB sample page takes ~3 ms in one process; a whole `dockit html` from the shell takes ~70 ms, of which Node.js start-up is ~25 ms (Apple M3, Node.js 26.15, measured with `dockit bench`, see [CONTRIBUTING.md](CONTRIBUTING.md#maintainer-commands)).
- **Desktop editor (~1.5 MB)**: **doc-kit Studio** for macOS, Windows and Linux, built with Tauri v2; its interface is in Japanese. Native menus, folder drag-and-drop from Finder, Explorer or the Dock, a `/` block menu, a `⌘K` command palette, 200-step undo, find and replace (`⌘F`), project search (`⇧⌘F`) and resizable panes.
- **One source → HTML & PDF**: the same Markdown also becomes a print-ready PDF (`dockit pdf`), all on your machine.
- **No network, no credentials**: no outbound connection, a strict WebView CSP, a Rust `AuthorizedScope` that limits the desktop app to the files you open, and no draft copies in desktop storage. See [SECURITY.md](SECURITY.md).
- **SVG flows & checklists**: `A -> B -> C` inside `:::flow` draws a diagram that follows the theme; `- [ ]` / `- [x]` lists become checklists with a progress bar that remember their ticks.
- **Readability check without an LLM (`dockit check`)**: lists each finding with its line (`guide.md:12: …`): a missing summary, unexplained terms, no `:::deep` on a long page, walls of text, skipped headings, leftover template text. It exits 1 until none remain; `dockit html` and `pdf` print the same findings with a snippet to paste, and Studio underlines the lines.
- **WCAG AA (≥ 4.5:1) on dark and light, checked on every build**; the page follows the OS theme until the reader picks one, even without JavaScript. Jargon balloons and a glossary drawer (`g`), `/` search, a `Simple | Full` toggle (`:::deep`), `{ruby|furigana}`, `A / A+ / A++` text size and read-aloud through the browser's Web Speech.

## Desktop App & Quick Start

Most people never open a terminal: they write in **doc-kit Studio**, the desktop app, or in the zero-install browser Studio.

### 1. Desktop app (`doc-kit Studio` — macOS / Windows / Linux)
- Download an installer (`.dmg` ~1.5 MB / `.exe` ~1.2 MB / `.deb` & `.rpm` ~1.7 MB) from [GitHub Releases](https://github.com/chaudepark/doc-kit/releases). From a checkout, `make app` builds the macOS app and `make studio` runs it in dev mode on any OS.
- Building, verifying a download (`SHA256SUMS.txt` / SLSA provenance) and the macOS first launch: [desktop/README.md](desktop/README.md).

### 2. Browser Studio (Zero Install)
- Try it in your browser at **[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)**.

### 3. Command Line (Node.js 26.15+)

`dockit` needs only Node.js 26.15.0 or later: no dependencies, no install scripts.

```sh
npm install -g doc-kit-studio
```

The npm package is not published yet ([#133](https://github.com/chaudepark/doc-kit/issues/133)). Until then, install it from a checkout:

```sh
git clone https://github.com/chaudepark/doc-kit.git
npm install -g ./doc-kit/doc_kit
```

The Python package `doc-kit-studio` on PyPI stays at 0.11.0 and is no longer developed; remove it with `uv tool uninstall doc-kit-studio` or `pipx uninstall doc-kit-studio`.

Then just type `dockit`. A numbered menu asks what you want (open Studio, make HTML or PDF, start a new document, check a document) and which file. Nothing to memorize.

If you prefer commands, `-o OUT` is the only option, and output goes next to the input:

| Command | What it does |
| --- | --- |
| `dockit guide.md` | Same as `dockit html guide.md` |
| `dockit new` | Start `doc.md` from a template (never overwrites: `doc-2.md`) |
| `dockit html guide.md` | `guide.html`: one offline page, checked for WCAG AA; a folder becomes a linked book, a hand-written HTML fragment a full page |
| `dockit pdf guide.md` | `guide.pdf` (uses your local Chrome or Edge) |
| `dockit check guide.md` | Findings by line for `.md` (exit 1 while any remain); page check for `.html` |
| `dockit studio .` | Studio in your browser, saving to your files |
| `dockit preview guide.md` | Live preview that reloads when you save |

In scripts, CI and AI agents (no terminal, or `CI` set), `dockit` never asks and never opens a browser. `dockit --help` lists the exit codes.

Or install it as a **Claude Code plugin** (if an update from an older install does not show up, run `claude plugin uninstall doc-kit@doc-kit` first):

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
