# Security

doc-kit (the `dockit` CLI, `dockit studio` and the **doc-kit Studio** desktop app) is built for confidential documents on offline machines. Each guarantee below names the check that holds it; where this page and the check disagree, the check is right and this page is the bug.

## Reporting a vulnerability

Please report security issues privately through GitHub: **[Report a vulnerability](https://github.com/chaudepark/doc-kit/security/advisories/new)** (Security tab → *Report a vulnerability*). Do not open a public issue or pull request for an unfixed vulnerability. Include the affected version or commit, the component (CLI, `dockit studio`, Studio JS, desktop app), steps to reproduce, and the impact you see. The report stays private between you and the maintainer until a fix is released and the advisory is published.

## Guarantees

### 1. Offline

- **No network crates in the shipped desktop builds**: no HTTP client, TLS stack or socket crate, no `tokio` `net` feature, and no HTTP, updater or shell plugin in any shipped desktop target. `deny.toml` names the crates, the feature and the targets, and cargo-deny checks them in `make lint-rust`: `tests/node/rust-lint-tools.test.ts::cargo-deny refuses a banned crate, a banned build dependency and tokio net, not a dev or another target dependency`. The Rust code itself opens no socket and resolves no name: `clippy.toml` bans `std::net`'s sockets and `to_socket_addrs`, which no dependency scan sees, in `make lint-rust`: `tests/node/rust-lint-tools.test.ts::clippy refuses std env args sockets and name lookups everywhere, and file io and every opener call but open url in the desktop crate`.
  - `Cargo.lock` lists `reqwest` because `tauri` pulls it in for Android and iOS; doc-kit builds for macOS, Windows and Linux.
  - `tauri-plugin-fs` and `tauri-plugin-opener` are compiled in and left unregistered, and `capabilities/default.json` grants the WebView an empty permission list. Rust calls the opener's `open_url` only for a link the user confirmed (below), and the user's browser makes that request; `apps/desktop/src-tauri/clippy.toml` refuses every other opener call and the plugin's registration.
- **The CLI and Studio JS stay offline**: `tests/node/airgap.test.js::cli imports nothing that reaches the network`, `tests/node/architecture.test.ts::studio js airgap network and storage static contract`.
- **External links open only in the user's own browser, after a confirmation** that shows the whole normalized URL (host in punycode), with Cancel as the default answer and one dialog at a time. Only an absolute `http(s)` URL of at most 2048 bytes, with no user info and no control, invisible or bidirectional characters, passes: `crates/dockit-core/src/external.rs`, `tests/node/architecture.test.ts::external links open only after the rust check and a native confirm`.
- **Desktop WebView CSP**: `default-src 'none'`, with `connect-src` limited to the app's IPC (`ipc: http://ipc.localhost`), in `apps/desktop/src-tauri/tauri.conf.json` (`app.security.csp`): `tests/node/desktop-bundle.test.ts::desktop tauri security csp and bundle assets`. `dangerousDisableAssetCspModification` is `["style-src"]` only, so preview `<style>` blocks work while Tauri still hashes every inline script.
- **The live preview is an opaque-origin sandbox** (`sandbox="allow-scripts allow-modals"`) with its own per-load nonce CSP and `connect-src 'none'`: script in a document runs in its own origin, apart from Studio's DOM, storage and desktop bridge. Studio accepts a `postMessage` only from its own frame, origin `"null"`, the current session id and four known shapes. The bridge cuts a link to 2049 characters and Studio refuses an external link over 2048, so a long link is refused whole. The preview's settings and checklist ticks live in memory for the session: `tests/node/compiler-spec.test.js::studio preview messages are checked and narrow`.
- **A link in the preview keeps the preview in place**: a `#fragment` scrolls, an `http(s)` link asks as above, a `.md` link to a file in the open workspace opens in Studio through `AuthorizedScope`, and anything else is refused with a notice: `tests/node/studio-runtime.test.js::studio external links ask before a new tab in the browser host`, `tests/node/studio-runtime.test.js::studio preview links to workspace markdown open in studio`.

### 2. No credentials

doc-kit never asks for, stores or sends a token, password, cookie or OAuth credential.

### 3. Desktop file access (`AuthorizedScope`)

- Every desktop command that takes a path from the WebView authorizes it through `AuthorizedScope` (`crates/dockit-core/src/scope.rs`) before any I/O: `tests/node/desktop-ipc.test.ts::every desktop command that takes a webview path authorizes it through authorized scope`. Grants come only from paths the user gave the OS: a native dialog, a drop, a Dock or file-association open, or a launch argument.
- A workspace grants the document files (`.md`, `.markdown`, `.txt`) below its root, except inside hidden files and folders (`.env`, `.ssh`, `.git`, …); a hidden file or folder the user picks directly is granted. A filesystem, drive or volume root, the home folder and any folder containing it are refused as a workspace. Opening another folder replaces every earlier grant.
- Writes refuse a symlinked target and replace the file atomically; scans skip symlinks and are bounded in depth, entries, time and size.
- **Residual risk**: saves check paths by name (directory-descriptor APIs need `unsafe`), so a concurrent local attacker who swaps a parent directory for a symlink between the check and the write can race a save; a temporary file may briefly be written before the post-write check refuses the save and removes it.

### 4. Desktop storage

Desktop `localStorage` holds panel sizes, the editor text size and the language choice only, and launch removes the keys older versions wrote: `tests/node/studio-runtime.test.js::desktop localstorage never stores drafts or paths`, `tests/node/architecture.test.ts::studio js airgap network and storage static contract`.

### 5. Pages `dockit html` writes

- The CLI and Studio neutralize `javascript:`, `vbscript:`, `data:` (except `data:image/`) and `file:` in links and images, and show raw HTML that could run script as text: `tests/node/guards.test.js::links and images neutralize all dangerous uri schemes`, `tests/node/studio-runtime.test.js::studio js blocks all dangerous uri schemes`, `tests/node/studio-runtime.test.js::studio js and the cli share one sanitization`.
- Raw HTML that takes an id the page's reader script looks up (`dk-data`, `dk-search`, `dk-drawer-list`, …) is shown as text too, and a `:::view` named after one gets `-2`, as a heading does, so neither can stand in for the page's JSON data island; the reader script builds glossary and search items with DOM methods and never parses page data as markup: `tests/node/compiler.test.js::raw html cannot take an id the reader script looks up, so it cannot stand in for the data island`, `tests/node/compiler.test.js::a view named after an id the reader script looks up gets a suffix, as a heading does`, `tests/node/compiler.test.js::the reader script puts page data into the page as text, never as markup`.
- A local image is read only when its relative path leads down from the Markdown file's folder without `..`, resolves inside that folder tree, and names an image file of at most 5 MB whose bytes are an image. The path is checked before the file is opened; a refused image keeps its alt text and stderr names the path. A path that passes these rules but names a missing file stays an `<img src>`, which the page check then fails (exit 1): `tests/node/compiler.test.js::local images are confined to the source tree`, `tests/spec/27-image-local-confinement.md`.
- Document text in the page's JSON data island has every `<` written as `\u003c`, so the text stays inside its `<script>`.
- Every page carries a Content-Security-Policy `<meta>` (`packages/cli/studio/js/compiler-csp.ts`) that refuses network loads and runs only the page's own scripts, each allowed by its SHA-256 hash, so markup that gets past the compiler still runs no inline script or event handler: `tests/node/gates.test.js::built pages run only their own scripts, each named by its hash, never any inline script`. The page is checked as it is written for external assets, event-handler attributes and script URLs (`dockit check` runs the same check): `tests/node/compiler.test.js::security and consistency gates refuse bad pages`.

### 6. `dockit studio` and `dockit preview`

Both listen on `127.0.0.1` only, with a per-launch token and `Host` and `Origin` checks. Studio refuses to be framed and reads or writes only existing non-hidden, non-symlink `.md` / `.markdown` files under the folder it was started in: `tests/node/servers.test.js`.

**Residual risk**: the threat model is a web page in another origin (CSRF, DNS rebinding, clickjacking). Another process or user on the same machine can fetch `GET /` and read the token; use the desktop app when local users must be kept apart.

### 7. Releases

- Every action in every workflow is pinned to a commit SHA; every workflow's token defaults to read-only; only `publish-draft` gets write scopes, and `publish-npm` gets `id-token: write` alone; no checkout keeps its credentials, no release job restores a cache, and no `${{ }}` expression expands into a script: `make lint-workflows` (actionlint with shellcheck, and zizmor's pedantic persona, pinned release binaries), `tests/node/workflow-lint.test.ts::each stock workflow check fires on its bad fixture and the repository passes them all`, `tests/node/repository-workflows.test.ts::every workflow pins every action to one commit sha`, `tests/node/repository-workflows.test.ts::only publish draft and publish npm get a write scope in release yml`.
- A tag build checks that the tagged commit is on `main` and the manifests agree (`make check-release-tag`), tests before it builds, and adds assets with `gh release upload`, which fails on an existing name.
- **npm: trusted publishing, staged.** The npm package is staged by `publish-npm` in `release.yml`, with a short-lived OIDC credential that npm accepts only from that workflow file in the `npm` environment of this repository. That is the only npm credential, and the package refuses publishing with a token. `publish-npm` runs after a release is published and `verify-published-release` has checked that the tag is on `main` and that the tarball matches `SHA256SUMS.txt` and its SLSA attestation; it then waits in the `npm` environment for the maintainer's approval (only `v*` tags may deploy there). Its steps download the verified tarball, set up Node, check the tarball against `SHA256SUMS.txt` and the tag again, and run `npm stage publish --ignore-scripts --provenance`, so the registry shows where the package was built. A staged version is not installable: it goes live only when the maintainer approves it on npmjs.com with 2FA, which an OIDC credential cannot do, so a compromised GitHub account or workflow can stage a version but not publish one: `tests/node/release-workflow.test.ts::publish npm installs nothing and stages only the checksummed tarball issue 135`. `smoke-npm` waits up to an hour for that approval, then fetches that version from npm, checks that npm serves the released bytes with provenance, and only then runs them: `tests/node/release-workflow.test.ts::smoke npm waits for the maintainers approval then runs the released bytes npm serves issue 135`.
- The npm package's `package.json` holds metadata, a `bin`, an engine and a `files` allowlist, so installing it copies those files and links `dockit`: `tests/node/package.test.js::the npm package declares a bin, an engine and a files allowlist, and nothing that runs on install`, `tests/node/package.test.js::npm pack takes exactly the files the CLI loads and the Studio page it serves`.
- The maintainer's npm settings, set by hand on npmjs.com, outside what the tests can see: two-factor authentication with a passkey; the package's publishing access set to *Require two-factor authentication and disallow bypass 2fa tokens (recommended)*; one trusted publisher (user `chaudepark`, repository `doc-kit`, workflow `release.yml`, environment `npm`) allowed to `npm stage publish` only, not `npm publish`. [CONTRIBUTING.md](CONTRIBUTING.md#npm-first-publish-once-by-hand) records how they were set.
- Every installer and the npm package tarball are listed in `SHA256SUMS.txt` and has a SLSA build provenance attestation; [apps/desktop/README.md](apps/desktop/README.md#verifying-official-downloads) shows how to verify a download.
- macOS bundles carry an ad-hoc signature; Windows installers are unsigned.
- Renovate (`renovate.json`) proposes dependency and action-pin updates.

## Checking it yourself

```sh
make test        # Rust unit tests and the Node suites (compiler, CLI, Studio, servers, repository tooling)
make lint-rust   # clippy, rustfmt and the air-gap dependency check
```
