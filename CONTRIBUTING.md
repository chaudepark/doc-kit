# Contributing to doc-kit

Contributions are warmly welcome — whether it is a typography refinement, an accessibility improvement, a directive enhancement, a Rust desktop feature, or a new showcase example.

## Design & Security Guardrails

Before changing `src/kit.css`, `skills/doc-kit/scripts/dockit`, `studio/`, `crates/dockit-core/`, or `desktop/`, keep these principles intact:

1. **Zero bloated dependencies** — Python 3.9+ stdlib for CLI/compiler; pure-Rust Cargo workspace + Tauri v2 for desktop (no `node_modules` or Electron).
2. **Strict air-gapped security** — zero outbound network calls, `unsafe_code = "forbid"` in Rust, strict offline CSP in `tauri.conf.json`, `AuthorizedScope` filesystem enforcement, and zero plaintext document drafts in desktop `localStorage` (see [SECURITY.md](SECURITY.md)).
3. **WCAG AA (≥ 4.5:1) mathematically verified** — every text/surface token on both dark and light themes must pass `dockit minify`.
4. **Neutral surfaces + action-only accent** — accent colors belong strictly to interactive UI elements.
5. **4px / 8px relative spacing & optical alignment** — keep all spacing tokens as multiples of `0.25rem` (`4px`).

## Developer Setup (Hooks, Linters, Formatters)

### Prerequisites

