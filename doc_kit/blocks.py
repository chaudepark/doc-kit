import re
from typing import Callable, List, NamedTuple, Optional, Tuple, TypeVar

_DIRECTIVE_OPEN = re.compile(r"^(:{3,})\s*([a-zA-Z][\w-]*)(?:\s+(.*))?$")
_DIRECTIVE_CLOSE = re.compile(r":{3,}")
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$")
_FENCE_RE = re.compile(r"^(`{3,}|~{3,})([^\s`~]*)(.*)$")
_HR_RE = re.compile(r"^(?:[-*_]\s*){3,}$")
_UL_RE = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_OL_RE = re.compile(r"^(\s*)\d+[.)]\s+(.*)$")
_TABLE_SEP_RE = re.compile(r"^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$")
_RAW_HTML_OPEN = re.compile(r"^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b", re.I)
_H3_HEADING_LINE = re.compile(r"^###\s+(.+)$")
_TASK_ITEM = re.compile(r"^\[([ xX])\]\s+(.*)$")

_LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES = r"((?:[^()\n]|\([^()\n]*\))+?)"
_OPTIONAL_QUOTED_LINK_TITLE = r"(?:\s+\"([^\"\n]*)\")?"
LINK_DEST = r"\(" + _LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES + _OPTIONAL_QUOTED_LINK_TITLE + r"\)"

_STANDALONE_IMAGE = re.compile(r"!\[([^\]]*)\]" + LINK_DEST)

MAX_NESTING_DEPTH = 50
NESTING_TOO_DEEP_WARNING = f"lists, blockquotes and ::: blocks nest more than {MAX_NESTING_DEPTH} deep: the deeper ones are shown as text"
_Rendered = TypeVar("_Rendered")


def split_glossary_entry(line: str) -> Optional[Tuple[str, str]]:
    entry = re.sub(r"^\s*[-*+]\s+", "", line.strip())
    m = re.search(r"[:：]", entry)
    return (entry[: m.start()], entry[m.end() :].strip()) if m else None


def _fence_closer_pattern(fence_marker: str) -> str:
    return rf"{re.escape(fence_marker[0])}{{{len(fence_marker)},}}"


def directive_body(lines: List[str], start: int) -> Tuple[List[str], int, bool]:
    depth, inner = 1, []
    open_fence_closer: Optional[str] = None
    for index in range(start, len(lines)):
        stripped = lines[index].strip()
        fence = _FENCE_RE.match(stripped)
        if open_fence_closer:
            open_fence_closer = None if re.fullmatch(open_fence_closer, stripped) else open_fence_closer
        elif fence:
            open_fence_closer = _fence_closer_pattern(fence.group(1))
        elif _DIRECTIVE_OPEN.match(stripped):
            depth += 1
        elif _DIRECTIVE_CLOSE.fullmatch(stripped):
            depth -= 1
        if depth == 0:
            return inner, index + 1, True
        inner.append(lines[index])
    return inner, len(lines), False


def warn_nesting_too_deep(warnings: List[str]) -> None:
    if NESTING_TOO_DEEP_WARNING not in warnings:
        warnings.append(NESTING_TOO_DEEP_WARNING)


class NestingDepth:
    def __init__(self) -> None:
        self.level = 0

    def exceeded(self) -> bool:
        return self.level >= MAX_NESTING_DEPTH

    def inside(self, render: Callable[..., _Rendered], *args: object, **kwargs: object) -> _Rendered:
        self.level += 1
        try:
            return render(*args, **kwargs)
        finally:
            self.level -= 1


def _first_index_where(lines: List[str], start: int, line_matches: Callable[[str], object]) -> int:
    return next((index for index in range(start, len(lines)) if line_matches(lines[index])), len(lines))


def _starts_table(lines: List[str], index: int) -> bool:
    return bool("|" in lines[index].strip() and index + 1 < len(lines) and _TABLE_SEP_RE.match(lines[index + 1].strip()))


def _starts_list(line: str) -> bool:
    return bool(_UL_RE.match(line) or _OL_RE.match(line))


