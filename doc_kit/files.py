"""Output-path resolution and the guards that keep a command from overwriting its own input."""

import os
import pathlib
import sys
import unicodedata
from typing import List, Optional


def _is_same_file(a: pathlib.Path, b: pathlib.Path) -> bool:
    try:
        if a.exists() and b.exists() and os.path.samefile(a, b):
            return True
    except OSError:
        pass
    try:
        return a.resolve() == b.resolve()
    except OSError:
        return False


def _norm_filename_key(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


def _resolve_output_path(
    raw_out: Optional[str],
    default_path: pathlib.Path,
    default_filename: str,
    cmd: str,
) -> pathlib.Path:
    if not raw_out:
        out_path = default_path
    else:
        wants_dir = raw_out.endswith("/") or raw_out.endswith(os.sep) or (os.altsep is not None and raw_out.endswith(os.altsep))
        cand = pathlib.Path(raw_out)
        if wants_dir or cand.is_dir():
            if cand.exists() and not cand.is_dir():
                sys.exit(f"dockit {cmd}: output directory path is an existing file: {cand}")
            out_path = cand / default_filename
        else:
            out_path = cand
    if out_path.exists() and out_path.is_dir():
        sys.exit(f"dockit {cmd}: output path is an existing directory: {out_path}")
    return out_path


def _guard_output_not_input(out_path: pathlib.Path, inputs: List[pathlib.Path], cmd: str) -> None:
    for src in inputs:
        if _is_same_file(out_path, src):
            sys.exit(f"dockit {cmd}: output path must not overwrite input file: {out_path}")


def _guard_markdown_overwrite(out_path: pathlib.Path, force: bool, cmd: str) -> None:
    if out_path.exists() and out_path.suffix.lower() in (".md", ".markdown") and not force:
        sys.exit(f"dockit {cmd}: refusing to overwrite existing Markdown file {out_path} (use --force to overwrite)")
