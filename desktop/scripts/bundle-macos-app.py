#!/usr/bin/env python3
"""Assemble a self-contained macOS .app bundle from the compiled doc-kit-studio binary.

Merges desktop/src-tauri/Info.plist (including public.folder UTI for macOS Dock folder drops)
with standard bundle metadata, copies icon.icns, and ad-hoc signs the bundle so it launches
cleanly with zero browser quarantine flag.
"""
import pathlib
import plistlib
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent.parent
SRC_TAURI = REPO / "desktop" / "src-tauri"
BIN = REPO / "target" / "release" / "doc-kit-studio"
APP = REPO / "target" / "release" / "bundle" / "macos" / "doc-kit Studio.app"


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

    plist.update(
        {
            "CFBundleName": "doc-kit Studio",
            "CFBundleDisplayName": "doc-kit Studio",
            "CFBundleIdentifier": "io.github.chaudepark.dockit",
            "CFBundleVersion": "3.0.0",
            "CFBundleShortVersionString": "3.0.0",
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
