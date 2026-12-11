---
badge: Writing Guide
lead: Write plain Markdown with lightweight directives to build standalone HTML pages that anyone can read, on any device.
toc: true
---

# doc-kit Writing & UI Syntax Guide

English | [日本語](syntax.md)

:::tldr Key takeaways
- **Plain Markdown works out of the box** --- headings, lists, tables, and code blocks automatically get a sticky TOC, proportional table columns, reading-time estimates, text scaling, and Web Speech read-aloud.
- **Zero hand-written HTML/CSS** --- add `:::tldr`, `:::analogy`, `:::cards`, `:::deep`, or `:::glossary` directly inside Markdown.
- **One command, ~5 ms of work** (~50 ms with Python start-up) --- `dockit guide.md` writes a single offline HTML file next to it with built-in dark + light WCAG AA (≥ 4.5:1) verification (the desktop **doc-kit Studio** also offers real-time preview editing).
:::

## 1. Frontmatter & 3-Point Summary (`:::tldr`)

Start your file with an optional `---` frontmatter block for the eyebrow `badge` and executive `lead`. The top reader bar (`A / A+ / A++`, `Listen`, `Light / Dark`, and `Simple | Full` when the page has `:::deep` or `:::simple`) is generated automatically.

```markdown
---
badge: doc-kit
lead: State the main takeaway in one or two crisp sentences right under the title.
toc: auto       # auto (default: shown with >= 2 H2s) | true (always) | false (no table of contents)
depth: full     # full (default) | simple (start with :::deep blocks folded)
title: Tab title # default: the first # heading (browser tab and multi-page index)
---

# Your First Document

:::tldr Key takeaways
- **Lead with the answer** --- help readers grasp the whole picture in seconds.
- **Accessible reader controls** --- text scaling, read-aloud, and theme toggle built in.
:::
```

![Header, reader controls, and TL;DR summary card](images/01-header-tldr.png)

## 2. Inline Emphasis, Ruby & `?` Speech Balloons

Designed so readers never stall on jargon, dense terminology, or visual glare.

| Purpose | Syntax | Rendered UI |
|---|---|---|
| Key phrase (Bold) | `**important**` | Elevated high-contrast bright ink |
| Subtle emphasis | `*nuance*` | True italic in English; non-oblique dashed underline in Japanese |
| Soft highlight | `==key takeaway==` | Warm low-glare `<mark>` (AAA contrast) |
| Smart dashes | `aside --- detail` / `4--8px` | Optically spaced em-dash (`—`) / en-dash (`–`) |
| Furigana / Ruby | `{錯視\|さくし}` | Native `<ruby>` phonetic guide above difficult kanji |
| Keyboard key | `[[⌘]] [[K]]` | Tactile keycap (`<kbd>`) |
| One-off `?` balloon | `[term]{tip="Plain explanation"}` | Circular `?` button + speech balloon (hover, Tab & tap) |
| Action button | `[Get Started](#start){.btn-primary}` | Accent CTA button (secondary: `{.btn}`) |
| Static badge | `[beta]{.badge}` | Neutral metadata pill (never accent colored) |

```markdown
Jargon like [Optical Alignment]{tip="Adjusting position for how the human eye perceives balance, not raw pixel math."} gets an accessible `?` speech balloon.

Use **bold** for key phrases, *emphasis* for nuance, ==highlights== for conclusions, furigana like {錯視|さくし} for hard-to-read kanji, and [[⌘]] [[K]] for shortcuts.
```

![Inline typography and open speech-balloon UI](images/02-balloon-text.png)

### Auto-Balloon Glossary (`:::glossary`)

Define domain terms once in a `:::glossary` block — `dockit` renders the definition list **and automatically attaches `?` speech balloons to the first occurrence of every term in each section** (so jumping straight to Section 4 still explains forgotten terms without cluttering repeated prose).

```markdown
:::glossary
- WCAG AA: International accessibility standard requiring at least 4.5:1 contrast for body text.
- Optical Alignment | Visual Alignment: Adjusting alignment to match human visual perception rather than raw pixel math (use `|` for aliases).
:::
```

Clicking **See in glossary →** inside any balloon or the top-right **`Terms N` button ([[g]] key)** opens a slide-over Glossary Drawer without losing your scroll position — solving both pre-reading prep and mid-reading lookup. Instant in-page search ([[/]] key) is also embedded automatically in the TOC rail.

## 3. Analogies & Callouts (`:::analogy`, `:::info`, `:::warn`, `:::danger`, `:::ok`)

Pair abstract concepts with everyday physical metaphors using `:::analogy`, and highlight notes or warnings with clean left-accented callouts.

