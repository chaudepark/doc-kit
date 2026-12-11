<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg">
    <img alt="doc-kit" src="docs/images/logo-light.svg" height="44">
  </picture>
</h1>

English | [日本語](README.ja.md)

**Markdown to one checked, self-contained HTML page or a PDF, and doc-kit Studio, a ~1.5 MB offline desktop reader and editor.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 22 | 24 | 26 LTS](https://img.shields.io/badge/Node.js-22%20%7C%2024%20%7C%2026%20LTS-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[▶ Online Studio (Zero Install)](https://chaudepark.github.io/doc-kit/playground.html)** · **[Live Demo](https://chaudepark.github.io/doc-kit/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security](SECURITY.md)**

![doc-kit header, reader controls, and TL;DR preview](docs/images/01-header-tldr.png)

## When it helps

Your folders are filling up with Markdown.

Design notes, meeting minutes, research reports, runbooks, many of them written by AI. Each one matters, yet every file opens onto another wall of text, and a new one arrives before you finish. The harder you try to read them all, the faster the most conscientious people burn out.

And next week someone new joins the team, with their own experience, age and strengths. You are about to hand them a stack of documents and say "read these first."

**doc-kit turns that stack into one book people can actually read.**

- The conclusion comes first: start from a three-line summary.
- Unfamiliar terms get a `?` that explains them right where they appear.
- Readers choose Simple or Full.
- Scattered Markdown files become one book with contents.
- Ask an AI agent to "write this up with dockit", and the newcomer gets a guide written for them.

Documents that leave no reader behind, starting today.

## Why doc-kit?

- **One offline HTML file** with its CSS, SVGs and images inside. `dockit html` builds the 92 KB sample page in ~70 ms (Apple M3, measured with `dockit bench`).
- **doc-kit Studio (~1.5 MB)** for macOS, Windows and Linux, built with Tauri v2. Studio, its menus and `dockit` on a terminal follow your system language (English or Japanese, switchable from Studio's status bar), while scripts, CI and AI agents get English. A file opens as a page, and `⌘E` brings the editor beside it. Native menus, folder drag-and-drop, a `/` block menu, a `⌘K` command palette, find and replace (`⌘F`) and project search (`⇧⌘F`).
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

### Command line (Node.js 22.24.0 or later: the 22, 24 and 26 LTS lines)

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

The guide for that new teammate can be written by an AI agent. Open your project in a coding agent such as Claude Code and give it this prompt:

```text
Read this project's README, docs/ and source, and write an onboarding guide
for a new developer as docs/onboarding.md, following
https://github.com/chaudepark/doc-kit/blob/main/docs/syntax.en.md.
Run `npx -y doc-kit-studio check docs/onboarding.md` and fix every finding
until it exits 0, then run `npx -y doc-kit-studio html docs/onboarding.md`.
```

The agent reads the project, writes the guide and keeps fixing it until `dockit check` finds nothing left. The result opens with its conclusion, explains its terms where they appear and lets readers choose Simple or Full. Run by an agent, `dockit` starts its output with a short brief on what a doc-kit page needs, and each finding comes with a snippet to paste. In Claude Code, the plugin above gives the agent the same guide as a skill.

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
