# doc-kit

English | [日本語](README.ja.md)

**Zero-dependency Markdown-to-HTML generator built for speed (~3ms/page) and minimal cognitive load.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776ab.svg)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a.svg)

![doc-kit v2 header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## Why doc-kit?

- **~3ms builds, zero bloat**: Pure Python 3.9+ stdlib. No `node_modules`, no Tailwind, no bundler — outputs a single offline HTML file with inline CSS, SVGs, and images.
- **Calm editorial design**: Neutral dark-gray surfaces (+ optional low-glare light mode), accent color strictly on actionable UI, 4/8px relative rhythm, optical alignment, and `150ms ease-out` motion.
- **Mathematically verified WCAG AA (≥ 4.5:1)**: Every dark & light text/surface token pair is checked on every build.
- **Readable by anyone**: Auto `?` speech-balloons via `:::glossary`, `Simple | Full` depth toggle (`:::deep`), `:::tldr`, `:::analogy`, `{ruby|furigana}`, `A / A+ / A++` scaling, and zero-network Web Speech read-aloud.

## Quick Start

Install globally with one command (requires Python 3.9+):

```sh
uv tool install git+https://github.com/chaudepark/doc-kit
# or: pipx install git+https://github.com/chaudepark/doc-kit
```

Create and preview your first document in seconds:

```sh
dockit init guide.md
dockit dev guide.md                  # live-reload preview (< 10ms on save)
dockit build guide.md -o guide.html  # single offline HTML + WCAG AA check
```

Or use directly as a **Claude Code plugin**:

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

## Docs & Live Examples

- **Live Demo (GitHub Pages)**: [chaudepark.github.io/doc-kit](https://chaudepark.github.io/doc-kit/)
- **Illustrated Writing & UI Syntax Guide**: [docs/syntax.en.md](docs/syntax.en.md) ([日本語](docs/syntax.md))
- **Multi-Genre Showcase**: [iPod classic](https://chaudepark.github.io/doc-kit/showcase/ipod-classic.html) · [Git merge vs rebase](https://chaudepark.github.io/doc-kit/showcase/git-rebase.html) · [Miso Soup Recipe](https://chaudepark.github.io/doc-kit/showcase/dashi-miso-soup.html)

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
