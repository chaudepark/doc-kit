#!/usr/bin/env python3
from __future__ import annotations

import argparse
import http.client
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from typing import NamedTuple, NoReturn

DESCRIPTION = "Pack the npm package, install the tarball into a fresh prefix and run its `dockit` outside the checkout."
REPO = pathlib.Path(__file__).resolve().parent.parent
PACKAGE_DIR = REPO / "packages" / "cli"
PACKAGE_NAME = "doc-kit-studio"
TARBALL_HAS = (
    "package/package.json",
    "package/bin/dockit.js",
    "package/assets/kit.css",
    "package/studio/index.html",
    "package/studio/js/manifest.json",
    "package/docs/syntax.en.md",
    "package/docs/syntax.md",
)
SHIPPED_COPIES = {f"package/docs/{name}": REPO / "docs" / name for name in ("syntax.en.md", "syntax.md")}
TARBALL_LACKS = (".py", "/tests/", "/__pycache__/", ".map")
OTHER_MANAGERS = ("pnpm", "yarn", "bun")
PLACEHOLDERS = ("__KIT_CSS__", "__KIT_JS__", "__STUDIO_CSS__", "__STUDIO_JS__", "__STUDIO_TOKEN__")


def fail(message: str) -> NoReturn:
    sys.exit(f"smoke-installed: {message}")


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, **kwargs)


