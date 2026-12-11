# doc-kit Studio (Desktop App — macOS / Windows / Linux)

A Markdown / PDF editor built with **Tauri v2** and the **doc-kit** engine. The installers are about 1.2–1.9 MB.

## Features
- **Uses the OS WebView** (WKWebView / WebView2 / WebKitGTK) with a Rust backend.
- **Editor**: native menu bar (File / Edit / View / Window / Help; each menu item does what the same command does in Studio), whose menus, dialogs and error messages follow the OS language (English or Japanese, from `packages/cli/i18n/`) and the language chosen in Studio, 200-step undo (`⌘Z` / `⌘⇧Z`), command palette (`⌘K`), `/` block menu, find and replace (`⌘F` / `⌥⌘F`), project search (`⇧⌘F`), editor zoom (`⌘=` / `⌘-` / `⌘0`), list continuation, and resizable sidebar and split panes.
- **Live preview** patched in place, with scroll sync; readability findings are underlined on their lines.
- **Open a folder** by dropping it from Finder, Windows Explorer or Linux Files onto the window, or onto the macOS Dock icon.
- **Offline**: the WebView CSP limits `connect-src` to the app's own IPC, and a link in the preview opens in your browser after a confirmation that shows the whole URL. The app reads and writes the files you pick and the visible `.md` / `.markdown` / `.txt` files in a folder you open; its `localStorage` holds panel sizes, the editor text size and the language choice only. See [SECURITY.md](../../SECURITY.md).

## macOS First Launch

Release `.dmg` bundles are **ad-hoc signed**. On first launch after copying **doc-kit Studio.app** to `/Applications`, macOS Gatekeeper may show `"Apple cannot check it for malicious software"`:

1. Right-click (or Control-click) `doc-kit Studio.app` in `/Applications` and select **Open**, or open **System Settings → Privacy & Security** and click **Open Anyway**.
2. If Gatekeeper still blocks the app because of the browser's download quarantine, clear the quarantine attribute once:

```sh
xattr -cr "/Applications/doc-kit Studio.app"
```

(An app built locally with `make app` opens directly.)

## Verifying Official Downloads

Every GitHub Release attaches `SHA256SUMS.txt` and GitHub SLSA Build Provenance attestations:

```sh
# 1. Verify SHA-256 checksum (confirm output shows "<filename>: OK")
grep -F "  <downloaded-installer>" SHA256SUMS.txt | shasum -a 256 -c -

# 2. Verify SLSA build provenance (requires GitHub CLI)
gh attestation verify <downloaded-installer> --owner chaudepark
```

## Local Build & Run

Requires **Node.js 26.15+** (it builds the Studio bundle), **Python 3.11+** (the bundling scripts) and **Rust** (`cargo`), plus the WebKitGTK packages on Linux (see [CONTRIBUTING.md](../../CONTRIBUTING.md#prerequisites)). The app runs on **macOS 10.15 (Catalina)** or later.

```sh
make app      # ad-hoc signed macOS .app for local testing
make studio   # run in dev mode (macOS / Windows / Linux)

# Installers (.dmg / .exe NSIS / .deb / .rpm), as release.yml builds them
cargo install tauri-cli --version 2.13.0 --locked
make build
cd apps/desktop/src-tauri && cargo tauri build
```

Test drops on the Dock icon with the `.app` from `make app` (or the `.dmg`): macOS reads `Info.plist` from a bundled app.

Releases: [CONTRIBUTING.md](../../CONTRIBUTING.md#releasing-maintainers).

## Known Limitations
- **Quitting from the Dock menu, logging out and reloading the WebView skip the unsaved-changes question**. Closing the window, `⌘Q`, opening or dropping files, switching files and loading templates all ask first.
- **Saves replace the file atomically**: a save keeps permissions, hard links and creation time, and drops extended attributes (such as Finder tags) and ACLs. A hard-linked file, or a writable file in a read-only folder, is overwritten in place, where a crash mid-save can leave it half-written. A power loss or `SIGKILL` during a save may leave a hidden `.dockit-tmp-*` file next to the document (workspace scans ignore it).
