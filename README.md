<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg">
    <img alt="doc-kit" src="docs/images/logo-light.svg" height="44">
  </picture>
</h1>

English | [日本語](README.ja.md)

**Turn a stack of Markdown into one book that leaves no reader behind: checked, self-contained HTML or PDF, plus a ~1.5 MB offline Studio.**

[![Test](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml/badge.svg)](https://github.com/chaudepark/doc-kit/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 22 | 24 | 26 LTS](https://img.shields.io/badge/Node.js-22%20%7C%2024%20%7C%2026%20LTS-3c873a.svg)
![Offline](https://img.shields.io/badge/Network-Offline-0f5cc0.svg)

**[Online Editor](https://doc-kit.app/playground.html)** · **[Website](https://doc-kit.app/)** · **[Syntax Guide](docs/syntax.en.md)** · **[Security](SECURITY.md)**

<p align="center"><img src="docs/images/studio-split.en.gif" width="880" alt="doc-kit Studio with Markdown on the left and the built page on the right. Clicking the ? after the word ledger opens a balloon that explains it; clicking Simple folds the technical block into one line."></p>

<p align="center"><sub>Left: the Markdown you write. Right: the page your reader gets, with a <code>?</code> balloon for jargon and a <code>Simple | Full</code> switch.</sub></p>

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

## Quick start

Everything below runs one command, `dockit`, published on npm as **`doc-kit-studio`** (the name doc-kit has used since PyPI, which refuses `doc-kit`): `npm install -g doc-kit-studio` puts `dockit` on your PATH, and `npx -y doc-kit-studio` runs it without installing.

### With an AI agent

An AI coding agent such as Claude Code can write that onboarding guide for you. Open your project and give it this prompt:

```text
Read this project's README, docs/ and source, and write an onboarding guide
for a new developer as docs/onboarding.md, following the syntax guide
that `npx -y doc-kit-studio guide` prints.
Run `npx -y doc-kit-studio check docs/onboarding.md` and fix every finding
until it exits 0, then run `npx -y doc-kit-studio html docs/onboarding.md`.
```

The agent keeps fixing findings (each printed with a snippet to paste) until `dockit check` exits 0, then outputs a self-contained HTML page. In Claude Code, you can also install the plugin so the same guide is available as a skill:

```sh
claude plugin marketplace add chaudepark/doc-kit
claude plugin install doc-kit@doc-kit
```

Codex, GitHub Copilot CLI and Gemini CLI install the same skill from this repository, and `gh skill install` copies it into any other agent:

| Agent | Command | Note |
| --- | --- | --- |
| Codex | `codex plugin marketplace add chaudepark/doc-kit`, then `codex plugin add doc-kit@doc-kit` | Or pick doc-kit under `/plugins` in Codex |
| Copilot CLI | `copilot plugin marketplace add chaudepark/doc-kit`, then `copilot plugin install doc-kit@doc-kit` | Reads the same marketplace as Claude Code |
| Gemini CLI | `gemini extensions install https://github.com/chaudepark/doc-kit` | Installs the latest release |
| Any agent | `gh skill install chaudepark/doc-kit doc-kit --agent cursor` | Needs `gh` 2.90.0 or later; `gh skill install --help` lists the `--agent` names. The skill runs `dockit`, or `npx -y doc-kit-studio` when it is not on PATH |

### Desktop app & Browser Studio

- **Browser Studio (zero install)**: open [doc-kit.app/playground.html](https://doc-kit.app/playground.html).
- **Desktop app (macOS / Windows / Linux)**: installers (`.dmg`, `.exe`, `.deb`, `.rpm`) are on [GitHub Releases](https://github.com/chaudepark/doc-kit/releases). See [apps/desktop/README.md](apps/desktop/README.md) for download verification and first launch on macOS.

### Command line (Node.js 22.24.0 or later: the 22, 24 and 26 LTS lines)

```sh
npm install -g doc-kit-studio
```

Other package managers install the same package (`make smoke-installed` installs it with each and runs it):

| Package manager | Command | Note |
| --- | --- | --- |
| pnpm | `pnpm add -g doc-kit-studio` | Run `pnpm setup` once, so pnpm's global bin folder is on PATH |
| yarn 1 | `yarn global add doc-kit-studio` | yarn 2 and later have no global install |
| bun | `bun add -g doc-kit-studio` | `dockit` still runs on Node.js, so Node.js must be installed too |

The package installs the `dockit` command. Type `dockit` for a numbered menu, or run four steps:

```sh
dockit new              # writes doc.md from a template
                        # edit doc.md in any editor, or in Studio
dockit check doc.md     # lists what to fix, by line; exits 1 until nothing is left
dockit html doc.md      # writes doc.html, one offline page
```

## Features

- **Built for every reader**: WCAG AA (≥ 4.5:1) on both dark and light themes, checked on every build. Includes `?` jargon balloons, glossary drawer (`g`), `/` search, `Simple | Full` depth toggle (`:::deep`), `{ruby|furigana}`, `A / A+ / A++` text scaling and read-aloud.
- **Line-by-line readability checks**: catches missing summaries, unexplained terms, one abbreviation used with two meanings, long pages without `:::deep`, long paragraphs, heading skips and leftover template text. `dockit check` exits 1 until fixed, and Studio underlines each line.
- **One offline HTML file or PDF**: bundles CSS, SVGs and images into a single file. Building and checking a page takes ~3 ms; one `dockit html` run takes ~80 ms, Node.js start-up included (the 12 KB [sample](apps/web/sample.md) on Apple M3; `make dockit ARGS=bench` measures both). Supports `:::flow` SVG diagrams and progress checklists, and `dockit pdf` prints the same source to PDF locally.
- **doc-kit Studio (~1.5 MB)**: Tauri v2 desktop app. Studio, its menus and `dockit` on a terminal follow your system language (English or Japanese, switchable from Studio's status bar), while scripts, CI and AI agents get English. Opens files as pages with `⌘E` side-by-side editing, native menus, folder drag-and-drop, `/` block insertion, `⌘K` command palette, find & replace (`⌘F`) and project search (`⇧⌘F`).
- **Offline by design**: a strict WebView CSP and a Rust `AuthorizedScope` that confines the desktop app to files you explicitly open. See [SECURITY.md](SECURITY.md).

## Plain Markdown underneath

A doc-kit file is a Markdown file. One without any doc-kit syntax builds, and passes `dockit check`, as it is; the `:::` blocks and inline marks only add to it. Opened anywhere else, nothing is lost: headings, lists, tables, links, code, images and task lists render as usual, and doc-kit's additions stay readable as plain text. Checked with GitHub's Markdown renderer and in Obsidian 1.15 (reading view):

| You write | GitHub | Obsidian |
| --- | --- | --- |
| `:::tldr Title` … `:::` (and `:::deep`, `:::steps` …) | The `:::` lines as text, and the Markdown between them as usual; a closing `:::` right after a list joins its last item | The same |
| `[ledger]{tip="The one record of every payment"}` | The term and its explanation, as typed | The same |
| `{錯視\|さくし}` | As typed | As typed |
| `==mark==` | As typed | A highlight |
| `[[K]]` (a key cap in doc-kit) | As typed | A link to a note named K |
| Frontmatter (`title:`, `lead:`) | A small table at the top | The Properties panel |

[What differs from CommonMark](docs/syntax.en.md#what-differs-from-commonmark) lists the rest.

## Command reference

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
| `dockit guide` | Print the syntax guide (every directive and frontmatter key) in your language; English for scripts and agents |

`-o OUT` sets the output path (defaults to next to the input). Run `dockit --help` for all options and exit codes.

## Repository layout

Three runtimes, three jobs. **Node.js** is doc-kit itself (the CLI, the compiler and Studio's frontend, with no dependencies) and is all a user needs. **Rust** builds the desktop app. **Python** is repository tooling only: `tests/test.py`, with ruff and uncomment pinned in `uv.lock`, and it is moving to Node ([#149](https://github.com/chaudepark/doc-kit/issues/149)); nothing doc-kit ships runs it. The scripts in `scripts/` and the Git hooks are Node (the hooks in TypeScript, `scripts/hooks/`). [CONTRIBUTING.md](CONTRIBUTING.md#prerequisites) says which one each kind of change needs.

```text
apps/desktop/src-tauri/  # Tauri v2 desktop app (menus, dialogs, Info.plist, CSP)
apps/web/                # The Pages site's own sources (make site): the sample page (sample.md) and example pages (showcase/)
crates/dockit-core/      # Rust domain logic (workspace scan, project search, AuthorizedScope)
packages/cli/            # The dockit npm package: the CLI (bin/, cli/) over the Studio compiler
packages/cli/src/        # Readable sources of the design system CSS (kit.css) and the page script (enhance.js)
packages/cli/assets/     # kit.css and enhance.js as pages embed them, minified from src/ by make build
packages/cli/studio/     # Studio frontend (HTML, CSS, the JS modules js/manifest.json lists, and scripts.min.json, their minified build)
skills/doc-kit/          # Agent skill (SKILL.md) and the scripts/dockit launcher the Claude Code plugin runs
docs/                    # Syntax guides (English and Japanese)
scripts/                 # CI, release and desktop build scripts the make targets run
scripts/hooks/           # The Git hooks in TypeScript, which .githooks/ runs (make setup turns them on)
```

## Contributing & License

```sh
make setup   # once: install the dev tools, enable the Git hooks
make ci      # everything CI checks, run here
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