- **Python 3.9+** (standard library only for runtime/tests)
- **Rust toolchain** pinned in [`rust-toolchain.toml`](rust-toolchain.toml) — `rustup` automatically installs the pinned version on the first `cargo` run (periodic toolchain bumps are tracked in [#46](https://github.com/chaudepark/doc-kit/issues/46)).
- **[`uv`](https://docs.astral.sh/uv/)** (recommended) or **`ruff==0.17.6`** — `Makefile` runs `uvx ruff@0.17.6` (or a matching `ruff` on `PATH`) for Python linting and format checks. `uvx` fetches Ruff from PyPI on first run; pre-warm it or install `ruff==0.17.6` before working offline.

Enable the zero-dependency Git hooks once after cloning (`make ci` refuses to run until you do):

```sh
make setup
```

Every commit on `main` and `stable` must be signed: GitHub refuses unsigned commits there (a repository ruleset), and the `pre-push` hook stops them first. An SSH key is enough:

```sh
git config commit.gpgsign true
git config gpg.format ssh
git config user.signingkey ~/.ssh/id_ed25519.pub   # also add it on GitHub as a *signing* key
```

### Local gates

Checks run on your machine before anything leaves it; CI repeats them as a safety net, not as the first line.

| Hook | Runs | Stops |
| --- | --- | --- |
| `pre-commit` | the [test-first gate](#test-first-tdd), then the lints and tests the staged files touch | implementation without its test; a failing lint or test |
| `commit-msg` | `.githooks/commit-msg` | a message that is not a [Conventional Commit](#commit-message-convention) |
| `post-commit` | `.githooks/tdd-gate post` | — (clears the refactor mark) |
| `pre-push` | every commit the remote does not have yet, then `make ci` | an unsigned commit or a bad message anywhere in the push; a failing `make ci` |

`git commit --no-verify` / `git push --no-verify` skip them, as with any Git hook; CI still runs the lints and tests.

### Everyday Commands

```sh
make fmt     # Format Rust workspace (rustfmt) & Python (ruff 0.17.6 format)
make lint    # Run rustfmt --check, cargo clippy -D warnings, ruff check + format --check, node --check on Studio JS, and commit-lint
make build   # Rebuild minified kit.css and Studio bundle (desktop/dist/index.html)
make site    # Build and verify static Pages site into _site/
make test    # Run Rust dockit-core unit tests + Python WCAG/compiler/security/dev test suites
make ci      # Run the full local CI suite (hooks + lint + test + check-drift + site); pre-push runs it
make studio  # Build Studio frontend and launch native Tauri v2 desktop app in dev mode
make app     # Build and ad-hoc sign local macOS release bundle (target/release/bundle/macos/doc-kit Studio.app)
make release V=1.0.0  # Bump manifests + Cargo.lock + CHANGELOG, run make ci, and create annotated tag v1.0.0
```

### Test-first (TDD)

Behaviour changes are written test-first: add the test that shows the change, run it and see it fail (RED), make the smallest change that passes it (GREEN), then tidy up with the tests still passing.

The `pre-commit` hook (`.githooks/tdd-gate`, enabled by `make setup`) holds this for every commit, whoever or whatever writes the code: an implementation file must be committed together with its test, or the commit stops.

| Implementation staged | Its test, in the same commit |
| --- | --- |
| `skills/doc-kit/scripts/dockit`, `skills/doc-kit/*.py`, `studio/js/*.js`, `studio/index.html`, `scripts/*.py`, `desktop/scripts/*.py`, `.githooks/*` | a change to `tests/test.py`, `tests/test_formats.py`, `tests/spec/` or `tests/fixtures/` |
| `crates/*/src/**/*.rs` | a change inside the file's own `#[cfg(test)]` module |
| `desktop/src-tauri/src/**/*.rs` | either of the two above (the IPC contract tests live in `tests/test.py`) |

Styles, docs, config and deleted files need no test. Only the paths the commit names are judged (`git commit -- <paths>`), and concluding a merge, cherry-pick or revert is not judged.

For a behaviour-preserving refactor, mark it first: `touch "$(git rev-parse --git-path tdd-refactor)"` (the mark lives in `.git/`, never in a commit). While the mark is there, implementation may be committed without tests and no file under `tests/` may change (the unchanged tests are the proof). The `post-commit` hook removes the mark after the commit, so the next change starts with a test again.

The hook checks that a commit ships with its tests; it cannot see whether the test was written first. That order is up to the author.

### Release & PyPI Trusted Publishing Setup (Maintainers)

1. Run `make release V=X.Y.Z` (or `python3 scripts/release.py X.Y.Z --since <rev>` for the initial tag) on clean `main` synced with `origin/main`, inspect `git show --stat HEAD`, then run `git push origin main --follow-tags`.
2. `.github/workflows/release.yml` verifies tests and creates a **draft** GitHub Release with all 5 desktop installers, Python `.whl` / `.tar.gz`, `SHA256SUMS.txt`, and SLSA provenance.
3. Publishing that draft release triggers `verify-published-release` (checking `SHA256SUMS.txt` and `gh attestation verify`) → `publish-pypi` (when `vars.ENABLE_PYPI_PUBLISH == 'true'`).
4. After publishing a non-prerelease version, fast-forward the `stable` branch used by the Claude Code plugin marketplace (maintainer push avoids `GITHUB_TOKEN` workflow-file push restrictions and requires no PAT):
   ```sh
   git push origin "vX.Y.Z^{commit}:refs/heads/stable"
   ```
5. **One-time PyPI Trusted Publishing setup**: register package `doc-kit` (not `dockit`) on PyPI with owner `chaudepark`, repository `doc-kit`, workflow **`release.yml`**, and environment **`pypi`** (configure required reviewers on the GitHub `pypi` environment; do not rename `release.yml` or `pypi` afterwards or OIDC publishing will fail), then set repository variable `ENABLE_PYPI_PUBLISH=true`.

### Commit Message Convention

All commits follow **Conventional Commits** (enforced by the `commit-msg` and `pre-push` hooks, and in CI for every commit of a push or pull request):

```text
<type>(<optional-scope>): <subject>
```

Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
Examples: `feat(desktop): add native save dialog`, `fix(css): tighten mobile table wrapping`.

Open a pull request with a brief summary (and a before/after screenshot if you changed visuals).
