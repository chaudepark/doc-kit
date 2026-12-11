# Contributing to doc-kit

```sh
make setup   # once: install the dev tools, enable the Git hooks
make ci      # everything CI checks, run here
make help    # every target
```

## Rules

The one list of the project's rules: each row names the check that holds it, or *judgment* for reviewers. A new rule comes with its check. `test.py::TestRepositoryContracts.test_every_rule_in_the_index_names_a_check_that_exists` keeps every named check real.

| Rule | Held by |
| --- | --- |
| Everything runs on Python 3.9 (`requires-python`) | `make test-py-floor`, `test.py::TestRepositoryContracts.test_make_ci_runs_the_suites_on_the_oldest_supported_python` |
| The package builds with the oldest setuptools it allows (`setuptools>=77` reads the SPDX `license = "MIT"`) | `test.py::TestRepositoryContracts.test_build_backend_floor_reads_the_spdx_license_string` |
| Rust forbids `unsafe`; desktop crates carry no network, updater or shell capability (the opener is called from Rust only, never granted to the WebView) | `test.py::TestArchitectureInvariants.test_rust_direct_dependencies_capabilities_and_forbid_unsafe`, `desktop/scripts/check-airgap-deps.py` |
| No outbound network from the CLI or Studio | `test.py::TestArchitectureInvariants.test_cli_imports_nothing_that_reaches_the_network`, `test.py::TestArchitectureInvariants.test_studio_js_airgap_network_and_storage_static_contract` |
| Desktop runs under a strict offline CSP | `test.py::TestCompilerAndGates.test_desktop_tauri_security_csp_and_bundle_assets` |
| The Studio preview is an opaque-origin sandbox: no `allow-same-origin`, a nonce-only script CSP, and `postMessage` checked by source, origin, session and shape | `test_formats.py::TestAllDocumentFormats.test_studio_preview_messages_are_checked_and_narrow` |
| Desktop `localStorage` holds no drafts or paths | `test_formats.py::TestAllDocumentFormats.test_desktop_localstorage_never_stores_drafts_or_paths` |
| Both compilers neutralize `javascript:`, `vbscript:`, `data:` (except `data:image/`) and `file:` links and image sources | `test.py::TestArchitectureInvariants.test_python_links_and_images_neutralize_all_dangerous_uri_schemes`, `test_formats.py::TestAllDocumentFormats.test_studio_js_blocks_all_dangerous_uri_schemes` |
| Raw HTML that could run script is shown as text by both compilers; the page's JSON data island holds no `<`; `dockit check` refuses event-handler attributes and script URLs | `test.py::TestCompilerAndGates.test_generated_html_has_no_markup_injection_paths`, `test.py::TestCompilerAndGates.test_security_and_consistency_gates_refuse_bad_pages`, `test_formats.py::TestAllDocumentFormats.test_python_and_studio_js_shared_sanitization_parity` |
| `dockit html` reads only image files inside the Markdown file's folder tree (no absolute path, `..` or symlink escape; image extension and content; 5 MB cap); a refused image keeps its alt text and warns on stderr | `test.py::TestCompilerAndGates.test_local_images_are_confined_to_the_source_tree`, `tests/spec/27-image-local-confinement.md` |
| Every relative link on the Pages site (`_site/`) resolves | `scripts/check-site-links.py` (in `make site`), `test.py::TestCompilerAndGates.test_site_link_check_finds_relative_links_with_no_target` |
| Built pages are self-contained: no external assets, no inline `style=` | `test.py::TestCompilerAndGates.test_security_and_consistency_gates_refuse_bad_pages` |
| `dockit studio` / `dockit preview` serve loopback only, with token, Host and Origin checks | `test.py::TestStudioServerSecurity` |
| Every desktop command that takes a path from the WebView authorizes it through `AuthorizedScope` | `test.py::TestDesktopIpcContracts.test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope`, `crates/dockit-core/src/scope.rs` |
| An external link opens only in the user's own browser, after a confirmation that shows the whole URL (punycode host); only `http(s)` without user info or hidden characters; one dialog at a time; the WebView gets no opener permission | `crates/dockit-core/src/external.rs`, `test.py::TestArchitectureInvariants.test_external_links_open_only_after_the_rust_check_and_a_native_confirm`, `test_formats.py::TestAllDocumentFormats.test_studio_external_links_ask_before_a_new_tab_in_the_browser_host` |
| [SECURITY.md](SECURITY.md) names the private reporting channel, and every test and file it cites exists | `test.py::TestRepositoryContracts.test_security_md_names_the_report_channel_and_claims_only_what_checks_hold` |
| Only `publish-draft` and `publish-pypi` get a write scope in `release.yml` | `test.py::TestRepositoryContracts.test_only_publish_draft_and_publish_pypi_get_a_write_scope_in_release_yml` |
| The Python CLI and Studio JS give the same output (the spec corpus must match; on the repository's own documents the remaining gap may only shrink) | `test_formats.py::TestAllDocumentFormats.test_shared_compiler_spec_corpus`, `test_formats.py::TestAllDocumentFormats.test_python_and_studio_js_shared_sanitization_parity`, `test_formats.py::TestAllDocumentFormats.test_studio_js_divergence_from_python_only_shrinks` |
| The Node CLI (`doc_kit/bin/dockit.js`, over the Studio compiler) says, exits and writes exactly what the Python CLI does: `html`, `check`, the page `pdf` prints and its browser arguments, usage errors, on every tracked document | `tests/node/parity.test.js`, `make test-node` |
| The npm package (`doc_kit/package.json`) has no dependencies and no scripts, ships only its `files` allowlist, and stays `private` until trusted publishing (#133) | `tests/node/package.test.js` |
| Every text/surface pair passes WCAG AA (≥ 4.5:1) on dark and light | `test.py::TestDesignSystem.test_wcag_aa_contrast_all_pairs` |
| Text on the translucent highlight (`--mark-bg`) passes AAA (≥ 7:1) and text on `--accent-surface` passes AA, composited over every surface | `test.py::TestDesignSystem.test_wcag_audit_composites_translucent_backgrounds_on_every_surface_issue_122` |
| Spacing tokens are multiples of 4px (`0.25rem`) | `test.py::TestDesignSystem.test_spacing_tokens_are_multiples_of_4px_in_rem` |
| No purple: not in kit.css, and `dockit check` refuses it in a page's `<style>` (SVG drawings keep their own colours) | `test.py::TestDesignSystem.test_zero_purple_and_zero_framework_bloat`, `test.py::TestDesignSystem.test_the_page_check_refuses_purple_in_author_styles_but_not_the_kit_issue_122` |
| Surfaces stay neutral; accent color only marks what can be acted on | judgment |
| `doc_kit/assets/kit.css` is built from `src/kit.css` | `test.py::TestDesignSystem.test_built_css_matches_src`, `make check-drift` (`test.py::TestMakeTargets.test_check_drift_fails_only_for_what_the_build_changed`) |
| CI only calls make targets; every check runs locally (`make ci`) | `test.py::TestRepositoryContracts.test_ci_only_calls_make_targets_so_every_check_runs_locally` |
| The installed wheel works outside the checkout | `make smoke-installed`, `test.py::TestMakeTargets.test_smoke_installed_picks_a_build_frontend_and_checks_what_the_dists_ship` |
| Make it self-evident from the repository: names and structure, not comments or explanations | judgment |
| No comments except `TODO` (tool directives, shebangs and `make help`'s `## ` stay) | `make lint-comments`, `test.py::TestFlatCommentFreeCode.test_lint_comments_keeps_only_todo_and_machine_directives` |
| Early return: no deep nesting, no `else` after `return` | `make lint-py`, `make lint-js`, `make lint-rust`, `test.py::TestFlatCommentFreeCode.test_nesting_and_else_after_return_are_errors_in_every_language` |
| CI never cancels a run on `main`, skips the Rust jobs when no Rust, Studio or build file changed, and runs no step that asserts nothing | `test.py::TestRepositoryContracts.test_ci_never_cancels_a_main_run_and_skips_rust_for_other_changes` |
| Implementation is committed with its test ([Test-first](#test-first-tdd)) | `.githooks/tdd-gate`, `test.py::TestTddGate` |
| Every commit message is a Conventional Commit | `.githooks/commit-msg`, `.githooks/pre-push`, `test.py::TestLocalGates` |
| Every commit on `main` and `stable` is signed (also a GitHub ruleset) | `.githooks/pre-push`, `test.py::TestLocalGates.test_pre_push_refuses_unsigned_commits` |
| `make ci` passes before a push | `.githooks/pre-push`, `make check-hooks` |
| Every workflow pins every action to a full commit SHA (`# vX` names the tag), the same pin everywhere | `test.py::TestRepositoryContracts.test_every_workflow_pins_every_action_to_one_commit_sha` |
| `release.yml` pins every action by SHA, defaults to a read-only token, publishes to PyPI only from the `pypi` environment | `test.py::TestRepositoryContracts.test_release_workflow_pins_every_action_by_sha_and_scopes_permissions` |
| Releases are cut by a `v*` tag; pushing `main` builds no release | `test.py::TestRepositoryContracts.test_release_workflow_runs_only_for_a_tag_a_published_release_or_by_hand` |
| A release has commits and CHANGELOG entries, which are its notes | `test.py::TestReleaseAutomation.test_a_release_has_content_and_its_notes_come_from_the_changelog` |
| A published tag is never released again, and PyPI's copy is installed and run after publishing (tags are also immutable by GitHub ruleset; PyPI waits for a reviewer) | `test.py::TestReleaseAutomation.test_release_workflow_never_re_releases_a_tag_and_smoke_tests_pypi` |
| A release never overwrites assets; PyPI publishing is opt-in and verified | `test.py::TestReleaseAutomation.test_release_workflow_gates_pypi_and_skill_dir` |
| The lockfiles (`uv.lock`, `pnpm-lock.yaml`) pin the dev tools; Renovate updates them | `test.py::TestMakeTargets.test_dev_tools_come_from_the_lockfiles` |
| CI spends runners only where the change needs them: cross-OS Rust lint after the Linux tests pass, macOS only for pull requests (a push to main already ran `make ci` on macOS in pre-push), and Renovate batches updates weekly | `test.py::TestCiPlan` |
| The tauri-cli version agrees across files | `test.py::TestRepositoryContracts.test_tauri_cli_version_agrees_everywhere` |
| The desktop app opens `.md` files only and is ad-hoc signed | `test.py::TestDesktopBundleMetadata.test_info_plist_matches_tauri_file_associations_and_retains_folder`, `test.py::TestDesktopBundleMetadata.test_tauri_bundle_targets_and_adhoc_signing` |
| Documents lead with the conclusion and stay short (`dockit check` on the `.md` helps) | judgment |
| `stable`, the branch the plugin marketplace installs, moves only forward, to a release tag | `make promote-stable`, `test.py::TestReleaseAutomation.test_promote_stable_fast_forwards_stable_to_a_release_tag_and_never_back` |
| The screenshots in `docs/images/` are taken by hand; retake them when a change alters what they show | judgment |
| No new user-facing flags: prefer a safe default or an interactive question | `test.py::TestFriendlyCli.test_user_cli_has_only_these_commands_and_no_flag_but_out` |

## Developer Setup

### Prerequisites

`make ci` (which `pre-push` runs) needs all of these:

- **Python 3.9+**.
- **[`uv`](https://docs.astral.sh/uv/)** — runs the Python dev tools from `uv.lock`, and `make test-py-floor` runs the suites on Python 3.9 (`uv python install 3.9` once).
- **Rust toolchain** pinned in [`rust-toolchain.toml`](rust-toolchain.toml) (`rustup` installs it on the first `cargo` run).
- **Linux only**: the WebKitGTK headers Tauri builds against, the same list CI installs:
  ```sh
  sudo apt-get install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev
  ```
- **Node.js 26.15.0 or later** and **[pnpm](https://pnpm.io/)** (the version in `package.json`'s `packageManager`) — the JS dev tools from `pnpm-lock.yaml`; the Studio runtime tests run under `node`.

### Local gates

`make setup` turns on the hooks in `.githooks/`: `pre-commit` runs the test-first gate and the lints and tests the staged files touch, `commit-msg` checks the message, and `pre-push` checks signatures and messages, then runs `make ci`. Each prints what to do when it stops a commit or push.

### Test-first (TDD)

Change behaviour test-first: write the test, see it fail, then make it pass. The `pre-commit` gate refuses implementation committed without its test and names the test it wants (`python3 .githooks/tdd-gate table` prints the whole map); it cannot see whether the test came first. For a behaviour-preserving refactor, the gate prints the mark to set.

### Maintainer commands

`dockit playground`, `dockit minify` and `dockit bench` build this repository and stay out of `dockit --help`; `make build` runs the first two. `python3 skills/doc-kit/scripts/dockit bench [file.md]` gives the timings the README quotes.

### Releasing (maintainers)

1. `make release V=X.Y.Z` on a clean `main` that matches `origin/main` bumps the manifests, writes the CHANGELOG section (a committed `docs/release-notes/X.Y.Z.md` goes on top), runs `make ci`, commits and tags. `python3 scripts/release.py --help` lists its options.
2. `git push origin main --follow-tags`: `release.yml` checks the tag, runs the tests and builds a **draft** GitHub Release with the installers, the Python packages, `SHA256SUMS.txt` and provenance.
3. Publish the draft: `release.yml` verifies the checksums and attestations, publishes to PyPI once a reviewer approves the `pypi` environment, then installs that version from PyPI and runs it. A broken release is yanked on PyPI, never deleted, and fixed under a new tag.
4. `make promote-stable V=X.Y.Z` moves `stable`, which the plugin marketplace installs, to the tag.

One-time PyPI Trusted Publishing setup: register package `doc-kit-studio` on PyPI (PyPI refuses `doc-kit` as too close to the unrelated `dockit`) with owner `chaudepark`, repository `doc-kit`, workflow **`release.yml`** and environment **`pypi`** (give the GitHub `pypi` environment required reviewers; renaming either breaks publishing).

Open a pull request with a brief summary, and a before/after screenshot if you changed visuals.
