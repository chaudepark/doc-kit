# Security

doc-kit (the `dockit` CLI, `dockit studio` and the **doc-kit Studio** desktop app) is built for confidential documents on machines that may have no network. Each guarantee below names the check that holds it; where this page and the check disagree, the check is right and this page is the bug.

## Reporting a vulnerability

Please report security issues privately through GitHub: **[Report a vulnerability](https://github.com/chaudepark/doc-kit/security/advisories/new)** (Security tab → *Report a vulnerability*). Do not open a public issue or pull request for an unfixed vulnerability. Include the affected version or commit, the component (CLI, `dockit studio`, Studio JS, desktop app), steps to reproduce, and the impact you see. The report stays private between you and the maintainer until a fix is released and the advisory is published.

## Guarantees

### 1. No outbound network

- **No network crates in the shipped desktop builds**: no HTTP client, TLS stack or socket crate, no `tokio` `net` feature, and no HTTP, updater or shell plugin in any shipped desktop target. `python3 desktop/scripts/check-airgap-deps.py` names the crates and targets and runs in `make lint-rust`. There are no analytics, crash reporters or update checks.
  - `Cargo.lock` does list `reqwest`: `tauri` pulls it in for Android and iOS only, which doc-kit does not build.
  - `tauri-plugin-fs` and `tauri-plugin-opener` are compiled but never registered, and `capabilities/default.json` grants the WebView no permission. Rust calls the opener's `open_url` only for a link the user confirmed (below); the browser makes that request, doc-kit opens no connection.
- **The CLI and Studio JS reach no network**: `tests/node/airgap.test.js::cli imports nothing that reaches the network`, `test_studio_js_airgap_network_and_storage_static_contract`.
- **External links open only in the user's own browser, after a confirmation** that shows the whole normalized URL (host in punycode), with 「キャンセル」 as the default answer and one dialog at a time. Only an absolute `http(s)` URL of at most 2048 bytes, with no user info and no control, invisible or bidirectional characters, passes: `crates/dockit-core/src/external.rs`, `test_external_links_open_only_after_the_rust_check_and_a_native_confirm`.
- **Desktop WebView CSP**: `default-src 'none'` and no remote source, in `desktop/src-tauri/tauri.conf.json` (`app.security.csp`): `test_desktop_tauri_security_csp_and_bundle_assets`. `dangerousDisableAssetCspModification` is `["style-src"]` only, so preview `<style>` blocks work while Tauri still hashes every inline script.
- **The live preview is an opaque-origin sandbox** (no `allow-same-origin`) with its own per-load nonce CSP and `connect-src 'none'`: script in a document cannot reach Studio's DOM, storage or the desktop bridge. Studio accepts a `postMessage` only from its own frame, origin `"null"`, the current session id and four known shapes. The bridge cuts a link to 2049 characters and Studio refuses an external link over 2048, so a long link is refused rather than cut into a different URL. The preview's settings and checklist ticks live in memory for the session: `tests/node/compiler-spec.test.js::studio preview messages are checked and narrow`.
- **A link in the preview never navigates it**: a `#fragment` scrolls, an `http(s)` link asks as above, a `.md` link to a file in the open workspace opens in Studio through `AuthorizedScope`, and anything else is refused with a notice: `tests/node/studio-runtime.test.js::studio external links ask before a new tab in the browser host`, `tests/node/studio-runtime.test.js::studio preview links to workspace markdown open in studio`.

### 2. No credentials

doc-kit never asks for, stores or sends a token, password, cookie or OAuth credential.

### 3. Desktop file access (`AuthorizedScope`)

- Every desktop command that takes a path from the WebView authorizes it through `AuthorizedScope` (`crates/dockit-core/src/scope.rs`) before any I/O: `test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope`. Grants come only from paths the user gave the OS: a native dialog, a drop, a Dock or file-association open, or a launch argument.
- A workspace grants the document files (`.md`, `.markdown`, `.txt`) below its root, except inside hidden files and folders (`.env`, `.ssh`, `.git`, …); a hidden file or folder the user picks directly is granted. A filesystem, drive or volume root, the home folder and any folder containing it are refused as a workspace. Opening another folder replaces every earlier grant.
- Writes refuse a symlinked target and replace the file atomically; scans skip symlinks and are bounded in depth, entries, time and size.
- **Residual risk**: without `unsafe` directory-descriptor APIs, a concurrent local attacker who swaps a parent directory for a symlink between the check and the write can race a save; a temporary file may briefly be written before the post-write check refuses the save and removes it.

### 4. No plaintext copies on desktop

Document contents and workspace paths are never written to `localStorage` (old keys are removed at launch); only panel sizes are: `tests/node/studio-runtime.test.js::desktop localstorage never stores drafts or paths`, `test_studio_js_airgap_network_and_storage_static_contract`.

### 5. Pages `dockit html` writes

- The CLI and Studio neutralize `javascript:`, `vbscript:`, `data:` (except `data:image/`) and `file:` in links and images, and show raw HTML that could run script as text: `tests/node/guards.test.js::links and images neutralize all dangerous uri schemes`, `tests/node/studio-runtime.test.js::studio js blocks all dangerous uri schemes`, `tests/node/studio-runtime.test.js::studio js and the cli share one sanitization`.
- A local image is read only when its path is relative, has no `..`, resolves inside the Markdown file's folder tree, and names an image file of at most 5 MB whose bytes are an image. A refused image is never read: the page keeps its alt text and stderr names the path. A path that passes these rules but names no file stays an `<img src>`, which the page check then fails (exit 1): `tests/node/compiler.test.js::local images are confined to the source tree`, `tests/spec/27-image-local-confinement.md`.
- Document text in the page's JSON data island has every `<` written as `<`, so it cannot close the `<script>`.
- Every page carries a Content-Security-Policy `<meta>` (`doc_kit/studio/js/compiler.js`) that refuses network loads, and is checked as it is written for external assets, event-handler attributes and script URLs (`dockit check` runs the same check): `tests/node/compiler.test.js::security and consistency gates refuse bad pages`.

### 6. `dockit studio` and `dockit preview`

Both listen on `127.0.0.1` only, with a per-launch token and `Host` and `Origin` checks. Studio refuses to be framed and reads or writes only existing non-hidden, non-symlink `.md` / `.markdown` files under the folder it was started in: `tests/node/servers.test.js`.

**Residual risk**: the threat model is a web page in another origin (CSRF, DNS rebinding, clickjacking). Another process or user on the same machine can fetch `GET /` and read the token; use the desktop app when local users must be kept apart.

### 7. Releases

- Every action in every workflow is pinned to a commit SHA; `release.yml` defaults to a read-only token; only `publish-draft` gets write scopes, and `publish-npm` gets `id-token: write` and nothing else: `test_every_workflow_pins_every_action_to_one_commit_sha`, `test_only_publish_draft_and_publish_npm_get_a_write_scope_in_release_yml`.
- A tag build checks that the tagged commit is on `main` and the manifests agree (`make check-release-tag`), tests before it builds, and never overwrites a release asset.
- **npm: trusted publishing only.** The npm package is published by `publish-npm` in `release.yml`, with a short-lived OIDC credential that npm accepts only from that workflow file in the `npm` environment of this repository. No npm token is stored in the repository or its secrets, and the package refuses publishing with a token. `publish-npm` runs after a release is published and `verify-published-release` has checked that the tag is on `main` and that the tarball matches `SHA256SUMS.txt` and its SLSA attestation; it then waits in the `npm` environment for the maintainer's approval (only `v*` tags may deploy there). It checks out no code, installs nothing, restores no cache, checks the tarball against `SHA256SUMS.txt` and the tag again, and runs `npm publish --ignore-scripts --provenance`, so the registry shows where the package was built: `test_publish_npm_installs_nothing_and_publishes_only_the_checksummed_tarball`. `smoke-npm` then installs that version from npm, runs it, and checks that npm serves the released bytes with provenance: `test_smoke_npm_installs_the_published_version_from_the_registry_and_runs_it`.
- The npm package declares no dependencies and no scripts, so installing it runs nothing, and ships only its `files` allowlist: `tests/node/package.test.js::the npm package declares a bin, an engine and a files allowlist, and nothing that runs on install`, `tests/node/package.test.js::npm pack takes exactly the files the CLI loads and the Studio page it serves`.
- The maintainer's npm settings, set by hand and checked by no test: two-factor authentication with a passkey; the package's publishing access set to *Require two-factor authentication and disallow bypass 2fa tokens (recommended)*; one trusted publisher (user `chaudepark`, repository `doc-kit`, workflow `release.yml`, environment `npm`) allowed to `npm publish`. [CONTRIBUTING.md](CONTRIBUTING.md#npm-first-publish-once-by-hand) records how they were set.
- Every installer and the npm package tarball are listed in `SHA256SUMS.txt` and has a SLSA build provenance attestation; [desktop/README.md](desktop/README.md#verifying-official-downloads) shows how to verify a download.
- macOS bundles are ad-hoc signed and not notarized; Windows installers are unsigned.
- Renovate (`renovate.json`) proposes dependency and action-pin updates.

## Checking it yourself

```sh
make test        # Rust unit tests, the Python tooling tests and the Node suites (compiler, CLI, Studio, servers)
make lint-rust   # clippy, rustfmt and the air-gap dependency check
```
