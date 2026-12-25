# Dependency Analysis, Batch Creation, and Epic Shape

Read this file before creating an Epic or a batch of child issues. `templates/epic.md` is the single source of truth for the Epic body's headings; this reference defines the creation order, dependency analysis, and a concrete doc-kit example.

## 1. Dependency Analysis (before creating the Epic)

1. **Separate hard dependencies from soft overlap** across every child task:
   - **Hard dependency (must be serial)**:
     - Output / logical dependency: child B builds on a DOM contract, schema, API, or behavior introduced by child A.
     - Direct source overlap: both children edit the same logic/sections of the same source file (e.g. two features rewriting `packages/cli/src/speech.ts` or `packages/cli/studio/js/compiler-chrome.ts`).
   - **Soft overlap (safe to run in parallel)**:
     - Disjoint key namespaces in `packages/cli/i18n/*.json` (e.g. `page.*` on the Reader track vs `studio.*`/`desktop.*` on the Studio track).
     - Regenerated build/golden artifacts (`packages/cli/assets/`, `packages/cli/studio/scripts.min.json`, `apps/desktop/dist/index.html`, `tests/fixtures/golden/`): do **not** serialize independent tracks solely because both run `make build`; state in `Decisions already settled` that the later PR rebases and re-runs `make build` (and `make update-snapshots` if expected).
   - **Independent (parallel)**: disjoint `Paths:` and no logical dependency.
2. **Never over-serialize**:
   - Explicitly identify independent tracks (e.g. Track A: Reader vs Track B: Studio vs Track C: CLI/Desktop) so implementers can work in parallel or pick whichever track fits best.
   - Always fill `parallel with` in the `Dependencies` table (never leave everything `—` when independent tracks exist).
3. **Group into Phases**:
   - **Phase 1**: Every independent track's first child, ready to run in parallel.
   - **Phase 2+**: Children unlocked once specific earlier children land; state a **one-line reason** for every serial wait or solo run (e.g. "depends on #201: shares `compiler-chrome.ts` and `kit.css`").
4. **Keep research separate from implementation**:
   - Normal implementation children carry a clear **Goal**, `Paths:`, `Done when:`, and `Proof:` in their body so a fresh worker acts from the body alone without writing investigation or planning essays in comments.
   - If an audit or design study is needed first, file it as its own `research` child; distill only the 3–5 line conclusion into the Epic's `Decisions already settled` and close it.

## 2. Creation Order (Children First)

1. Create every child issue sequentially (one `gh issue create` at a time to avoid label races).
2. Create the Epic **last** from `templates/epic.md`, filling in the child numbers (`- [ ] #<N>`), the Phase order, and the Dependency table.
3. Link each child as a sub-issue (Step 4 of `SKILL.md`). Children carry no parent backlink; the Epic's child list is the single link.
4. Keep the Epic body concise (~100 lines max).

## 3. Example Epic Shape

```markdown
## Goal

Make doc-kit equally usable for everyone — on paper or screen, at any age, without computer jargon or knowing the word "HTML" — while keeping 100% offline single-file output and WCAG AA verification intact.

## Decisions already settled

- Keep CLI subcommands (`dockit html`, `dockit pdf`, `dockit check`) and AI skill compatibility unchanged; plain-language copy targets reader/Studio UI first.
- Every UI change updates both `packages/cli/i18n/ja.json` and `packages/cli/i18n/en.json` together.
- Every phase lands with `make build`, `make lint`, `make test`, `make check-drift`, and `make site` green.

## Children

- [ ] #201 print: add Print button, auto-expand glossary on paper, respect simple/full depth, and harden B&W print styles
- [ ] #202 reader: add speech rate control, larger text scales up to 150%, and high-contrast / forced-colors support
- [ ] #203 studio: replace HTML/Markdown/Doctor jargon with plain-language labels and readable toolbar buttons
- [ ] #204 studio: add everyday templates (Notice / Event Guide and Plain How-To) in Japanese and English

## Phases

Phase 1 (parallel — 2 independent tracks)
├── #201 [Track A: Reader] Print button, print glossary, depth-aware & B&W print
└── #203 [Track B: Studio] Plain-language Studio UI & toolbar labels
    └── Reason: disjoint areas (`page.*` vs `studio.*`/`desktop.*`); no logical dependency

Phase 2 (parallel — up to 2 workers once Phase 1 lands)
├── #202 [Track A: Reader] Speech rate, 150% text scale, high-contrast / forced-colors (depends on #201)
│   └── Reason: shares `compiler-chrome.ts`, `kit.css`, and `packages/cli/src/` with #201
└── #204 [Track B: Studio] Everyday templates — Notice & How-To (depends on #203)
    └── Reason: builds on settled Studio menu labels and `index.html` structure from #203

## Dependencies

| issue | depends on | parallel with | files touched | proof where | who |
| --- | --- | --- | --- | --- | --- |
| #201 | none | #203 | `packages/cli/src/kit.css`, `packages/cli/studio/js/compiler-chrome.ts`, `packages/cli/studio/js/compiler-shell.ts`, `packages/cli/src/controls.ts`, `packages/cli/i18n/*.json` (`page.*`) | repository + print preview | worker |
| #203 | none | #201 | `packages/cli/i18n/*.json` (`studio.*`, `desktop.*`), `packages/cli/studio/index.html`, `packages/cli/studio/styles/studio.css` | repository + Studio | worker |
| #202 | #201 | #204 | `packages/cli/src/speech.ts`, `packages/cli/src/kit.css`, `packages/cli/studio/js/compiler-chrome.ts`, `packages/cli/i18n/*.json` (`page.*`) | repository + browser | worker |
| #204 | #203 | #202 | `packages/cli/studio/js/presets.ts`, `packages/cli/studio/js/commands.ts`, `packages/cli/studio/index.html`, `packages/cli/i18n/*.json` (`studio.*`) | repository + Studio | worker |

## Done when

- All child issues are closed.
- `make build && make lint && make test && make check-drift && make site` pass on `main`.
- A non-technical user can open Studio, pick an everyday template, edit without knowing HTML/Markdown, and print or save a shareable page with full glossary and accessible controls.
```
