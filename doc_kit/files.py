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


def _ends_with_path_separator(raw_out: str) -> bool:
    separators = [os.sep, "/"] + ([os.altsep] if os.altsep is not None else [])
    return any(raw_out.endswith(separator) for separator in separators)


def _output_path_from_argument(raw_out: str, default_filename: str, cmd: str) -> pathlib.Path:
    candidate = pathlib.Path(raw_out)
    names_a_directory = _ends_with_path_separator(raw_out) or candidate.is_dir()
    if not names_a_directory:
        return candidate
    if candidate.exists() and not candidate.is_dir():
        sys.exit(f"dockit {cmd}: output directory path is an existing file: {candidate}")
    return candidate / default_filename


def _resolve_output_path(
    raw_out: Optional[str],
    default_path: pathlib.Path,
    default_filename: str,
    cmd: str,
) -> pathlib.Path:
    out_path = _output_path_from_argument(raw_out, default_filename, cmd) if raw_out else default_path
    if out_path.exists() and out_path.is_dir():
        sys.exit(f"dockit {cmd}: output path is an existing directory: {out_path}")
    return out_path


def _guard_output_not_input(out_path: pathlib.Path, inputs: List[pathlib.Path], cmd: str) -> None:
    for src in inputs:
        if _is_same_file(out_path, src):
            sys.exit(f"dockit {cmd}: output path must not overwrite input file: {out_path}")


MARKDOWN_SUFFIXES = (".md", ".markdown")


def _refuse_markdown_output(out_path: pathlib.Path, cmd: str) -> None:
    if out_path.suffix.lower() in MARKDOWN_SUFFIXES:
        sys.exit(f"dockit {cmd}: will not write into a Markdown file: {out_path} (name the output .html or .xml)")


def _path_is_taken(path: pathlib.Path) -> bool:
    return path.exists() or path.is_symlink()


def free_path(path: pathlib.Path) -> pathlib.Path:
    if not _path_is_taken(path):
        return path
    number_suffix = 2
    while True:
        numbered_sibling = path.with_name(f"{path.stem}-{number_suffix}{path.suffix}")
        if not _path_is_taken(numbered_sibling):
            return numbered_sibling
        number_suffix += 1
