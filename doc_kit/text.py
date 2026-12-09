"""Plain-text helpers: language detection, reading time, heading slugs, input normalization, frontmatter."""

import html
import math
import re
from typing import Dict, Tuple

# ---------------------------------------------------------------------------
# Language Detection & Reading Time Estimation
# ---------------------------------------------------------------------------
# Not prose: comments, style/script/pre/code elements, Markdown code fences and inline code (#59), tags, references.
# An opener's scan stops at the next opener (and a tag at the next "<"), so unclosed runs cost O(n), not O(n^2) (#110).
_PROSE_STRIP = re.compile(
    r"(?is)<!--(?:(?!<!--).)*?-->|<(style|script|pre|code)\b(?:(?!<\1\b).)*?</\1>"
    r"|(?:^|\n)[ \t]*(`{3,}(?!`)|~{3,}(?!~))[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)|`[^`\n]+`|<[^<>]*>|&#?[0-9a-z]+;"
)
_JP_CHARS = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")
_LATIN_CHARS = re.compile(r"[A-Za-z]")


def is_japanese(text: str) -> bool:
    prose = _PROSE_STRIP.sub(" ", text)
    jp = len(_JP_CHARS.findall(prose))
    return jp * 10 > jp + len(_LATIN_CHARS.findall(prose))


def estimate_reading_minutes(text: str) -> int:
    """Estimate reading time from prose (JP ~500 chars/min, Latin ~220 words/min)."""
    prose = _PROSE_STRIP.sub(" ", text)
    jp_chars = len(_JP_CHARS.findall(prose))
    en_words = len(re.findall(r"[A-Za-z0-9]+", prose))
    mins = (jp_chars / 500.0) + (en_words / 220.0)
    return max(1, math.ceil(mins))


# ---------------------------------------------------------------------------
# Slug Generation (Unicode-safe for Japanese & English headings)
# ---------------------------------------------------------------------------
# ids the page itself uses (page.py, enhance.js): a heading called "All" or "dk-search" gets all-2 / dk-search-2
PAGE_IDS = tuple(
    (
        "all home dk-search dk-search-res dk-balloon dk-balloon-t dk-balloon-b dk-balloon-m"
        " dk-drawer dk-drawer-bg dk-drawer-h dk-drawer-in dk-drawer-list dk-data"
    ).split()
)


class Slugger:
    def __init__(self, reserved: Tuple[str, ...] = ()):
        self.counts: Dict[str, int] = dict.fromkeys(reserved, 1)

    def slug(self, heading_text: str) -> str:
        plain = re.sub(r"<[^>]+>", "", heading_text)
        plain = html.unescape(plain).strip().lower()
        base = re.sub(r"[^\w\u3040-\u30ff\u4e00-\u9fff-]+", "-", plain).strip("-")
        if not base:
            base = "section"
        count = self.counts.get(base, 0) + 1
        self.counts[base] = count
        return base if count == 1 else f"{base}-{count}"


def _normalize_text_input(src: str) -> str:
    """Strip NUL bytes, leading UTF-8 BOMs, and normalize CRLF/CR line endings at compile time."""
    return src.replace("\x00", "").lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")


# ---------------------------------------------------------------------------
# Frontmatter Parser (YAML-lite)
# ---------------------------------------------------------------------------
_FRONTMATTER_RE = re.compile(r"^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)")
_FRONTMATTER_KEY = re.compile(r"^[^\s:#\"'-][^:]*:")


def _frontmatter_value(v: str) -> str:
    """A value as YAML reads it: a quoted value keeps its inside (and may carry a comment after), else ' #…' is a comment."""
    v = v.strip()
    q = re.match(r"""^(["'])(.*)\1(?:\s+#.*)?$""", v)
    if q:
        return q.group(2)
    return re.sub(r"(?:^|\s+)#.*$", "", v).strip()


def parse_frontmatter(src: str) -> Tuple[Dict[str, str], str]:
    """Split leading `---` frontmatter (YAML-lite `key: value`, `# comments`) from the body.

    The closing fence is a whole `---` line. A block whose lines are not all `key: value` pairs or comments is
    not frontmatter (a document that opens with a `---` rule keeps its text).
    """
    src = _normalize_text_input(src)
    m = _FRONTMATTER_RE.match(src)
    if not m:
        return {}, src
    meta: Dict[str, str] = {}
    for line in (m.group(1) or "").split("\n"):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if not _FRONTMATTER_KEY.match(line):
            return {}, src
        k, v = line.split(":", 1)
        meta[k.strip().lower()] = _frontmatter_value(v)
    return meta, src[m.end() :]
