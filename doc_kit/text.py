"""Plain-text helpers: language detection, reading time, heading slugs, input normalization, frontmatter."""

import html
import math
import re
from typing import Dict, Tuple

# ---------------------------------------------------------------------------
# Language Detection & Reading Time Estimation
# ---------------------------------------------------------------------------
_PROSE_STRIP = re.compile(r"(?is)<!--.*?-->|<(style|script|pre|code)\b.*?</\1>|<[^>]*>|&#?[0-9a-z]+;")
_JP_CHARS = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")
_LATIN_CHARS = re.compile(r"[A-Za-z]")


def is_japanese(text: str) -> bool:
    prose = _PROSE_STRIP.sub(" ", text)
    jp = len(_JP_CHARS.findall(prose))
    return jp * 10 > jp + len(_LATIN_CHARS.findall(prose))


def estimate_reading_minutes(text: str) -> int:
    """Estimate reading time from prose (JP ~500 chars/min, Latin ~220 words/min), excluding hidden balloons."""
    no_balloons = re.sub(r'<span class="dk-balloon"[\s\S]*?</span></span>', "", text)
    prose = _PROSE_STRIP.sub(" ", no_balloons)
    jp_chars = len(_JP_CHARS.findall(prose))
    en_words = len(re.findall(r"[A-Za-z0-9]+", prose))
    mins = (jp_chars / 500.0) + (en_words / 220.0)
    return max(1, math.ceil(mins))


# ---------------------------------------------------------------------------
# Slug Generation (Unicode-safe for Japanese & English headings)
# ---------------------------------------------------------------------------
class Slugger:
    def __init__(self):
        self.counts: Dict[str, int] = {}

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
def parse_frontmatter(src: str) -> Tuple[Dict[str, str], str]:
    src = _normalize_text_input(src)
    if not src.startswith("---\n"):
        return {}, src
    m = re.match(r"^---\n([\s\S]*?)\n---\n?", src)
    if not m:
        return {}, src
    meta: Dict[str, str] = {}
    for line in m.group(1).splitlines():
        line = line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        k, v = line.split(":", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in ('"', "'"):
            v = v[1:-1]
        meta[k.strip().lower()] = v
    return meta, src[m.end() :]
