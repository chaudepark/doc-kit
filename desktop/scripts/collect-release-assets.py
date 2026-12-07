#!/usr/bin/env python3
"""Collect, sanitize, and verify Tauri v2 desktop release bundles for CI."""

import argparse
import pathlib
import plistlib
import re
import shutil
import subprocess
from typing import List, Optional

REPO = pathlib.Path(__file__).resolve().parent.parent.parent

BUNDLE_EXT_MAP = {
    "dmg": ("dmg", ".dmg"),
    "nsis": ("nsis", ".exe"),
    "deb": ("deb", ".deb"),
    "rpm": ("rpm", ".rpm"),
}


def sanitize_asset_name(name: str) -> str:
    """Normalize bundle filenames so GitHub Releases never mangles spaces or special chars."""
    sanitized = re.sub(r"\s+", "-", name.strip()).lower()
    sanitized = re.sub(r"[^a-z0-9._-]", "-", sanitized)
    sanitized = re.sub(r"-{2,}", "-", sanitized).strip("-")
    if not sanitized:
        raise ValueError(f"invalid asset filename: {name!r}")
    return sanitized


def verify_no_host_path_embedded(bin_path: pathlib.Path, workspace_root: pathlib.Path) -> None:
    """Ensure the release binary was built in custom-protocol mode without embedding workspace paths."""
    resolved = workspace_root.resolve()
    candidates = {str(resolved).encode("utf-8"), resolved.as_posix().encode("utf-8")}
    raw = bin_path.read_bytes()
    for needle in candidates:
        if needle and needle in raw:
            raise SystemExit(f"error: release binary {bin_path} embeds workspace path ({needle.decode('utf-8', 'replace')})")


def collect_bundles(
    bundle_root: pathlib.Path,
    bundles: List[str],
    out_dir: pathlib.Path,
) -> List[pathlib.Path]:
    """Copy requested Tauri bundle artifacts into out_dir with sanitized unique filenames."""
    if not bundle_root.is_dir():
        raise SystemExit(f"missing bundle directory: {bundle_root}")
    out_dir.mkdir(parents=True, exist_ok=True)
    collected: List[pathlib.Path] = []
    seen = set()
    for b in bundles:
        if b not in BUNDLE_EXT_MAP:
            raise SystemExit(f"unsupported bundle type: {b!r}")
        subdir, ext = BUNDLE_EXT_MAP[b]
        found = sorted((bundle_root / subdir).glob(f"*{ext}"))
        if not found:
            raise SystemExit(f"expected at least one *{ext} under {bundle_root / subdir}")
        for src in found:
            clean_name = sanitize_asset_name(src.name)
            if clean_name in seen:
                raise SystemExit(f"duplicate sanitized asset filename: {clean_name}")
            seen.add(clean_name)
            dst = out_dir / clean_name
            shutil.copy2(src, dst)
            size_mb = dst.stat().st_size / (1024 * 1024)
            print(f"collected {dst.name} (from {src.name}, {size_mb:.2f} MB)")
            collected.append(dst)
    return collected


def log_version_metadata(
    runner_os: str,
    base_target: pathlib.Path,
    bundle_root: pathlib.Path,
    collected: List[pathlib.Path],
) -> None:
    """Log platform-specific version metadata from built artifacts."""
    if runner_os == "macOS":
        macos_dir = bundle_root / "macos"
        plists = sorted(macos_dir.glob("*.app/Contents/Info.plist"))
        if plists:
            with plists[0].open("rb") as f:
                info = plistlib.load(f)
            short_ver = info.get("CFBundleShortVersionString")
            bundle_ver = info.get("CFBundleVersion")
            print(f"macOS Info.plist: CFBundleShortVersionString={short_ver} CFBundleVersion={bundle_ver}")
        else:
            print(f"note: no .app directory kept under {macos_dir}; skipping Info.plist readout")
    elif runner_os == "Windows":
        exe = base_target / "doc-kit-studio.exe"
        if not exe.is_file():
            raise SystemExit(f"missing Windows release binary: {exe}")
        cmd = f'(Get-Item "{exe}").VersionInfo | Select-Object FileVersion,ProductVersion | Format-List'
        r = subprocess.run(
            ["powershell", "-NoProfile", "-Command", cmd],
            capture_output=True,
            text=True,
            check=True,
        )
        print("Windows exe version metadata:\n" + r.stdout.strip())
    elif runner_os == "Linux":
        debs = [p for p in collected if p.suffix == ".deb"]
        if debs:
            r = subprocess.run(
                ["dpkg-deb", "-f", str(debs[0]), "Package", "Version"],
                capture_output=True,
                text=True,
                check=True,
            )
            print("Linux .deb metadata:\n" + r.stdout.strip())


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Collect and verify Tauri v2 desktop release bundles.")
    parser.add_argument("--bundles", required=True, help="Comma-separated bundle targets (e.g. dmg, nsis, deb,rpm)")
    parser.add_argument("--rust-target", default="", help="Optional Cargo target triple (e.g. aarch64-apple-darwin)")
    parser.add_argument("--runner-os", required=True, help="CI runner OS (macOS, Windows, Linux)")
    parser.add_argument("--out-dir", default="release-assets", help="Output directory for collected bundles")
    parser.add_argument("--workspace-root", default=str(REPO), help="Workspace root directory")
    args = parser.parse_args(argv)

    workspace = pathlib.Path(args.workspace_root).resolve()
    rust_target = args.rust_target.strip()
    bundles = [b.strip() for b in args.bundles.split(",") if b.strip()]
    base_target = workspace / "target" / rust_target / "release" if rust_target else workspace / "target" / "release"
    bundle_root = base_target / "bundle"

    bin_name = "doc-kit-studio.exe" if args.runner_os == "Windows" else "doc-kit-studio"
    bin_path = base_target / bin_name
    if not bin_path.is_file():
        raise SystemExit(f"missing release binary: {bin_path}")
    verify_no_host_path_embedded(bin_path, workspace)

    collected = collect_bundles(bundle_root, bundles, pathlib.Path(args.out_dir))
    log_version_metadata(args.runner_os, base_target, bundle_root, collected)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
