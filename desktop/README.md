# doc-kit Studio (Desktop App — macOS / Windows / Linux)

A tiny (~5–8 MB), zero-Node, zero-Electron native Markdown / PDF / Confluence editor built with **Tauri v2 (pure Rust)** and the exact same **doc-kit v3** engine.

## Features
- **Native speed & footprint**: Uses OS WebView (WKWebView / WebView2 / WebKitGTK) + pure Rust file backend.
- **Zero syntax memorization**: One-click insert toolbar for `:::tldr`, `:::analogy`, `:::steps`, `:::flow`, checklists, `:::deep`, `:::warn`, and `:::glossary`.
- **Live Readability Coach**: Real-time `Doctor` score (0–100) flags walls of text, skipped headings, and unexplained acronyms as you write.
- **Native workspace & shortcuts**: Open local folders & `.md` files (`Cmd/Ctrl+O`), save directly to disk (`Cmd/Ctrl+S`), drag & drop `.md` or Confluence HTML/XML, export single-file HTML, print executive PDF, or copy Confluence Storage Format.

## Local Build & Run

Requires **Python 3.9+** and **Rust** (`cargo`) — no Node.js or `npm` required.

```sh
# 1. Generate the single-file Studio frontend bundle (< 1ms)
python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

# 2. Run directly on macOS / Windows / Linux
cargo run --manifest-path desktop/src-tauri/Cargo.toml

# 3. Build native installer (.dmg / .msi / .AppImage / .deb)
cargo install tauri-cli --version "^2"
cd desktop/src-tauri && cargo tauri build
```

## Automated Multi-OS Releases
Pushing a version tag (e.g. `git tag v3.0.0 && git push origin v3.0.0`) or running the `release-desktop` workflow triggers GitHub Actions to build and attach native installers for **macOS (Apple Silicon & Intel), Windows, and Linux**.
