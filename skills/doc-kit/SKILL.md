---
name: doc-kit
description: Build Markdown with doc-kit's :::directives into one checked, self-contained HTML page, a PDF, or Confluence Storage Format (and Confluence back to Markdown) with the dockit CLI. Use when asked to write or build a document page, guide, runbook or report with doc-kit, or to convert Markdown to or from Confluence.
---

# doc-kit

Write plain Markdown plus the `:::directives` below for any reader, then build it with `dockit`.

## Writing rules

1. **Markdown only.** No hand-written HTML or CSS; the directives below cover the layout.
2. **Never rely on the reader's memory.** Define each piece of jargon once in a `:::glossary` block: its first use in each section gets a `?` balloon. Use `{漢字|ふりがな}` for hard kanji.
3. **Conclusion first.** Open with frontmatter `lead` and a 3-bullet `:::tldr`; use `==highlight==` and `**bold**` sparingly, and `:::steps` / `:::cards` / `:::ba` instead of walls of text.

## Commands

Run `python3 "${CLAUDE_SKILL_DIR}/scripts/dockit"` (or `dockit`); `--help` lists the options and exit codes. Commands: `dockit html`, `dockit check`, `dockit pdf`, `dockit confluence`, `dockit new`, `dockit studio`, `dockit preview`. Without a terminal it never asks, so always pass the file.

```sh
# Markdown -> one self-contained HTML page next to it (README.md -> index.html), checked for WCAG AA,
# self-containment and anchors. The page is written even when the check fails (exit 1).
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <doc.md> -o <out.html>

# A book (prev/next/contents, .md links -> .html): a folder, or several files.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <folder> -o dist/
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html README.md 01-intro.md 02-guide.md -o dist/

# An HTML fragment (no <html>) -> a full page: frag.html -> frag.page.html
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <frag.html>

# .md -> readability score 0-100 and findings; .html -> the page check (exit 1 on problems)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" check <doc.md>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" check <page.html>

# PDF through a local Chrome / Edge / Brave / Chromium (or DOCKIT_BROWSER)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" pdf <doc.md|page.html> -o <out.pdf>

# Confluence: .md -> Storage Format XML; Confluence .html / .htm / .xml -> Markdown
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" confluence <doc.md> -o <out.xml>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" confluence <confluence.html|xml> -o <out.md>

# Starter document (never overwrites; Japanese when the locale is ja)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" new <name.md>

# Servers that run until stopped: start them only when the user asks, and hand over the URL they print.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" studio [file_or_dir]
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" preview <doc.md>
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
- **Images**: `![caption](figures/arch.svg)` is embedded when the file is inside the Markdown file's folder tree and at most 5 MB. An image outside the tree, too large or not an image keeps only its alt text, with a warning; a missing file or a remote image URL fails the page check, because the page loads nothing from the network.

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
- `:::flow [Caption]` with `A -> B -> C` lines (also `-[label]->`, `*Node*` to highlight, `Node (sub)`)
- `:::ba Before | After` with `---` between the sides
- `:::vals [few]`: side-by-side grid; `:::section`: plain grouping
- `:::home ... :::` + `:::view slug ... :::`: single-screen views in one file
- Task lists `- [ ]` / `- [x]` remember their ticks; a list of only tasks gets a progress bar

## Handover

Give the user the clickable `file://` link to the built HTML and a 2–3 line summary.
