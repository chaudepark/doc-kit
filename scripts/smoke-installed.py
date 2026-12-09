#!/usr/bin/env python3
from __future__ import annotations

import argparse
import http.client
import importlib.util
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from typing import NoReturn

DESCRIPTION = "Build the sdist and wheel, install the wheel into a fresh venv and run its `dockit` outside the checkout."
REPO = pathlib.Path(__file__).resolve().parent.parent
SDIST_HAS = ("/doc_kit/assets/kit.css", "/doc_kit/studio/index.html", "/tests/fixtures/confluence_export.html")
SDIST_LACKS = ("/.claude/", "/tools/dev/", "/.githooks/")
WHEEL_HAS = ("doc_kit/assets/kit.css", "doc_kit/assets/enhance.js", "doc_kit/studio/index.html", "doc_kit/studio/js/manifest.json")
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


def build_command(out_dir: pathlib.Path, uv: str | None, has_build: bool) -> list[str]:
    if uv:
        return [uv, "build", "--quiet", "--out-dir", str(out_dir), str(REPO)]
    if has_build:
        return [sys.executable, "-m", "build", "--outdir", str(out_dir), str(REPO)]
    fail("needs uv (https://docs.astral.sh/uv/) or the build package (python3 -m pip install build)")


def dist_problems(dist: pathlib.Path) -> list[str]:
    wheels, sdists = sorted(dist.glob("*.whl")), sorted(dist.glob("*.tar.gz"))
    if len(wheels) != 1 or len(sdists) != 1:
        return [f"expected one wheel and one sdist in {dist}, found {[p.name for p in wheels + sdists]}"]
    with tarfile.open(sdists[0]) as tf:
        sdist = tf.getnames()
    with zipfile.ZipFile(wheels[0]) as zf:
        wheel = set(zf.namelist())
    problems = [f"sdist lacks {p}" for p in SDIST_HAS if not any(n.endswith(p) for n in sdist)]
    problems += [f"sdist ships {p}" for p in SDIST_LACKS if any(p in n for n in sdist)]
    problems += [f"wheel lacks {p}" for p in WHEEL_HAS if p not in wheel]
    return problems


def install(wheel: pathlib.Path, venv: pathlib.Path, uv: str | None) -> str:
    python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if uv:
        must([uv, "venv", "--quiet", "--python", sys.executable, str(venv)])
        must([uv, "pip", "install", "--quiet", "--offline", "--no-deps", "--python", str(python), str(wheel)])
    else:
        must([sys.executable, "-m", "venv", str(venv)])
        must([str(python), "-m", "pip", "install", "--quiet", "--no-index", "--no-deps", str(wheel)])
    return str(python.parent / "dockit")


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


def smoke(dockit: str, work: pathlib.Path, version: str) -> None:
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME")}

    def dockit_ok(*args: str) -> subprocess.CompletedProcess:
        return must([dockit, *args], cwd=work, env=env)

    shown = dockit_ok("--version").stdout.strip()
    if shown != f"dockit {version}":
        fail(f"dockit --version says {shown!r}, pyproject.toml says {version}")
    usage = run([dockit], cwd=work, env=env)
    if usage.returncode != 2 or "dockit html" not in usage.stderr:
        fail(f"dockit with no arguments should print usage and exit 2, exited {usage.returncode}\n{usage.stderr}")
    dockit_ok("new", "smoke.md")
    dockit_ok("smoke.md")
    if not (work / "smoke.html").is_file():
        fail("dockit smoke.md wrote no smoke.html")
    dockit_ok("check", "smoke.html")
    dockit_ok("check", "smoke.md")
    dockit_ok("confluence", "smoke.md", "-o", "smoke.xml")
    dockit_ok("confluence", "smoke.xml", "-o", "smoke-rt.md")
    dockit_ok("playground", "-o", "smoke-pg.html")
    left = [p for p in PLACEHOLDERS if p in (work / "smoke-pg.html").read_text(encoding="utf-8")]
    if left:
        fail(f"dockit playground left placeholders {left}")
    dockit_ok("bench", "smoke.md")
    studio_serves_its_token_page(dockit, work, env)
    for maintainer_only in ("bench", "minify", "playground"):
        r = run([dockit, maintainer_only], cwd=work, env=env)
        if r.returncode == 0 or "Traceback" in r.stderr:
            fail(f"dockit {maintainer_only} outside a checkout should fail without a traceback, exited {r.returncode}\n{r.stderr}")


def keep_built_packages(dist: pathlib.Path, dist_dir: pathlib.Path | None) -> None:
    if not dist_dir:
        return
    dist_dir.mkdir(parents=True, exist_ok=True)
    for built in [*dist.glob("*.whl"), *dist.glob("*.tar.gz")]:
        shutil.copy2(built, dist_dir)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=DESCRIPTION)
    parser.add_argument("--dist-dir", type=pathlib.Path, help="also keep the built sdist and wheel here")
    args = parser.parse_args(argv)
    started = time.monotonic()
    uv = shutil.which("uv")
    version = re.search(r'(?m)^version = "([^"]+)"$', (REPO / "pyproject.toml").read_text(encoding="utf-8")).group(1)
    with tempfile.TemporaryDirectory(prefix="dockit-smoke-") as tmp:
        dist, work = pathlib.Path(tmp, "dist"), pathlib.Path(tmp, "work")
        work.mkdir()
        must(build_command(dist, uv, importlib.util.find_spec("build") is not None))
        problems = dist_problems(dist)
        if problems:
            fail("\n  ".join(["the built packages are wrong:", *problems]))
        smoke(install(next(dist.glob("*.whl")), pathlib.Path(tmp, "venv"), uv), work, version)
        keep_built_packages(dist, args.dist_dir)
    print(f"ok: dockit {version} built, installed in a fresh venv and run outside the checkout ({time.monotonic() - started:.0f}s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
