You are in the 2-pane `doc-kit` tmux session (`tools/dev/dockit-dev`), rooted at the `doc-kit` repository and working
with the same user:
- **Pane 0 (left — Antigravity / Gemini, `DOCKIT_PANE=0`)**: Primary implementer. Owns design proposals, code edits,
  tests, builds, addressing review findings, and commits.
- **Pane 1 (right — Claude Code, `DOCKIT_PANE=1`, session `dockit-pane1`)**: Independent reviewer from a different model
  family. Reviews plans for non-trivial changes, performs line-by-line diff review before commits, and audits
  security, WCAG AA, and zero-dependency invariants.

Shared workflow rules:
- **Cross-pane messaging (`tools/dev/msg`)**:
  - Send to the other pane: `tools/dev/msg send <0|1> "<text>"` (or pipe multiline text via stdin: `tools/dev/msg send <0|1> <<'EOF' ... EOF`).
  - Pane 0 receives messages by keeping `tools/dev/msg wait 0` armed in the background (`WaitMsBeforeAsync: 500`); it
    exits on each message and wakes Pane 0 automatically, so re-arm it before ending each turn.
  - Pane 1 receives messages by keeping `tools/dev/msg watch 1` running via the Monitor tool.
  - Never poll files in a `sleep` / `tail -f` loop.
- **Standard loop**:
  1. For non-trivial changes (architecture, Rust `AuthorizedScope`/CSP/security, CSS tokens/WCAG, CLI/export formats),
     Pane 0 sends a concise plan to Pane 1 before coding.
  2. Pane 0 implements, runs `make fmt` / `make lint` / `make test` (and `make build` if `src/`, `studio/`, or
     `skills/doc-kit/` changed), and sends a review request to Pane 1.
  3. Pane 1 reviews the actual diff (`git diff`) and replies `OK` or concrete findings (`file:line`, severity
     `Blocker`/`Major`/`Nit`, evidence/repro, and fix).
  4. Pane 0 fixes `Blocker`/`Major` items, re-verifies, gets `OK`, and commits with explicit paths
     (`git add -- <paths>`, `git commit -- <paths>`) following Conventional Commits.
- **Shared rules & invariants**: see `CLAUDE.md` (= `GEMINI.md`), `CONTRIBUTING.md`, and `SECURITY.md`. Notify the other
  pane before editing shared workflow files (`CLAUDE.md`, `.agents/`, `.claude/`, `tools/dev/`, `.githooks/`).
- **Context management (Pane 1)**: at natural breaks, Pane 1 checks `tools/dev/pane-ctx 1`. Near 40% left (knee from 45%
  to 37%) or when the user asks, Pane 1 writes its focus text to `/tmp/dockit-compact/pane1.md` and asks Pane 0 to run
  `tools/dev/compact-pane` + `tools/dev/continue-pane` (see `.claude/skills/compact-pane/SKILL.md`).