```markdown
:::analogy Think of it like sticky notes inside a book
Instead of flipping to the back for a dictionary, the definition sits quietly right beside the word.
:::

:::info Note
Helpful context or background tips.
:::

:::warn Warning
Common pitfalls or irreversible actions.
:::

:::ok Good to know
Recommended practices and shortcuts.
:::
```

![Analogy block and semantic callouts](images/03-analogy-callouts.png)

## 4. Cards & Before → After (`:::cards`, `:::ba`)

Use `:::cards` (auto-fit) or `:::cards 2` (2-column grid) for visual navigation or steps, and `:::ba Left | Right` with `---` in the middle for side-by-side comparisons.

```markdown
:::cards 2
### [Quick Start](#quick-start)

Clickable cards highlight in the accent color on hover/focus and nudge the arrow 3px forward.

### [Glossary](#glossary)

Use `### 1. Step` for numbered step cards or `### [Title](#anchor)` for interactive links.
:::

:::ba Before | After
Walls of dense prose with no clear eye-flow.

---

Clear hierarchy, generous rhythm, and scannable comparisons.
:::

## Quick Start

A linked card opens a heading on the same page: `## Quick Start` gets the anchor `#quick-start`.

## Glossary

Point each card at a heading the page has, or `dockit check` reports a broken link.
```

![Two-column interactive cards and Before -> After comparison](images/04-cards-ba.png)

## 5. Timeline Steps & Progressive Depth (`:::steps`, `:::simple`, `:::deep`)

Use `:::steps` for numbered visual sequences. Wrapping specs or advanced internals in `:::deep` automatically enables the top-right **`Simple | Full`** toggle and dynamically recalculates reading time. Content in `:::simple` is shown only in Simple mode.

```markdown
:::steps
1. **Write Markdown** --- mix plain prose with `:::directives`.
2. **Build in ~5 ms** --- run `dockit html` (~50 ms for the whole command, Python start-up included).
3. **Share anywhere** --- single offline HTML file, mobile & print ready.
:::

:::simple Simple view: technical internals folded away
Show a plain-language summary right here for beginners or readers in a hurry.
:::

:::deep Technical internals (click Show to peek)
Detailed specs, tables, or code live here without overwhelming first-time readers.
:::
```

![Numbered timeline steps and Simple/Full progressive disclosure](images/05-steps-deep.png)

## 6. Disclosures, Assets & Multi-Chapter Books

### Collapsible disclosure (`:::details`)
Wrap information only some readers want to open --- extra notes, answers to exercises --- in `:::details`.

```markdown
:::details Click to reveal the answer
Write the folded content here. Lists and code blocks work too.
:::
```

### Automatic image & SVG embedding
Write plain Markdown such as `![caption](images/chart.png)` or `![diagram](figures/arch.svg)`. At build time PNG/JPEG/WebP files become `data:` URIs and SVG files become inline SVG, so the result is **a single HTML file with no external files**. Only image files (PNG, JPEG, GIF, WebP, AVIF or SVG, checked by their content too) of up to 5 MB inside the Markdown file's own folder tree are read: an absolute path, a `..` that leaves the folder, a symlink pointing outside it or a file that is not an image is never read; its alt text stays and a warning is printed with the file and line (`dockit: warning: guide.md:12: …`). Studio underlines that line in the editor; hover it to read the warning.

### Multi-chapter book mode
Pass a folder (its `.md` files, README / index first) or several `.md` files to `dockit html` and the `.md` links between pages are rewritten to `.html`, with "Previous chapter / Contents / Next chapter" navigation added above and below each page.

```sh
dockit html guide-book/ -o dist/
dockit html README.md 01-intro.md 02-guide.md -o dist/
```

### Auto SVG flow diagrams (`:::flow`) & persistent checklists (`- [ ]`)
Write `A -> B -> C` to generate an SVG flow diagram that follows the dark, light and print themes automatically. Each line inside `:::flow` is one row of boxes, and `→` works the same as `->`. Write `-[label]->` to put a label on an arrow, `*Node*` to highlight a box in the accent color, and `Node (sub)` to add a smaller second line under the box name. Top-level `- [ ]` / `- [x]` task items become an interactive checklist saved automatically to `localStorage`, and a list made only of tasks also gets a progress bar (top-level tasks in lists mixed with ordinary items, and in ordered lists, are saved too; nested task items can be checked on screen but are not persisted).

```markdown
:::flow From draft to publication
Write (Markdown) -[dockit check]-> *Fix the findings* -> Export
Export → HTML / PDF / Confluence
:::

