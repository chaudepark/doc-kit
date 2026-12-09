# doc-kit Studio (Desktop App — macOS / Windows / Linux)

A small (the `.dmg`, `.exe` and `.deb` installers are about **1.2–1.7 MB**), zero-Node, zero-Electron, **100% air-gapped** native Markdown / PDF / Confluence editor built with **Tauri v2 (pure Rust)** and the **doc-kit** engine.

## Features
- **Native speed & footprint**: Uses the OS WebView (WKWebView / WebView2 / WebKitGTK) + pure Rust backend — ~100× smaller than Electron editors.
- **Real desktop editor fundamentals**: Full OS native menu bar (`ファイル / 編集 / 表示 / ウインドウ / ヘルプ`; the Studio UI and its menus are Japanese, and each native menu item reads as the same command does in Studio), 200-step custom Undo/Redo (`⌘Z` / `⌘⇧Z`), Command Palette (`⌘K`), Notion-style `/` slash block menu, In-File Find & Replace (`⌘F` / `⌥⌘F`), Project-wide Search (`⇧⌘F`), Editor Zoom (`⌘=` / `⌘-` / `⌘0`), smart Markdown list continuation, and draggable Workspace Sidebar + Split Pane resizers.
- **Zero-flicker live preview**: In-place DOM patching with crisp instant scroll sync and live `Doctor` readability score.
- **Native workspace drag-and-drop**: Drop any project folder directly from Finder / Windows Explorer / Linux Files onto the window — or onto the macOS Dock icon — to open the grouped Markdown file tree.
- **Air-gapped security**: Zero outbound network requests (strict WebView CSP; a link in the preview opens in your own browser only after a native confirmation that shows the whole URL), least-privilege Rust `AuthorizedScope` filesystem sandbox (blocking outside paths and hidden dotfiles like `.env` / `.ssh`), zero credentials, and zero plaintext `localStorage` draft storage. See [SECURITY.md](../SECURITY.md).

## macOS First Launch (Ad-Hoc Signed, Unnotarized Open-Source Build)

CI-built macOS `.dmg` bundles use **ad-hoc signing** (`signingIdentity: "-"`) and are **not notarized** with a paid Apple Developer ID. On first launch after copying **doc-kit Studio.app** to `/Applications`, macOS Gatekeeper may show `"Apple cannot check it for malicious software"`:

1. Right-click (or Control-click) `doc-kit Studio.app` in `/Applications` and select **Open**, or open **System Settings → Privacy & Security** and click **Open Anyway**.
2. If Gatekeeper still reports the app cannot be opened due to browser download quarantine, clear the quarantine attribute once:

```sh
xattr -cr "/Applications/doc-kit Studio.app"
```

(Local builds made with `make app` are ad-hoc signed locally with zero quarantine flag and launch immediately.)

## Verifying Official Downloads

Every GitHub Release attaches `SHA256SUMS.txt` and GitHub SLSA Build Provenance attestations:

```sh
# 1. Verify SHA-256 checksum (confirm output shows "<filename>: OK")
grep -F "  <downloaded-installer>" SHA256SUMS.txt | shasum -a 256 -c -

# 2. Verify SLSA build provenance (requires GitHub CLI)
gh attestation verify <downloaded-installer> --owner chaudepark
```

## Architecture (Cargo Workspace + Thin Tauri v2 Adapter)

