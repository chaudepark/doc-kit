# doc-kit Studio (Desktop App — macOS / Windows / Linux)

A Markdown / PDF editor built with **Tauri v2** and the **doc-kit** engine. The installers are about 1.2–1.9 MB, and the app makes no network connection.

## Features
- **Uses the OS WebView** (WKWebView / WebView2 / WebKitGTK) with a Rust backend, so there is no bundled browser.
- **Editor**: native menu bar (`ファイル / 編集 / 表示 / ウインドウ / ヘルプ`; the Studio UI and its menus are Japanese, and each menu item does what the same command does in Studio), 200-step undo (`⌘Z` / `⌘⇧Z`), command palette (`⌘K`), `/` block menu, find and replace (`⌘F` / `⌥⌘F`), project search (`⇧⌘F`), editor zoom (`⌘=` / `⌘-` / `⌘0`), list continuation, and resizable sidebar and split panes.
- **Live preview** patched in place, with scroll sync; readability findings are underlined on their lines.
- **Open a folder** by dropping it from Finder, Windows Explorer or Linux Files onto the window, or onto the macOS Dock icon.
- **No network**: a link in the preview opens in your own browser only after a confirmation that shows the whole URL; the app reads and writes only the files and folders you open, never hidden ones like `.env` or `.ssh` inside a folder, and keeps no draft copies in its storage. See [SECURITY.md](../SECURITY.md).

## macOS First Launch (Ad-Hoc Signed, Unnotarized Open-Source Build)

Release `.dmg` bundles are **ad-hoc signed** and **not notarized** with a paid Apple Developer ID. On first launch after copying **doc-kit Studio.app** to `/Applications`, macOS Gatekeeper may show `"Apple cannot check it for malicious software"`:

1. Right-click (or Control-click) `doc-kit Studio.app` in `/Applications` and select **Open**, or open **System Settings → Privacy & Security** and click **Open Anyway**.
2. If Gatekeeper still reports the app cannot be opened due to browser download quarantine, clear the quarantine attribute once:

```sh
xattr -cr "/Applications/doc-kit Studio.app"
```

(An app built locally with `make app` has no quarantine flag and opens directly.)

## Verifying Official Downloads

Every GitHub Release attaches `SHA256SUMS.txt` and GitHub SLSA Build Provenance attestations:

```sh
# 1. Verify SHA-256 checksum (confirm output shows "<filename>: OK")
grep -F "  <downloaded-installer>" SHA256SUMS.txt | shasum -a 256 -c -

# 2. Verify SLSA build provenance (requires GitHub CLI)
gh attestation verify <downloaded-installer> --owner chaudepark
```

## Local Build & Run

Requires **Node.js 26.15+** (it builds the Studio bundle), **Python 3.11+** (the bundling scripts) and **Rust** (`cargo`), plus the WebKitGTK packages on Linux (see [CONTRIBUTING.md](../CONTRIBUTING.md#prerequisites)). The app runs on **macOS 10.15 (Catalina)** or later.

```sh
make app      # ad-hoc signed macOS .app for local testing
make studio   # run in dev mode (macOS / Windows / Linux)

# Installers (.dmg / .exe NSIS / .deb / .rpm), as release.yml builds them
cargo install tauri-cli --version 2.13.0 --locked
make build
cd desktop/src-tauri && cargo tauri build
```

Test drops on the Dock icon with the `.app` from `make app` (or the `.dmg`): macOS reads `Info.plist` only from a bundled app, not from `cargo run`.

Releases: [CONTRIBUTING.md](../CONTRIBUTING.md#releasing-maintainers).

## Known Limitations
- **Quitting from the Dock menu, logging out and reloading the WebView skip the unsaved-changes question**. Closing the window, `⌘Q`, opening or dropping files, switching files and loading templates all ask first.
- **Saves replace the file atomically**: permissions, hard links and creation time are kept, but extended attributes (such as Finder tags) and ACLs are not. A hard-linked file, or a writable file in a read-only folder, is written in place instead, which is not atomic. A power loss or `SIGKILL` during a save may leave a hidden `.dockit-tmp-*` file next to the document (workspace scans ignore it).