- [x] Write the 3-point summary at the top with `:::tldr`
- [ ] Confirm a score of 90 or higher with `dockit check`
```

### Readability coach, PDF, Confluence round-trip & Playground
From the CLI, convert a single Markdown file straight to PDF or Atlassian Confluence, or import it back. The zero-install [Online Playground](https://chaudepark.github.io/doc-kit/playground.html) runs the same conversions entirely in the browser.

```sh
dockit check guide.md                       # cognitive load & readability score
dockit pdf guide.md                         # clean print-ready PDF for handouts (guide.pdf)
dockit confluence guide.md                  # Confluence Storage Format (guide.confluence.xml)
dockit confluence exported-confluence.html  # import Confluence HTML / XML as Markdown (never overwrites)
```

:::deep Switch screens within one file (:::home / :::view)
To flip through one screen at a time, like a manual's quick-reference page, use `:::home` and `:::view slug`. A tab bar is generated in the header automatically, and each screen gets a "← Back" button in its top-left corner (pure CSS routing, no JavaScript).

```markdown
:::home
:::cards 2
### [Change the volume](#volume)

Drag the slider to the right.
:::
:::

:::view volume
## Change the volume

Use the same words for the card heading and the `##` heading of the screen it opens.
:::
```
:::

## 7. Quick Reference

| Syntax | Purpose | Notes |
|---|---|---|
| `:::tldr Title` | 3-point summary card | Place right under the title |
| `:::analogy Title` | Everyday metaphor block | Anchors abstract ideas concretely |
| `:::steps` | Numbered visual timeline | Guides eyes step by step |
| `:::simple Title` | Simple-mode-only copy | Shown when reader picks `Simple` |
| `:::deep Title` | Folded technical detail | Auto-enables `Simple \| Full` toggle |
| `:::glossary` | Glossary + auto `?` balloons | `- Term \| Alias: Definition` format with jump links |
| `:::picker Title` | Interactive decision helper | `### Choice` tabs swap answer panels instantly |
| `### Title [Tag]` in `:::cards` | Filterable card grid | Two or more different `[Tag]`s add filter chips; no argument needed |
| `:::info` / `warn` / `danger` / `ok` | Semantic callouts | High-contrast neutral body + status bar |
| `:::cards` / `:::cards 2` | Responsive card grid | `### [Title](#id)` makes clickable cards |
| `:::ba Left \| Right` | Before → After grid | Split sides with `---` |
| `:::flow Caption` | Auto SVG flow diagram | `A -> B -> C` renders theme-reactive SVG; `-[label]->`, `*Node*`, `Node (sub)` |
| `- [ ]` / `- [x]` | Persistent checklist | Live progress bar + `localStorage` persistence |
| `:::details Summary` | Collapsible `<details>` | Keyboard-accessible disclosure |
| `:::home` / `:::view slug` | Single-screen views in one file | Auto header tab bar + `← Back` on each view (no JS) |
| `{漢字\|ふりがな}` | Ruby / Furigana | Phonetic reading above kanji |
| `[term]{tip="..."}` | Single `?` speech balloon | Unified hover, Tab & tap UI |
| `==mark==` / `[[Key]]` | Highlight / Keycap | Soft AAA highlight & `<kbd>` |
| `:::lead` / `:::how` | Lead paragraph / one-line action | Same look as the frontmatter `lead`; a single how-to line |
| `:::vals` / `:::vals few` | Side-by-side grid | Each block inside (figure, paragraph ...) gets a cell; `few` sizes cells for a handful |
| `:::section` | Plain `<section>` | Groups content without changing its look |

Aliases are read too: `:::note` / `:::tip` (= `info`), `:::warning` (= `warn`), `:::summary` (= `tldr`), `:::abstract` (= `lead`).

### What differs from CommonMark

doc-kit reads a subset of Markdown plus its own syntax. These are the places where it reads text differently from other Markdown tools:

- **Supported:** link titles (`[text](url "title")`), one pair of parentheses inside a URL (`https://en.wikipedia.org/wiki/Foo_(bar)`), `***bold italic***`, and `\|` for a literal pipe inside a table cell.
- **Not supported:** autolinks (`<https://example.com>` and bare URLs stay text), backslash escapes outside tables (the backslash stays and `\*x\*` is still emphasis: put such text in backticks), hard line breaks (use `<br>`), column alignment (`:---:` is accepted and ignored), and padding of table rows that have fewer cells.
- **doc-kit syntax that can catch plain text:** `2 * 3 * 4` becomes emphasis, `a == b or c == d` becomes a highlight, `{a|b}` becomes ruby and `array[[0]]` becomes a key cap. Put such text in backticks.
- **Raw HTML:** a `<div>` block ends at its first closing `</div>` line, so nested raw blocks are not supported. Markup that could run script is shown as text.
- **Page language:** a page counts as Japanese when Japanese characters are more than about a tenth of its prose letters. Code blocks and inline code are not counted. Chinese text also counts as Japanese. `lang:` in the frontmatter overrides it for the `lang` attribute and the reader bar, contents and reading-time labels; callout default titles (Note, Warning) still follow the detection.
