#!/usr/bin/env python3
"""Assemble a self-contained macOS .app bundle from the compiled doc-kit-studio binary.

Merges desktop/src-tauri/Info.plist (including public.folder UTI for macOS Dock folder drops)
with standard bundle metadata, copies icon.icns, and ad-hoc signs the bundle so it launches
cleanly with zero browser quarantine flag.
"""

import pathlib
import plistlib
import re
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent.parent
SRC_TAURI = REPO / "desktop" / "src-tauri"
BIN = REPO / "target" / "release" / "doc-kit-studio"
APP = REPO / "target" / "release" / "bundle" / "macos" / "doc-kit Studio.app"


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


def main() -> int:
    if not BIN.exists():
        sys.exit(f"missing release binary: {BIN} (run: cargo build --release -p doc-kit-studio)")

    contents = APP / "Contents"
    macos_dir = contents / "MacOS"
    res_dir = contents / "Resources"
    macos_dir.mkdir(parents=True, exist_ok=True)
    res_dir.mkdir(parents=True, exist_ok=True)

    dst_bin = macos_dir / "doc-kit-studio"
    shutil.copy2(BIN, dst_bin)
    dst_bin.chmod(0o755)
    shutil.copy2(SRC_TAURI / "icons" / "icon.icns", res_dir / "icon.icns")

    with (SRC_TAURI / "Info.plist").open("rb") as f:
        plist = plistlib.load(f)

    version = read_workspace_version()
    plist.update(
        {
            "CFBundleName": "doc-kit Studio",
            "CFBundleDisplayName": "doc-kit Studio",
            "CFBundleIdentifier": "io.github.chaudepark.dockit",
            "CFBundleVersion": version,
            "CFBundleShortVersionString": version,
            "CFBundlePackageType": "APPL",
            "CFBundleExecutable": "doc-kit-studio",
            "CFBundleIconFile": "icon.icns",
            "LSMinimumSystemVersion": "10.15",
            "NSHighResolutionCapable": True,
        }
    )
    info_path = contents / "Info.plist"
    with info_path.open("wb") as f:
        plistlib.dump(plist, f, sort_keys=False)

    subprocess.run(["plutil", "-lint", str(info_path)], check=True)
    subprocess.run(["codesign", "--force", "--deep", "--sign", "-", str(APP)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(APP)], check=True)

    size_mb = sum(p.stat().st_size for p in APP.rglob("*") if p.is_file()) / (1024 * 1024)
    print(f"built {APP} ({size_mb:.2f} MB) — verified Info.plist + ad-hoc signature")
    return 0


if __name__ == "__main__":
    sys.exit(main())
