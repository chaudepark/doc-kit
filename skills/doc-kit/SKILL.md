---
name: doc-kit
description: Ultra-fast, zero-dependency Markdown, PDF & Confluence documentation platform for clean, universally readable, low-cognitive-load documents. Compiles Markdown + :::directives into offline HTML, executive PDF, or Atlassian Confluence Storage Format in milliseconds with auto SVG flow diagrams, persistent checklists, zero-LLM readability check, auto-ballooned jargon glossary + drawer, furigana ruby, reader scaling & dark/light WCAG AA (>= 4.5:1) audit.
---

# doc-kit

Write clean Markdown for any reader (regardless of expertise or age). Build a single, ultra-fast, low-cognitive-load HTML page in milliseconds.

## Core Rules

1. **Markdown first — zero hand-written HTML/CSS.**
   Write plain Markdown + lightweight `:::directives` below, then run `dockit html`.
2. **Never rely on the reader's memory.**
   Define domain jargon once in a `:::glossary` block — `dockit` automatically attaches accessible `?` speech-balloon buttons to the first occurrence of every term in each section (works on hover, keyboard `Tab`, and mobile tap). Use `{漢字|ふりがな}` for difficult kanji.
3. **Conclusion first, clear emphasis.**
   Open with frontmatter `lead` + a 3-bullet `:::tldr`, highlight key takeaways sparingly with `==highlight==` and `**bold**`, and use `:::steps` / `:::cards` / `:::ba` instead of walls of text.
4. **Neutral dark gray + action-only accent (WCAG AA verified).**
   Never add purple themes, inline `style=`, or external URLs. Both the dark gray and the low-glare light theme (used when the OS prefers light, until the reader picks one) are mathematically verified for WCAG AA (≥ 4.5:1) on every build.

## Commands

Run `python3 "${CLAUDE_SKILL_DIR}/scripts/dockit"` (or `dockit`): `dockit html`, `dockit check`, `dockit pdf`, `dockit confluence`, `dockit new`, `dockit studio`, `dockit preview`.

- **It never prompts** here and opens no browser: always pass the file.
- **Exit codes**: `0` ok, `1` page check failed (see stderr), `2` usage error, `130` interrupted.
- **`-o/--out` is the only option**; default output is next to the input, and each path is printed.

```sh
# Markdown -> one self-contained HTML page (dark+light WCAG AA, self-contained and anchor checks always run;
# ~5 ms of work, ~50 ms with Python start-up).
# guide.md -> guide.html next to it (README.md -> index.html); `dockit <doc.md>` alone does the same.
# The page is written even when the check fails (exit 1). The TOC is set only by frontmatter `toc:`.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <doc.md> -o <out.html>

# A multi-chapter book (prev/next/contents navigation, .md links -> .html): pass a folder
# (all its .md files, README/index first) or several files; files from different folders need -o DIR.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <folder> -o dist/
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html README.md 01-intro.md 02-guide.md -o dist/

# Wrap an HTML fragment (a .html file without <html>) into a full page: frag.html -> frag.page.html
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" html <frag.html>

# Check: .md -> readability score 0-100 + findings (zero LLM, always exit 0);
#        .html -> WCAG AA + self-contained page check (exit 1 on problems)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" check <doc.md>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" check <page.html>

# PDF through a local Chrome / Edge / Brave / Chromium (or the DOCKIT_BROWSER env var); no PDF libraries
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" pdf <doc.md|page.html> -o <out.pdf>

# Confluence, direction chosen by the input:
#   .md -> Confluence Storage Format XML (default guide.confluence.xml)
#   Confluence .html / .htm / .xml -> Markdown (never overwrites: guide-2.md; the path is printed)
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" confluence <doc.md> -o <out.xml>
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" confluence <confluence.html|xml> -o <out.md>

# Starter document (never overwrites: doc.md, then doc-2.md ...; the path is printed).
# Japanese template when the locale starts with ja (e.g. LANG=ja_JP.UTF-8), else English.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" new <name.md>

# Long-running local servers (only when the user asks): they print a URL to hand over and
# keep running until stopped.
# Studio uses port 4174, preview 4173, or the next free port.
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" studio [file_or_dir]
python3 "${CLAUDE_SKILL_DIR}/scripts/dockit" preview <doc.md>
```

## Authoring Syntax

### Frontmatter (optional)
```yaml
---
badge: Guide
lead: One-sentence executive summary displayed right under H1.
toc: auto      # auto (shown with >= 2 H2s) | true | false (no table of contents)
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
