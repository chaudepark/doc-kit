#!/usr/bin/env python3
import json
import os
import subprocess
import sys

LINUX = "ubuntu-22.04"
MACOS = "macos-latest"
WINDOWS = "windows-latest"
EVERY_OS = [LINUX, MACOS, WINDOWS]

RUST_BUILD_INPUT_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "rustfmt.toml",
    "clippy.toml",
    ".gitattributes",
    "scripts/bundle-macos-app.py",
    "scripts/check-airgap-deps.py",
    "scripts/collect-release-assets.py",
}
RUST_BUILD_INPUT_FOLDERS = ("crates/", "apps/desktop/", "packages/cli/")
CI_PLUMBING_FILES = {"Makefile", ".github/workflows/test.yml", "scripts/ci-plan.py"}
ZERO_SHA = "0" * 40


def touches_rust_build(paths):
    return any(path in RUST_BUILD_INPUT_FILES or path.startswith(RUST_BUILD_INPUT_FOLDERS) for path in paths)


def touches_ci_plumbing(paths):
    return any(path in CI_PLUMBING_FILES for path in paths)


def rust_runner_oses(event, changed_paths):
    if event == "workflow_dispatch" or changed_paths is None:
        return list(EVERY_OS)
    if touches_rust_build(changed_paths):
        return list(EVERY_OS) if event == "pull_request" else [LINUX, WINDOWS]
    if touches_ci_plumbing(changed_paths):
        return [LINUX]
    return []


def changed_paths_between(base, head):
    if not base or base == ZERO_SHA:
        return None
    diff = subprocess.run(["git", "diff", "--name-only", f"{base}..{head}"], capture_output=True, text=True)
    if diff.returncode != 0:
        return None
    return diff.stdout.splitlines()


def main():
    event = os.environ.get("EVENT_NAME", "workflow_dispatch")
    base = os.environ.get("PR_BASE") if event == "pull_request" else os.environ.get("PUSH_BEFORE")
    head = os.environ.get("HEAD_SHA", "HEAD")
    oses = rust_runner_oses(event, changed_paths_between(base, head))
    line = f"rust_os={json.dumps(oses)}"
    print(line)
    output = os.environ.get("GITHUB_OUTPUT")
    if not output:
        return 0
    with open(output, "a", encoding="utf-8", newline="\n") as handle:
        handle.write(line + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
