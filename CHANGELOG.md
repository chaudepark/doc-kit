# Changelog

All notable changes to **doc-kit** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.10.1] - 2026-12-09

The command line is now on PyPI, as **`doc-kit-studio`** (PyPI refuses `doc-kit`, which it reads as the unrelated `dockit`). The command is still `dockit`:

```sh
uv tool install doc-kit-studio
```

Nothing else changes for people using doc-kit. v0.10.0 never reached PyPI: the step that checks a published release's tag failed in the release's own checkout.

### Fixes
- **release**: publish to PyPI as doc-kit-studio, and check a published tag in its own checkout (`1f6b1e3`)

### Documentation
- open CONTRIBUTING and README with make setup and make ci (`da859d2`)

### CI & Build
- run every CI check through a make target that also runs locally (`f392a93`)

## [0.10.0] - 2026-12-09

First public release (beta). doc-kit turns Markdown into one self-contained, accessible HTML page — or a PDF, or a Confluence page — with no network, no dependencies and no build step. Most people will want the **Studio** desktop app; the `dockit` command is for terminals, scripts and AI agents.

### Highlights
- **Studio** (macOS / Windows / Linux): write on the left, see the page on the right. The preview is a real sandbox; opening a folder never grants access to your home folder or a whole disk; links to the web open only after you confirm the full URL.
- **`dockit` for everyone**: type `dockit` in a terminal and pick from a numbered menu. `dockit guide.md` makes `guide.html` next to it. One option (`-o`) in the whole CLI; scripts get no questions and clear exit codes (0 / 1 / 2 / 130).
- **Same output everywhere**: the Studio and the CLI compile Markdown, check readability and convert to and from Confluence identically, checked by a shared spec corpus.
- **Safe by default**: generated pages carry an offline CSP; raw HTML that could run script is shown as text; images are embedded only from the document's own folder; Markdown is never overwritten.

### Moving from the unreleased 0.9 commands
| Before | Now |
|---|---|
| `dockit init [--ja]` | `dockit new` (language follows your locale) |
| `dockit build …`, `dockit wrap …` | `dockit html …` (or just `dockit file.md`) |
| `dockit export --to confluence`, `dockit import` | `dockit confluence` (direction from the file type) |
| `dockit doctor file.md` | `dockit check file.md` |
| `dockit dev` | `dockit preview` |
| `-f`, `-q`, `--no-check`, `--no-toc`, `--port`, `--no-open` | gone: safe defaults; `toc: false` in frontmatter |

