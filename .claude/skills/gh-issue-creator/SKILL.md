---
name: gh-issue-creator
description: File a GitHub issue in doc-kit from templates/ (bug, feature, research, or epic) directly and report its number. Use when the user asks to issue にする, issue を立てる, 起票, バグを記録, 後で直すので issue に, or when a user-facing barrier, accessibility/print gap, bug, or milestone plan should outlive the conversation. Not for editing, commenting on, or closing existing issues.
---

# Filing an issue

Issues keep work self-contained across sessions and parallel workers so doc-kit moves steadily toward its goal: **documents and tools that leave no one behind — printable, usable at any age, without computer expertise, and without ever needing to know the word "HTML"**, while preserving doc-kit's core guarantees (100% offline, single-file output, automated WCAG AA verification, small footprint, and strict security).

File an issue for real user harm, an accessibility/print/plain-language barrier, a concrete feature toward the goal, or a planned Epic/child slice; leave speculative edge cases with no failure behind them unfiled, and add work that belongs to an in-flight issue to that issue. Issues hold work that ends when landed; lasting design decisions and guides belong in `docs/`. Write so a fresh reader without this conversation can act from the issue body alone (what happened or what changes, `file:line`, `Paths:`, `Done when:`, and `Proof:`).

## Types

Read the template in `templates/` and keep its headings verbatim (replace `<!-- -->` hints; use `None` when empty):

| Type | Template | Labels | When |
| --- | --- | --- | --- |
| bug | `templates/bug.md` | `bug` + area (+ `accessibility` / `security` if applicable) | Incorrect behavior, print/layout breakage, a11y barrier, or check/compiler flaw |
| feature | `templates/feature.md` | `enhancement` + area (+ `accessibility` if applicable) | New capability, UX/plain-language improvement, print/speech/reader enhancement |
| research | `templates/research.md` | `enhancement` + area | Pre-implementation investigation, standard/a11y audit, or architecture study |
| epic | `templates/epic.md` | `enhancement` + area (+ `accessibility` if applicable) | A goal broken into phased child issues (file children first) |

### Labels

Always use existing repository labels where they fit:
- **Type / cross-cutting**: `bug`, `enhancement`, `accessibility`, `documentation`, `security`, `ci`, `release`, `cleanup`, `refactor`, `testing`
- **Area** (create if missing):
  - `reader` (`1D76DB`): Generated page UI, CSS, print, speech, WCAG (`packages/cli/src/`)
  - `studio` (`5319E7`): Browser & desktop Studio UI, editor, presets (`packages/cli/studio/`)
  - `compiler` (`0E8A16`): Markdown compiler, Doctor / `dockit check` (`packages/cli/studio/js/compiler-*.ts`)
  - `cli` (`C5DEF5`): CLI commands, interactive menu, PDF export (`packages/cli/cli/`, `packages/cli/bin/`)
  - `desktop` (`FBCA04`): Tauri desktop app & Rust core (`apps/desktop/`, `crates/dockit-core/`)
  - `i18n` (`BFD4F2`): Japanese/English catalogs & plain-language copy (`packages/cli/i18n/`)
  - `web` (`D4C5F9`): Website & showcase (`apps/web/`)

Add `accessibility` to every issue that removes a barrier for print, age, vision, hearing, motor, or non-technical readers/writers. Use `documentation` instead of `enhancement` for docs-only changes.

## Writing rules

- **English** titles and bodies (Japanese UI copy, syntax examples, and document terms stay as-is). Start titles with the area/part when helpful (e.g. `print: ...`, `reader: ...`, `studio: ...`, `check: ...`); no `bug:` prefix.
- **Self-contained child Goal**: every implementation child issue states a clear **Goal**, `Paths:`, `Done when:`, and `Proof:` in its body so a fresh worker can implement and verify from the body alone without posting investigation or planning essays in comments. Keep research-only tasks in their own `research` child issue.
- **Explicit parallel vs. serial plan in Epics**: distinguish **hard dependencies** (logical contract or direct edits to the same code sections → serial) from **soft overlap** (disjoint key namespaces in `packages/cli/i18n/*.json` such as `page.*` vs `studio.*`, or regenerated build/golden artifacts → parallel with rebase + `make build` at merge). Never collapse independent tracks into a single serial chain.
- **Verified facts only**: cite exact `file:line`, distinguish confirmed runtime/browser/print/CLI observations from code-only readings, and verify paths exist before citing them.
- **Proof commands**: name concrete verification commands (`make build`, `make lint`, `make test`, `make check-drift`, `make site`, WCAG AA audit, print/PDF check, or specific `vitest` test files).
- Put unresolved design choices under `To decide` as crisp questions for the user.

## Steps

1. Pick the type and read its template. For an Epic or a batch of child issues, read `references/batch-and-epic.md` first (dependency analysis, Phase grouping, children-first order, and example Epic shape).
2. Check labels (`gh label list --repo chaudepark/doc-kit --limit 100 --json name -q '.[].name'`); create any missing area label before filing (`gh label create <name> --repo chaudepark/doc-kit --color <hex> --description "<desc>"`).
3. Create issues sequentially (one `gh issue create` at a time to avoid label races) via heredoc:
   ```bash
   gh issue create --repo chaudepark/doc-kit --title "<title>" --label "<label>" --label "<area>" --body "$(cat <<'ISSUE_BODY_EOF'
   <body>
   ISSUE_BODY_EOF
   )"
   ```
4. If linking children to a parent Epic, fetch each child's numeric `.id` (`gh api repos/chaudepark/doc-kit/issues/<number> -q .id`) and link it (`gh api repos/chaudepark/doc-kit/issues/<parent>/sub_issues -X POST -F sub_issue_id="$id"`).
5. Report issue number, title, labels, and URL in one line per issue.

## Limits

- This skill only creates issues (with labels alone; assignees and milestones stay empty). Editing, commenting on, or closing existing issues happens outside this skill.
