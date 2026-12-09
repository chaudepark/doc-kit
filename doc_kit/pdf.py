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
    env_b = shutil.which(os.environ.get("DOCKIT_BROWSER", "")) if os.environ.get("DOCKIT_BROWSER") else None
    if env_b:
        return env_b
    for p in _BROWSERS:
        if pathlib.Path(p).exists():
            return p
    return shutil.which("chromium") or shutil.which("google-chrome") or shutil.which("chromium-browser") or shutil.which("msedge")


def cmd_pdf(args) -> int:
    t0 = time.perf_counter()
    src = pathlib.Path(args.input).resolve()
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
                f"--print-to-pdf={out}",
                html_file.as_uri(),
            ],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if r.returncode != 0 or not out.exists() or out.stat().st_size == 0:
            sys.exit(f"dockit pdf: browser failed ({r.returncode}): {r.stderr.strip()[:200]}")
    ms = (time.perf_counter() - t0) * 1000.0
    print(f"exported {out} ({out.stat().st_size / 1024:.1f} KB) in {ms:.0f}ms")
    return 0
