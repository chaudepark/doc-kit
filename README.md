# doc-kit

English | [日本語](README.ja.md)

**Zero-dependency Markdown, PDF & Confluence documentation platform built for speed (~3ms/page) and minimal cognitive load.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)

**[▶ Try Online Playground (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)**

![doc-kit v2 header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## Why doc-kit?

- **~3ms builds, zero bloat**: Pure Python 3.9+ stdlib. No `node_modules`, no Tailwind, no bundler — outputs a single offline HTML file with inline CSS, SVGs, and images.
- **One source → HTML, PDF & Confluence**: Export executive print-ready PDFs (`dockit pdf`) and convert bidirectionally with Atlassian Confluence (`dockit export --to confluence` / `dockit import`).
- **Auto SVG flows & interactive checklists**: Write `A -> B -> C` inside `:::flow` for theme-reactive SVG diagrams, and `- [ ]` / `- [x]` for `localStorage`-persisted runbook checklists with progress bars.
- **Zero-LLM cognitive-load coach**: `dockit doctor` scores readability (0–100) and flags walls of text, undefined jargon, or missing summaries in < 5ms.
- **Mathematically verified WCAG AA (≥ 4.5:1)**: Calm neutral dark-gray (+ low-glare light mode) design system checked on every build.
- **Readable by anyone**: Auto `?` balloons + anywhere Glossary Drawer (`g`), instant `/` search, `Simple | Full` toggle (`:::deep`), `:::tldr`, `:::analogy`, `:::picker`, `{ruby|furigana}`, `A / A+ / A++` scaling, and zero-network Web Speech read-aloud.

## Desktop App & Quick Start

- **Desktop App (macOS / Windows / Linux)**: Native ~5–8 MB **doc-kit Studio** built with pure-Rust Tauri v2 (zero Electron / zero Node.js) — see [desktop/README.md](desktop/README.md) or launch directly from CLI with `dockit studio`.
- **Browser Studio (Zero Install)**: Try instantly in the **[Online Studio / Playground](https://chaudepark.github.io/doc-kit/playground.html)**.
- **CLI Install** (Python 3.9+):

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# or: pipx install git+https://github.com/chaudepark/doc-kit
```

Create, edit, diagnose, preview, and export to HTML, PDF, or Confluence:

```sh
dockit studio .                                    # open local folder in doc-kit Studio editor
dockit init guide.md
dockit doctor guide.md                             # readability score (< 5ms)
dockit dev guide.md                                # live-reload preview (< 10ms)
dockit build guide.md -o guide.html                # single offline HTML + WCAG AA check
dockit pdf guide.md -o guide.pdf                   # print-ready executive PDF
dockit export guide.md --to confluence -o out.xml  # Atlassian Confluence Storage Format
dockit import confluence-export.html -o guide.md   # import from Confluence -> Markdown
```

Or use directly as a **Claude Code plugin**:

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## Docs & Live Examples

- **Online Playground (Browser Studio)**: [chaudepark.github.io/doc-kit/playground.html](https://chaudepark.github.io/doc-kit/playground.html)
- **Live Demo (GitHub Pages)**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **Illustrated Writing & UI Syntax Guide**: [docs/syntax.en.md](docs/syntax.en.md) ([日本語](docs/syntax.md))
- **Multi-Genre Showcase**: [iPod classic](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [Miso Soup Recipe](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
