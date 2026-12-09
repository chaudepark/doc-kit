"""The two ways dockit runs: with a person at a terminal (it may ask), or from a script, CI or a skill (it never asks)."""

import os
import sys
from typing import Mapping, Optional, Sequence


def is_interactive() -> bool:
    """A person is there: stdin and stdout are terminals and `CI` is not set."""
    if "CI" in os.environ:
        return False
    try:
        return sys.stdin.isatty() and sys.stdout.isatty()
    except (AttributeError, ValueError):
        return False


def ui_lang(env: Optional[Mapping[str, str]] = None) -> str:
    """`ja` when the locale (LC_ALL, then LC_MESSAGES, then LANG) is Japanese, else `en`."""
    env = os.environ if env is None else env
    for key in ("LC_ALL", "LC_MESSAGES", "LANG"):
        value = env.get(key)
        if value:
            return "ja" if value.lower().startswith("ja") else "en"
    return "en"


def need_file(cmd: str, exts: Sequence[str], example: str) -> str:
    """The file a command was run without: a usage error (exit 2) when nobody is there to ask."""
    print(f"dockit {cmd}: which file? e.g. dockit {cmd} {example}", file=sys.stderr)
    sys.exit(2)
