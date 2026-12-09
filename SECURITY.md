# Security & Air-Gap Architecture (`doc-kit` / `doc-kit Studio`)

`doc-kit` and the **doc-kit Studio** desktop app are designed for **high-security, client-owned, and air-gapped enterprise environments** (including confidential internal documentation and Confluence exports).

## Reporting a vulnerability

Please report security issues privately through GitHub: **[Report a vulnerability](https://github.com/chaudepark/doc-kit/security/advisories/new)** (Security tab → *Report a vulnerability*). Do not open a public issue or pull request for an unfixed vulnerability. Include the affected version or commit, the component (CLI, `dockit studio`, Studio JS, desktop app), steps to reproduce, and the impact you see. The report stays private between you and the maintainer until a fix is released and the advisory is published.

## Core Security Guarantees

### 1. Zero Outbound Network Traffic (100% Air-Gapped)
- **No network crates in the shipped desktop builds**: for the four shipped desktop targets (`aarch64-apple-darwin`, `x86_64-apple-darwin`, `x86_64-unknown-linux-gnu`, `x86_64-pc-windows-msvc`), the normal and build dependency trees of `doc-kit-studio` contain no HTTP client, TLS stack or socket crate (`reqwest`, `hyper`, `ureq`, `curl`, `h2`, `rustls`, `native-tls`, `openssl`, `socket2`, `mio`), no `tokio` `net` feature, and no `tauri-plugin-http`, `tauri-plugin-updater` or `tauri-plugin-shell`; there are no analytics, crash reporters or auto-update checks. `desktop/scripts/check-airgap-deps.py` holds this on every `make lint-rust` (and so every `make ci`).
  - `Cargo.lock` does list `reqwest`: `tauri` pulls it in for its Android and iOS targets only, which doc-kit does not build or ship (`cargo tree -i reqwest -p doc-kit-studio -e normal --target <triple>` is empty for the four desktop targets above).
  - `tauri-plugin-fs` is compiled as a dependency of `tauri-plugin-dialog` but never registered as a plugin, so the WebView has no `fs` commands; file access goes only through the commands in section 3.
  - `tauri-plugin-opener` is compiled so that `open_external_url` (below) can hand one user-confirmed `http(s)` URL to the OS default browser; the browser makes that request, doc-kit itself opens no connection. It is never registered as a plugin and `capabilities/default.json` grants the WebView no permission, so the WebView has no opener commands; Rust calls only its `open_url` function, which launches the browser through the OS (`ShellExecuteW` on Windows, `open` on macOS, `xdg-open` and friends on Linux, each with the URL as one argument, never through a shell). On Linux it also brings `zbus` (a D-Bus client on the local session bus) for its reveal-in-folder function, which doc-kit never calls. `check-airgap-deps.py` still finds none of the crates above.
- **External links open only in the user's own browser, after a confirmation** (#109; `crates/dockit-core/src/external.rs` and `test.py::TestArchitectureInvariants.test_external_links_open_only_after_the_rust_check_and_a_native_confirm`): `open_external_url` treats the string from the WebView as untrusted and checks it in Rust first. It accepts only an absolute `http://` / `https://` URL as typed (no lenient `https:host` or `http:///host` forms) with a host, and refuses user info (`user:pass@`), control, whitespace, invisible and bidirectional-override characters (such as U+202E) and `\` anywhere, and anything over 2048 bytes before or after normalization. One confirmation can be open at a time (a page cannot stack dialogs). The native dialog (「外部リンクを開きますか？」) shows the whole URL, never shortened, in its normalized ASCII form: the host in punycode (`xn--…`, so a look-alike host such as a Cyrillic `а` in `apple.com` is visible) and every other non-ASCII character percent-encoded. Its first button, the one Return picks on macOS and Windows, is 「キャンセル」; only the answer 「開く」 opens exactly the URL that was shown, and any other answer (Escape, closing the dialog) opens nothing. A refusal or failure comes back to Studio as a notice.
- **Strict WebView Content-Security-Policy** ([tauri.conf.json](desktop/src-tauri/tauri.conf.json)):
  ```text
  default-src 'none';
  script-src 'self' 'unsafe-inline';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  font-src 'self' data:;
  connect-src ipc: http://ipc.localhost;
  frame-src 'none';
  object-src 'none';
  media-src 'none';
  base-uri 'none';
  form-action 'none'
  ```
  Even if a pasted Markdown or imported Confluence document references an external image (`![](https://...)`), font, or tracking pixel, the OS WebView blocks the outbound request completely.
  - `dangerousDisableAssetCspModification` is explicitly scoped to `["style-src"]` (never `true` or `"script-src"`): Tauri's automatic `style-src` nonce injection is disabled so dynamically generated `<style>` blocks inside the `srcdoc` live preview inherit `style-src 'self' 'unsafe-inline'`, while Tauri's automatic `script-src` SHA-256 hash protection remains active so arbitrary inline event handlers stay blocked.
- **Sandboxed Live Preview `<iframe>`** (held by `test_formats.py::TestAllDocumentFormats.test_studio_preview_is_an_opaque_sandbox_that_still_syncs_in_headless_chrome` and `test_studio_preview_messages_are_checked_and_narrow`):
  - `sandbox="allow-scripts allow-modals"` without `allow-same-origin`: the preview document gets an opaque origin, so even script running inside it cannot read or change Studio's DOM, cannot reach Studio's `localStorage`, and cannot call the desktop bridge (`__TAURI_INTERNALS__`); every such access throws a `SecurityError`. `allow-modals` is there for **PDF として印刷**; `allow="clipboard-write"` keeps the code-block copy buttons working; `referrerpolicy="no-referrer"`.
  - Each preview load carries its own `<meta http-equiv="Content-Security-Policy">` with `default-src 'none'`, `script-src 'nonce-<random per load>'` (no `'unsafe-inline'`: inline event handlers, `eval` and scripts without the nonce are blocked), `connect-src 'none'`, `img-src data:`, `form-action 'none'` and `base-uri 'none'`. Only two scripts carry the nonce: the page script (the kit JS) and the preview bridge (`#pv-bridge` in [index.html](doc_kit/studio/index.html)). In the desktop app the preview also inherits the window CSP above, which admits these two scripts by the SHA-256 hashes the Tauri build adds for them.
  - Studio and the preview talk only by `postMessage`. Studio reads a message only when it comes from its own preview frame (`event.source`), from an opaque origin (`event.origin === "null"`), with the current load's random session id, and with one of four shapes: `ready`, `scroll` (a number), `link` (a string of at most 2049 characters: one past Studio's 2048 limit, so an over-long link is refused rather than cut into a different URL) and `store` (the page script's own `dk-theme` / `dk-scale` / `dk-depth` / `dk-chk:` keys, bounded in size and count). Studio sends scroll positions, body patches and a print request back.
  - The page script's settings and checklist ticks are kept in Studio's memory for the session only (the bridge gives the page an in-memory `localStorage`); they are never written to browser storage and are gone when Studio closes.
  - Clicking or middle-clicking any link inside the preview is intercepted in capture phase and the frame never navigates: `#fragment` links scroll in place; an external (`http(s):`) link never navigates the preview or the Studio window, so confidential sessions never load the internet or nested Studio instances inside Studio: the desktop app passes it as written to `open_external_url` (above), and the browser host (`dockit studio`, the playground) runs the same checks in JS, shows the whole normalized URL in Studio's own dialog with 「キャンセル」 focused, one at a time, and only 「開く」 opens it with `window.open(url, "_blank", "noopener,noreferrer")` (`test_formats.py::TestAllDocumentFormats.test_studio_external_links_ask_before_a_new_tab_in_the_browser_host`, `test_studio_external_link_asks_then_opens_a_new_tab_in_headless_chrome`); a link with any other scheme (`mailto:`, `file:`, `javascript:`, …) is not followed and Studio shows a notice; a relative link to a `.md` / `.markdown` file that the open workspace's file list holds opens that file in Studio (after the unsaved-changes question), and the desktop app reads it through `read_text_file` and `AuthorizedScope` like any other open. Every other link is not followed (`test_formats.py::TestAllDocumentFormats.test_studio_preview_links_to_workspace_markdown_open_in_studio`). Tauri desktop additionally enforces `frame-src 'none'` and a main-frame `on_navigation` allowlist.

### 2. Zero Credentials & Local-Only Confluence Conversion
- `doc-kit` **never** connects to Atlassian Confluence APIs and **never** requests, stores, or transmits Atlassian API tokens, passwords, cookies, or OAuth credentials.
- `dockit confluence`, in both directions (as well as Studio's Confluence Copy / Import), performs **100% local in-memory XHTML/Markdown conversion** only.

### 3. Least-Privilege Filesystem Sandbox (`AuthorizedScope`)
- Implemented and unit-tested in pure Rust ([crates/dockit-core/src/scope.rs](crates/dockit-core/src/scope.rs)) and enforced on every command that takes a path from the WebView in [desktop/src-tauri/src/commands.rs](desktop/src-tauri/src/commands.rs):
  - The WebView never supplies a path that is used unchecked. Commands that do **not** go through an existing grant are the ones that create it, from a path the user gave the OS rather than the WebView: `pick_open_file`, `pick_open_folder` and `pick_save_file` take the path from the native dialog and grant it; `get_initial_target` grants the file or folder from the launch argument or an OS open event (Dock / file association). `pick_save_html` writes the exported HTML only to the path the user picks in the native save dialog, atomically and without granting it. `set_dirty_state`, `confirm_discard_unsaved` and `open_external_url` (section 1) touch no files.
  - `read_text_file`, `write_text_file`, and `search_in_folder` take a path from the WebView and authorize into a canonicalized `AuthorizedPath` token and perform I/O exclusively on that canonical path via `read_verified` / `write_verified`, **rejecting any file or directory outside paths explicitly granted by the user** via OS-native dialogs, OS drag-and-drop, macOS Dock drops, or CLI arguments.
  - **Symlink defense & atomic saves**: Write targets reject final-component symlinks (including dangling symlinks) via `symlink_metadata`, write atomically to a sibling temporary file + `sync_all` + identity/parent re-verification + `rename` (or `hard_link` for new files), verify `(dev, ino)` on Unix plus post-open parent canonicalization on reads and in-place fallbacks, and skip all symlinked files/directories during workspace scanning/search (`list_markdown` / `search_files`), which run off the UI thread and are bounded in depth, entries, time and bytes (files over 8 MB are neither opened nor searched).
  - **Hidden dotfiles and dot-directories** (`.env`, `.ssh`, `.aws`, `.git`, `.npmrc`, etc.) are unconditionally denied even inside an opened workspace folder.
  - **Narrow, replaceable workspace grants**: a filesystem, drive or volume root, the home folder, and any folder containing it are refused as a workspace (open a folder inside it). A workspace grants document files only (`.md`, `.markdown`, `.txt`, `.html`, `.htm`, `.xml`); anything else under it (`Makefile`, scripts, `package.json`) is reachable only when the user picks that file. Opening another folder replaces every earlier grant, and a drop or Finder open asks about unsaved edits before it does.
  - Arbitrary paths such as `~/.ssh/id_rsa`, `~/.aws/credentials`, or browser profiles cannot be read or written from the WebView.
  - **Residual risk**: Without `unsafe` OS-specific directory-descriptor APIs or external dependencies, a concurrent local attacker who swaps an intermediate parent directory to a symlink between path verification and file creation remains a residual local race condition (in which a temporary file may briefly be written before post-write parent verification rejects the save and removes it).

### 4. Zero Hidden Plaintext Copies on Desktop
- In Desktop mode (`doc-kit Studio`), **opened document contents and workspace folder paths are never written to `localStorage`** (and any legacy keys are purged on launch).
- Only non-sensitive UI geometry (`--side-w`, `--split-ratio`, `--ed-size`) is stored in WebView preferences.
- The preview's own settings (theme, text size, depth) and checklist ticks stay in memory for the session; the preview cannot reach `localStorage` at all (see section 1).
- Files are written **only** to the exact path explicitly chosen or saved by the user (`⌘S` / `⇧⌘S`).

### 5. XSS / Script Scheme Protection
- Both the Studio live compiler ([doc_kit/studio/js/compiler.js](doc_kit/studio/js/compiler.js)) and Python CLI compiler ([doc_kit/markdown.py](doc_kit/markdown.py)) neutralize `javascript:`, `vbscript:`, `data:`, and `file:` link schemes, and the same schemes in image sources (`data:image/…` images stay).
- Raw HTML in a document (blocks such as `<div>`, `<section>`, `<svg>`, and inline `<span>`, `<kbd>`, `<svg>`, `<ruby>`) passes through only when it holds nothing that can run script: an `on…=` event-handler attribute, a script-capable element (`<script>`, `<iframe>`, `<object>`, `<form>`, `<meta>`, …), a `javascript:`/`vbscript:` URL (even entity-encoded), a non-image `data:` URL, `srcdoc`, `formaction` or `@import` makes both compilers show it as text instead. A local SVG image that fails the same test is embedded as an `<img>` (where its scripts never run) instead of inline.
- **Local images are confined to the document's folder** (`dockit html` / `preview` / `pdf`): an image is embedded only when its path is relative, has no `..` segment, resolves (symlinks followed) inside the Markdown file's own folder tree, has an image extension (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.svg`), is at most 5 MB, and its bytes are a PNG, JPEG, GIF, WebP, AVIF or SVG image. Anything else is never read: the page keeps the alt text and the path is named in a warning on stderr, never echoed into the page. Studio applies the same path rule (it reads no image files at all).
- Text that ends up in the page's JSON data island (`<script id="dk-data">`: glossary, tips, search) has every `<` written as `<`, so no document text can close or comment out the island.
- Every page `dockit html` writes (from Markdown or a wrapped HTML fragment) carries a `<meta http-equiv="Content-Security-Policy">` (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`), so the browser itself refuses any network load the page might still name.
- Every page `dockit html` writes is checked as it is written (and any page can be checked again with `dockit check`) to contain zero external `<script>`, `<link>`, `@import`, remote asset URLs (including SVG `<image>`/`<use>` references, `ping`, form actions and `url()` in style attributes) or network calls in inline scripts, and no event-handler attribute or `javascript:`/`vbscript:` URL.

### 6. Local Studio Server (`dockit studio`) Origin & Token Isolation
- `dockit studio` binds strictly to `127.0.0.1`, generates a per-launch random `X-Dockit-Token`, enforces `Host` (`127.0.0.1:<port>` / `localhost:<port>`) and `Origin` checks on every request, sets `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` on HTML responses, requires `Content-Type: application/json` on writes, and restricts both reads and writes to existing non-hidden, non-symlink `.md` / `.markdown` files under the launched root.
- **Residual risk**: The threat model for `dockit studio` is cross-origin web attackers (CSRF, DNS rebinding, clickjacking). Another local process or user on the same machine with loopback access can fetch `GET /` directly and read the embedded token; use the native **doc-kit Studio** desktop app when local multi-user isolation is required.

### 7. Release Integrity, Checksums & Build Provenance
- **Zero-Node, crates.io-verified bundler**: `.github/workflows/release.yml` compiles pinned `tauri-cli` from crates.io source (`cargo install tauri-cli --version 2.13.0 --locked`) on cache miss and restores the cached binary (keyed by `tauri-cli` version, OS, arch, and Rust toolchain, populated by tag and manual runs) on cache hit, with zero Node.js or third-party binary installers.
- **Least-privilege & SHA-pinned workflows**: Every GitHub Action in every workflow (`test.yml`, `pages.yml`, `release.yml`) is pinned to an immutable 40-character commit SHA, one pin per action. In `release.yml`, top-level permissions are `contents: read`, and write/OIDC permissions are scoped strictly to two release jobs:
  - `publish-draft` (`push` of `v*` tag): `contents: write`, `id-token: write`, `attestations: write` (creates/updates draft GitHub Release only; never `--clobber`).
  - `publish-pypi` (`release: published` + `vars.ENABLE_PYPI_PUBLISH == 'true'` + `pypi` environment): `id-token: write` only (publishes `.whl`/`.tar.gz` verified by both `SHA256SUMS.txt` and `gh attestation verify` via OIDC Trusted Publishing, zero stored secrets).
- **Dependency updates**: Dependabot alerts and security updates are enabled for Cargo and GitHub Actions; routine version-update PRs are deliberately off to keep PRs and CI runs few, so action pins and the Rust toolchain are bumped by hand.
- **Tag & immutability gates**: Tag builds verify that the tagged commit is an ancestor of `origin/main` and matches `Cargo.toml`, `pyproject.toml`, `.claude-plugin/plugin.json`, and `Cargo.lock`, run the test suite before building, and never pass `--clobber` when uploading release assets.
- **Checksums & SLSA provenance**: Tag releases generate `SHA256SUMS.txt` (covering all 5 desktop bundles plus `.whl` and `.tar.gz`) and attach GitHub SLSA Build Provenance attestations (`actions/attest-build-provenance`), verifiable offline via `shasum -a 256` and online via `gh attestation verify <file> --owner chaudepark`.
- **Signing status**: macOS release bundles use ad-hoc signing (`signingIdentity: "-"`) and are not notarized with an Apple Developer ID (and Windows `.exe` installers are unsigned); verify downloaded binaries with `SHA256SUMS.txt` / `gh attestation verify` before opening.

## Self-Audit & Verification Commands

Security reviewers can verify all guarantees directly from source:

```sh
# 1. Verify Rust path sandbox, domain tests, and zero unsafe code
cargo test -p dockit-core
cargo clippy --workspace --all-targets -- -D warnings

# 2. Verify Python compiler, XSS link sanitization, CSP, and offline HTML gates
python3 tests/test.py

# 3. Check the full (transitive) desktop dependency trees of all four shipped targets
#    for network / TLS / socket crates (also run by `make lint-rust`)
python3 desktop/scripts/check-airgap-deps.py
```
