# Changelog

All notable changes to **doc-kit** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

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
