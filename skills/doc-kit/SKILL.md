---
name: doc-kit
description: Build Markdown with doc-kit's :::directives into one checked, self-contained HTML page or a PDF with the dockit CLI. Use when asked to write or build a document page, guide, runbook or report with doc-kit.
---

# doc-kit

Write plain Markdown plus the `:::directives` below for any reader, then build it with `dockit`.

## Writing rules

1. **Markdown only.** Build the layout from the directives below.
2. **Explain every term where it is read.** Define each piece of jargon once in a `:::glossary` block: its first use in each section gets a `?` balloon. Use `{漢字|ふりがな}` for hard kanji.
3. **Conclusion first.** Open with frontmatter `lead` and a 3-bullet `:::tldr`; use `==highlight==` and `**bold**` sparingly, and `:::steps` / `:::cards` / `:::ba` instead of walls of text.

## Commands

Run `dockit`, the CLI from `npm install -g doc-kit-studio`. When `dockit` is not on PATH, run `npx -y doc-kit-studio <command>` instead (no install); it is the same CLI. In Claude Code, the plugin also bundles it: `node "${CLAUDE_SKILL_DIR}/scripts/dockit" <command>` runs it offline. `--help` lists the options and exit codes, and `dockit guide` prints the full syntax guide. Commands: `dockit html`, `dockit check`, `dockit pdf`, `dockit new`, `dockit studio`, `dockit preview`, `dockit guide`. Pass the file every time: outside a terminal, a command missing its file exits 2.

Save the `.md` and its page inside the user's project, where its documents live (for example `docs/`); ask when there is no such place.

```sh
# Markdown -> one self-contained HTML page next to it (README.md -> index.html), checked for WCAG AA,
# self-containment and anchors. The page is written even when the check fails (exit 1).
dockit html <doc.md> -o <out.html>

# A book (prev/next/contents, .md links -> .html): a folder, or several files.
dockit html <folder> -o dist/
dockit html README.md 01-intro.md 02-guide.md -o dist/

# An HTML fragment -> a full page: frag.html -> frag.page.html
dockit html <frag.html>

# .md -> readability findings as file.md:LINE: message, each with a snippet to paste (exit 1 while any remain);
# .html -> the page check (exit 1 on problems). dockit html and pdf print the same findings but exit 0.
dockit check <doc.md>
dockit check <page.html>

# PDF through a local Chrome / Edge / Brave / Chromium (or DOCKIT_BROWSER)
dockit pdf <doc.md|page.html> -o <out.pdf>

# Starter document: name-2.md when name.md exists; Japanese when the locale is ja
dockit new <name.md>

# The full syntax guide as Markdown: every directive and frontmatter key (English outside a terminal)
dockit guide

# Servers that run until stopped: start them only when the user asks, and hand over the URL they print.
dockit studio [file_or_dir]
dockit preview <doc.md>
```

## Authoring Syntax

### Frontmatter (optional)
```yaml
---
badge: Guide
lead: One-sentence summary shown right under the H1.
toc: auto      # auto (shown with >= 2 H2s) | true | false
depth: full    # full (default) | simple (starts with :::deep blocks folded)
title: Tab title  # default: the first # heading
lang: en       # default: detected from the text
---
```

### Inline
- **Furigana**: `{錯視|さくし}` (write `\|` inside a table cell)
- **Jargon balloon**: `[term]{tip="Plain-language explanation"}`
- **Highlight**: `==Key takeaway==`; **bold** `**bold**`; emphasis `*emphasis*`
- **Dashes**: ` --- ` → `—`, `4--8px` → `–`
- **Key cap**: `[[⌘]]` `[[K]]`
- **Button / badge**: `[Start](#start){.btn-primary}`, `[Docs](#docs){.btn}`, `[beta]{.badge}`
- **Images**: `![caption](figures/arch.svg)` is embedded when the file is inside the Markdown file's folder tree and at most 5 MB. Any other image file keeps only its alt text, with a warning; a missing file or a remote image URL fails the page check.

### Block directives (`:::name ... :::`)
- `:::tldr Title` (alias `:::summary`): 3-point summary under the title
- `:::lead` (alias `:::abstract`) / `:::how`: lead paragraph / one how-to line
- `:::analogy Title`: everyday metaphor
- `:::deep Title` / `:::simple Title`: folded technical detail / text shown only in Simple mode (either adds the `Simple | Full` toggle)
- `:::glossary` with `- Term | Alias: Plain explanation` lines
- `:::steps` with `1. **Step** --- detail`
- `:::info`, `:::warn`, `:::danger`, `:::ok` (aliases `:::note`, `:::tip`, `:::warning`)
- `:::details Summary label`
- `:::picker Title` with `### Option` headings
- `:::cards [2]` with `### [Title](#id) [Tag]` headings (two or more tags add filter chips)
- `:::flow [Caption]` with `A -> B -> C` lines (also `-[label]->`, `*Node*` to highlight, `Node (sub)`); boxes with the same name are one node
- `:::ba Before | After` with `---` between the sides
- `:::vals [few]`: side-by-side grid; `:::section`: plain grouping
- `:::home ... :::` + `:::view slug ... :::`: single-screen views in one file
- Task lists `- [ ]` / `- [x]` remember their ticks; a list of only tasks gets a progress bar

## Handover

Give the user the clickable `file://` link to the built HTML and a 2–3 line summary.