- `crates/dockit-core/`: Pure-Rust domain crate (workspace scanning, project-wide Markdown search, `AuthorizedScope` filesystem sandbox, serialization) with zero Tauri/WebView dependencies (`cargo test -p dockit-core` runs in < 0.1s).
- `desktop/src-tauri/`: Thin Tauri v2 OS adapter (`menu.rs`, `commands.rs`, `lib.rs`, strict offline CSP in `tauri.conf.json`, and `Info.plist` with `public.folder` UTI for macOS Dock folder drops).
- `doc_kit/studio/`: Modular Studio frontend (`index.html`, `styles/studio.css`, `js/*.js` loaded in `js/manifest.json` order), bundled into a single standalone HTML in ~2.5ms by `make build` (see [Maintainer commands](../CONTRIBUTING.md#maintainer-commands)). Buttons, native menu items, shortcuts and the ⌘K palette all come from the one command table in `js/commands.js`; `dockit studio` re-bundles on every page load, so a browser reload picks up edits.

> **Note on testing macOS Dock icon drops**: macOS Launch Services reads `Info.plist` (`public.folder`) from a bundled `.app` — test Dock drops on the `.app` built by `make app` (or the `.dmg`) rather than raw `cargo run`.

## Local Build & Run

Requires **Python 3.9+** and **Rust** (`cargo`), plus the WebKitGTK packages on Linux (see [CONTRIBUTING.md](../CONTRIBUTING.md#prerequisites)) — no Node.js or `npm` needed to build the app. Minimum supported macOS version is **macOS 10.15 (Catalina)**.

```sh
# Build a local ad-hoc signed macOS .app bundle for development testing
# (compiles with --features tauri/custom-protocol and reads metadata from tauri.conf.json + Cargo.toml)
make app

# Run immediately in dev mode (macOS / Windows / Linux)
make studio

# Run Rust domain tests + clippy + rustfmt + Python tests
make lint && make test

# Build official cross-platform installers (.dmg / .exe NSIS / .deb / .rpm) via Tauri CLI
cargo install tauri-cli --version 2.13.0 --locked
make build   # bundles the Studio frontend into desktop/dist/index.html
cd desktop/src-tauri && cargo tauri build
```

> **Local helper vs. release installers**: `make app` (`desktop/scripts/bundle-macos-app.py`) is a zero-`tauri-cli` local macOS development helper; official release packages are always produced by `cargo tauri build` (**macOS `.dmg`** for Apple Silicon & Intel, **Windows `.exe`** NSIS installer, and **Linux `.deb` + `.rpm`**). Cross-platform `fileAssociations` in `tauri.conf.json` stay scoped to Markdown (`.md` / `.markdown`) so Windows and Linux installers do not register `.html` / `.xml` handlers, while macOS `Info.plist` additionally registers `public.folder` (Dock folder drops) and `Alternate`-rank Confluence HTML/XML import handlers.

## Automated Multi-OS Releases
The step-by-step maintainer checklist is in [CONTRIBUTING.md](../CONTRIBUTING.md#release--pypi-trusted-publishing-setup-maintainers).

- Run `make release V=X.Y.Z` locally on clean `main` (synced with `origin/main`) to update `Cargo.toml`, `pyproject.toml`, `.claude-plugin/plugin.json`, `Cargo.lock`, and `CHANGELOG.md`, run `make ci`, and create a release commit + annotated `vX.Y.Z` tag.
- Pushing the tag (`git push origin main --follow-tags`) triggers `.github/workflows/release.yml`, which verifies tag ancestry/versions and tests, builds native installers for **macOS (Apple Silicon & Intel `.dmg`), Windows (`.exe` NSIS), and Linux (`.deb` + `.rpm`)** plus Python `.whl` / `.tar.gz`, generates `SHA256SUMS.txt` + SLSA build provenance attestations, and attaches them to a GitHub Release **draft** (never overwriting existing assets).
- Publishing that draft release triggers `verify-published-release` (verifying `SHA256SUMS.txt` and `gh attestation verify`) → `publish-pypi` (when `vars.ENABLE_PYPI_PUBLISH == 'true'`, via PyPI OIDC Trusted Publishing, after a reviewer approves the `pypi` environment) → `smoke-pypi` (installs the published version from PyPI and runs it); maintainers then fast-forward `stable` with `git push origin "vX.Y.Z^{commit}:refs/heads/stable"`.
- Manually triggering `release.yml` via `workflow_dispatch` runs a read-only dry-run build and uploads all desktop + Python artifacts and `SHA256SUMS.txt` as workflow artifacts without creating or modifying any GitHub Release.

## Known Limitations
- **Unsaved changes on macOS Dock Quit / OS shutdown & WebView reload**: Closing the window (`⌘W` / close button), menu **doc-kit Studio を終了** (Quit, `⌘Q`), opening/dropping files, switching sidebar files, or loading templates all prompt before discarding unsaved edits. However, quitting directly from the macOS Dock menu, OS logout/restart (which invoke `terminate:` directly), or manually reloading the desktop WebView cannot be intercepted.
- **Atomic save metadata & crash leftovers**: Saves write to a sibling temporary file, flush with `sync_all`, and atomically replace the target to prevent truncation on crash. File permissions, hard links (`nlink > 1`), and creation time (`birthtime` on macOS/Windows) are preserved, but extended attributes (such as macOS Finder tags/comments) and ACLs are not copied across atomic renames. Fallback in-place writes (used only for hard-linked files or writable files inside read-only directories) are non-atomic. A sudden power loss or `SIGKILL` during save may leave a hidden `.dockit-tmp-*` file alongside the document (ignored by workspace scans).
