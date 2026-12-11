import html
import math
import re
from typing import Dict, NamedTuple, Tuple

_HTML_COMMENT_SCAN_STOPPING_AT_NEXT_OPENER = r"<!--(?:(?!<!--).)*?-->"
_STYLE_SCRIPT_PRE_CODE_ELEMENT_SCAN_STOPPING_AT_NEXT_OPENER = r"<(style|script|pre|code)\b(?:(?!<\1\b).)*?</\1>"
_MARKDOWN_CODE_FENCE = r"(?:^|\n)[ \t]*(`{3,}(?!`)|~{3,}(?!~))[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)"
_MARKDOWN_INLINE_CODE = r"`[^`\n]+`"
_TAG_SCAN_STOPPING_AT_NEXT_TAG_OPENER = r"<[^<>]*>"
_CHARACTER_REFERENCE = r"&#?[0-9a-z]+;"
_PROSE_STRIP = re.compile(
    "(?is)"
    + "|".join(
        (
            _HTML_COMMENT_SCAN_STOPPING_AT_NEXT_OPENER,
            _STYLE_SCRIPT_PRE_CODE_ELEMENT_SCAN_STOPPING_AT_NEXT_OPENER,
            _MARKDOWN_CODE_FENCE,
            _MARKDOWN_INLINE_CODE,
            _TAG_SCAN_STOPPING_AT_NEXT_TAG_OPENER,
            _CHARACTER_REFERENCE,
        )
    )
)
_JP_CHARS = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")
_LATIN_CHARS = re.compile(r"[A-Za-z]")
_LATIN_WORD = re.compile(r"[A-Za-z0-9]+")
JAPANESE_CHARACTERS_READ_PER_MINUTE = 500.0
LATIN_WORDS_READ_PER_MINUTE = 220.0


def is_japanese(text: str) -> bool:
    prose = _PROSE_STRIP.sub(" ", text)
    jp = len(_JP_CHARS.findall(prose))
    return jp * 10 > jp + len(_LATIN_CHARS.findall(prose))


def estimate_reading_minutes(text: str) -> int:
    prose = _PROSE_STRIP.sub(" ", text)
    japanese_minutes = len(_JP_CHARS.findall(prose)) / JAPANESE_CHARACTERS_READ_PER_MINUTE
    latin_minutes = len(_LATIN_WORD.findall(prose)) / LATIN_WORDS_READ_PER_MINUTE
    return max(1, math.ceil(japanese_minutes + latin_minutes))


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
    return src.replace("\x00", "").lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")


_FRONTMATTER_RE = re.compile(r"^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)")
_FRONTMATTER_KEY = re.compile(r"^[^\s:#\"'-][^:]*:")
_QUOTED_YAML_VALUE_WITH_OPTIONAL_TRAILING_COMMENT = re.compile(r"""^(["'])(.*)\1(?:\s+#.*)?$""")
_UNQUOTED_YAML_TRAILING_COMMENT = re.compile(r"(?:^|\s+)#.*$")


def _frontmatter_value(raw_value: str) -> str:
    value = raw_value.strip()
    quoted = _QUOTED_YAML_VALUE_WITH_OPTIONAL_TRAILING_COMMENT.match(value)
    if quoted:
        return quoted.group(2)
    return _UNQUOTED_YAML_TRAILING_COMMENT.sub("", value).strip()


def _is_blank_or_yaml_comment(line: str) -> bool:
    return not line or line.startswith("#")


class Frontmatter(NamedTuple):
    meta: Dict[str, str]
    body: str
    key_lines: Dict[str, int]
    body_line: int


def split_frontmatter(src: str) -> Frontmatter:
    src = _normalize_text_input(src)
    frontmatter_block = _FRONTMATTER_RE.match(src)
    if not frontmatter_block:
        return Frontmatter({}, src, {}, 1)
    meta: Dict[str, str] = {}
    key_lines: Dict[str, int] = {}
    for position, raw_line in enumerate((frontmatter_block.group(1) or "").split("\n")):
        line = raw_line.strip()
        if _is_blank_or_yaml_comment(line):
            continue
        if not _FRONTMATTER_KEY.match(line):
            return Frontmatter({}, src, {}, 1)
        key, value = line.split(":", 1)
        meta[key.strip().lower()] = _frontmatter_value(value)
        key_lines[key.strip().lower()] = position + 2
    return Frontmatter(meta, src[frontmatter_block.end() :], key_lines, frontmatter_block.group(0).count("\n") + 1)


def parse_frontmatter(src: str) -> Tuple[Dict[str, str], str]:
    frontmatter = split_frontmatter(src)
    return frontmatter.meta, frontmatter.body
