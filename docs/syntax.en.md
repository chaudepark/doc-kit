---
badge: Writing Guide
lead: Write plain Markdown with lightweight directives to build standalone HTML pages that anyone can read, on any device.
toc: true
---

# doc-kit Writing & UI Syntax Guide

English | [日本語](syntax.md)

:::tldr Key takeaways
- **Plain Markdown works out of the box** --- headings, lists, tables, and code blocks automatically get a sticky TOC, proportional table columns, reading-time estimates, text scaling, and Web Speech read-aloud.
- **Directives for the layout** --- add `:::tldr`, `:::analogy`, `:::cards`, `:::deep`, or `:::glossary` directly inside Markdown.
- **One command, ~3 ms of work** (~80 ms with Node.js start-up) --- `dockit guide.md` writes a single offline HTML file next to it with built-in dark + light WCAG AA (≥ 4.5:1) verification (the desktop **doc-kit Studio** also offers real-time preview editing).
:::

## 1. Frontmatter & 3-Point Summary (`:::tldr`)

Start your file with an optional `---` frontmatter block for the eyebrow `badge` and executive `lead`. The top reader bar (`A / A+ / A++ / A+++`, `Listen`, `Light / Dark`, and `Simple | Full` when the page has `:::deep` or `:::simple`) is generated automatically.

```markdown
---
badge: doc-kit
lead: State the main takeaway in one or two crisp sentences right under the title.
toc: auto       # auto (default: shown with >= 2 H2s) | true (always) | false (off)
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

Inline syntax for key phrases, hard terms and shortcuts.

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
| Static badge | `[beta]{.badge}` | Neutral metadata pill |

```markdown
Jargon like [Optical Alignment]{tip="Adjusting position to how the human eye perceives balance."} gets an accessible `?` speech balloon.

Use **bold** for key phrases, *emphasis* for nuance, ==highlights== for conclusions, furigana like {錯視|さくし} for hard-to-read kanji, and [[⌘]] [[K]] for shortcuts.
```

![Inline typography and open speech-balloon UI](images/02-balloon-text.png)

### Auto-Balloon Glossary (`:::glossary`)

Define domain terms once in a `:::glossary` block — `dockit` renders the definition list **and automatically attaches `?` speech balloons to the first occurrence of every term in each section**, so a reader who jumps straight to Section 4 still gets the explanation.

```markdown
:::glossary
- WCAG AA: International accessibility standard requiring at least 4.5:1 contrast for body text.
- Optical Alignment | Visual Alignment: Adjusting alignment to match human visual perception (use `|` for aliases).
:::
```

Clicking **See in glossary →** inside any balloon or the top-right **`Terms N` button ([[g]] key)** opens a slide-over Glossary Drawer and keeps your scroll position. Instant in-page search ([[/]] key) is also embedded automatically in the TOC rail.

## 3. Analogies & Callouts (`:::analogy`, `:::info`, `:::warn`, `:::danger`, `:::ok`)

Pair abstract concepts with everyday physical metaphors using `:::analogy`, and highlight notes or warnings with clean left-accented callouts.

```markdown
:::analogy Think of it like sticky notes inside a book
The definition sits right beside the word.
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

Use `:::cards` (auto-fit) or `:::cards 2` (2-column grid) for visual navigation or steps, and `:::ba Left | Right` with `---` in the middle for side-by-side comparisons. A link cannot hold another link, so a `### [Title](#anchor)` card whose text has a link of its own stays a plain card, with its title as the link.

```markdown
:::cards 2
### [Quick Start](#quick-start)

Clickable cards highlight in the accent color on hover/focus and nudge the arrow 3px forward.

### [Glossary](#glossary)

Use `### 1. Step` for numbered step cards or `### [Title](#anchor)` for interactive links.
:::

:::ba Before | After
Walls of dense prose.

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
2. **Build in ~3 ms** --- run `dockit html` (~80 ms for the whole command, Node.js start-up included).
3. **Share anywhere** --- single offline HTML file, mobile & print ready.
:::

:::simple Simple view: technical internals folded away
Show a plain-language summary right here for beginners or readers in a hurry.
:::

:::deep Technical internals (click Show to peek)
Detailed specs, tables, or code live here, folded for first-time readers.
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
Write plain Markdown such as `![caption](images/chart.png)` or `![diagram](figures/arch.svg)`. At build time raster images become `data:` URIs and SVG files become inline SVG, so the result is **one self-contained HTML file**.

`dockit html` embeds an image file when:

- it is PNG, JPEG, GIF, WebP, AVIF or SVG (checked by its content too), up to 5 MB;
- its relative path leads down from the Markdown file's folder and stays inside it.

Any other image file keeps its alt text, with a warning that names the file and line (`dockit: warning: guide.md:12: …`); Studio underlines that line. A missing file or a remote URL fails the page check.

### Multi-chapter book mode
Pass a folder (its `.md` files, README / index first) or several `.md` files to `dockit html` and the `.md` links between pages are rewritten to `.html`, with "Previous chapter / Contents / Next chapter" navigation added above and below each page.

```sh
dockit html guide-book/ -o dist/
dockit html README.md 01-intro.md 02-guide.md -o dist/
```

### Auto SVG flow diagrams (`:::flow`) & persistent checklists (`- [ ]`)
Write `A -> B -> C` to generate an SVG flow diagram that follows the dark, light and print themes. Each line inside `:::flow` is one row of boxes, and `→` works the same as `->`. Boxes with the same name are one node, and the arrows of every line meet there. Write `-[label]->` to label an arrow, `*Node*` to highlight a box in the accent color, and `Node (sub)` to add a smaller second line under the box name.

