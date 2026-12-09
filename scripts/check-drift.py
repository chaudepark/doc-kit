#!/usr/bin/env python3
from __future__ import annotations

import hashlib
import pathlib
import subprocess
import sys

USAGE = """Run a build and fail when it changes any file in the working tree.

Usage: check-drift.py BUILD-COMMAND [ARG...]   (make check-drift: make build)
Changes made before the build are left alone, so it runs on a tree with uncommitted work.
"""


def git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def snapshot(root: pathlib.Path) -> dict[str, str]:
    entries = iter(git("status", "--porcelain=v1", "-z", "--untracked-files=all").split("\0"))
    state = {}
    for entry in entries:
        if not entry:
            continue
        code, path = entry[:2], entry[3:]
        if "R" in code or "C" in code:
            next(entries, None)
        file = root / path
        state[path] = code + (hashlib.sha256(file.read_bytes()).hexdigest() if file.is_file() else "")
    return state


def main(build: list[str]) -> int:
    if not build:
        print(USAGE, file=sys.stderr)
        return 2
    root = pathlib.Path(git("rev-parse", "--show-toplevel").strip())
    before = snapshot(root)
    code = subprocess.run(build).returncode
    if code:
        return code
    after = snapshot(root)
    changed = sorted(p for p in before.keys() | after.keys() if before.get(p) != after.get(p))
    if changed:
        print(f"error: `{' '.join(build)}` changed files; commit what it builds:", *changed, sep="\n  ", file=sys.stderr)
        return 1
    print(f"ok: `{' '.join(build)}` changed nothing")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
