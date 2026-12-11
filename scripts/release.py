#!/usr/bin/env python3
import argparse
import datetime
import json
import os
import pathlib
import re
import subprocess
import sys
from typing import Dict, List, Optional, Tuple

REPO = pathlib.Path(__file__).resolve().parent.parent
SEMVER_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")
RELEASE_FILES = (
    "Cargo.toml",
    "Cargo.lock",
    "pyproject.toml",
    "uv.lock",
    ".claude-plugin/plugin.json",
    "doc_kit/package.json",
    "CHANGELOG.md",
)
UV_LOCK_PROJECT = "doc-kit-studio"
UV_LOCK_PROJECT_VERSION_RE = re.compile(r'(?m)^(name = "' + re.escape(UV_LOCK_PROJECT) + r'"\nversion = ")([^"]+)(")')
CONV_RE = re.compile(r"^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$")
STRIPPED_GIT_ENV_KEYS = (
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_PREFIX",
)

SECTION_MAP = {
    "feat": "Features",
    "fix": "Fixes",
    "perf": "Performance",
    "refactor": "Refactoring",
    "docs": "Documentation",
    "ci": "CI & Build",
    "build": "CI & Build",
    "test": "Tests",
    "chore": "Maintenance",
    "style": "Maintenance",
    "revert": "Reverts",
}
SECTION_ORDER = (
    "Breaking Changes",
    "Features",
    "Fixes",
    "Performance",
    "Refactoring",
    "Documentation",
    "CI & Build",
    "Tests",
    "Reverts",
    "Maintenance",
    "Other",
)


def _sanitized_git_env() -> Dict[str, str]:
    return {k: v for k, v in os.environ.items() if k not in STRIPPED_GIT_ENV_KEYS}


def _git(repo: pathlib.Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *args],
        cwd=str(repo),
        env=_sanitized_git_env(),
        capture_output=True,
        text=True,
        check=check,
    )


def validate_version(version: str) -> Tuple[int, int, int]:
    m = SEMVER_RE.match(version)
    if not m:
        raise ValueError(f"invalid version {version!r}: expected strict X.Y.Z (e.g. 1.0.0)")
    return int(m.group(1)), int(m.group(2)), int(m.group(3))


def read_section_version(text: str, section: str) -> str:
    in_sec = False
    for line in text.splitlines():
        st = line.strip()
        if st.startswith("["):
            in_sec = st == section
            continue
        m = re.match(r'^version\s*=\s*"([^"]+)"', st) if in_sec else None
        if m:
            return m.group(1)
    raise ValueError(f"could not find version key under {section}")


def update_section_version(text: str, section: str, new_version: str) -> str:
    lines = text.splitlines(keepends=True)
    in_sec = False
    replaced = False
    out = []
    for line in lines:
        st = line.strip()
        if st.startswith("["):
            in_sec = st == section
        elif in_sec and not replaced and re.match(r'^version\s*=\s*"[^"]+"', st):
            line = re.sub(r'^(version\s*=\s*")[^"]+(")', rf"\g<1>{new_version}\g<2>", line, count=1)
            replaced = True
        out.append(line)
    if not replaced:
        raise ValueError(f"could not find version key under {section}")
    return "".join(out)


def update_pyproject_text(text: str, new_version: str, major: int) -> str:
    updated = update_section_version(text, "[project]", new_version)
    if major >= 1:
        updated = updated.replace(
            '"Development Status :: 4 - Beta"',
            '"Development Status :: 5 - Production/Stable"',
        )
    return updated


def update_plugin_json_text(text: str, new_version: str, label: str = ".claude-plugin/plugin.json") -> str:
    data = json.loads(text)
    if not isinstance(data, dict) or "version" not in data:
        raise ValueError(f"missing top-level version in {label}")
    data["version"] = new_version
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def get_previous_tag(repo: pathlib.Path) -> Optional[str]:
    r = _git(repo, "tag", "--list", "v*", "--sort=-v:refname", check=False)
    if r.returncode != 0:
        return None
    tags = [t.strip() for t in r.stdout.splitlines() if t.strip()]
    return tags[0] if tags else None


def collect_commits_since(repo: pathlib.Path, since_rev: Optional[str]) -> List[Tuple[str, str]]:
    if since_rev:
        verify = _git(repo, "rev-parse", "--verify", f"{since_rev}^{{commit}}", check=False)
        if verify.returncode != 0:
            raise ValueError(f"invalid --since revision {since_rev!r}: {verify.stderr.strip() or 'not found'}")
    rev_range = f"{since_rev}..HEAD" if since_rev else "HEAD"
    r = _git(repo, "log", rev_range, "--no-merges", "--pretty=format:%h%x09%s", check=True)
    items: List[Tuple[str, str]] = []
    for line in r.stdout.splitlines():
        if "\t" not in line:
            continue
        sha, subj = line.split("\t", 1)
        if subj.startswith("chore(release):"):
            continue
        items.append((sha.strip(), subj.strip()))
    return items


