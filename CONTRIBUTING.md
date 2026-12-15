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
| Rust forbids `unsafe`; desktop crates pass the air-gap dependency check (network, updater and shell crates fail it), and Rust alone calls the opener | `test.py::TestArchitectureInvariants.test_rust_direct_dependencies_capabilities_and_forbid_unsafe`, `scripts/check-airgap-deps.js` (in `make lint-rust`), `tests/node/desktop-scripts.test.js::check-airgap-deps names banned crates and tokio with net, and make lint-rust runs it` |
| The CLI and Studio stay offline | `tests/node/airgap.test.js::cli imports nothing that reaches the network`, `test.py::TestArchitectureInvariants.test_studio_js_airgap_network_and_storage_static_contract` |
| Desktop runs under a strict offline CSP | `test.py::TestDesktopBundleMetadata.test_desktop_tauri_security_csp_and_bundle_assets` |
| The Studio preview is an opaque-origin sandbox (`allow-scripts allow-modals`) with a nonce-only script CSP, and `postMessage` checked by source, origin, session and shape | `tests/node/compiler-spec.test.js::studio preview messages are checked and narrow` |
| Every user-facing text in Studio, the CLI, the desktop shell and generated pages comes from `packages/cli/i18n/<lang>.json`; every catalog has the keys and placeholders of `en.json`; the CLI speaks the terminal's language only when stdout is a terminal and `CI` is unset, and English otherwise | `tests/node/i18n.test.js`, `tests/node/cli-i18n.test.js`, `tests/node/cli-findings-human.test.js`, `tests/node/studio-runtime-i18n.test.js`, `test.py::TestDesktopIpcContracts.test_desktop_rust_ui_has_no_hard_coded_user_facing_text_issue_114`, `test.py::TestDesktopIpcContracts.test_every_native_menu_item_title_and_os_item_reads_from_the_catalogs_in_every_language_issue_114`, `test.py::TestDesktopIpcContracts.test_the_desktop_language_follows_the_os_locale_and_studio_set_language_rebuilds_the_menus_issue_114`, `crates/dockit-core/src/i18n.rs` |
| Desktop `localStorage` holds panel sizes, the editor text size and the language choice only | `tests/node/studio-runtime.test.js::desktop localstorage never stores drafts or paths` |
| The CLI and Studio neutralize `javascript:`, `vbscript:`, `data:` (except `data:image/`) and `file:` links and image sources | `tests/node/guards.test.js::links and images neutralize all dangerous uri schemes`, `tests/node/studio-runtime.test.js::studio js blocks all dangerous uri schemes` |
| Raw HTML that could run script, or that takes an id the reader script looks up, is shown as text by the compiler; the page's JSON data island writes every `<` as `\u003c`; the reader script never parses page data as markup; `dockit check` refuses event-handler attributes and script URLs | `tests/node/compiler.test.js::generated html has no markup injection paths`, `tests/node/compiler.test.js::raw html cannot take an id the reader script looks up, so it cannot stand in for the data island`, `tests/node/compiler.test.js::the reader script puts page data into the page as text, never as markup`, `tests/node/compiler.test.js::security and consistency gates refuse bad pages`, `tests/node/studio-runtime.test.js::studio js and the cli share one sanitization` |
| Built pages run only their own scripts, each allowed in the page's CSP by its SHA-256 hash, never `'unsafe-inline'` | `tests/node/gates.test.js::built pages run only their own scripts, each named by its hash, never any inline script` |
| `dockit html` reads only image files inside the Markdown file's folder tree (a relative path that leads down and stays inside; image extension and content; 5 MB cap); a refused image keeps its alt text and warns on stderr | `tests/node/compiler.test.js::local images are confined to the source tree`, `tests/spec/27-image-local-confinement.md` |
| Every relative link on the Pages site (`_site/`) resolves | `scripts/check-site-links.js` (in `make site`), `tests/node/scripts.test.js::the site link check finds relative links with no target` |
| Built pages are self-contained: every asset embedded, every style in `<style>` | `tests/node/compiler.test.js::security and consistency gates refuse bad pages` |
| `dockit studio` / `dockit preview` serve loopback only, with token, Host and Origin checks | `tests/node/servers.test.js` |
| Every desktop command that takes a path from the WebView authorizes it through `AuthorizedScope` | `test.py::TestDesktopIpcContracts.test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope`, `crates/dockit-core/src/scope.rs` |
| An external link opens only in the user's own browser, after a confirmation that shows the whole URL (punycode host); `http(s)` URLs of visible characters and without user info pass; one dialog at a time; Rust alone holds the opener | `crates/dockit-core/src/external.rs`, `test.py::TestArchitectureInvariants.test_external_links_open_only_after_the_rust_check_and_a_native_confirm`, `tests/node/studio-runtime.test.js::studio external links ask before a new tab in the browser host` |
| [SECURITY.md](SECURITY.md) names the private reporting channel, and every test and file it cites exists | `test.py::TestRepositoryContracts.test_security_md_names_the_report_channel_and_claims_only_what_checks_hold` |
| Only `publish-draft` and `publish-npm` get a write scope in `release.yml`, and `publish-npm` only `id-token: write` | `test.py::TestRepositoryContracts.test_only_publish_draft_and_publish_npm_get_a_write_scope_in_release_yml` |
| The compiler gives the output the spec corpus (`tests/spec/`) and the golden files (`tests/fixtures/golden/`) record; a golden changes only with the compiler change that explains it (`DOCKIT_UPDATE_GOLDEN=1 make test-node` rewrites them) | `tests/node/compiler-spec.test.js::shared compiler spec corpus`, `tests/node/compiler-spec.test.js::studio js gives the frozen reference output on the repository documents`, `tests/node/golden.js` |
| The CLI (`packages/cli/bin/dockit.js`, over the Studio compiler) says, exits and writes exactly what its golden outcomes record: `html`, `check`, the page `pdf` prints and its browser arguments, usage errors and the menu, on every document of the frozen corpus (`tests/fixtures/corpus/`) | `tests/node/parity.test.js`, `tests/node/menu.test.js`, `make test-node` |
| The npm package (`packages/cli/package.json`) takes no dependencies and no scripts, ships its `files` allowlist, and is public: `release.yml` publishes it | `tests/node/package.test.js` |
| Studio compiles a long document within one frame: `compileMd` takes under 16 ms median on a 150 KB long-lined report and on a 5,000-line document (`tests/fixtures/bench/`), scaled by a calibration loop on slower machines; `make bench` prints the numbers, and CI skips the timing | `tests/node/budgets.test.js`, `make bench` |
| A page builds and passes the page check in under 50 ms (best of 3, `apps/web/sample.md`); CI skips the timing, which shared runners make noisy, and `make ci` holds it | `tests/node/gates.test.js::performance under 50ms` |
| Every text/surface pair passes WCAG AA (≥ 4.5:1) on dark and light | `tests/node/design.test.js::wcag aa contrast all pairs` |
| Text on the translucent highlight (`--mark-bg`) passes AAA (≥ 7:1) and text on `--accent-surface` passes AA, composited over every surface | `tests/node/design.test.js::wcag audit composites translucent backgrounds on every surface issue 122` |
| Spacing tokens are multiples of 4px (`0.25rem`) | `tests/node/design.test.js::spacing tokens are multiples of 4px in rem` |
| No purple: not in kit.css, and `dockit check` refuses it in a page's `<style>` (SVG drawings keep their own colours) | `tests/node/design.test.js::zero purple and zero framework bloat`, `tests/node/design.test.js::the page check refuses purple in author styles but not the kit issue 122` |
| Surfaces stay neutral; accent color only marks what can be acted on | judgment |
| `packages/cli/assets/kit.css` is built from `packages/cli/src/kit.css` | `tests/node/design.test.js::built css matches src`, `make check-drift` (`tests/node/scripts.test.js::check-drift fails only for what the build changed`) |
| What pages and Studio load ships minified: `make build` minifies `packages/cli/src/enhance.js` into `packages/cli/assets/enhance.js` and the modules `packages/cli/studio/js/manifest.json` lists into `packages/cli/studio/scripts.min.json`, with oxc-minify from `pnpm-lock.yaml`, so the npm package and the user's machine never need the minifier. The minified scripts do what their sources do: the Studio runtime tests run the shipped Studio scripts, and each shipped script calls a recording browser exactly as its source does | `tests/node/minified.test.js`, `tests/node/servers.test.js::the Studio scripts ship prebuilt and minified, one per manifest module, so the user never runs a minifier`, `tests/node/scripts.test.js::minify-js: make build minifies the page script and the Studio scripts with oxc-minify, a dev tool the npm package never needs`, `make check-drift` |
| The npm package's syntax guides (`packages/cli/docs/`) are byte-for-byte copies of `docs/syntax.en.md` and `docs/syntax.md`, made by `make build` | `tests/node/package.test.js::npm pack ships the syntax guides byte for byte as the repository holds them in docs/`, `make check-drift`, `make smoke-installed` |
| CI only calls make targets; every check runs locally (`make ci`) | `test.py::TestRepositoryContracts.test_ci_only_calls_make_targets_so_every_check_runs_locally` |
| The npm tarball, installed into a fresh prefix, works outside the checkout; pnpm, yarn 1 and bun, each when on PATH, install the same tarball into a throwaway home and run `dockit --version` and `dockit html` (the README lists only these) | `make smoke-installed`, `tests/node/release-scripts.test.js::smoke-installed packs the npm tarball and checks what it ships`, `tests/node/release-scripts.test.js::smoke-installed also installs the tarball with pnpm, yarn and bun into a throwaway home issue 137` |
| Make it self-evident from the repository's names and structure | judgment |
| Apps live in `apps/` (`apps/desktop/`, and `apps/web/` for what only the Pages site is built from), the npm package in `packages/cli/` (its kit.css source in `packages/cli/src/`), build and release scripts in `scripts/`; `doc_kit/`, `desktop/`, `src/` and `showcase/` stay gone | `test.py::TestRepositoryContracts.test_the_repository_is_laid_out_in_apps_and_packages_issue_150` |
| `apps/web/tides.css` (Tides) holds the website's design tokens, kept apart from the app's styles in `packages/cli/`: a muted blue, navy and cream palette (abyss, deep, tide blue, shallow, cream). `site.css`, `site.js`, `tides-sea.js` and `index.html` take every colour from it, and its text, accent, border and hero pairs pass WCAG AA in the dark and light themes; tide blue is never text on the light theme | `tests/node/website.test.js::the website takes every colour from tides css`, `tests/node/website.test.js::tides passes wcag aa contrast in both themes`, `tests/node/website.test.js::tide blue is never text on the light theme` |
| The hero's WebGL sea (`apps/web/tides-sea.js`) takes its five ramp colours from the `--tide-*` tokens, renders at device pixel ratio 1, runs only while the hero is on screen and the tab is visible, draws one still frame under reduced motion, keeps the CSS gradient when WebGL or the shader fails, caps pointer energy at 0.5, and keeps the horizon below the hero text and buttons while they are on screen | `tests/node/website-sea.test.js`, `tests/node/website.test.js::every tides token the hero sea reads is defined in tides css` |
| CI finishes every run on `main`, runs the Rust jobs when a Rust, Studio or build file changed, and every step asserts something | `test.py::TestRepositoryContracts.test_ci_never_cancels_a_main_run_and_skips_rust_for_other_changes` |
| Implementation is committed with its test ([Test-first](#test-first-tdd)) | `.githooks/tdd-gate`, `tests/node/tdd-gate.test.ts`, `tests/node/tdd-gate-special-cases.test.ts` |
| Every commit message is a Conventional Commit | `.githooks/commit-msg`, `.githooks/pre-push`, `tests/node/local-gates.test.ts::commit msg checks every commit in a range and exempts merges`, `tests/node/local-gates.test.ts::pre push checks every pushed message then runs make ci`, `tests/node/local-gates-make.test.ts::lint commit checks the range ci was given` |
| Every commit on `main` and `stable` is signed (also a GitHub ruleset) | `.githooks/pre-push`, `tests/node/local-gates.test.ts::pre push refuses unsigned commits` |
| `make ci` passes before a push | `.githooks/pre-push`, `make check-hooks`, `tests/node/local-gates.test.ts::pre push refuses when make ci fails and deleting a ref runs nothing`, `tests/node/local-gates-make.test.ts::setup enables every hook and make ci refuses without them` |
| The checks read exactly what is committed: `pre-commit` refuses a file staged in part, and `pre-push` refuses a working tree with uncommitted or untracked changes, so neither checks one tree and commits or pushes another | `tests/node/checked-is-committed.test.ts::pre-commit refuses a file staged in part, since the checks would read what is not committed`, `tests/node/checked-is-committed.test.ts::pre-push refuses to run its checks on a working tree that differs from the commits it pushes` |
| Every workflow pins every action to a full commit SHA (`# vX` names the tag), the same pin everywhere | `test.py::TestRepositoryContracts.test_every_workflow_pins_every_action_to_one_commit_sha` |
| `release.yml` pins every action by SHA and defaults to a read-only token | `test.py::TestRepositoryContracts.test_release_workflow_pins_every_action_by_sha_and_scopes_permissions` |
| A `v*` tag cuts a release; a push to `main` runs CI | `test.py::TestRepositoryContracts.test_release_workflow_runs_only_for_a_tag_a_published_release_or_by_hand` |
| A release has commits and CHANGELOG entries, which are its notes | `tests/node/release-scripts.test.js::a release has content and its notes come from the changelog` |
| Each tag is released once (a GitHub ruleset also makes tags immutable); the release ships the npm tarball `make smoke-installed` installed and ran, and only `publish-npm` publishes to a registry | `test.py::TestReleaseAutomation.test_release_workflow_never_re_releases_a_tag_and_ships_the_smoke_tested_npm_tarball` |
| `publish-npm` only stages: through trusted publishing (OIDC) in the `npm` environment, which waits for the maintainer, its steps download the verified tarball, set up Node, check the tarball against `SHA256SUMS.txt` and the tag, check that npm is 11.15.0 or later, and run `npm stage publish --ignore-scripts --provenance`; the version goes live only when the maintainer approves it on npmjs.com with 2FA; OIDC is its only npm credential | `test.py::TestReleaseAutomation.test_publish_npm_installs_nothing_and_stages_only_the_checksummed_tarball_issue_135` |
| `smoke-npm` waits up to an hour for the maintainer's approval, then installs the published version from npm into a fresh prefix, runs `dockit --version`, `html` and `check`, and checks that npm serves the released tarball with provenance | `test.py::TestReleaseAutomation.test_smoke_npm_waits_for_the_maintainers_approval_then_installs_the_version_and_runs_it_issue_135` |
| A release adds each asset once (`gh release upload` fails on an existing name); a published release's npm tarball is checked against its checksum and provenance | `test.py::TestReleaseAutomation.test_release_workflow_gates_publishing_and_skill_dir` |
| The lockfiles (`uv.lock`, `pnpm-lock.yaml`) pin the dev tools; Renovate updates them | `test.py::TestMakeTargets.test_dev_tools_come_from_the_lockfiles` |
| CI spends runners only where the change needs them: cross-OS Rust lint after the Linux tests pass, macOS only for pull requests (a push to main already ran `make ci` on macOS in pre-push), and Renovate batches updates weekly | `tests/node/scripts.test.js::ci-plan: a rust change runs every os on a pull request and leaves macos to pre-push on main`, `tests/node/scripts.test.js::ci-plan: a change to the ci plumbing alone lints rust on linux only`, `test.py::TestCiPlan.test_renovate_batches_updates_into_few_weekly_pull_requests` |
| The tauri-cli version agrees across files | `test.py::TestRepositoryContracts.test_tauri_cli_version_agrees_everywhere` |
| The desktop app opens `.md` files only and is ad-hoc signed | `test.py::TestDesktopBundleMetadata.test_info_plist_matches_tauri_file_associations_and_retains_folder`, `test.py::TestDesktopBundleMetadata.test_tauri_bundle_targets_and_adhoc_signing` |
| Documents lead with the conclusion and stay short (`dockit check` on the `.md` helps) | judgment |
| The agent manifests (`.claude-plugin/`, `.cursor-plugin/plugin.json`, `gemini-extension.json`) name one version (`packages/cli/package.json`'s), one description and the skill in `skills/`; `make release` bumps each, and the README install lines name what they say | `tests/node/release-scripts.test.js::every agent manifest names the npm package version and release bumps it issue 139`, `test.py::TestVersionConsistency.test_every_agent_manifest_names_the_same_plugin_description_and_skill_folder_issue_139`, `test.py::TestVersionConsistency.test_the_readme_install_lines_name_what_the_manifests_say_issue_139` |
| `stable`, the branch the plugin marketplace installs, moves only forward, to a release tag | `make promote-stable`, `tests/node/release-scripts.test.js::promote-stable fast-forwards stable to a release tag and never back` |
| The screenshots in `docs/images/` are taken by hand; retake them when a change alters what they show | judgment |
| No new user-facing flags: prefer a safe default or an interactive question | `tests/node/cli.test.js::user cli has only these commands and no flag but out` |

### Code rules

How code is written, for JavaScript and TypeScript (issue #149 moves the JavaScript to TypeScript). A machine refuses each rule below that names a check: `make lint-js` (oxlint `--type-aware` with `.oxlintrc.json` alone; a nested config is ignored), `make typecheck` (`tsc`, `tsconfig.json`), `make lint-comments` and the tests, all in `make lint`, `make ci`, CI and the `pre-commit` hook. `tests/fixtures/lint/` holds a bad sample for each rule, laid out like the real layers, and good samples that must stay clean; `tests/node/code-rules.test.js` runs the real config on them.

TypeScript (`**/*.ts`) gets every rule now. JavaScript gets the readability, cycle, layer and comment rules now and functions of at most 40 lines; the size, naming, `any`, assertion and schema rules reach a file when it is ported to TypeScript, since `.oxlintrc.json` applies them to `**/*.ts`. The Git hooks are the first TypeScript (`scripts/hooks/`): `@types/node` types the `node:` built-ins, and their schema modules (`scripts/hooks/schemas/`) turn the command line, standard input, files and Git's output into typed values with plain parsing, no type guard. Zod comes with the first module that ships.

| Rule | Held by |
| --- | --- |
| Early return: nesting at most 2 deep (2 nested callbacks), complexity at most 8, no `else` after `return`, no lonely `if`, no negated condition with an `else` branch, no nested ternary | `make lint-py`, `make lint-js`, `make lint-rust`, `test.py::TestFlatCommentFreeCode.test_nesting_and_else_after_return_are_errors_in_every_language`, `tests/node/code-rules.test.js::javascript gets the readability rules now and the size and naming rules only when ported` |
| No import cycles | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones`, `tests/node/code-rules.test.js::javascript gets the readability rules now and the size and naming rules only when ported` |
| Small functions and files (TypeScript): a function has at most 30 lines (blank lines not counted), 10 statements and 3 parameters, a file at most 300 lines; JavaScript: a function has at most 40 lines | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones`, `tests/node/code-rules.test.js::javascript gets the readability rules now and the size and naming rules only when ported` |
| Names (TypeScript): at least 3 characters (`id`, `fs`, `os` and `ok` aside; property names follow their data); `i` and `j` only as the counter a `for` header declares, and `_` only as a parameter that is not read, so neither spreads through the code, and none of the vague names or abbreviations `.oxlintrc.json`'s `id-denylist` lists (`data`, `tmp`, `obj`, `val`, `info`, `err`, `msg`, `idx`, `btn` and more). oxlint matches whole names only: an abbreviation inside a longer name (`userMsg`) is left to review, since its `id-match` takes no look-around and it has no `unicorn/prevent-abbreviations` | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones`, `tests/node/code-rules.test.js::hand-written type predicates and JSON parsing live in schema modules, and no require or lint directive gets past the rules` |
| Names say what a value holds or a function does, so the code needs no comment to be read | judgment |
| No `any` (TypeScript): `any` is never written, a value typed `any` (from `JSON.parse` or a library) is never assigned, called, indexed, passed or returned, and an exported function declares its parameter and return types | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones` |
| No type assertions (TypeScript): `x as T`, `<T>x`, `x as unknown as T`, the non-null `x!` and every `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` and `@ts-check` are refused, since each tells the compiler a type it cannot check, so each can lie. `as const` and `satisfies` stay: they check the value against a type instead of overriding the check | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones` |
| A value from outside is `unknown` until a schema module (`**/schemas/**`) checks it: `JSON.parse` (any use of `JSON` but `JSON.stringify`), `localStorage` and `sessionStorage`, `process.argv` and `process.env`, the Tauri bridge (`__TAURI__`, `__TAURI_INTERNALS__`), `message` events and hand-written type predicates (`(v: unknown): v is T`, `asserts v is T`), which can lie as an assertion can, appear only there, next to the Zod schemas | `make lint-js`, `tests/node/code-rules.test.js::every typescript rule fires on its bad sample and nothing fires on the good ones`, `tests/node/code-rules.test.js::hand-written type predicates and JSON parsing live in schema modules, and no require or lint directive gets past the rules` |
| The compiler is strict: `tsconfig.json` sets `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals`, `noUnusedParameters`, no unreachable code or unused labels, `erasableSyntaxOnly` (Node runs the `.ts` files as they are) and `verbatimModuleSyntax` | `make typecheck`, `tests/node/code-rules.test.js::the tsconfig strictness options each refuse their bad sample`, `tests/node/code-rules.test.js::make lint, make ci and pre-commit run the type-aware lint and the type check` |
| Layers: the page script (`packages/cli/src/enhance.js`, minified into `packages/cli/assets/`) imports nothing; Studio (`packages/cli/studio/js/`) imports its own modules only, plus `../../cli/catalogs.js`, which the Studio bundle replaces with a declaration (no `node:` built-in, nothing from the CLI, `scripts/` or `tests/`); the page script and Studio run in the browser, so they read no Node global (`process`, `Buffer`, `require`, `__dirname`, …), which `tsconfig.json`'s Node types would otherwise let TypeScript accept; the CLI (`packages/cli/cli/`) imports its own modules, Studio's and `node:` built-ins; `packages/cli/bin/` imports the CLI only; `scripts/` imports other scripts, `packages/`, `node:` built-ins and the dev tools the rule names (`oxc-minify`); nothing under `packages/` imports from `scripts/`, `tests/` or `apps/`; no package is imported; no `require`, `createRequire` or `import()` of a computed name slips past these rules, and code is `.js` or `.ts` only (no `.mjs`, `.cts`, `.tsx`, …), which the rules match | `make lint-js`, `tests/node/code-rules.test.js::no import crosses a layer boundary, in javascript and typescript`, `tests/node/code-rules.test.js::hand-written type predicates and JSON parsing live in schema modules, and no require or lint directive gets past the rules`, `tests/node/airgap.test.js::cli imports nothing that reaches the network` |
| No comments except `TODO`: lint-disable directives, `@ts-*`, `noqa` and type comments are comments too; a directive that hides behind a `TODO` is refused as well. Shebangs, `make help`'s `## ` and the workflows' `# vX` pin names stay | `make lint-comments`, `test.py::TestFlatCommentFreeCode.test_lint_comments_keeps_only_todo`, `tests/node/code-rules.test.js::hand-written type predicates and JSON parsing live in schema modules, and no require or lint directive gets past the rules` |

## Developer Setup

### Prerequisites

doc-kit itself is Node.js; Rust builds the desktop app, and Python runs the repository's own tooling. What a change needs:

| You change | You need | Checks to run while you work |
| --- | --- | --- |
| The compiler, CLI, Studio, `kit.css`, the docs or the site (`packages/cli/`, `docs/`, `apps/web/`) | Node.js and pnpm, plus Python and uv for the Git hooks (every commit runs `make lint-comments`) and for `make site` | `make test-node`, `make lint-js`, `make site` |
| The desktop app (`apps/desktop/src-tauri/`, `crates/`) | The above, plus the Rust toolchain (and the WebKitGTK headers on Linux) | `make test-rust`, `make lint-rust`, `make studio` |
| `scripts/` | Node.js | `make test-node`, `make lint-js` |
| The Git hooks (`.githooks/`, which run `scripts/hooks/`) | Node.js and pnpm, plus Python for the checks still in `tests/test.py` | `make test-node`, `make test-py`, `make lint-js`, `make typecheck` |
| `tests/test.py` | Python and uv | `make test-py`, `make lint-py` |

`make ci` (which `pre-push` runs) needs all of these:

- **Python 3.11+** — for the repository tooling only (`tests/test.py`); `dockit` itself, `scripts/` and the Git hooks are Node.
- **[`uv`](https://docs.astral.sh/uv/)** — runs the Python dev tools (ruff, uncomment) from `uv.lock`.
- **Rust toolchain** pinned in [`rust-toolchain.toml`](rust-toolchain.toml) (`rustup` installs it on the first `cargo` run).
- **Linux only**: the WebKitGTK headers Tauri builds against, the same list CI installs:
  ```sh
  sudo apt-get install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev
  ```
- **Node.js 26.15.0 or later** (with its `npm`, which `make smoke-installed` packs and installs the package with) and **[pnpm](https://pnpm.io/)** (the version in `package.json`'s `packageManager`) — the JS dev tools from `pnpm-lock.yaml`; the Studio runtime tests run under `node`.
- **Optional: [mise](https://mise.jdx.dev)** — `make test-node-lts` runs the Node tests on the other supported LTS lines (22 and 24; `dockit` supports Node.js 22.24.0 and later). `make ci` leaves it out; the release workflow runs the same tests on Node 22.24.0 and 24.24.0 before publishing.
- **Optional: yarn 1 (through corepack) and [bun](https://bun.sh/)** — `make smoke-installed` also installs the tarball with pnpm, yarn 1 and bun, and skips each one that is not on PATH, saying so.

### Local gates

`make setup` turns on the hooks in `.githooks/`: `pre-commit` runs the test-first gate and the lints and tests the staged files touch, `commit-msg` checks the message, and `pre-push` checks signatures and messages, then runs `make ci`. Each prints what to do when it stops a commit or push.

### Test-first (TDD)

Change behaviour test-first: write the test, see it fail, then make it pass. The `pre-commit` gate wants each implementation (JavaScript or TypeScript) committed with its test and names that test (`.githooks/tdd-gate table` prints the whole map); it checks the commit, so writing the test first is on you. For a behaviour-preserving refactor, the gate prints the mark to set.

### Add a language

Adding a language is a translation, not a code change:

1. Copy `packages/cli/i18n/en.json` to `packages/cli/i18n/<code>.json`, where `<code>` is the language subtag (`de`, `fr`, `pt-BR`).
2. Translate every value. Keep every key and every `{placeholder}`; `language.name` is the language's own name, which Studio's language picker shows, and `page.reader.speechLang` is the voice tag for read-aloud. Keys ending in `.one` and `.other` are the singular and plural forms.
3. Run `make test-node`: `tests/node/i18n.test.js` fails on a missing or extra key or a different placeholder.

Studio, the CLI and generated pages read every file in `packages/cli/i18n/`, and the desktop app embeds them all at build time. Studio follows `navigator.languages` unless the user picks a language in the status bar; the desktop menus, dialogs and errors follow the OS language and then Studio's choice; `dockit` follows `LANGUAGE` (a `:` list), `LC_ALL`, `LC_MESSAGES`, then `LANG`, as the desktop app does, when stdout is a terminal and `CI` is unset, and speaks English to scripts, CI and agents; a generated page takes its reader text from the document's language (`lang:` in the frontmatter, else the detected one), not the reader's. English is the fallback everywhere.

### Maintainer commands

`dockit playground`, `dockit minify` and `dockit bench` build this repository and stay out of `dockit --help`; `make build` runs the first two, and `scripts/minify-js.js`, which minifies the page script and the Studio scripts. Run `make build` after editing `packages/cli/src/enhance.js` or `packages/cli/studio/js/`: built pages, `dockit studio`, the desktop app and the Studio runtime tests run the minified copies. `make dockit ARGS="bench [file.md]"` gives the timings the README quotes. `make bench` times `compileMd` and `dockit html` on the fixed inputs in `tests/fixtures/bench/` (`node tests/node/bench.js --write-inputs` regenerates the two synthetic ones from `small.md.txt`, a copy of `docs/syntax.md`) and prints them against their budgets.

### Releasing (maintainers)

1. `make release V=X.Y.Z` on a clean `main` that matches `origin/main` bumps the manifests, writes the CHANGELOG section (a committed `docs/release-notes/X.Y.Z.md` goes on top), runs `make ci`, commits and tags. `node scripts/release.js --help` lists its options.
2. `git push origin main --follow-tags`: `release.yml` checks the tag, runs the tests and builds a **draft** GitHub Release with the installers, the npm package tarball (`make smoke-installed` packed, installed and ran it), `SHA256SUMS.txt` and provenance.
3. Publish the draft: `release.yml` checks that the tag is on `main` and verifies the npm tarball's checksum and attestation. `publish-npm` then waits in the `npm` environment: approve it on the run page, and it **stages** that tarball on npm through trusted publishing, with provenance. Staged, the version is not installable yet. Approve it on npmjs.com (the package's *Staged Packages* tab, *Approve*) or with `npm stage approve <stage-id>` (`npm stage list doc-kit-studio` lists it, `npm stage download <stage-id>` fetches the tarball to compare with `SHA256SUMS.txt`); both ask for your 2FA. `smoke-npm` waits up to an hour for that approval, then installs the published version from npm and runs it; after an hour it stops and says how to approve, and rerunning the job picks it up. A broken release is fixed under a new tag, since an npm version is immutable.
4. `make promote-stable V=X.Y.Z` moves `stable`, which the plugin marketplace installs, to the tag.

#### npm: first publish (once, by hand)

npm adds a trusted publisher only to a package that exists, so the maintainer publishes a placeholder `0.0.0` once, by hand, then hands publishing to `release.yml`. The npm account has two-factor authentication with a passkey. The placeholder folder holds only a `README.md` that points to this repository and this `package.json`:

```json
{
  "name": "doc-kit-studio",
  "version": "0.0.0",
  "description": "Placeholder that reserves the name. Real releases are published from GitHub Actions with provenance.",
  "license": "MIT",
  "repository": { "type": "git", "url": "git+https://github.com/chaudepark/doc-kit.git" },
  "files": ["README.md"]
}
```

1. `npm login`: sign in in the browser with the passkey.
2. `npm publish` in the placeholder folder.
3. On npmjs.com, open `doc-kit-studio` → *Settings* → *Trusted Publisher* → *GitHub Actions*, and enter user `chaudepark`, repository `doc-kit`, workflow filename `release.yml`, environment `npm`. Leave *npm publish* unticked: `release.yml` only stages (`npm stage publish`), and the version goes live when you approve it with 2FA, so a compromised GitHub account or workflow cannot publish on its own.
4. In the same settings, under *Publishing access*, choose *Require two-factor authentication and disallow bypass 2fa tokens (recommended)*.
5. `npm logout`.
6. Within 2 days, cut the first release through CI ([Releasing](#releasing-maintainers)): an unused trusted publisher expires after 2 days, and step 3 is done again.

After the first release is on npm: `npm login`, `npm deprecate doc-kit-studio@0.0.0 "placeholder"`, `npm logout`.

#### npm: switching the trusted publisher to stage only (once)

The trusted publisher set up for the first release (0.12.0) may `npm publish`. npm cannot edit a trusted publisher, so replace it, on the day you cut the next release (an unused one expires after 2 days):

1. On npmjs.com, open `doc-kit-studio` → *Settings* → *Trusted Publisher*, and delete the GitHub Actions configuration.
2. Add it again as in step 3 above (user `chaudepark`, repository `doc-kit`, workflow `release.yml`, environment `npm`) with *npm publish* unticked. The CLI does the same: `npm trust github doc-kit-studio --file release.yml --repo chaudepark/doc-kit --env npm --allow-stage-publish`.
3. Cut the release ([Releasing](#releasing-maintainers)) and approve the staged version.

Open a pull request with a brief summary, and a before/after screenshot if you changed visuals.
