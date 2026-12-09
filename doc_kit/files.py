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


def _refuse_markdown_output(out_path: pathlib.Path, cmd: str) -> None:
    """A page or XML is never written into a .md path: that file is someone's writing."""
    if out_path.suffix.lower() in (".md", ".markdown"):
        sys.exit(f"dockit {cmd}: will not write into a Markdown file: {out_path} (name the output .html or .xml)")


def free_path(path: pathlib.Path) -> pathlib.Path:
    """`path` if nothing is there, else the first free `name-2.md`, `name-3.md`, ... beside it."""
    if not path.exists() and not path.is_symlink():
        return path
    n = 2
    while True:
        cand = path.with_name(f"{path.stem}-{n}{path.suffix}")
        if not cand.exists() and not cand.is_symlink():
            return cand
        n += 1
