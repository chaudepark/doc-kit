# doc-kit Studio (Desktop App — macOS / Windows / Linux)

A tiny (~5–8 MB), zero-Node, zero-Electron native Markdown / PDF / Confluence editor built with **Tauri v2 (pure Rust)** and the exact same **doc-kit v3** engine.

## Features
- **Native speed & footprint**: Uses OS WebView (WKWebView / WebView2 / WebKitGTK) + pure Rust file backend.
- **Zero syntax memorization**: One-click insert toolbar for `:::tldr`, `:::analogy`, `:::steps`, `:::flow`, checklists, `:::deep`, `:::warn`, and `:::glossary`.
- **Live Readability Coach**: Real-time `Doctor` score (0–100) flags walls of text, skipped headings, and unexplained acronyms as you write.
- **Native workspace & shortcuts**: Drag & drop any project folder directly from Finder / Explorer / Linux Files (or onto the macOS Dock icon), filter `.md` files in the sidebar, save directly to disk (`Cmd/Ctrl+S`), export single-file HTML, print executive PDF, or copy Confluence Storage Format.

## macOS First Launch (Unsigned Open-Source Build)

If you downloaded the `.dmg` from GitHub Releases and macOS Gatekeeper says `"doc-kit Studio.app" is damaged`, copy the app to `/Applications` and run once:

```sh
xattr -cr "/Applications/doc-kit Studio.app"
```

## Architecture (Cargo Workspace + Thin Tauri v2 Adapter)

- `crates/dockit-core/`: Pure-Rust domain logic (workspace scanning, project-wide Markdown search, serialization) with zero Tauri/WebView dependencies (`cargo test -p dockit-core` runs in < 0.1s).
- `desktop/src-tauri/`: Thin Tauri v2 OS adapter layer (`menu.rs`, `commands.rs`, `lib.rs`, and `Info.plist` with `public.folder` UTI for macOS Dock folder drops).
- `studio/`: Modular Studio frontend (`index.html`, `styles/studio.css`, `js/*.js`), bundled into a single standalone HTML in ~2ms by `dockit playground`.

> **Note on testing macOS Dock icon drops**: macOS Launch Services reads `Info.plist` (`public.folder`) from a bundled `.app` — test Dock drops on a built `.app` bundle (`cargo tauri build --debug` or the `.dmg` artifact) rather than raw `cargo run`.

## Local Build & Run

Requires **Python 3.9+** and **Rust** (`cargo`) — no Node.js or `npm` required.

```sh
# Run immediately in dev mode (Mac / Windows / Linux)
make studio

# Run Rust domain unit tests + clippy + rustfmt + Python tests
make lint && make test

# Build native installer (.dmg / .msi / .AppImage / .deb)
cargo install tauri-cli --version "^2"
python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html
cd desktop/src-tauri && cargo tauri build
```

## Automated Multi-OS Releases
Pushing a version tag (e.g. `git tag v3.0.0 && git push origin v3.0.0`) or running the `release-desktop` workflow triggers GitHub Actions to build and attach native installers for **macOS (Apple Silicon & Intel), Windows, and Linux**.