_PARAGRAPH_INTERRUPTING_PATTERNS = (_DIRECTIVE_OPEN, _FENCE_RE, _HEADING_RE, _HR_RE, _RAW_HTML_OPEN)


def _interrupts_paragraph(lines: List[str], index: int) -> bool:
    line = lines[index]
    stripped = line.strip()
    return bool(
        not stripped
        or any(pattern.match(stripped) for pattern in _PARAGRAPH_INTERRUPTING_PATTERNS)
        or stripped.startswith(">")
        or _starts_list(line)
        or _STANDALONE_IMAGE.fullmatch(stripped)
        or _starts_table(lines, index)
    )


class _ListShape(NamedTuple):
    is_ordered: bool
    marker_pattern: "re.Pattern[str]"
    base_indent: int
    start_number: int

    @property
    def tag(self) -> str:
        return "ol" if self.is_ordered else "ul"

    @property
    def item_body_indent(self) -> int:
        return self.base_indent + 2


def _list_shape_at(lines: List[str], start: int) -> _ListShape:
    is_ordered = bool(_OL_RE.match(lines[start]))
    marker_pattern = _OL_RE if is_ordered else _UL_RE
    base_indent = len(marker_pattern.match(lines[start]).group(1))
    start_number = int(re.match(r"\s*(\d+)", lines[start]).group(1)) if is_ordered else 1
    return _ListShape(is_ordered, marker_pattern, base_indent, start_number)


def _is_sibling_item(line: str, shape: _ListShape) -> bool:
    marker = shape.marker_pattern.match(line)
    return bool(marker) and len(marker.group(1)) == shape.base_indent


def _list_marker(line: str) -> Optional[re.Match]:
    return _UL_RE.match(line) or _OL_RE.match(line)


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _next_filled_index(lines: List[str], start: int) -> int:
    return _first_index_where(lines, start, str.strip)


def _continues_item_text(line: str, shape: _ListShape) -> bool:
    return line.startswith(" " * shape.item_body_indent) and not _FENCE_RE.match(line.strip())


def _belongs_to_item_body(lines: List[str], index: int, shape: _ListShape) -> bool:
    if lines[index].strip():
        return _indent(lines[index]) >= shape.item_body_indent
    following = _next_filled_index(lines, index)
    return following < len(lines) and _indent(lines[following]) >= shape.item_body_indent


def _skip_blank_lines_before_next_sibling(lines: List[str], index: int, shape: _ListShape) -> int:
    following = _next_filled_index(lines, index)
    if following < len(lines) and _is_sibling_item(lines[following], shape):
        return following
    return index


def _stays_in_list_shown_as_text(line: str, base_indent: int) -> bool:
    marker = _list_marker(line)
    return _indent(line) >= base_indent + 2 or bool(marker and len(marker.group(1)) >= base_indent)


def end_of_list_shown_as_text(lines: List[str], start: int) -> int:
    base_indent = len(_list_marker(lines[start]).group(1))
    index = start + 1
    while index < len(lines):
        following = _next_filled_index(lines, index)
        if following == len(lines) or not _stays_in_list_shown_as_text(lines[following], base_indent):
            return index
        index = following + 1
    return index


def _split_at_h3_headings(inner: List[str]) -> Tuple[List[str], List[Tuple[str, List[str]]]]:
    intro: List[str] = []
    sections: List[Tuple[str, List[str]]] = []
    for line in inner:
        heading = _H3_HEADING_LINE.match(line.strip())
        if heading:
            sections.append((heading.group(1).strip(), []))
            continue
        lines_of_current_part = sections[-1][1] if sections else intro
        lines_of_current_part.append(line)
    return intro, sections


def _split_before_and_after(inner: List[str]) -> Tuple[List[str], List[str]]:
    divider = next((index for index, line in enumerate(inner) if _HR_RE.match(line.strip())), None)
    if divider is None:
        return inner, []
    return inner[:divider], inner[divider + 1 :]


def split_table_row(line: str) -> List[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]