def must(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    r = run(cmd, **kwargs)
    if r.returncode:
        fail(f"`{' '.join(cmd)}` exited {r.returncode}\n{r.stdout}{r.stderr}")
    return r


def pack_command(out_dir: pathlib.Path, npm: str | None) -> list[str]:
    if not npm:
        fail("needs npm, which comes with Node.js (https://nodejs.org/)")
    return [npm, "pack", "--ignore-scripts", "--pack-destination", str(out_dir), str(PACKAGE_DIR)]


def install_command(tarball: pathlib.Path, prefix: pathlib.Path, npm: str) -> list[str]:
    return [npm, "install", "--global", "--prefix", str(prefix), "--offline", "--ignore-scripts", "--no-audit", "--no-fund", str(tarball)]


class InstallPlan(NamedTuple):
    command: list[str]
    env: dict[str, str]
    bin_dirs: list[pathlib.Path]


def install_plan(manager: str, exe: str, tarball: pathlib.Path, home: pathlib.Path) -> InstallPlan:
    if manager == "pnpm":
        bin_dirs = [home / "bin", home]
        env = {"PNPM_HOME": str(home), "PATH": os.pathsep.join([*map(str, bin_dirs), os.environ.get("PATH", "")])}
        return InstallPlan([exe, "add", "--global", "--offline", f"--config.cache-dir={home / 'cache'}", str(tarball)], env, bin_dirs)
    if manager == "yarn":
        folders = ["--prefix", str(home / "prefix"), "--global-folder", str(home / "global"), "--cache-folder", str(home / "cache")]
        flags = ["--offline", "--ignore-scripts", "--non-interactive", "--no-progress"]
        return InstallPlan(
            [exe, "global", "add", *folders, *flags, str(tarball)], {"COREPACK_ENABLE_DOWNLOAD_PROMPT": "0"}, [home / "prefix" / "bin"]
        )
    return InstallPlan([exe, "add", "--global", str(tarball)], {"BUN_INSTALL": str(home)}, [home / "bin"])


def skip_reason(manager: str, exe: str | None, version: str) -> str | None:
    if not exe:
        return f"{manager} is not on PATH"
    if manager == "yarn" and not version.startswith("1."):
        return f"yarn {version} has no global install (yarn 1 has)"
    return None


def manager_version(exe: str, cwd: pathlib.Path) -> str:
    env = {**os.environ, "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0"}
    return run([exe, "--version"], cwd=cwd, env=env).stdout.strip()


def tarball_problems(dist: pathlib.Path) -> list[str]:
    tarballs = sorted(dist.glob("*.tgz"))
    if len(tarballs) != 1:
        return [f"expected one npm tarball in {dist}, found {[p.name for p in tarballs]}"]
    with tarfile.open(tarballs[0]) as tf:
        names = tf.getnames()
        manifest = json.load(tf.extractfile("package/package.json")) if "package/package.json" in names else {}
    problems = [f"tarball lacks {p}" for p in TARBALL_HAS if p not in names]
    problems += [f"tarball ships {p}" for p in TARBALL_LACKS if any(p in n for n in names)]
    problems += [f"package.json declares {key}" for key in ("scripts", "dependencies") if key in manifest]
    problems += [] if manifest.get("name") == PACKAGE_NAME else [f"package.json names {manifest.get('name')!r}, not {PACKAGE_NAME}"]
    return problems


def copy_problems(dist: pathlib.Path, copies: dict[str, pathlib.Path] = SHIPPED_COPIES) -> list[str]:
    with tarfile.open(next(dist.glob("*.tgz"))) as tf:
        names = tf.getnames()
        shipped = {name: tf.extractfile(name).read() for name in copies if name in names}
    return [
        f"tarball's {name} differs from {copies[name]}; run make build"
        for name, data in shipped.items()
        if data != copies[name].read_bytes()
    ]


def wait_for_studio_port(studio: subprocess.Popen, log: pathlib.Path) -> int:
    deadline = time.monotonic() + 10
    while not re.search(r"http://127\.0\.0\.1:(\d+)", log.read_text(encoding="utf-8")):
        if studio.poll() is not None or time.monotonic() > deadline:
            fail("dockit studio did not start:\n" + log.read_text(encoding="utf-8"))
        time.sleep(0.1)
    return int(re.search(r"http://127\.0\.0\.1:(\d+)", log.read_text(encoding="utf-8")).group(1))


def stop_studio(studio: subprocess.Popen) -> None:
    studio.terminate()
    try:
        studio.wait(timeout=5)
    except subprocess.TimeoutExpired:
        studio.kill()
        studio.wait()


def studio_serves_its_token_page(dockit: str, work: pathlib.Path, env: dict) -> None:
    log = work / "studio.log"
    with open(log, "w", encoding="utf-8") as out:
        studio = subprocess.Popen([dockit, "studio", "."], cwd=work, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=out)
    try:
        port = wait_for_studio_port(studio, log)
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("GET", "/")
        page = conn.getresponse().read().decode("utf-8")
        conn.close()
        if not re.search(r'<meta name="dk-studio-token" content="[^"]+">', page):
            fail("dockit studio served a page without its token")
    finally:
        stop_studio(studio)


def check_lists_the_template_text(dockit: str, work: pathlib.Path, env: dict) -> None:
    checked = run([dockit, "check", "smoke.md"], cwd=work, env=env)
    if checked.returncode != 1 or "smoke.md:" not in checked.stdout:
        fail(f"dockit check should list the example text dockit new left and exit 1, exited {checked.returncode}\n{checked.stdout}")


def guide_prints_the_english_syntax_guide(dockit: str, work: pathlib.Path, env: dict) -> None:
    guide = must([dockit, "guide"], cwd=work, env=env).stdout
    if guide != (REPO / "docs" / "syntax.en.md").read_text(encoding="utf-8"):
        fail("dockit guide, piped, should print docs/syntax.en.md")


def smoke(dockit: str, work: pathlib.Path, version: str) -> None:
    env = {k: v for k, v in os.environ.items() if k not in ("NODE_OPTIONS", "NODE_PATH")}

    def dockit_ok(*args: str) -> subprocess.CompletedProcess:
        return must([dockit, *args], cwd=work, env=env)

    shown = dockit_ok("--version").stdout.strip()
    if shown != f"dockit {version}":
        fail(f"dockit --version says {shown!r}, packages/cli/package.json says {version}")
    usage = run([dockit], cwd=work, env=env)
    if usage.returncode != 2 or "dockit html" not in usage.stderr:
        fail(f"dockit with no arguments should print usage and exit 2, exited {usage.returncode}\n{usage.stderr}")
    dockit_ok("new", "smoke.md")
    dockit_ok("smoke.md")
    if not (work / "smoke.html").is_file():
        fail("dockit smoke.md wrote no smoke.html")
    dockit_ok("html", "smoke.md", "-o", "smoke-o.html")
    dockit_ok("check", "smoke.html")
    check_lists_the_template_text(dockit, work, env)
    dockit_ok("playground", "-o", "smoke-pg.html")
    left = [p for p in PLACEHOLDERS if p in (work / "smoke-pg.html").read_text(encoding="utf-8")]
    if left:
        fail(f"dockit playground left placeholders {left}")
    guide_prints_the_english_syntax_guide(dockit, work, env)
    dockit_ok("bench", "smoke.md")
    studio_serves_its_token_page(dockit, work, env)
    for maintainer_only in ("bench", "minify", "playground"):
        r = run([dockit, maintainer_only], cwd=work, env=env)
        if r.returncode == 0 or "    at " in r.stderr:
            fail(f"dockit {maintainer_only} outside a checkout should fail without a stack trace, exited {r.returncode}\n{r.stderr}")


def smoke_with(manager: str, tarball: pathlib.Path, root: pathlib.Path, reference: pathlib.Path, version: str) -> str:
    exe = shutil.which(manager)
    home, work = root / manager / "home", root / manager / "work"
    work.mkdir(parents=True)
    shown_version = manager_version(exe, work) if exe else ""
    reason = skip_reason(manager, exe, shown_version)
    if reason:
        return f"skipped {manager}: {reason}"
    plan = install_plan(manager, exe, tarball, home)
    must(plan.command, cwd=work, env={**os.environ, **plan.env})
    dockit = shutil.which("dockit", path=os.pathsep.join(map(str, plan.bin_dirs)))
    if not dockit:
        fail(f"{manager} installed no dockit into {[str(d) for d in plan.bin_dirs]}")
    env = {k: v for k, v in os.environ.items() if k not in ("NODE_OPTIONS", "NODE_PATH")}
    shown = must([dockit, "--version"], cwd=work, env=env).stdout.strip()
    if shown != f"dockit {version}":
        fail(f"dockit --version from the {manager} install says {shown!r}, not dockit {version}")
    must([dockit, "new", "smoke.md"], cwd=work, env=env)
    must([dockit, "html", "smoke.md"], cwd=work, env=env)
    if (work / "smoke.html").read_bytes() != (reference / "smoke.html").read_bytes():
        fail(f"dockit html from the {manager} install wrote another page than the npm install")
    return f"{manager} {shown_version}"


def keep_tarball(dist: pathlib.Path, dist_dir: pathlib.Path | None) -> None:
    if not dist_dir:
        return
    dist_dir.mkdir(parents=True, exist_ok=True)
    for built in dist.glob("*.tgz"):
        shutil.copy2(built, dist_dir)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=DESCRIPTION)
    parser.add_argument("--dist-dir", type=pathlib.Path, help="also keep the packed tarball here")
    args = parser.parse_args(argv)
    started = time.monotonic()
    npm = shutil.which("npm")
    version = json.loads((PACKAGE_DIR / "package.json").read_text(encoding="utf-8"))["version"]
    with tempfile.TemporaryDirectory(prefix="dockit-smoke-") as tmp:
        dist, work, prefix = pathlib.Path(tmp, "dist"), pathlib.Path(tmp, "work"), pathlib.Path(tmp, "prefix")
        dist.mkdir()
        work.mkdir()
        must(pack_command(dist, npm), cwd=tmp)
        problems = tarball_problems(dist) or copy_problems(dist)
        if problems:
            fail("\n  ".join(["the packed tarball is wrong:", *problems]))
        must(install_command(next(dist.glob("*.tgz")), prefix, npm), cwd=tmp)
        smoke(str(prefix / "bin" / "dockit"), work, version)
        others = [smoke_with(m, next(dist.glob("*.tgz")), pathlib.Path(tmp, "managers"), work, version) for m in OTHER_MANAGERS]
        keep_tarball(dist, args.dist_dir)
    print(
        f"ok: dockit {version} packed, installed from its npm tarball into a fresh prefix and run outside the checkout ({time.monotonic() - started:.0f}s)"
    )
    print(f"ok: the same tarball installed and ran `dockit --version` and `dockit html` with {', '.join(others)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
