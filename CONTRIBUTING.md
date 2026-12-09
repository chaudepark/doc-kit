# Contributing to doc-kit

```sh
make setup   # once: install the dev tools, enable the Git hooks
make ci      # everything CI checks, run here
```

Contributions are warmly welcome — whether it is a typography refinement, an accessibility improvement, a directive enhancement, a Rust desktop feature, or a new showcase example.

## Rules

This table is the one list of the project's rules. A rule with a check is held by that check: the prose elsewhere (README, [SECURITY.md](SECURITY.md)) explains, the check decides. A new rule comes with its check, or is marked *judgment* for reviewers. `tests/test.py::TestRepositoryContracts` keeps every check named here real.

| Rule | Held by |
| --- | --- |
| Everything runs on Python 3.9 (`requires-python`) | `make test-py-floor`, `test.py::TestRepositoryContracts.test_make_ci_runs_the_suites_on_the_oldest_supported_python` |
| The package builds with the oldest setuptools it allows (`setuptools>=77` reads the SPDX `license = "MIT"`) | `test.py::TestRepositoryContracts.test_build_backend_floor_reads_the_spdx_license_string` |
| Rust forbids `unsafe`; desktop crates carry no network, updater or shell capability (the opener is called from Rust only, never granted to the WebView) | `test.py::TestArchitectureInvariants.test_rust_direct_dependencies_capabilities_and_forbid_unsafe`, `desktop/scripts/check-airgap-deps.py` |
| No outbound network from the CLI or Studio | `test.py::TestArchitectureInvariants.test_cli_imports_nothing_that_reaches_the_network`, `test.py::TestArchitectureInvariants.test_studio_js_airgap_network_and_storage_static_contract` |
| Desktop runs under a strict offline CSP | `test.py::TestCompilerAndGates.test_desktop_tauri_security_csp_and_bundle_assets` |
| The Studio preview is an opaque-origin sandbox: no `allow-same-origin`, a nonce-only script CSP, and `postMessage` checked by source, origin, session and shape | `test_formats.py::TestAllDocumentFormats.test_studio_preview_is_an_opaque_sandbox_that_still_syncs_in_headless_chrome`, `test_formats.py::TestAllDocumentFormats.test_studio_preview_messages_are_checked_and_narrow` |
| Desktop `localStorage` holds no drafts or paths | `test_formats.py::TestAllDocumentFormats.test_desktop_localstorage_never_stores_drafts_or_paths` |
| Both compilers neutralize `javascript:`, `vbscript:`, `data:` (except `data:image/`) and `file:` links and image sources | `test.py::TestArchitectureInvariants.test_python_links_and_images_neutralize_all_dangerous_uri_schemes`, `test_formats.py::TestAllDocumentFormats.test_studio_js_blocks_all_dangerous_uri_schemes` |
| Raw HTML that could run script is shown as text by both compilers; the page's JSON data island holds no `<`; `dockit check` refuses event-handler attributes and script URLs | `test.py::TestCompilerAndGates.test_generated_html_has_no_markup_injection_paths`, `test.py::TestCompilerAndGates.test_security_and_consistency_gates_refuse_bad_pages`, `test_formats.py::TestAllDocumentFormats.test_python_and_studio_js_shared_sanitization_parity` |
| `dockit html` reads only image files inside the Markdown file's folder tree (no absolute path, `..` or symlink escape; image extension and content; 5 MB cap); a refused image keeps its alt text and warns on stderr | `test.py::TestCompilerAndGates.test_local_images_are_confined_to_the_source_tree`, `tests/spec/27-image-local-confinement.md` |
| Every relative link on the Pages site (`_site/`) resolves | `scripts/check-site-links.py` (in `make site`), `test.py::TestCompilerAndGates.test_site_link_check_finds_relative_links_with_no_target` |
| Built pages are self-contained: no external assets, no inline `style=` | `test.py::TestCompilerAndGates.test_security_and_consistency_gates_refuse_bad_pages` |
| `dockit studio` / `dockit preview` serve loopback only, with token, Host and Origin checks | `test.py::TestStudioServerSecurity` |
| Every desktop command that takes a path from the WebView authorizes it through `AuthorizedScope` | `test.py::TestDesktopIpcContracts.test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope`, `crates/dockit-core/src/scope.rs` |
| An external link opens only in the user's own browser, after a confirmation that shows the whole URL (punycode host); only `http(s)` without user info or hidden characters; one dialog at a time; the WebView gets no opener permission | `crates/dockit-core/src/external.rs`, `test.py::TestArchitectureInvariants.test_external_links_open_only_after_the_rust_check_and_a_native_confirm`, `test_formats.py::TestAllDocumentFormats.test_studio_external_links_ask_before_a_new_tab_in_the_browser_host`, `test_formats.py::TestAllDocumentFormats.test_studio_external_link_asks_then_opens_a_new_tab_in_headless_chrome` |
| [SECURITY.md](SECURITY.md) names the private reporting channel, and every test and file it cites exists | `test.py::TestRepositoryContracts.test_security_md_names_the_report_channel_and_claims_only_what_checks_hold` |
| Only `publish-draft` and `publish-pypi` get a write scope in `release.yml` | `test.py::TestRepositoryContracts.test_only_publish_draft_and_publish_pypi_get_a_write_scope_in_release_yml` |
| The Python CLI and Studio JS give the same output (the spec corpus must match; on the repository's own documents the remaining gap may only shrink) | `test_formats.py::TestAllDocumentFormats.test_shared_compiler_spec_corpus`, `test_formats.py::TestAllDocumentFormats.test_python_and_studio_js_shared_sanitization_parity`, `test_formats.py::TestAllDocumentFormats.test_studio_js_divergence_from_python_only_shrinks` |
| Every text/surface pair passes WCAG AA (≥ 4.5:1) on dark and light | `test.py::TestDesignSystem.test_wcag_aa_contrast_all_pairs` |
| Spacing tokens are multiples of 4px (`0.25rem`) | `test.py::TestDesignSystem.test_spacing_tokens_are_multiples_of_4px_in_rem` |
| Surfaces stay neutral; accent color only marks what can be acted on | judgment |
| `doc_kit/assets/kit.css` is built from `src/kit.css` | `test.py::TestDesignSystem.test_built_css_matches_src`, `make check-drift` (`test.py::TestMakeTargets.test_check_drift_fails_only_for_what_the_build_changed`) |
| CI only calls make targets; every check runs locally (`make ci`) | `test.py::TestRepositoryContracts.test_ci_only_calls_make_targets_so_every_check_runs_locally` |
| The installed wheel works outside the checkout | `make smoke-installed`, `test.py::TestMakeTargets.test_smoke_installed_picks_a_build_frontend_and_checks_what_the_dists_ship` |
| Make it self-evident from the repository: names and structure, not comments or explanations | judgment |
| No comments except `TODO` (tool directives, shebangs and `make help`'s `## ` stay) | `make lint-comments`, `test.py::TestFlatCommentFreeCode.test_lint_comments_keeps_only_todo_and_machine_directives` |
| Early return: no deep nesting, no `else` after `return` | `make lint-py`, `make lint-js`, `make lint-rust`, `test.py::TestFlatCommentFreeCode.test_nesting_and_else_after_return_are_errors_in_every_language` |
| CI never cancels a run on `main`, skips the Rust jobs when no Rust, Studio or build file changed, and runs no step that asserts nothing | `test.py::TestRepositoryContracts.test_ci_never_cancels_a_main_run_and_skips_rust_for_other_changes` |
| Implementation is committed with its test ([Test-first](#test-first-tdd)) | `.githooks/tdd-gate`, `test.py::TestTddGate` |
| Every commit message is a [Conventional Commit](#commit-message-convention) | `.githooks/commit-msg`, `.githooks/pre-push`, `test.py::TestLocalGates` |
| Every commit on `main` and `stable` is signed (also a GitHub ruleset) | `.githooks/pre-push`, `test.py::TestLocalGates.test_pre_push_refuses_unsigned_commits` |
| `make ci` passes before a push | `.githooks/pre-push`, `make check-hooks` |
| Every workflow pins every action to a full commit SHA (`# vX` names the tag), the same pin everywhere | `test.py::TestRepositoryContracts.test_every_workflow_pins_every_action_to_one_commit_sha` |
| `release.yml` pins every action by SHA, defaults to a read-only token, publishes to PyPI only from the `pypi` environment | `test.py::TestRepositoryContracts.test_release_workflow_pins_every_action_by_sha_and_scopes_permissions` |
| Releases are cut by a `v*` tag; pushing `main` builds no release | `test.py::TestRepositoryContracts.test_release_workflow_runs_only_for_a_tag_a_published_release_or_by_hand` |
| A release has commits and CHANGELOG entries, which are its notes | `test.py::TestReleaseAutomation.test_a_release_has_content_and_its_notes_come_from_the_changelog` |
| A published tag is never released again, and PyPI's copy is installed and run after publishing (tags are also immutable by GitHub ruleset; PyPI waits for a reviewer) | `test.py::TestReleaseAutomation.test_release_workflow_never_re_releases_a_tag_and_smoke_tests_pypi` |
| A release never overwrites assets; PyPI publishing is opt-in and verified | `test.py::TestReleaseAutomation.test_release_workflow_gates_pypi_and_skill_dir` |
| The lockfiles (`uv.lock`, `pnpm-lock.yaml`) pin the dev tools; Renovate updates them | `test.py::TestMakeTargets.test_dev_tools_come_from_the_lockfiles` |
| The tauri-cli version agrees across files | `test.py::TestRepositoryContracts.test_tauri_cli_version_agrees_everywhere` |
| The desktop app opens `.md` files only and is ad-hoc signed | `test.py::TestDesktopBundleMetadata.test_info_plist_matches_tauri_file_associations_and_retains_folder`, `test.py::TestDesktopBundleMetadata.test_tauri_bundle_targets_and_adhoc_signing` |
| Documents lead with the conclusion and stay short (`dockit check` on the `.md` helps) | judgment |
| No new user-facing flags: prefer a safe default or an interactive question | `test.py::TestFriendlyCli.test_user_cli_has_only_these_commands_and_no_flag_but_out` |

## Developer Setup (Hooks, Linters, Formatters)

### Prerequisites

`make ci` (which `pre-push` runs) needs all of these:

- **Python 3.9+**.
- **[`uv`](https://docs.astral.sh/uv/)** — runs the Python dev tools from `uv.lock`, and `make test-py-floor` runs the suites on Python 3.9 (`uv python install 3.9` once).
- **Rust toolchain** pinned in [`rust-toolchain.toml`](rust-toolchain.toml) — `rustup` automatically installs the pinned version on the first `cargo` run (bumped by hand: Dependabot sends security alerts and fixes only, no routine version-update PRs).
- **Linux only**: the WebKitGTK headers Tauri builds against, the same list CI installs:
  ```sh
  sudo apt-get install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev
  ```
- **Node.js 24** and **[pnpm](https://pnpm.io/)** (the version in `package.json`'s `packageManager`) — the JS dev tools from `pnpm-lock.yaml`; the Studio runtime tests run under `node`.
- **Chrome / Chromium** (or Edge) — the headless Studio boot and PDF tests skip without one locally; CI sets `DOCKIT_REQUIRE_BROWSER=1` so they fail there instead.

`make lint` builds what it needs first (`desktop/dist/index.html`); the Pages pages (`docs/syntax*.html`, the showcase, the playground) are not committed — `make site` builds them into `_site/`.

The screenshots in `docs/images/*.png` are captured by hand (last in `1b81ade`); no target regenerates them. Retake them when a change alters what they show.

Every commit on `main` and `stable` must be signed: GitHub refuses unsigned commits there (a repository ruleset), and the `pre-push` hook stops them first. An SSH key is enough:

```sh
git config commit.gpgsign true
git config gpg.format ssh
git config user.signingkey ~/.ssh/id_ed25519.pub   # also add it on GitHub as a *signing* key
```

### Local gates

Checks run on your machine before anything leaves it; CI runs the same make targets as a safety net, not as the first line.

| Hook | Runs | Stops |
| --- | --- | --- |
| `pre-commit` | the [test-first gate](#test-first-tdd), `make lint-comments`, `make lint-py` and `make lint-js` on the staged files, then the lints and tests the staged files touch | implementation without its test; a comment; deep nesting or `else` after `return`; a failing lint or test |
| `commit-msg` | `.githooks/commit-msg` | a message that is not a [Conventional Commit](#commit-message-convention) |
| `post-commit` | `.githooks/tdd-gate post` | — (clears the refactor mark) |
| `pre-push` | every commit the remote does not have yet, then `make ci` (lints, tests, `check-drift`, `site`, `smoke-installed`) | an unsigned commit or a bad message anywhere in the push; a failing `make ci` |

`git commit --no-verify` / `git push --no-verify` skip them, as with any Git hook; CI still runs the lints and tests.

### Everyday Commands

```sh
make fmt     # Format Rust workspace (rustfmt) & Python (ruff format)
make lint    # uncomment --check, rustfmt --check, cargo clippy, ruff check + format --check, node --check + oxlint, commit-lint
make build   # Rebuild minified kit.css (dockit minify) and Studio bundle (desktop/dist/index.html)
make site    # Build and verify static Pages site into _site/
make test    # Run Rust dockit-core unit tests + Python WCAG/compiler/security/dev test suites
make test-formats  # Run only the multi-format suite (HTML/Confluence/PDF/Studio runtime, tests/test_formats.py)
make smoke-installed  # Build the sdist + wheel, install the wheel in a fresh venv, run its dockit outside the checkout
make ci      # Run everything CI checks (hooks + lint + test + Python 3.9 tests + check-drift + site + smoke-installed); pre-push runs it
make studio  # Build Studio frontend and launch native Tauri v2 desktop app in dev mode
make app     # Build and ad-hoc sign local macOS release bundle (target/release/bundle/macos/doc-kit Studio.app)
make release V=1.0.0  # Bump manifests + Cargo.lock + CHANGELOG, run make ci, and create annotated tag v1.0.0
```

### Maintainer commands

`dockit` has three more commands for building this repository. They are left out of `dockit --help` and the user docs; `make build` runs the first two, and `make site` builds the playground.

```sh
python3 skills/doc-kit/scripts/dockit playground [-o OUT]       # bundle Studio into one HTML file (default in a checkout: docs/playground.html)
python3 skills/doc-kit/scripts/dockit minify [src.css] [-o OUT]  # WCAG-audit and minify src/kit.css into doc_kit/assets/kit.css
python3 skills/doc-kit/scripts/dockit bench [file.md]           # 100 in-process build + check runs, then 5 whole `dockit html` runs (default: src/sample.md)
```

### Test-first (TDD)

Behaviour changes are written test-first: add the test that shows the change, run it and see it fail (RED), make the smallest change that passes it (GREEN), then tidy up with the tests still passing.

The `pre-commit` hook (`.githooks/tdd-gate`, enabled by `make setup`) holds this for every commit, whoever or whatever writes the code: an implementation file must be committed together with its test, or the commit stops.

| Implementation staged | Its test, in the same commit |
| --- | --- |
| `doc_kit/*.py`, `doc_kit/assets/*.js`, `doc_kit/studio/js/*.js`, `doc_kit/studio/index.html`, `skills/doc-kit/scripts/dockit`, `scripts/*.py`, `desktop/scripts/*.py`, `.githooks/*` | a change to `tests/test.py`, `tests/test_formats.py`, `tests/spec/` or `tests/fixtures/` |
| `crates/*/src/**/*.rs` | a change inside the file's own `#[cfg(test)]` module |
| `desktop/src-tauri/src/**/*.rs` | either of the two above (the IPC contract tests live in `tests/test.py`) |

Styles, docs, config and deleted files need no test. Only the paths the commit names are judged (`git commit -- <paths>`), and concluding a merge, cherry-pick or revert is not judged.

For a behaviour-preserving refactor, mark it first: `touch "$(git rev-parse --git-path tdd-refactor)"` (the mark lives in `.git/`, never in a commit). While the mark is there, implementation may be committed without tests and no file under `tests/` may change (the unchanged tests are the proof). The `post-commit` hook removes the mark after the commit, so the next change starts with a test again.

The hook checks that a commit ships with its tests; it cannot see whether the test was written first. That order is up to the author.

### Release & PyPI Trusted Publishing Setup (Maintainers)

1. Run `make release V=X.Y.Z` (or `python3 scripts/release.py X.Y.Z --since <rev>` for the initial tag) on clean `main` synced with `origin/main`. It refuses a version whose tag already exists and a release with no commits. To open the notes with a few hand-written lines (what this release is, highlights, how to move from old commands), commit them as `docs/release-notes/X.Y.Z.md` beforehand: the release script puts that file at the top of the new `CHANGELOG.md` section, above the commits grouped by type (Breaking Changes first), so the commit and its tag never need amending. `python3 scripts/release.py X.Y.Z --notes` prints what readers will see. Inspect `git show --stat HEAD`, then run `git push origin main --follow-tags` (the pre-push hook runs `make ci`).
2. `.github/workflows/release.yml` verifies the tag (`make check-release-tag`: on `main`, manifests match; CHANGELOG section has entries) and tests, then creates a **draft** GitHub Release whose notes are that CHANGELOG section, with all 5 desktop installers, Python `.whl` / `.tar.gz`, `SHA256SUMS.txt`, and SLSA provenance. A tag that is already published is never released again: a fix ships under a new tag (`v*` tags cannot be moved or deleted, by repository ruleset).
3. Publishing that draft release (a person, never CI) triggers `verify-published-release` (checking `SHA256SUMS.txt` and `gh attestation verify`) → `publish-pypi` (waits for a reviewer's approval on the `pypi` environment) → `smoke-pypi`, which installs `doc-kit-studio==X.Y.Z` from PyPI and runs it. If the smoke test fails, yank the release on PyPI (never delete) and ship the fix under a new tag.
4. After publishing a non-prerelease version, fast-forward the `stable` branch used by the Claude Code plugin marketplace (maintainer push avoids `GITHUB_TOKEN` workflow-file push restrictions and requires no PAT):
   ```sh
   git push origin "vX.Y.Z^{commit}:refs/heads/stable"
   ```
5. **One-time PyPI Trusted Publishing setup**: register package `doc-kit-studio` on PyPI (PyPI refuses `doc-kit` as too close to the unrelated `dockit`) with owner `chaudepark`, repository `doc-kit`, workflow **`release.yml`**, and environment **`pypi`** (configure required reviewers on the GitHub `pypi` environment; do not rename `release.yml` or `pypi` afterwards or OIDC publishing will fail).

### Commit Message Convention

All commits follow **Conventional Commits** (enforced by the `commit-msg` and `pre-push` hooks, and in CI for every commit of a push or pull request):

```text
<type>(<optional-scope>): <subject>
```

Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
Examples: `feat(desktop): add native save dialog`, `fix(css): tighten mobile table wrapping`.

Open a pull request with a brief summary (and a before/after screenshot if you changed visuals).
