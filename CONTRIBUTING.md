# Contributing to doc-kit

Contributions are warmly welcome — whether it is a typography refinement, an accessibility improvement, a directive enhancement, a Rust desktop feature, or a new showcase example.

## Design Guardrails

Before changing `src/kit.css`, `skills/doc-kit/scripts/dockit`, or `desktop/`, keep these principles intact:

1. **Zero bloated dependencies** — Python 3.9+ stdlib for CLI/compiler; pure Rust Tauri v2 for desktop (no `node_modules` or Electron).
2. **WCAG AA (≥ 4.5:1) mathematically verified** — every text/surface token on both dark and light themes must pass `dockit minify`.
3. **Neutral surfaces + action-only accent** — accent colors belong strictly to interactive UI elements.
4. **4px / 8px relative spacing & optical alignment** — keep all spacing tokens as multiples of `0.25rem` (`4px`).

## Developer Setup (Hooks, Linters, Formatters)

Enable the zero-dependency Git hooks (`pre-commit` + Conventional Commits `commit-msg`) once after cloning:

```sh
make setup
```

### Everyday Commands

```sh
make fmt     # Format Rust (rustfmt) & Python (ruff format, if installed)
make lint    # Run rustfmt --check, cargo clippy -D warnings, ruff check, and commit-lint
make build   # Rebuild minified kit.css, sample.html, and Studio / Playground bundles
make test    # Run full unit, WCAG AA, and performance test suite (~2.5s)
make studio  # Build Studio frontend and launch native Tauri v2 desktop app
```

### Commit Message Convention

All commits follow **Conventional Commits** (enforced locally by `.githooks/commit-msg` and in CI):

```text
<type>(<optional-scope>): <subject>
```

Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
Examples: `feat(desktop): add native save dialog`, `fix(css): tighten mobile table wrapping`.

Open a pull request with a brief summary (and a before/after screenshot if you changed visuals).
