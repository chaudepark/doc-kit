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
from typing import NoReturn

DESCRIPTION = "Pack the npm package, install the tarball into a fresh prefix and run its `dockit` outside the checkout."
REPO = pathlib.Path(__file__).resolve().parent.parent
PACKAGE_DIR = REPO / "doc_kit"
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


def smoke(dockit: str, work: pathlib.Path, version: str) -> None:
    env = {k: v for k, v in os.environ.items() if k not in ("NODE_OPTIONS", "NODE_PATH")}

    def dockit_ok(*args: str) -> subprocess.CompletedProcess:
        return must([dockit, *args], cwd=work, env=env)

    shown = dockit_ok("--version").stdout.strip()
    if shown != f"dockit {version}":
        fail(f"dockit --version says {shown!r}, doc_kit/package.json says {version}")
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
    dockit_ok("bench", "smoke.md")
    studio_serves_its_token_page(dockit, work, env)
    for maintainer_only in ("bench", "minify", "playground"):
        r = run([dockit, maintainer_only], cwd=work, env=env)
        if r.returncode == 0 or "    at " in r.stderr:
            fail(f"dockit {maintainer_only} outside a checkout should fail without a stack trace, exited {r.returncode}\n{r.stderr}")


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
        keep_tarball(dist, args.dist_dir)
    print(
        f"ok: dockit {version} packed, installed from its npm tarball into a fresh prefix and run outside the checkout ({time.monotonic() - started:.0f}s)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