Top-level `- [ ]` / `- [x]` task items become a checklist saved to `localStorage`, in mixed and ordered lists too, and a list made only of tasks gets a progress bar. A nested task item keeps its tick for the current visit.

```markdown
:::flow From draft to publication
Write (Markdown) -[dockit check]-> *Fix the findings* -> Export
Studio → Export → HTML / PDF
:::

- [x] Write the 3-point summary at the top with `:::tldr`
- [ ] Run `dockit check` until it exits 0
```

### Readability coach, PDF & Playground
From the CLI, convert a single Markdown file straight to PDF. The [Online Playground](https://doc-kit.app/playground.html) runs the same conversions in the browser.

```sh
dockit check guide.md                       # readability findings by line (exit 1 while any remain)
dockit pdf guide.md                         # clean print-ready PDF for handouts (guide.pdf)
```

:::deep Switch screens within one file (:::home / :::view)
To flip through one screen at a time, like a manual's quick-reference page, use `:::home` and `:::view slug`. A tab bar is generated in the header automatically, and each screen gets a "← Back" button in its top-left corner (routed by the CSS `:target` selector). A view named after an id the page uses itself (`home`, `all`, or one of the reader's `dk-` ids) gets `-2`, as a heading does.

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
| `### Title [Tag]` in `:::cards` | Filterable card grid | Two or more different `[Tag]`s add filter chips |
| `:::info` / `warn` / `danger` / `ok` | Semantic callouts | High-contrast neutral body + status bar |
| `:::cards` / `:::cards 2` | Responsive card grid | `### [Title](#id)` makes clickable cards |
| `:::ba Left \| Right` | Before → After grid | Split sides with `---` |
| `:::flow Caption` | Auto SVG flow diagram | `A -> B -> C` renders theme-reactive SVG; `-[label]->`, `*Node*`, `Node (sub)` |
| `- [ ]` / `- [x]` | Persistent checklist | Live progress bar + `localStorage` persistence |
| `:::details Summary` | Collapsible `<details>` | Keyboard-accessible disclosure |
| `:::home` / `:::view slug` | Single-screen views in one file | Auto header tab bar + `← Back` on each view (CSS `:target`) |
| `{漢字\|ふりがな}` | Ruby / Furigana | Phonetic reading above kanji |
| `[term]{tip="..."}` | Single `?` speech balloon | Unified hover, Tab & tap UI |
| `==mark==` / `[[Key]]` | Highlight / Keycap | Soft AAA highlight & `<kbd>` |
| `:::lead` / `:::how` | Lead paragraph / one-line action | Same look as the frontmatter `lead`; a single how-to line |
| `:::vals` / `:::vals few` | Side-by-side grid | Each block inside (figure, paragraph ...) gets a cell; `few` sizes cells for a handful |
| `:::section` | Plain `<section>` | Groups content and keeps its look |

Aliases are read too: `:::note` / `:::tip` (= `info`), `:::warning` (= `warn`), `:::summary` (= `tldr`), `:::abstract` (= `lead`).

### How a heading becomes its anchor

Every heading below the title gets an `id`, and `[text](#id)` links to it. The id is made from the heading's text, without its markup:

1. Letters become lower case.
2. Each run of other characters (spaces, punctuation, symbols, full-width `：` and `（）` too) becomes one `-`. Letters of any script, digits, `_` and `-` stay, and so do Japanese kana (`ー` and `・` included) and kanji.
3. A `-` at the start or the end is dropped. A `-` typed in the heading stays, so `A - B` gives `a---b`.
4. A heading with nothing left gets `section`.
5. A repeated heading gets `-2`, then `-3`. So does a heading that would take an id the page uses itself: `home`, `all`, `dk-search` and the reader's other `dk-` ids.

| Heading | Anchor |
|---|---|
| `## Date (2026-12-11) heading` | `#date-2026-12-11-heading` |
| `## 会議メモ：第2回` | `#会議メモ-第2回` |
| `## Step 1 - Install` | `#step-1---install` |

A link to an id the page lacks fails `dockit html` and `dockit check page.html`, and the finding names the closest id the page has (for `#date-2026-12-11`, `#date-2026-12-11-heading`).

### What differs from CommonMark

doc-kit reads a subset of Markdown plus its own syntax. These are the places where it reads text differently from other Markdown tools:

- **Supported:** link titles (`[text](url "title")`), one pair of parentheses inside a URL (`https://en.wikipedia.org/wiki/Foo_(bar)`), `***bold italic***`, and `\|` for a literal pipe inside a table cell.
- **Read differently:** `<https://example.com>` and bare URLs stay text; outside tables a backslash stays as typed and `\*x\*` is still emphasis (put such text in backticks); a line break needs `<br>`; `:---:` reads as `---`, so columns keep the default alignment; a short table row gets only the cells it lists.
- **doc-kit syntax that can catch plain text:** `2 * 3 * 4` becomes emphasis, `a == b or c == d` becomes a highlight, `{a|b}` becomes ruby and `array[[0]]` becomes a key cap. Put such text in backticks.
- **Raw HTML:** a `<div>` block ends at its first closing `</div>` line, so write raw blocks one level deep. Markup that could run script is shown as text.
- **Page language:** a page counts as Japanese when Japanese characters are more than about a tenth of the letters in its prose, the text outside code blocks and inline code. Chinese text also counts as Japanese. `lang:` in the frontmatter overrides it for the `lang` attribute and the reader bar, contents and reading-time labels; callout default titles (Note, Warning) still follow the detection.
