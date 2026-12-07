#!/usr/bin/env python3
"""Assemble a self-contained local macOS .app bundle from the compiled doc-kit-studio binary.

Merges desktop/src-tauri/Info.plist (including public.folder UTI for macOS Dock folder drops)
with metadata read from desktop/src-tauri/tauri.conf.json and root Cargo.toml, copies icon.icns,
verifies the binary was compiled with tauri/custom-protocol (no host checkout path embedded),
and ad-hoc signs the bundle so it launches cleanly locally without quarantine.

Note: This script is a zero-tauri-cli local development convenience helper; official release
installers are built with `cargo tauri build`.
"""

import json
import pathlib
import plistlib
import re
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent.parent
SRC_TAURI = REPO / "desktop" / "src-tauri"
BIN = REPO / "target" / "release" / "doc-kit-studio"


def read_workspace_version(cargo_toml: pathlib.Path = REPO / "Cargo.toml") -> str:
    """Read [workspace.package].version from root Cargo.toml using stdlib only."""
    in_ws_pkg = False
    for line in cargo_toml.read_text(encoding="utf-8").splitlines():
        st = line.strip()
        if st.startswith("["):
            in_ws_pkg = st == "[workspace.package]"
            continue
        if in_ws_pkg:
            m = re.match(r'^version\s*=\s*"([^"]+)"', st)
            if m:
                return m.group(1)
    raise ValueError(f"missing [workspace.package].version in {cargo_toml}")


def read_tauri_config(conf_path: pathlib.Path = SRC_TAURI / "tauri.conf.json") -> dict:
    """Read desktop/src-tauri/tauri.conf.json."""
    return json.loads(conf_path.read_text(encoding="utf-8"))


def build_info_plist(base_plist: dict, tauri_conf: dict, version: str) -> dict:
    """Merge Info.plist base entries with metadata from tauri.conf.json and Cargo.toml."""
    product_name = tauri_conf["productName"]
    identifier = tauri_conf["identifier"]
    min_macos = tauri_conf.get("bundle", {}).get("macOS", {}).get("minimumSystemVersion") or "10.15"
    merged = dict(base_plist)
    merged.update(
        {
            "CFBundleName": product_name,
            "CFBundleDisplayName": product_name,
            "CFBundleIdentifier": identifier,
            "CFBundleVersion": version,
            "CFBundleShortVersionString": version,
            "CFBundlePackageType": "APPL",
            "CFBundleExecutable": "doc-kit-studio",
            "CFBundleIconFile": "icon.icns",
            "LSMinimumSystemVersion": min_macos,
            "NSHighResolutionCapable": True,
        }
    )
    return merged


def verify_no_host_path_embedded(bin_path: pathlib.Path, repo_root: pathlib.Path = REPO) -> None:
    """Ensure the release binary was built with --features tauri/custom-protocol (not cfg(dev))."""
    needle = str(repo_root.resolve()).encode("utf-8")
    if needle in bin_path.read_bytes():
        sys.exit(
            f"error: {bin_path} embeds host checkout path ({repo_root.resolve()}). "
            "Rebuild with: cargo build --release -p doc-kit-studio --features tauri/custom-protocol"
        )


def main() -> int:
    if not BIN.exists():
        sys.exit(f"missing release binary: {BIN} (run: cargo build --release -p doc-kit-studio --features tauri/custom-protocol)")

    verify_no_host_path_embedded(BIN)

    tauri_conf = read_tauri_config()
    version = read_workspace_version()
    app = REPO / "target" / "release" / "bundle" / "macos" / f"{tauri_conf['productName']}.app"

    contents = app / "Contents"
    macos_dir = contents / "MacOS"
    res_dir = contents / "Resources"
    macos_dir.mkdir(parents=True, exist_ok=True)
    res_dir.mkdir(parents=True, exist_ok=True)

    dst_bin = macos_dir / "doc-kit-studio"
    shutil.copy2(BIN, dst_bin)
    dst_bin.chmod(0o755)
    shutil.copy2(SRC_TAURI / "icons" / "icon.icns", res_dir / "icon.icns")

    with (SRC_TAURI / "Info.plist").open("rb") as f:
        base_plist = plistlib.load(f)

    plist = build_info_plist(base_plist, tauri_conf, version)
    info_path = contents / "Info.plist"
    with info_path.open("wb") as f:
        plistlib.dump(plist, f, sort_keys=False)

    subprocess.run(["plutil", "-lint", str(info_path)], check=True)
    subprocess.run(["codesign", "--force", "--deep", "--sign", "-", str(app)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)

    size_mb = sum(p.stat().st_size for p in app.rglob("*") if p.is_file()) / (1024 * 1024)
    print(f"built {app} ({size_mb:.2f} MB) — verified custom-protocol binary + Info.plist + ad-hoc signature")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
