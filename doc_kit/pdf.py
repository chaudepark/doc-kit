"""dockit pdf: print a page to PDF with a local Chromium-family browser."""

import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Optional

from .css import load_kit_css
from .files import _guard_output_not_input, _resolve_output_path
from .interactive import need_file, tell_written
from .page import build_markdown_file

# ---------------------------------------------------------------------------
# Executive PDF Export (dockit pdf — zero external PDF libraries!)
# ---------------------------------------------------------------------------
_BROWSERS = (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
)


def _find_browser() -> Optional[str]:
    if os.environ.get("DOCKIT_BROWSER"):
        env_b = shutil.which(os.environ["DOCKIT_BROWSER"])
        if not env_b:
            sys.exit(f"dockit pdf: DOCKIT_BROWSER is set but is not a runnable browser: {os.environ['DOCKIT_BROWSER']}")
        return env_b
    for p in _BROWSERS:
        if pathlib.Path(p).exists():
            return p
    return shutil.which("chromium") or shutil.which("google-chrome") or shutil.which("chromium-browser") or shutil.which("msedge")


def cmd_pdf(args) -> int:
    t0 = time.perf_counter()
    raw_in = args.input or need_file("pdf", (".md", ".markdown", ".html", ".htm"), "guide.md")
    src = pathlib.Path(raw_in).resolve()
    if not src.is_file():
        sys.exit(f"dockit pdf: file not found: {src}")
    out = _resolve_output_path(args.out, src.with_suffix(".pdf"), f"{src.stem}.pdf", "pdf").resolve()
    _guard_output_not_input(out, [src], "pdf")
    browser = _find_browser()
    if not browser:
        sys.exit("dockit pdf: no Chromium-family browser found (install Chrome/Brave/Edge/Chromium or set DOCKIT_BROWSER)")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        if src.suffix.lower() in (".html", ".htm"):
            html_file = src
        else:
            kit_css = load_kit_css()
            page = build_markdown_file(src, kit_css=kit_css, enable_toc=False)
            html_file = pathlib.Path(td) / "print.html"
            html_file.write_text(page, encoding="utf-8")
        printed = pathlib.Path(td) / "print.pdf"  # moved over `out` only once the browser has written it
        profile_dir = pathlib.Path(td) / "browser-profile"
        profile_dir.mkdir(exist_ok=True)
        r = subprocess.run(
            [
                browser,
                "--headless=new",
                "--disable-gpu",
                f"--user-data-dir={profile_dir}",
                "--no-first-run",
                "--no-default-browser-check",
                "--no-pdf-header-footer",
                f"--print-to-pdf={printed}",
                html_file.as_uri(),
            ],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if r.returncode != 0 or not printed.is_file() or printed.stat().st_size == 0:
            detail = " ".join(r.stderr.split())[:200] or "it wrote no PDF"
            sys.exit(f"dockit pdf: browser failed ({r.returncode}), no PDF written: {detail}")
        shutil.move(str(printed), str(out))
    ms = (time.perf_counter() - t0) * 1000.0
    size = out.stat().st_size
    tell_written(f"exported {out} ({size / 1024:.1f} KB) in {ms:.0f}ms", out, size)
    return 0
