# doc-kit

Ultra-fast (~3ms/page), zero-dependency Markdown, PDF & Confluence documentation platform with a ~1.5 MB native Tauri v2 desktop editor (**doc-kit Studio**).

## Repository Map
| Path | What |
| --- | --- |
| `crates/dockit-core/` | Pure-Rust domain logic (workspace scan, project search, `AuthorizedScope` sandbox) |
| `desktop/src-tauri/` | Thin Tauri v2 OS adapter (native menus, dialogs, `Info.plist`, strict offline CSP) |
| `studio/` | Modular Studio frontend (HTML / CSS / 10 focused JS modules, zero Node.js) |
| `skills/doc-kit/` | Zero-dependency Python 3.9+ CLI compiler (`dockit`) & Claude Code skill |
| `src/` | Core design system CSS (`kit.css`) & canonical sample (`sample.md`) |
| `docs/` & `showcase/` | Bilingual illustrated guides (`syntax.md` / `syntax.en.md`), Playground, showcase demos |
| `tests/` | Python WCAG AA, compiler, security, and multi-format rendering test suites |
| `tools/dev/` | 2-pane tmux workflow (`dockit-dev`, `kill-dockit`, `msg`, pane prompts, context helpers) |

## Invariants & Guardrails
Details live in [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) (single source of truth). Never regress:
1. **Zero bloated dependencies** — Python 3.9+ standard library only for CLI/compiler/dev tooling; pure-Rust Cargo workspace + Tauri v2 for desktop (no `node_modules`, bundler, or Electron).
2. **Strict air-gapped security** — zero outbound network calls or HTTP/telemetry crates, `unsafe_code = "forbid"` in Rust, strict offline WebView CSP in `desktop/src-tauri/tauri.conf.json`, `AuthorizedScope` filesystem enforcement (no dotfiles or out-of-scope paths), zero plaintext document drafts in desktop `localStorage`, and XSS/dangerous URI scheme neutralization (`javascript:`, `vbscript:`, `data:`, `file:`).
3. **WCAG AA (≥ 4.5:1) verified on every build** — neutral dark/light surfaces, action-only accent colors, and `0.25rem` (4px) spacing multiples.

## 2-Pane Development Workflow (`tools/dev/dockit-dev`)
Development runs in a 2-pane tmux session (`doc-kit`) with clear role separation:
- **Pane 0 (left — Antigravity / Gemini, Implementer)**: designs, implements features/fixes, writes tests, runs builds/checks, addresses review findings, and commits after review approval.
- **Pane 1 (right — Claude Code, Reviewer)**: reviews plans for non-trivial changes, performs line-by-line diff review before commits, verifies security/WCAG/zero-dependency invariants, and runs independent verification commands when helpful. Read-only by default.

### Standard Flow
1. **Plan check (non-trivial changes)**: before coding architecture, security (`AuthorizedScope`/CSP), CSS tokens, or CLI/export format changes, Pane 0 sends a concise plan to Pane 1 for critique.
2. **Implement & self-verify**: Pane 0 implements changes and runs the relevant gates (`make fmt`, `make lint`, `make test`, and `make build` when `src/`, `studio/`, or `skills/doc-kit/` change).
3. **Diff review**: Pane 0 sends a review request (`tools/dev/msg send 1 ...`) with intent, changed files, verification output, and focus areas.
4. **Findings or approval**: Pane 1 reviews the actual diff (`git diff` / staged diff) and replies (`tools/dev/msg send 0 ...`) with `OK` or verified findings (`file:line`, severity `Blocker` / `Major` / `Nit`, concrete evidence/repro, and fix).
5. **Fix & commit**: Pane 0 resolves `Blocker`/`Major` findings, re-runs tests, gets `OK`, and commits with explicit paths (`git add -- <paths>`, `git commit -- <paths>`) following Conventional Commits (`.githooks/commit-msg`).

## Working Rules
- **Messaging**: communicate between panes via `tools/dev/msg` (never poll files with `sleep` or `tail -f`). Pane 0 keeps `tools/dev/msg wait 0` armed in the background; Pane 1 monitors `tools/dev/msg watch 1` via the Monitor tool.
- **Git hygiene**: always stage and commit explicit paths (`git add -- <paths>`, `git commit -- <paths>`). Never run `git add -A`, `git add .`, `git stash`, or `git checkout .`.
- **Single writer**: Pane 0 owns edits in the working tree. Pane 1 stays read-only unless explicitly asked; if concurrent edits are ever needed, use an isolated worktree under `~/work/worktrees/doc-kit/`.
- **Shared configuration**: notify the other pane before editing `CLAUDE.md`, `.agents/`, `.claude/`, `tools/dev/`, or `.githooks/`.

## Everyday Commands
```sh
make setup    # Enable local pre-commit and commit-msg hooks
make panes    # Start or attach to the 2-pane tmux workflow (tools/dev/dockit-dev)
tools/dev/kill-dockit  # Stop the 2-pane tmux session and clean up /tmp/dockit-msg
make fmt      # Format Rust (rustfmt) & Python (ruff 0.17.6 format)
make lint     # rustfmt --check, cargo clippy -D warnings, ruff check + format --check, commit-lint
make test     # cargo test -p dockit-core + Python test suites + tools/dev/msg_test.py
make build    # Rebuild minified kit.css and Studio bundle (desktop/dist/index.html)
make site     # Build and verify static Pages site into _site/
make ci       # Run full local CI suite (lint + test + check-drift + site)
make studio   # Build Studio frontend and launch Tauri desktop app in dev mode
make app      # Build and ad-hoc sign local macOS release app bundle
make release V=1.0.0  # Bump manifests + Cargo.lock + CHANGELOG, run make ci, and tag v1.0.0
```