def update_uv_lock_text(text: str, new_version: str) -> str:
    updated, count = UV_LOCK_PROJECT_VERSION_RE.subn(lambda m: m.group(1) + new_version + m.group(3), text)
    if count != 1:
        raise ValueError(f"uv.lock names {UV_LOCK_PROJECT} {count} times, expected once")
    return updated


def refresh_cargo_lock(repo: pathlib.Path) -> None:
    subprocess.run(
        ["cargo", "update", "--workspace", "--offline"],
        cwd=str(repo),
        env=_sanitized_git_env(),
        check=True,
    )


def build_changelog_section(version: str, date_str: str, commits: List[Tuple[str, str]], intro: str = "") -> str:
    grouped: Dict[str, List[str]] = {}
    for sha, subj in commits:
        m = CONV_RE.match(subj)
        if m:
            ctype, scope, bang, desc = m.groups()
            prefix = f"**{scope}**: " if scope else ""
            bullet = f"- {prefix}{desc} (`{sha}`)"
            sec = "Breaking Changes" if bang else SECTION_MAP.get(ctype, "Other")
        else:
            bullet = f"- {subj} (`{sha}`)"
            sec = "Other"
        grouped.setdefault(sec, []).append(bullet)

    if not grouped:
        raise ValueError("no commits since the previous release: nothing to release")
    lines = [f"## [{version}] - {date_str}", ""]
    if intro.strip():
        lines.extend([intro.strip(), ""])
    for sec in SECTION_ORDER:
        entries = grouped.get(sec)
        if not entries:
            continue
        lines.append(f"### {sec}")
        lines.extend(entries)
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def read_release_intro(repo: pathlib.Path, version: str) -> str:
    path = repo / "docs" / "release-notes" / f"{version}.md"
    return path.read_text(encoding="utf-8") if path.is_file() else ""


def changelog_notes(changelog: str, version: str) -> str:
    m = re.search(rf"(?m)^## \[{re.escape(version)}\][^\n]*\n", changelog)
    if not m:
        raise ValueError(f"CHANGELOG.md has no section for [{version}]")
    rest = changelog[m.end() :]
    nxt = re.search(r"(?m)^## ", rest)
    body = (rest[: nxt.start()] if nxt else rest).strip()
    if not re.search(r"(?m)^- \S", body):
        raise ValueError(f"CHANGELOG.md section [{version}] has no entries; write the release notes first")
    return body + "\n"


def prepend_changelog(existing: str, section: str, version: str) -> str:
    if re.search(rf"^## \[{re.escape(version)}\]", existing, re.M):
        raise ValueError(f"CHANGELOG.md already contains a section for [{version}]")
    m = re.search(r"^## \[", existing, re.M)
    if m:
        return existing[: m.start()] + section + "\n" + existing[m.start() :]
    base = existing.rstrip()
    if not base:
        base = "# Changelog"
    return base + "\n\n" + section


def check_git_preconditions(
    repo: pathlib.Path,
    version: str,
    *,
    allow_branch: bool = False,
    skip_fetch: bool = False,
) -> None:
    status = _git(repo, "status", "--porcelain").stdout.strip()
    if status:
        raise RuntimeError(f"working tree is not clean:\n{status}")

    branch = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
    if not allow_branch and branch != "main":
        raise RuntimeError(f"must release from branch 'main' (currently on {branch!r})")

    tag = f"v{version}"
    if _git(repo, "rev-parse", "-q", "--verify", f"refs/tags/{tag}", check=False).returncode == 0:
        raise RuntimeError(f"tag {tag} already exists locally")

    if not skip_fetch:
        _git(repo, "fetch", "origin", "main", "--tags")
        head_sha = _git(repo, "rev-parse", "HEAD").stdout.strip()
        origin_sha = _git(repo, "rev-parse", "origin/main").stdout.strip()
        if head_sha != origin_sha:
            raise RuntimeError(f"HEAD ({head_sha[:7]}) does not match origin/main ({origin_sha[:7]}); pull or push before releasing")
        remote_tag = _git(repo, "ls-remote", "--tags", "origin", f"refs/tags/{tag}").stdout.strip()
        if remote_tag:
            raise RuntimeError(f"tag {tag} already exists on origin")


