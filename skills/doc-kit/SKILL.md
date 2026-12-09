---
name: doc-kit
description: Ultra-fast, zero-dependency Markdown, PDF & Confluence documentation platform for clean, universally readable, low-cognitive-load documents. Compiles Markdown + :::directives into offline HTML, executive PDF, or Atlassian Confluence Storage Format in milliseconds with auto SVG flow diagrams, persistent checklists, zero-LLM readability doctor, auto-ballooned jargon glossary + drawer, furigana ruby, reader scaling & dark/light WCAG AA (>= 4.5:1) audit.
---

# doc-kit

Write clean Markdown for any reader (regardless of expertise or age). Build a single, ultra-fast, low-cognitive-load HTML page in milliseconds.

## Core Rules

1. **Markdown first — zero hand-written HTML/CSS.**
   Write plain Markdown + lightweight `:::directives` below, then run `dockit build`.
2. **Never rely on the reader's memory.**
   Define domain jargon once in a `:::glossary` block — `dockit` automatically attaches accessible `?` speech-balloon buttons to the first occurrence of every term in each section (works on hover, keyboard `Tab`, and mobile tap). Use `{漢字|ふりがな}` for difficult kanji.
3. **Conclusion first, clear emphasis.**
   Open with frontmatter `lead` + a 3-bullet `:::tldr`, highlight key takeaways sparingly with `==highlight==` and `**bold**`, and use `:::steps` / `:::cards` / `:::ba` instead of walls of text.
4. **Neutral dark gray + action-only accent (WCAG AA verified).**
   Never add purple themes, inline `style=`, or external URLs. Both the dark gray and the low-glare light theme (used when the OS prefers light, until the reader picks one) are mathematically verified for WCAG AA (≥ 4.5:1) on every build.

## Commands

Run via `${CLAUDE_SKILL_DIR}/scripts/dockit` from any working directory (or simply `dockit` if the CLI is installed on `PATH`):

```sh
# Open a folder or file in the local Studio editor
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" studio [file_or_dir]

# Build a single Markdown file (dark+light WCAG AA + integrity checks; ~5 ms of work, ~50 ms with Python start-up);
# built into another directory, links to sibling .md files point at their .html pages
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" build <doc.md> -o <out.html>

# Build a multi-chapter book (auto prev/next/TOC + .md -> .html links)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" build README.md 01-intro.md 02-guide.md -o dist/

# Live preview while editing (< 10ms rebuild on save)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" dev <doc.md>

# Zero-LLM cognitive-load readability diagnosis
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" doctor <doc.md>

# Export executive-ready PDF (uses local Chromium/Chrome, zero PDF libraries)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" pdf <doc.md> -o <out.pdf>

# Bidirectional Atlassian Confluence conversion
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" export <doc.md> --to confluence -o <out.xml>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" import <confluence.html|xml> [-o <out.md>] [-f]

# Standalone check / benchmark
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" check <page.html>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" bench <doc.md>
```

## Authoring Syntax

### Frontmatter (optional)
```yaml
---
badge: Guide
lead: One-sentence executive summary displayed right under H1.
toc: auto      # auto (>= 2 H2s) | true | false
depth: full    # full (default) | simple (collapses :::deep blocks by default)
---
```

### Inline Universal-Readability Extensions
- **Furigana / Ruby**: `{錯視|さくし}` → `<ruby>錯視<rt>さくし</rt></ruby>`
- **One-off jargon balloon (`?` icon)**: `[term]{tip="Plain-language explanation"}`
- **Highlight (high-contrast soft mark)**: `==Key takeaway==`
- **Bold / Emphasis**: `**bold**` (elevated bright ink) / `*emphasis*` (italic in EN, upright dashed underline in JP — no jagged oblique kanji)
- **Smart dashes**: ` --- ` → optically spaced em-dash `—`, `4--8px` → en-dash `–`
- **Keyboard key**: `[[⌘]]` `[[K]]`
- **Action button / Static badge**: `[Start](#start){.btn-primary}`, `[Docs](#docs){.btn}`, `[beta]{.badge}`
- **Local images & `.svg`**: `![caption](figures/arch.svg)` automatically inlined for offline single-file HTML (only images inside the Markdown file's folder tree, up to 5 MB; anything else keeps its alt text and prints a warning).

### Block Directives (`:::name ... :::`)
- **3-Point Summary**: `:::tldr Title` (bulleted key takeaways at top)
- **Everyday Analogy**: `:::analogy Title` (grounds abstract concepts in an everyday physical metaphor)
- **Progressive Technical Detail**: `:::deep Title` (auto-enables the `Simple | Full` depth toggle + live reading-time recalculation; collapses to a 1-line peek bar in Simple mode)
- **Auto-Balloon Glossary**: `:::glossary` with `- Term | Alias: Plain explanation` (renders definition list, auto-attaches `?` floating balloons with glossary jump links, and indexes into `/` search)
- **Visual Timeline Steps**: `:::steps` with numbered items `1. **Step** --- detail`
- **Callouts**: `:::info Title`, `:::warn Title`, `:::danger Title`, `:::ok Title`
- **Collapsible**: `:::details Summary label`
- **Interactive Picker**: `:::picker Title` with `### Option` headings (instant clickable Q&A selector)
- **Filterable Card Grid**: `:::cards [2] [filter]` (`### 1. Step`, `### [Title](#id) [Tag]` auto-generates category filter chips)
- **Auto SVG Flow Diagram**: `:::flow [Caption]` with `A -> B -> C` lines (theme-reactive SVG, zero Mermaid JS)
- **Interactive Persistent Checklist**: Standard GFM `- [ ] Task` / `- [x] Done` top-level task lists persist state in `localStorage` (with a progress bar for pure unordered checklists; mixed and ordered top-level tasks also persist, while nested task items are interactive without persistence)
- **Before → After**: `:::ba Before | After` with `---` separating left and right
- **Single-screen views**: `:::home ... :::` + `:::view slug ... :::`

## Handover

Give the user the clickable `file://` link to the built HTML and a 2–3 line summary.
