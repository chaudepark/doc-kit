# doc-kit

English | [日本語](README.ja.md)

**Fast (a page compiles and checks in ~5 ms; one `dockit` run, Python start-up included, takes ~50 ms), zero-dependency Markdown, PDF & Confluence documentation platform — with a ~1.5 MB native desktop editor built for minimal cognitive load and strict air-gapped security.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)
![Air-Gapped Offline](https://img.shields.io/badge/Network-0%20Outbound-0f5cc0.svg)

**[▶ Online Studio (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security Architecture](SECURITY.md)**

![doc-kit header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## Why doc-kit?

- **~5 ms builds in-process (~50 ms per CLI run), zero bloat**: Pure Python 3.9+ standard library (`node_modules` / Tailwind / bundler free) — outputs a single offline HTML file with inline CSS, SVGs, and images.
- **Timing, measured** (Apple M3, Python 3.15, `dockit bench src/sample.md`): compile + assemble + WCAG check of the 92 KB sample page ~5 ms inside one process; a whole `dockit build` from the shell ~50 ms, of which Python start-up is ~11 ms and imports most of the rest. `dockit bench` prints both.
- **Native desktop editor (~1.5 MB)**: **doc-kit Studio** for macOS, Windows, and Linux built with pure-Rust **Tauri v2** (zero Electron); its interface is in Japanese. Includes OS native menus, Finder/Explorer/Dock folder drag-and-drop, `/` slash block menu, `⌘K` command palette, 200-step Undo/Redo, Find/Replace (`⌘F`), Project Search (`⇧⌘F`), and draggable sidebar/split resizers.
- **One source → HTML, PDF & Confluence**: Export print-ready PDFs (`dockit pdf`) and convert bidirectionally with Atlassian Confluence (`dockit export --to confluence` / `dockit import`) 100% locally.
- **Air-gapped enterprise security**: Zero outbound network traffic, strict WebView CSP, pure-Rust least-privilege `AuthorizedScope` filesystem sandbox, zero API tokens/credentials, and zero plaintext draft storage on desktop. See [SECURITY.md](SECURITY.md).
- **Auto SVG flows & persistent checklists**: Write `A -> B -> C` inside `:::flow` for theme-reactive SVG diagrams, and `- [ ]` / `- [x]` for progress-bar runbook checklists.
- **Zero-LLM cognitive-load coach (`dockit doctor`)**: Scores readability (0–100) and flags walls of text, skipped headings, or undefined jargon in ~1 ms of analysis.
- **Mathematically verified WCAG AA (≥ 4.5:1)**: Neutral dark-gray + low-glare light design system (follows the OS setting until the reader picks one, even without JavaScript) checked on every build, with auto `?` jargon balloons + Glossary Drawer (`g`), `/` instant search, `Simple | Full` toggle (`:::deep`), `{ruby|furigana}`, `A / A+ / A++` scaling, and offline Web Speech read-aloud.

## Desktop App & Quick Start

### 1. Native Desktop App (`doc-kit Studio` — macOS / Windows / Linux)
- Download installers (`.dmg` ~1.5 MB / `.exe` ~1.2 MB / `.deb` & `.rpm` ~1.7 MB) from [GitHub Releases](https://github.com/chaudepark/doc-kit/releases), or build locally in one command (`make app` on macOS, `make studio` on all OSes).
- Full build, download verification (`SHA256SUMS.txt` / SLSA provenance), and macOS first-launch instructions: [desktop/README.md](desktop/README.md).

### 2. Browser Studio (Zero Install)
- Try immediately in your browser at **[chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)**.

### 3. CLI Install (Python 3.9+)

> **Pre-release (`0.9.0`)**: Before `v1.0.0` is published on PyPI as `doc-kit`, install directly from Git (once tagged, pin `@v1.0.0` or use `uv tool install doc-kit` — note that PyPI's `dockit` package is an unrelated third-party project).

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# or: pipx install git+https://github.com/chaudepark/doc-kit
```

Create, edit, diagnose, preview, and export:

```sh
dockit studio .                                    # open local folder in Studio editor
dockit init guide.md                               # generate starter Markdown
dockit doctor guide.md                             # readability score
dockit dev guide.md                                # live-reload preview (< 10ms)
dockit build guide.md -o guide.html                # single offline HTML + WCAG AA check
dockit pdf guide.md -o guide.pdf                   # print-ready executive PDF
dockit export guide.md --to confluence -o out.xml  # Atlassian Confluence Storage Format
dockit import confluence-export.html -o guide.md   # import Confluence HTML/XML -> Markdown (--force to overwrite)
dockit wrap fragment.html -o page.html             # wrap a hand-written HTML fragment in kit.css + checks
```

Or install directly as a **Claude Code plugin** (currently pre-release `0.9.0`; if upgrading from an older pre-v1 install does not auto-refresh, reinstall with `claude plugin uninstall doc-kit@doc-kit` first):

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## Repository Architecture

```text
crates/dockit-core/      # Pure-Rust domain logic (workspace scan, project search, AuthorizedScope sandbox)
desktop/src-tauri/       # Thin Tauri v2 OS adapter (native menu bar, dialogs, Info.plist, strict CSP)
doc_kit/                 # Zero-dependency Python package behind the dockit CLI (compiler, page, checks, servers)
doc_kit/assets/          # Built kit.css (from src/kit.css) & the page enhancement script (enhance.js)
doc_kit/studio/          # Modular Studio frontend (HTML / CSS / 11 focused JS modules in js/manifest.json order, zero Node.js)
skills/doc-kit/          # Claude Code skill (SKILL.md) & its scripts/dockit launcher
src/                     # Core design system CSS source (kit.css) & canonical sample (sample.md)
docs/ & showcase/        # Bilingual illustrated syntax guides & multi-genre examples
```

## Docs & Live Examples

- **Online Studio**: [chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)
- **Live Demo (GitHub Pages)**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **Illustrated Writing & UI Syntax Guide**: [docs/syntax.en.md](docs/syntax.en.md) ([日本語](docs/syntax.md))
- **Security & Air-Gap Architecture**: [SECURITY.md](SECURITY.md)
- **Multi-Genre Showcase**: [iPod classic](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [Miso Soup Recipe](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