def manifest_versions(repo: pathlib.Path) -> Dict[str, str]:
    read = lambda rel: (repo / rel).read_text(encoding="utf-8")  # noqa: E731
    found = {
        "Cargo.toml": read_section_version(read("Cargo.toml"), "[workspace.package]"),
        "pyproject.toml": read_section_version(read("pyproject.toml"), "[project]"),
        ".claude-plugin/plugin.json": json.loads(read(".claude-plugin/plugin.json"))["version"],
        "doc_kit/package.json": json.loads(read("doc_kit/package.json"))["version"],
    }
    for name, version in re.findall(r'(?m)^name = "([^"]+)"\nversion = "([^"]+)"', read("Cargo.lock")):
        if name in ("dockit-core", "doc-kit-studio"):
            found[f"Cargo.lock ({name})"] = version
    for match in UV_LOCK_PROJECT_VERSION_RE.finditer(read("uv.lock")):
        found[f"uv.lock ({UV_LOCK_PROJECT})"] = match.group(2)
    return found


def check_tag(repo: pathlib.Path, version: str, *, skip_fetch: bool = False) -> List[str]:
    validate_version(version)
    problems = [f"{label} says {found}, the tag says {version}" for label, found in manifest_versions(repo).items() if found != version]
    if not skip_fetch:
        _git(repo, "fetch", "--no-tags", "origin", "refs/heads/main:refs/remotes/origin/main")
    if _git(repo, "merge-base", "--is-ancestor", "HEAD", "origin/main", check=False).returncode != 0:
        problems.append("HEAD is not on origin/main")
    return problems


def promote_stable(repo: pathlib.Path, version: str) -> str:
    validate_version(version)
    tag = f"v{version}"
    if _git(repo, "rev-parse", "-q", "--verify", f"refs/tags/{tag}", check=False).returncode != 0:
        raise ValueError(f"no tag {tag} here: release it first")
    _git(repo, "push", "origin", f"{tag}^{{commit}}:refs/heads/stable")
    return tag


def _print_dry_run(
    current_version: str, version: str, effective_since: Optional[str], commits: List[Tuple[str, str]], section: str
) -> None:
    print(f"[dry-run] Would bump version {current_version} -> {version} (tag v{version})")
    if effective_since:
        print(f"[dry-run] Commits since {effective_since}: {len(commits)}")
    else:
        print(f"[dry-run] No prior v* tag found; commits collected: {len(commits)}")
    print("[dry-run] Preview CHANGELOG.md section:\n")
    print(section)


def _snapshot_release_files(repo: pathlib.Path) -> Dict[pathlib.Path, Optional[bytes]]:
    snapshots: Dict[pathlib.Path, Optional[bytes]] = {}
    for rel in RELEASE_FILES:
        p = repo / rel
        snapshots[p] = p.read_bytes() if p.exists() else None
    return snapshots


def _restore_original_bytes(path: pathlib.Path, original: Optional[bytes]) -> None:
    if original is not None:
        path.write_bytes(original)
        return
    if path.exists():
        path.unlink()


def _roll_back_release_files(repo: pathlib.Path, original_bytes: Dict[pathlib.Path, Optional[bytes]]) -> None:
    _git(repo, "reset", "-q", "HEAD", "--", *RELEASE_FILES, check=False)
    for path, original in original_bytes.items():
        _restore_original_bytes(path, original)


def _report_tag_failure_after_release_commit(version: str) -> None:
    print(
        f"error: release commit succeeded but creating tag v{version} failed; "
        f"working tree left clean at release commit. Fix and run: git tag -a v{version} -m 'Release v{version}'",
        file=sys.stderr,
    )