### Breaking Changes
- **cli**: seven user commands and one flag; safe defaults instead of switches (#106) (`d76a9f7`)

### Features
- **release**: open the notes with a hand-written intro from docs/release-notes (`d613ee2`)
- **studio**: open external preview links in the browser after a confirmation (#109) (`76c1baf`)
- **core**: check external link URLs strictly before they can be offered (#109) (`a092f4f`)
- **cli**: tell a person at the terminal what was written, in their language (#106) (`c5dc395`)
- **cli**: plain dockit at a terminal opens a numbered menu (#106) (`5b31ca8`)
- **css**: follow the OS colour scheme until the reader picks a theme (#92) (`d105f57`)
- **studio**: open workspace Markdown links from the preview; glide to headings (#109) (`5a678cc`)
- **release**: require release notes, never re-release a tag, smoke-test PyPI (`3f7fb6f`)

### Fixes
- **desktop**: give the native menus the Studio's Japanese labels (#90) (`2ca798c`)
- **css**: print closed details and one light, audited palette (#91) (`151f5ac`)
- **desktop**: read BOM-marked UTF-16, refuse other non-UTF-8, and report out-of-scope search (#87) (`2af6e5d`)
- **studio**: copy by hand when the clipboard is refused; explain folder drops (#88) (`3224e84`)
- **a11y**: make the Studio UI work from the keyboard (#89) (`54302be`)
- **studio**: tell the user when saving, opening or exporting fails (#87) (`37d8f74`)
- **studio**: place find, line jump and slash menu by measured wrapped lines (#85) (`bd86379`)
- **studio**: group undo steps by the typed text, not the document's end (#82) (`0c26543`)
- **studio**: keep the preview's page script current after live edits (#84) (`6eab91b`)
- **security**: make the Studio preview an opaque-origin sandbox (#79) (`263fc34`)
- **compiler**: link titles, parentheses in URLs, ***both***, table pipes; document the subset (#59) (`3234956`)
- **confluence**: keep lists, nesting, images, links, tasks and cells on import (#71) (`64d4d00`)
- **confluence**: export images, nested lists, tables after text and more (#70) (`4a9e746`)
- **check**: audit every theme token, fail on nothing found, widen the offline gate (#73) (`24a4bea`)
- **cli**: one-line errors, honest pdf results, strings safe from the minifier (#76) (`e40c552`)
- **dev**: keep live reload going after a save that does not build (#75) (`57c9174`)
- **compiler**: keep everything inside :::steps, :::cards and :::picker (#69) (`a23b0af`)
- **compiler**: split glossary entries at the first colon of either width (#68) (`67e7c8a`)
- **compiler**: h5/h6, closing hashes, one h1, no id clashes with the page (#67) (`efc0af3`)
- **compiler**: read code fences inside directives; warn on directive mistakes (#66) (`8473434`)
- **compiler**: keep a list across blank lines, honour its start number (#65) (`d7620aa`)
- **compiler**: read documented frontmatter comments; only a whole --- line closes it (#63) (`c91b2c8`)
- **security**: keep escaped Confluence text as text through import (#64) (`a6506f6`)
- **compiler**: escape document text exactly once on every path (#61) (`aa50a81`)
- **security**: read local images only inside the document's folder (#74) (`8aa681c`)
- **security**: close markup injection paths in generated pages (#64) (`20e7eeb`)
- **desktop**: name the whole path when an OS open fails (#98) (`a4d3b25`)
- **security**: narrow and replace desktop workspace grants (#96) (`7a58bc7`)
- **desktop**: walk and search folders off the main thread, within bounds (#98) (`de34bc6`)
- **desktop**: open OS-sent paths once, survive non-UTF-8 arguments (#104) (`ad94821`)
- **build**: link sibling .md files as pages when built elsewhere; check _site links (#54) (`78cb04d`)
- **studio**: export to and import from Confluence like the CLI (#52) (`5b5d4a1`)
- **studio**: give the same Doctor score and findings as dockit doctor (#52) (`b6771e9`)
- read headings with & correctly in their aria-labels (#52) (`b2590fe`)
- keep & in link and inline image URLs instead of escaping it twice (#52) (`3176252`)
- **studio**: match the CLI's directive nesting, language detection and frontmatter (#52) (`5df2702`)
- **studio**: pass raw HTML blocks through like the CLI, unless they can run script (#52) (`e57c60e`)
- **studio**: render picker, cards, lead, how, vals, home, view and section like the CLI (#52) (`e379ede`)
- **studio**: lay out tables like the CLI (#52) (`88d0d74`)
- **studio**: nest lists and join continuation lines like the CLI (#52) (`4946fbe`)
- **studio**: render ~~~ fences and fence closing like the CLI (#52) (`8ff0419`)
- **studio**: render horizontal rules and blockquotes like the CLI (#52) (`1544931`)
- **studio**: render inline markup and images like the CLI (#52) (`30293cc`)
- **studio**: render directive titles, landmarks and flow diagrams like the CLI (#52) (`e9fe75b`)
- **studio**: render headings, the h1 and the page title like the CLI (#52) (`a2b3483`)
- **security**: enforce loopback Host and Origin checks in dockit dev server (#111) (`4e8c433`)
- **compiler**: normalize NUL, UTF-8 BOM, and CR/CRLF across CLI and Studio JS (`e196a02`)
- **security**: deny hidden subdirectories in AuthorizedScope::authorize_dir (`4c5a4be`)
- **studio**: prevent infinite loop on stray ::: lines and align CLI parity (#107) (`eb3749f`)
- **security**: block nested Studio preview navigation via CSP, JS, and Tauri guard (#97) (`2eda95f`)
- **ci**: isolate TestReleaseAutomation from Cargo registry cache and validate --since (`b91a5fe`)

### Performance
- **compiler**: keep long runs of "[" and unclosed tags linear in both compilers (#110) (`ec508a3`)

### Refactoring
- **studio**: share one link check and one entity decoder in the compiler (#52) (`78ebfce`)
- **cli**: split dockit into the doc_kit package (`65a8ecd`)
- **studio**: drive buttons, menus, shortcuts and palette from one command table (#53) (`0605b48`)

### Documentation
- **release**: write the intro to the v0.10.0 release notes (`3dd734b`)
- lead with Studio and the dockit menu; seven commands, one flag (#106) (`37e9c89`)
- say what the millisecond figures measure; bench times a whole run (#58) (`16eb4b4`)
- **contributing**: list every tool make ci needs; fix desktop README drift (#57) (`f3abffa`)
- **security**: say where to report, and claim only what checks hold (#56) (`58481aa`)
- **syntax**: bring the English guide up to the Japanese one (#55) (`8b9e4a5`)
- point the repository map and references at doc_kit/ (`a6042f3`)
- **contributing**: keep one list of rules, each held by a named check (`5e5bb0a`)

### CI & Build
- drop the benchmark nobody asserts on, and hold the CI tidy-ups (#48) (`ca32799`)
- pin every action in every workflow to a commit SHA (#46) (`59682b0`)
- **python**: require setuptools>=77 for the SPDX license string (#47) (`8a0f1f7`)
- **make**: run the Python suites on the floor Python in make ci (`1979567`)
- **release**: build releases only for a tag, a published release or by hand (`9db1ddd`)

### Tests
- **studio**: ratchet the Studio JS gap from the Python compiler (#52) (`b2ead0b`)
- **cli**: tighten assertions, cover missing CLI/unit paths, and add shared spec corpus (#77) (`d1d6299`)
- **desktop**: expand dockit-core unit tests and add JS-Rust IPC contract checks (#102) (`d009780`)
- **invariants**: enforce clippy env-guard, CLI docstring parity, and airgap script (`1988b08`)
- **security**: enforce zero-dep, air-gap, and storage invariants in CI (`7274a06`)

### Maintenance
- remove dead CSS and Python leftovers; document what stays (#50) (`a573bce`)
- **desktop**: drop mobile scaffolding, unused deps, permissions and icon (#103) (`6de25a8`)
- **gitignore**: list only what this repo generates (#49) (`f578398`)
- **hooks**: refuse unsigned commits before they are pushed (`966761b`)
- **hooks**: gate every commit and push locally, for everyone (`5fe31ea`)
- **hooks**: enforce test-first commits for AI agents with a TDD gate (`c06670c`)
- **context**: trim CLAUDE.md to 291B and move 2-pane dev tools out of repo (`4e46f39`)
- **plugin**: pin Claude Code marketplace source to stable ref (`f612d7e`)

## [0.9.0] - 2026-12-07 (Pre-release)

Pre-release working baseline ahead of the public `v1.0.0` OSS release.

### Breaking Changes
- **Consolidated Claude Code skills**: Removed 7 legacy standalone skills (`d2-diagram`, `d2-slides`, `explainer`, `explainer-book`, `first-reader`, `picture-manual`, `yomiyasu`) in favor of the unified `doc-kit` skill (`skills/doc-kit/`). Users upgrading from pre-v1 installs should reinstall the `doc-kit` plugin.
- **Version reset (`3.0.0` → `0.9.0`)**: Reset unpublished pre-OSS working version to `0.9.0` across `Cargo.toml`, `pyproject.toml`, `.claude-plugin/plugin.json`, and `Cargo.lock` ahead of `v1.0.0`.

### Security & Stability
- Hardened `dockit studio` loopback HTTP server (`X-Dockit-Token`, `Host`/`Origin` checks, `frame-ancestors 'none'`, `.md`/`.markdown` symlink-free scope, UTF-8 surrogate validation).
- Hardened compiler against NUL placeholder forgery and nested URL attribute injection across Python and Studio JS compilers.
- Hardened Rust `AuthorizedScope` (`AuthorizedPath` newtype, symlink write rejection, parent canonicalization + Unix `(dev, ino)` verification, atomic `tmp + sync_all + rename` saves with permission and `birthtime` preservation).
- Fixed desktop WebView CSP inline preview rendering while retaining `script-src` SHA-256 hash protection.
- Added unsaved-changes guards (`DirtyGuard`, `CloseRequested`, `Cmd+Q`, browser `beforeunload`), IME composition guards across all Studio shortcuts, save-target isolation (`setDocument`), CLI input-overwrite and book-collision guards, and mixed/ordered task list parity.

### Release & CI Infrastructure
- Packaged `studio/` into the Python wheel (`dockit_pkg._studio`) and added outside-checkout CLI smoke tests.
- Stopped tracking ~2.5 MB of generated HTML artifacts; unified local, pre-commit, and CI gates in `Makefile` (`make ci`) with pinned Rust (`1.100.1`) and Ruff (`0.17.6`).
- Added 3-OS Rust CI matrix (Ubuntu / macOS / Windows), CI-gated GitHub Pages deploys with automatic retry, and hardened unified `release.yml` (crates.io-verified `tauri-cli 2.13.0`, SHA-pinned Actions, `SHA256SUMS.txt`, SLSA build provenance, PyPI Trusted Publishing, and `stable` ref advancement).
