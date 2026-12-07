#!/usr/bin/env python3
"""Verify doc-kit-studio's normal and build Rust dependency trees remain air-gapped.

Checks all 4 shipping desktop targets using `cargo tree` from `Cargo.lock` so no
HTTP client, TLS stack, socket primitive, outbound Tauri plugin, or `tokio/net`
feature can silently enter any desktop build.
"""

from __future__ import annotations

import subprocess
import sys

SHIPPING_TARGETS = (
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
    "x86_64-unknown-linux-gnu",
    "x86_64-pc-windows-msvc",
)

BANNED_CRATES = frozenset(
    {
        "socket2",
        "mio",
        "rustls",
        "native-tls",
        "openssl",
        "openssl-sys",
        "schannel",
        "h2",
        "httparse",
        "curl",
        "curl-sys",
        "hyper",
        "reqwest",
        "ureq",
        "tauri-plugin-http",
        "tauri-plugin-updater",
        "tauri-plugin-shell",
    }
)


def find_forbidden_deps(tree_output: str, target: str) -> list[str]:
    """Return sorted unique violation strings for a single `cargo tree` output."""
    hits: set[str] = set()
    for line in tree_output.splitlines():
        parts = line.split()
        if not parts:
            continue
        crate = parts[0]
        if crate in BANNED_CRATES:
            hits.add(f"{target}:{crate}")
        elif crate == "tokio" and len(parts) >= 3 and "net" in parts[-1].split(","):
            hits.add(f"{target}:tokio[net]")
    return sorted(hits)


def check_all_targets() -> list[str]:
    violations: list[str] = []
    for target in SHIPPING_TARGETS:
        out = subprocess.check_output(
            [
                "cargo",
                "tree",
                "-p",
                "doc-kit-studio",
                "-e",
                "normal,build",
                "--target",
                target,
                "-f",
                "{p} {f}",
                "--prefix",
                "none",
            ],
            text=True,
        )
        violations.extend(find_forbidden_deps(out, target))
    return sorted(set(violations))


def main() -> int:
    violations = check_all_targets()
    if violations:
        print(
            f"error: forbidden network/TLS crate or tokio/net feature in desktop dependency tree: {violations}",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