def run_release(
    repo: pathlib.Path,
    version: str,
    *,
    dry_run: bool = False,
    allow_branch: bool = False,
    skip_fetch: bool = False,
    skip_ci: bool = False,
    since_rev: Optional[str] = None,
    date_str: Optional[str] = None,
) -> str:
    new_tuple = validate_version(version)
    major = new_tuple[0]
    check_git_preconditions(repo, version, allow_branch=allow_branch, skip_fetch=skip_fetch)

    cargo_path = repo / "Cargo.toml"
    pyproject_path = repo / "pyproject.toml"
    uv_lock_path = repo / "uv.lock"
    plugin_path = repo / ".claude-plugin" / "plugin.json"
    npm_package_path = repo / "doc_kit" / "package.json"
    changelog_path = repo / "CHANGELOG.md"

    cargo_text = cargo_path.read_text(encoding="utf-8")
    current_version = read_section_version(cargo_text, "[workspace.package]")
    current_tuple = validate_version(current_version)
    if new_tuple <= current_tuple:
        raise ValueError(f"new version {version} must be greater than current version {current_version}")

    effective_since = since_rev or get_previous_tag(repo)
    commits = collect_commits_since(repo, effective_since)
    today = date_str or datetime.date.today().isoformat()
    section = build_changelog_section(version, today, commits, intro=read_release_intro(repo, version))

    new_cargo = update_section_version(cargo_text, "[workspace.package]", version)
    new_pyproject = update_pyproject_text(pyproject_path.read_text(encoding="utf-8"), version, major)
    new_uv_lock = update_uv_lock_text(uv_lock_path.read_text(encoding="utf-8"), version)
    new_plugin = update_plugin_json_text(plugin_path.read_text(encoding="utf-8"), version)
    new_npm_package = update_plugin_json_text(npm_package_path.read_text(encoding="utf-8"), version, "doc_kit/package.json")
    existing_changelog = changelog_path.read_text(encoding="utf-8") if changelog_path.exists() else "# Changelog\n"
    new_changelog = prepend_changelog(existing_changelog, section, version)

    if dry_run:
        _print_dry_run(current_version, version, effective_since, commits, section)
        return section

    original_bytes_for_rollback = _snapshot_release_files(repo)
    committed = False
    try:
        cargo_path.write_text(new_cargo, encoding="utf-8")
        pyproject_path.write_text(new_pyproject, encoding="utf-8")
        uv_lock_path.write_text(new_uv_lock, encoding="utf-8")
        plugin_path.write_text(new_plugin, encoding="utf-8")
        npm_package_path.write_text(new_npm_package, encoding="utf-8")
        changelog_path.write_text(new_changelog, encoding="utf-8")

        refresh_cargo_lock(repo)
        if not skip_ci:
            subprocess.run(["make", "ci"], cwd=str(repo), env=_sanitized_git_env(), check=True)

        _git(repo, "add", "--", *RELEASE_FILES)
        _git(repo, "commit", "-m", f"chore(release): v{version}", "--", *RELEASE_FILES)
        committed = True
        _git(repo, "tag", "-a", f"v{version}", "-m", f"Release v{version}")
    except BaseException:
        if committed:
            _report_tag_failure_after_release_commit(version)
        else:
            _roll_back_release_files(repo, original_bytes_for_rollback)
        raise

    print(f"Created release commit and annotated tag v{version}.")
    print("Review with `git show --stat HEAD`, then publish with:")
    print("  git push origin main --follow-tags")
    print("After publishing the draft GitHub Release, advance the stable plugin ref with:")
    print(f'  git push origin "v{version}^{{commit}}:refs/heads/stable"')
    return section


def _check_tag_command(version: str, skip_fetch: bool) -> int:
    try:
        problems = check_tag(REPO, version, skip_fetch=skip_fetch)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        problems = [str(exc)]
    for problem in problems:
        print(f"release check failed: {problem}", file=sys.stderr)
    if not problems:
        print(f"ok: the manifests say {version} and HEAD is on origin/main")
    return 1 if problems else 0


def _promote_stable_command(version: str) -> int:
    try:
        print(f"ok: stable is now {promote_stable(REPO, version)}")
    except (ValueError, subprocess.CalledProcessError) as exc:
        print(f"promote failed: {getattr(exc, 'stderr', None) or exc}", file=sys.stderr)
        return 1
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Prepare a doc-kit release commit and annotated tag.")
    parser.add_argument("version", help="Release version in strict X.Y.Z format (e.g. 1.0.0)")
    parser.add_argument("--dry-run", action="store_true", help="Preview changes without modifying any files")
    parser.add_argument("--since", default=None, help="Git revision to collect CHANGELOG commits from (default: latest v* tag)")
    parser.add_argument("--allow-branch", action="store_true", help="Allow running outside the main branch")
    parser.add_argument("--skip-fetch", action="store_true", help="Skip fetching and checking origin/main")
    parser.add_argument("--skip-ci", action="store_true", help="Skip running make ci before committing")
    parser.add_argument("--notes", action="store_true", help="Print the CHANGELOG.md section of VERSION (the release notes) and exit")
    parser.add_argument(
        "--check-tag", action="store_true", help="Check that the manifests say VERSION and HEAD is on origin/main, and exit"
    )
    parser.add_argument(
        "--promote-stable",
        action="store_true",
        help="Fast-forward origin's stable branch, which the plugin marketplace installs, to vVERSION",
    )
    args = parser.parse_args(argv)

    if args.promote_stable:
        return _promote_stable_command(args.version)

    if args.check_tag:
        return _check_tag_command(args.version, args.skip_fetch)

    if args.notes:
        try:
            validate_version(args.version)
            sys.stdout.write(changelog_notes((REPO / "CHANGELOG.md").read_text(encoding="utf-8"), args.version))
        except (ValueError, OSError) as exc:
            print(f"release failed: {exc}", file=sys.stderr)
            return 1
        return 0

    try:
        run_release(
            REPO,
            args.version,
            dry_run=args.dry_run,
            allow_branch=args.allow_branch,
            skip_fetch=args.skip_fetch,
            skip_ci=args.skip_ci,
            since_rev=args.since,
        )
    except (ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"release failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
