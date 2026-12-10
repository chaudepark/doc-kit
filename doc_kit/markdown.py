import base64
import html
import pathlib
import re
from typing import Callable, Dict, Iterator, List, NamedTuple, Optional, Pattern, Set, Tuple, TypeVar

from .text import PAGE_IDS, Slugger, is_japanese, parse_frontmatter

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

_AMPERSAND_NOT_STARTING_A_CHARACTER_REFERENCE = re.compile(r"&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)")

_LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES = r"((?:[^()\n]|\([^()\n]*\))+?)"
_OPTIONAL_QUOTED_LINK_TITLE = r"(?:\s+\"([^\"\n]*)\")?"
LINK_DEST = r"\(" + _LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES + _OPTIONAL_QUOTED_LINK_TITLE + r"\)"

_STANDALONE_IMAGE = re.compile(r"!\[([^\]]*)\]" + LINK_DEST)

_INLINE_CODE = re.compile(r"`([^`\n]+)`")
_INLINE_HTML_KEPT_WHEN_SAFE = re.compile(r"<(?:(svg)\b|(kbd)\b|(span)\b|(ruby)\b|br\s*/?>)")
_RUBY_ANNOTATION = re.compile(r"\{([^|{}\n]+)\|([^|{}\n]+)\}")
_KEYBOARD_KEY = re.compile(r"\[\[([^\[\]]+)\]\]")
_TIP_BALLOON = re.compile(r'\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|\'([^\']+)\')\}')
_INLINE_IMAGE = re.compile(r"!\[([^\[\]]*)\]" + LINK_DEST)
_ACTION_BUTTON = re.compile(r"\[([^\[\]]+)\]" + LINK_DEST + r"\{\.(btn-primary|btn)\}")
_BADGE = re.compile(r"\[([^\[\]]+)\]\{\.badge\}")
_LINK = re.compile(r"\[([^\[\]]+)\]" + LINK_DEST)
_INLINE_PLACEHOLDER_SEGMENT = re.compile(r"(\x00INL\d+\x00)")
_EM_DASH_BETWEEN_SPACES = re.compile(r"(?:^|\s)(?:---|—)(?:\s|$)")
_EN_DASH_BETWEEN_DIGITS = re.compile(r"(?<=\d)--(?=\d)")
_EN_DASH_BETWEEN_SPACES = re.compile(r"\s--\s")
_EMPHASIS_REPLACEMENTS = (
    (re.compile(r"==(.+?)=="), r'<mark class="dk-mark">\1</mark>'),
    (re.compile(r"\*\*\*(.+?)\*\*\*"), r"<strong><em>\1</em></strong>"),
    (re.compile(r"\*\*(.+?)\*\*"), r"<strong>\1</strong>"),
    (re.compile(r"(?<!\*)\*([^*\n]+)\*(?!\*)"), r"<em>\1</em>"),
    (re.compile(r"~~(.+?)~~"), r"<del>\1</del>"),
)

_ASCII_GLOSSARY_WORD = re.compile(r"[A-Za-z0-9 _-]+")
_NOT_AFTER_WORD_CHARACTER_OR_CHARACTER_REFERENCE_START = r"(?<![A-Za-z0-9_&#])"
_NOT_BEFORE_WORD_CHARACTER = r"(?![A-Za-z0-9_])"

_FRONTMATTER_ALLOWED_VALUES = (("toc", ("auto", "true", "false")), ("depth", ("simple", "full")))

MAX_NESTING_DEPTH = 50
NESTING_TOO_DEEP_WARNING = f"lists, blockquotes and ::: blocks nest more than {MAX_NESTING_DEPTH} deep: the deeper ones are shown as text"
_Rendered = TypeVar("_Rendered")

_RAW_SCRIPT_TAG = re.compile(
    r"<\s*/?\s*(?:script|iframe|frame|frameset|object|embed|applet|base|meta|link|form|portal|noscript|template|math)\b", re.I
)

MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg")

KNOWN_DIRECTIVES = frozenset(
    "note info warn warning danger ok tip tldr summary analogy simple deep steps glossary picker flow details"
    " lead abstract how ba cards vals home view section".split()
)

_CALLOUT_VARIANT_BY_KIND = {
    "note": "info",
    "info": "info",
    "tip": "info",
    "warn": "warn",
    "warning": "warn",
    "danger": "danger",
    "ok": "ok",
}
_CALLOUT_DEFAULT_TITLE_JA_EN = {
    "info": ("補足", "Note"),
    "warn": ("注意", "Warning"),
    "danger": ("警告", "Danger"),
    "ok": ("ポイント", "Good to know"),
}

_PROSE_TABLE_MIN_COLUMN_SCORE = 44
_HEADER_WIDTH_SCORE_CAP = 18
_COLUMN_TIER_CLASS_AND_PERCENT = (("dk-col-xs", 11), ("dk-col-sm", 16), ("dk-col-md", 22), ("dk-col-lg", 34))
_COLUMN_TIER_UPPER_SCORES = (12, 22, 38)
_FILL_COLUMN_TIER = -1
_MAX_PERCENT_FOR_NON_FILL_COLUMNS = 62

_FLOW_ARROW_WITH_OPTIONAL_LABEL = re.compile(r"\s*(?:-\[([^\]]+)\]->|->|→)\s*")
_FLOW_NODE_WITH_SUBTITLE = re.compile(r"^(.+?)\s*[（(]([^）)]+)[）)]$")
_FLOW_PADDING_X = 16
_FLOW_PADDING_Y = 16
_FLOW_ROW_GAP = 24
_FLOW_MIN_EDGE_LENGTH = 48
_FLOW_BOX_HEIGHT = 54
_FLOW_MIN_BOX_WIDTH = 116


def escape_text(text: str) -> str:
    return _AMPERSAND_NOT_STARTING_A_CHARACTER_REFERENCE.sub("&amp;", text).replace("<", "&lt;").replace(">", "&gt;")


def unescape_references_the_text_keeps(text: str) -> str:
    return html.unescape(escape_text(text))


def _link_title_attribute(escaped_title: Optional[str]) -> str:
    return f' title="{escaped_title}"' if escaped_title else ""


def plain_text(markup: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", markup))


def raw_html_safe(markup: str) -> bool:
    flat = re.sub(r"[\x00-\x20\x7f-\x9f]+", "", html.unescape(markup))
    return not (
        re.search(r"[\s\"'/]on[a-z]+\s*=", markup, re.I)
        or _RAW_SCRIPT_TAG.search(markup)
        or re.search(r"(?:javascript|vbscript|livescript):", flat, re.I)
        or re.search(r"data:(?!image/(?:png|jpe?g|gif|webp|avif)[;,])", flat, re.I)
        or re.search(r"srcdoc|formaction|@import", flat, re.I)
    )


def safe_image_src(target: str) -> str:
    if "\x00" in target or re.match(r"(?i)^(?:javascript|vbscript|file):|^data:(?!image/)", re.sub(r"[\x00-\x20\s]+", "", target)):
        return "#"
    return target


def is_local_image_target(target: str) -> bool:
    return not re.match(r"^[A-Za-z][A-Za-z0-9+.-]+:", target)


def local_image_refusal(target: str) -> Optional[str]:
    path = re.split(r"[?#]", target, maxsplit=1)[0]
    if re.match(r"^(?:[/\\~]|[A-Za-z]:)", path):
        return "absolute paths are not read"
    if ".." in re.split(r"[/\\]", path):
        return "'..' leaves the document's folder"
    if not path.lower().endswith(IMAGE_EXTENSIONS):
        return "only " + ", ".join(IMAGE_EXTENSIONS) + " files are embedded"
    return None


def _local_image_file_refusal(document_folder: pathlib.Path, path: pathlib.Path) -> Optional[str]:
    if document_folder not in path.parents:
        return "it resolves outside the document's folder"
    if not path.is_file():
        return "it is not a file"
    if path.stat().st_size > MAX_IMAGE_BYTES:
        return f"it is larger than {MAX_IMAGE_BYTES // (1024 * 1024)} MB"
    return None


def sniff_image_mime(data: bytes) -> Optional[str]:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"avif", b"avis"):
        return "image/avif"
    try:
        head = data[:4096].decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    lead = re.sub(r"^(?:\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*", "", head, flags=re.I)
    return "image/svg+xml" if "\x00" not in head and re.match(r"<svg[\s>]", lead) else None


def _svg_markup_when_safe(data: bytes) -> Optional[str]:
    text = data.decode("utf-8-sig")
    if not raw_html_safe(text):
        return None
    return re.sub(r"<\?xml[^>]*\?>", "", text).replace("\x00", "").strip()


def _optional_figcaption(alt: str) -> str:
    return f"<figcaption>{html.escape(alt, quote=False)}</figcaption>" if alt else ""


def _image_tag_or_captioned_figure(src: str, alt: str, block: bool) -> str:
    image = f'<img src="{html.escape(src, quote=True)}" alt="{html.escape(alt, quote=True)}">'
    if not block:
        return image
    return f'<figure class="dk-fig">{image}<figcaption>{html.escape(alt, quote=False)}</figcaption></figure>'


def _inline_svg_image(svg: str, alt: str, block: bool) -> str:
    if not block:
        return svg
    return f'<figure class="dk-fig" role="img" aria-label="{html.escape(alt, quote=True)}">{svg}{_optional_figcaption(alt)}</figure>'


def _data_uri_image(data: bytes, mime: str, alt: str, block: bool) -> str:
    encoded = base64.b64encode(data).decode("ascii")
    image = f'<img src="data:{mime};base64,{encoded}" alt="{html.escape(alt, quote=True)}">'
    if not block:
        return image
    return f'<figure class="dk-fig">{image}{_optional_figcaption(alt)}</figure>'


def split_glossary_entry(line: str) -> Optional[Tuple[str, str]]:
    entry = re.sub(r"^\s*[-*+]\s+", "", line.strip())
    m = re.search(r"[:：]", entry)
    return (entry[: m.start()], entry[m.end() :].strip()) if m else None


def _glossary_names_and_description(line: str) -> Optional[Tuple[List[str], str]]:
    split = split_glossary_entry(line)
    if not split:
        return None
    names_with_aliases, description = split
    names = [name.strip() for name in names_with_aliases.split("|") if name.strip()]
    description = description.strip()
    if not names or not description:
        return None
    return names, description


def _lines_inside_glossary_directives(lines: List[str]) -> List[str]:
    inside_glossary = False
    glossary_lines: List[str] = []
    for line in lines:
        stripped = line.strip()
        if inside_glossary and _DIRECTIVE_CLOSE.fullmatch(stripped):
            inside_glossary = False
            continue
        if inside_glossary:
            glossary_lines.append(line)
            continue
        opener = _DIRECTIVE_OPEN.match(stripped)
        inside_glossary = bool(opener and opener.group(2).lower() == "glossary")
    return glossary_lines


def _extract_glossary(lines: List[str]) -> Tuple[List[Dict[str, object]], Dict[str, Dict[str, object]]]:
    entries: List[Dict[str, object]] = []
    by_word: Dict[str, Dict[str, object]] = {}
    slugger = Slugger()
    for line in _lines_inside_glossary_directives(lines):
        names_and_description = _glossary_names_and_description(line)
        if names_and_description is None:
            continue
        names, description = names_and_description
        item = {"id": "glossary-" + slugger.slug(names[0]), "term": names[0], "aliases": names[1:], "desc": description}
        entries.append(item)
        by_word.update(dict.fromkeys(names, item))
    return entries, by_word


def _glossary_word_pattern(word: str) -> str:
    escaped = re.escape(word)
    if _ASCII_GLOSSARY_WORD.fullmatch(word):
        return _NOT_AFTER_WORD_CHARACTER_OR_CHARACTER_REFERENCE_START + escaped + _NOT_BEFORE_WORD_CHARACTER
    return escaped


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


def source_lines_as_text(lines: List[str]) -> str:
    text = "\n".join(line.strip() for line in lines if line.strip())
    return f"<p>{html.escape(text, quote=False)}</p>" if text else ""


class NestingDepth:
    def __init__(self, warnings: List[str]) -> None:
        self.level = 0
        self.warnings = warnings

    def exceeded(self) -> bool:
        if self.level < MAX_NESTING_DEPTH:
            return False
        if NESTING_TOO_DEEP_WARNING not in self.warnings:
            self.warnings.append(NESTING_TOO_DEEP_WARNING)
        return True

    def inside(self, render: Callable[..., _Rendered], *args: object, **kwargs: object) -> _Rendered:
        self.level += 1
        try:
            return render(*args, **kwargs)
        finally:
            self.level -= 1


def _restore_placeholders(text: str, placeholders: List[str], tag: str) -> str:
    marker = f"\x00{tag}"
    pattern = re.compile(rf"\x00{tag}(\d{{1,6}})\x00")
    limit = len(placeholders) + 1
    for _ in range(limit):
        if marker not in text:
            break
        updated = pattern.sub(
            lambda m: placeholders[int(m.group(1))] if int(m.group(1)) < len(placeholders) else "",
            text,
        )
        if updated == text:
            break
        text = updated
    return text


def _placeholder_plain_text(text: str, placeholders: List[str], tag: str) -> str:
    expanded = _restore_placeholders(text, placeholders, tag)
    stripped = re.sub(r"<[^>]+>", "", expanded)
    return html.unescape(stripped).replace("\x00", "")


class _FirstMatchFrom:
    def __init__(self, pattern: Pattern[str], text: str) -> None:
        self._pattern = pattern
        self._text = text
        self._searched_from = len(text) + 1
        self._found: Optional["re.Match[str]"] = None

    def at_or_after(self, position: int) -> Optional["re.Match[str]"]:
        if position < self._searched_from or (self._found is not None and self._found.start() < position):
            self._searched_from, self._found = position, self._pattern.search(self._text, position)
        return self._found


class _FirstMatchesFrom(Dict[Pattern[str], _FirstMatchFrom]):
    def __init__(self, text: str) -> None:
        super().__init__()
        self._text = text

    def __missing__(self, pattern: Pattern[str]) -> _FirstMatchFrom:
        scan = self[pattern] = _FirstMatchFrom(pattern, self._text)
        return scan


class LazyPair(NamedTuple):
    closer: Pattern[str]
    attributes_before_the_body: bool
    body_ends_at: Optional[Pattern[str]] = None
    attributes_contain: Optional[Pattern[str]] = None


class LazyPairMatch(NamedTuple):
    opener: "re.Match[str]"
    end: int
    whole: str
    attributes: str
    body: str


_TAG_END = re.compile(">")
_LINE_END = re.compile("\n")
_INLINE_HTML_PAIRS = (
    LazyPair(re.compile("</svg>"), False),
    LazyPair(re.compile("</kbd>"), True, _LINE_END),
    LazyPair(re.compile("</span>"), True, _LINE_END),
    LazyPair(re.compile("</ruby>"), True, _LINE_END),
)


def _attributes_hold(pair: LazyPair, attributes_start: int, tag_end: "re.Match[str]", scans: _FirstMatchesFrom) -> bool:
    if pair.attributes_contain is None:
        return True
    found = scans[pair.attributes_contain].at_or_after(attributes_start)
    return found is not None and found.end() <= tag_end.start()


def _lazy_pair_span(candidate: "re.Match[str]", pair: Optional[LazyPair], scans: _FirstMatchesFrom) -> Optional[Tuple[int, int, int]]:
    body_start = candidate.end()
    if pair is None:
        return body_start, body_start, body_start
    if pair.attributes_before_the_body:
        tag_end = scans[_TAG_END].at_or_after(body_start)
        if tag_end is None or not _attributes_hold(pair, body_start, tag_end, scans):
            return None
        body_start = tag_end.end()
    closer = scans[pair.closer].at_or_after(body_start)
    if closer is None:
        return None
    body_end = scans[pair.body_ends_at].at_or_after(body_start) if pair.body_ends_at else None
    if body_end is not None and body_end.start() < closer.start():
        return None
    return body_start, closer.start(), closer.end()


def lazy_pair_matches(text: str, opener: Pattern[str], pairs: Tuple[LazyPair, ...]) -> Iterator[LazyPairMatch]:
    scans = _FirstMatchesFrom(text)
    done = 0
    for candidate in opener.finditer(text):
        pair = pairs[candidate.lastindex - 1] if candidate.lastindex else None
        span = _lazy_pair_span(candidate, pair, scans) if candidate.start() >= done else None
        if span is None:
            continue
        body_start, body_end, end = span
        attributes = text[candidate.end() : body_start - 1] if pair and pair.attributes_before_the_body else ""
        yield LazyPairMatch(candidate, end, text[candidate.start() : end], attributes, text[body_start:body_end])
        done = end


def sub_lazy_pair_matches(text: str, opener: Pattern[str], pairs: Tuple[LazyPair, ...], repl: Callable[[LazyPairMatch], str]) -> str:
    out: List[str] = []
    done = 0
    for match in lazy_pair_matches(text, opener, pairs):
        out.append(text[done : match.opener.start()])
        out.append(repl(match))
        done = match.end
    out.append(text[done:])
    return "".join(out)


def sub_lazy_pairs(text: str, opener: Pattern[str], pairs: Tuple[LazyPair, ...], repl: Callable[[str, str], str]) -> str:
    return sub_lazy_pair_matches(text, opener, pairs, lambda match: repl(match.whole, match.body))


class _HeldInlineSnippets:
    tag = "INL"

    def __init__(self) -> None:
        self.snippets: List[str] = []

    def hold(self, snippet: str) -> str:
        index = len(self.snippets)
        self.snippets.append(snippet)
        return f"\x00{self.tag}{index}\x00"

    def plain_text(self, text: str) -> str:
        return _placeholder_plain_text(text, self.snippets, self.tag)

    def restore(self, text: str) -> str:
        return _restore_placeholders(text, self.snippets, self.tag)


def _apply_dashes(text: str, held: _HeldInlineSnippets) -> str:
    text = _EM_DASH_BETWEEN_SPACES.sub(lambda m: held.hold('<span class="dk-dash" aria-hidden="true">—</span>'), text)
    text = _EN_DASH_BETWEEN_DIGITS.sub("–", text)
    return _EN_DASH_BETWEEN_SPACES.sub(" – ", text)


def _apply_emphasis(text: str) -> str:
    for pattern, replacement in _EMPHASIS_REPLACEMENTS:
        text = pattern.sub(replacement, text)
    return text


def _visual_width(cell: str) -> int:
    plain = re.sub(r"<[^>]+>|[`*~\[\]]", "", cell)
    return sum(2 if ch > "⹿" else 1 for ch in plain.strip())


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


def _column_width_scores(header: List[str], rows: List[List[str]]) -> List[int]:
    scores: List[int] = []
    for column in range(len(header)):
        widths = sorted(_visual_width(row[column]) for row in rows if column < len(row))
        third_quartile_width = widths[int((len(widths) - 1) * 0.75)] if widths else 0
        header_width = min(_visual_width(header[column]), _HEADER_WIDTH_SCORE_CAP)
        scores.append(max(third_quartile_width, header_width))
    return scores


def _column_tier(score: int) -> int:
    return next(
        (tier for tier, upper_score in enumerate(_COLUMN_TIER_UPPER_SCORES) if score <= upper_score),
        len(_COLUMN_TIER_UPPER_SCORES),
    )


def _non_fill_columns_percent(tiers: List[int]) -> int:
    return sum(_COLUMN_TIER_CLASS_AND_PERCENT[tier][1] for tier in tiers if tier >= 0)


def _shrink_tiers_to_leave_room_for_the_fill_column(tiers: List[int]) -> List[int]:
    while _non_fill_columns_percent(tiers) > _MAX_PERCENT_FOR_NON_FILL_COLUMNS:
        widest = max((column for column, tier in enumerate(tiers) if tier > 0), key=lambda column: tiers[column], default=None)
        if widest is None:
            break
        tiers[widest] -= 1
    return tiers


def _column_class(tier: int) -> str:
    return "dk-col-fill" if tier < 0 else _COLUMN_TIER_CLASS_AND_PERCENT[tier][0]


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


ListEntry = Tuple[Optional[bool], str, str]


def _is_top_level_checklist(shape: _ListShape, entries: List[ListEntry]) -> bool:
    every_item_is_a_task = bool(entries) and all(done is not None for done, _, _ in entries)
    return not shape.is_ordered and shape.base_indent == 0 and every_item_is_a_task


def _task_list_item_html(done: bool, content: str, sub_html: str, checkbox_key_attribute: str) -> str:
    checked = " checked" if done else ""
    return (
        f'<li class="dk-task-li"><label class="dk-check-item">'
        f'<input type="checkbox"{checkbox_key_attribute}{checked}>'
        f"<span>{content}</span></label>{sub_html}</li>"
    )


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


def _split_card_heading_and_tag(heading: str) -> Tuple[str, str]:
    trailing_tag = re.search(r"\s+\[([^\]]+)\]$", heading)
    if not trailing_tag:
        return heading, ""
    heading_is_not_only_a_link = not heading.startswith("[")
    tag_follows_the_link = "](" in heading and trailing_tag.start() > heading.find(")")
    if not (heading_is_not_only_a_link or tag_follows_the_link):
        return heading, ""
    return heading[: trailing_tag.start()].strip(), trailing_tag.group(1).strip()


def _split_before_and_after(inner: List[str]) -> Tuple[List[str], List[str]]:
    divider = next((index for index, line in enumerate(inner) if _HR_RE.match(line.strip())), None)
    if divider is None:
        return inner, []
    return inner[:divider], inner[divider + 1 :]


FlowNode = Tuple[str, str, bool]


def _parse_flow_node(token: str) -> FlowNode:
    label = token.strip()
    highlighted = label.startswith("*") and label.endswith("*") and len(label) > 2
    if highlighted:
        label = label[1:-1].strip()
    with_subtitle = _FLOW_NODE_WITH_SUBTITLE.match(label)
    if with_subtitle:
        return with_subtitle.group(1).strip(), with_subtitle.group(2).strip(), highlighted
    return label, "", highlighted


def _parse_flow_rows(inner: List[str]) -> List[Tuple[List[FlowNode], List[str]]]:
    rows = []
    for raw_line in inner:
        line = raw_line.strip()
        if not line:
            continue
        parts = _FLOW_ARROW_WITH_OPTIONAL_LABEL.split(line)
        nodes = [_parse_flow_node(part) for part in parts[0::2]]
        edge_labels = [(part or "").strip() for part in parts[1::2]]
        rows.append((nodes, edge_labels))
    return rows


def _flow_box_width(label: str, subtitle: str) -> int:
    label_width = _visual_width(label) * 8 + 32
    subtitle_width = _visual_width(subtitle) * 6.5 + 28 if subtitle else 0
    return max(_FLOW_MIN_BOX_WIDTH, int(max(label_width, subtitle_width)))


def _flow_box_svg(node: FlowNode, x: int, y: int, width: int) -> List[str]:
    label, subtitle, highlighted = node
    box_class = "dk-flow-box-hi" if highlighted else "dk-flow-box"
    center_x = x + width / 2
    box = f'<rect class="{box_class}" x="{x}" y="{y}" width="{width}" height="{_FLOW_BOX_HEIGHT}" rx="8"/>'
    if not subtitle:
        return [box, f'<text class="dk-flow-label" x="{center_x:.1f}" y="{y + 32}" text-anchor="middle">{html.escape(label)}</text>']
    return [
        box,
        f'<text class="dk-flow-label" x="{center_x:.1f}" y="{y + 23}" text-anchor="middle">{html.escape(label)}</text>',
        f'<text class="dk-flow-sub" x="{center_x:.1f}" y="{y + 41}" text-anchor="middle">{html.escape(subtitle)}</text>',
    ]


def _flow_edge_svg(start_x: int, y: int, label: str) -> Tuple[List[str], int]:
    length = max(_FLOW_MIN_EDGE_LENGTH, _visual_width(label) * 7 + 26) if label else _FLOW_MIN_EDGE_LENGTH
    end_x = start_x + length
    center_y = y + _FLOW_BOX_HEIGHT / 2
    elements = [
        f'<line class="dk-flow-edge" x1="{start_x}" y1="{center_y:.1f}" x2="{end_x - 8}" y2="{center_y:.1f}"/>',
        f'<polygon class="dk-flow-arrow" points="{end_x - 8},{center_y - 4.5:.1f} {end_x},{center_y:.1f} {end_x - 8},{center_y + 4.5:.1f}"/>',
    ]
    if label:
        elements.append(
            f'<text class="dk-flow-edge-lbl" x="{(start_x + end_x - 4) / 2:.1f}" y="{center_y - 8:.1f}" text-anchor="middle">{html.escape(label)}</text>'
        )
    return elements, end_x


def _flow_row_svg(nodes: List[FlowNode], edge_labels: List[str], y: int) -> Tuple[List[str], int]:
    elements: List[str] = []
    x = _FLOW_PADDING_X
    last_position = len(nodes) - 1
    for position, node in enumerate(nodes):
        width = _flow_box_width(node[0], node[1])
        elements.extend(_flow_box_svg(node, x, y, width))
        x += width
        if position == last_position:
            continue
        edge_label = edge_labels[position] if position < len(edge_labels) else ""
        edge_elements, x = _flow_edge_svg(x, y, edge_label)
        elements.extend(edge_elements)
    return elements, x


class _BlockSource(NamedTuple):
    lines: List[str]
    top_level: bool
    allow_glossary: bool


RenderedBlock = Optional[Tuple[str, int]]


class MarkdownCompiler:
    def __init__(self, base_dir: pathlib.Path, book_files: Optional[Dict[str, str]] = None):
        self.base_dir = base_dir
        self.book_files = book_files or {}
        self.slugger = Slugger(reserved=PAGE_IDS)
        self.headings: List[Tuple[int, str, str]] = []
        self.views: List[Tuple[str, str]] = []
        self.h1_text: Optional[str] = None
        self.has_home = False
        self.has_deep = False
        self.ja = False
        self.glossary_entries: List[Dict[str, object]] = []
        self.glossary_by_word: Dict[str, Dict[str, object]] = {}
        self.terms_payload: Dict[str, Dict[str, str]] = {}
        self.search_items: List[Dict[str, str]] = []
        self._glossary_re: Optional[re.Pattern] = None
        self._seen_in_section: Set[str] = set()
        self._balloon_seq = 0
        self._sec_num = 0
        self._check_seq = 0
        self._pending_search_idx: Optional[int] = None
        self.warnings: List[str] = []
        self._nesting = NestingDepth(self.warnings)

    def compile(self, src: str) -> Tuple[Dict[str, str], str]:
        meta, body = parse_frontmatter(src)
        self._warn_about_unknown_frontmatter_values(meta)
        self.ja = is_japanese(body)
        lines = body.split("\n")
        self.glossary_entries, self.glossary_by_word = _extract_glossary(lines)
        self._register_glossary_entries()
        rendered = self._render_blocks(lines, top_level=True)
        return meta, rendered

    def _warn_about_unknown_frontmatter_values(self, meta: Dict[str, str]) -> None:
        for key, allowed in _FRONTMATTER_ALLOWED_VALUES:
            if key in meta and meta[key].lower() not in allowed:
                self.warnings.append(f"frontmatter {key}: {meta[key]!r} is not {', '.join(allowed[:-1])} or {allowed[-1]}")

    def _register_glossary_entries(self) -> None:
        for item in self.glossary_entries:
            gid = str(item["id"])
            term = str(item["term"])
            aliases = list(item["aliases"])
            desc = str(item["desc"])
            self.terms_payload[gid] = {"title": term, "desc": desc, "href": f"#{gid}"}
            keywords = " ".join([term, *aliases, desc]).lower()
            self.search_items.append({"title": term, "sub": desc[:100], "href": f"#{gid}", "q": keywords})
        if not self.glossary_by_word:
            return
        longest_first = sorted(self.glossary_by_word.keys(), key=len, reverse=True)
        self._glossary_re = re.compile("|".join(_glossary_word_pattern(word) for word in longest_first))

    def _localized(self, japanese: str, english: str) -> str:
        return japanese if self.ja else english

    def _make_balloon(
        self,
        label: str,
        tip_text: str,
        key: Optional[str] = None,
        href: str = "",
        plain_label: Optional[str] = None,
    ) -> str:
        if key is None:
            self._balloon_seq += 1
            key = f"tip-{self._balloon_seq}"
        clean_title = plain_label if plain_label is not None else label
        if key not in self.terms_payload:
            self.terms_payload[key] = {"title": clean_title, "desc": tip_text, "href": href}
        safe_key = html.escape(key, quote=True)
        safe_label = html.escape(clean_title, quote=True)
        aria = f"{safe_label}の説明を見る" if self.ja else f"Explain {safe_label}"
        return (
            f'<button type="button" class="dk-term" data-term="{safe_key}" aria-label="{aria}" aria-expanded="false">'
            f'{label}<span class="dk-help" aria-hidden="true">?</span></button>'
        )

    def _inline(self, text: str, allow_glossary: bool = True) -> str:
        held = _HeldInlineSnippets()
        text = text.replace("\x00", "")
        text = _INLINE_CODE.sub(lambda m: held.hold(f"<code>{html.escape(m.group(1))}</code>"), text)
        text = sub_lazy_pairs(
            text, _INLINE_HTML_KEPT_WHEN_SAFE, _INLINE_HTML_PAIRS, lambda whole, _body: held.hold(whole) if raw_html_safe(whole) else whole
        )
        text = escape_text(text)
        text = _RUBY_ANNOTATION.sub(
            lambda m: held.hold(f"<ruby>{m.group(1)}<rp>(</rp><rt>{m.group(2)}</rt><rp>)</rp></ruby>"),
            text,
        )
        text = _KEYBOARD_KEY.sub(lambda m: held.hold(f'<kbd class="dk-kbd">{m.group(1)}</kbd>'), text)
        text = _TIP_BALLOON.sub(lambda m: held.hold(self._tip_balloon_html(m, held)), text)
        text = _INLINE_IMAGE.sub(lambda m: held.hold(self._inline_image_html(m, held)), text)
        text = _ACTION_BUTTON.sub(lambda m: held.hold(self._action_button_html(m)), text)
        text = _BADGE.sub(lambda m: held.hold(f'<span class="dk-badge">{m.group(1)}</span>'), text)
        text = _LINK.sub(lambda m: held.hold(self._link_html(m)), text)
        if allow_glossary and self._glossary_re is not None:
            text = self._attach_glossary_balloons(text, held)
        text = _apply_dashes(text, held)
        text = _apply_emphasis(text)
        return held.restore(text)

    def _tip_balloon_html(self, match: re.Match, held: _HeldInlineSnippets) -> str:
        raw_label = match.group(1)
        raw_description = match.group(2) or match.group(3)
        plain_label = held.plain_text(raw_label)
        plain_description = held.plain_text(raw_description)
        return self._make_balloon(raw_label, plain_description, plain_label=plain_label)

    def _inline_image_html(self, match: re.Match, held: _HeldInlineSnippets) -> str:
        alt = held.plain_text(match.group(1))
        target_from_escaped_text = html.unescape(match.group(2).strip())
        return self._embed_image(alt, target_from_escaped_text, block=False)

    def _action_button_html(self, match: re.Match) -> str:
        label, button_variant = match.group(1), match.group(4)
        url = self._rewrite_link(html.unescape(match.group(2).strip()))
        button_class = "dk-btn dk-btn-primary" if button_variant == "btn-primary" else "dk-btn"
        return f'<a class="{button_class}" href="{html.escape(url, quote=True)}"{_link_title_attribute(match.group(3))}>{label}</a>'

    def _link_html(self, match: re.Match) -> str:
        url = self._rewrite_link(html.unescape(match.group(2).strip()))
        return f'<a href="{html.escape(url, quote=True)}"{_link_title_attribute(match.group(3))}>{match.group(1)}</a>'

    def _glossary_balloon_on_first_use_in_section(self, match: re.Match, held: _HeldInlineSnippets) -> str:
        word = match.group(0)
        item = self.glossary_by_word[word]
        gid = str(item["id"])
        if gid in self._seen_in_section:
            return word
        self._seen_in_section.add(gid)
        return held.hold(self._make_balloon(word, str(item["desc"]), key=gid, href=f"#{gid}"))

    def _attach_glossary_balloons(self, text: str, held: _HeldInlineSnippets) -> str:
        segments = _INLINE_PLACEHOLDER_SEGMENT.split(text)
        return "".join(
            segment
            if position % 2 == 1
            else self._glossary_re.sub(lambda m: self._glossary_balloon_on_first_use_in_section(m, held), segment)
            for position, segment in enumerate(segments)
        )

    def _rewrite_link(self, url: str) -> str:
        if "\x00" in url:
            return "#"
        clean = re.sub(r"[\x00-\x1f\s]+", "", url)
        if re.match(r"(?i)^(?:javascript|vbscript|data|file):", clean):
            return "#"
        m = re.match(r"^([\w.-]+\.md)(#.*)?$", url)
        if m and m.group(1) in self.book_files:
            return self.book_files[m.group(1)] + (m.group(2) or "")
        return url

    def _refuse_image(self, alt: str, target: str, block: bool, reason: str) -> str:
        self.warnings.append(f"image {target!r} not embedded: {reason}; its alt text is shown instead")
        text = html.escape(alt, quote=False)
        if not block:
            return text
        return f"<p>{text}</p>" if text else ""

    def _embed_image(self, alt: str, target: str, block: bool) -> str:
        if safe_image_src(target) == "#":
            return _image_tag_or_captioned_figure("#", alt, block)
        if not is_local_image_target(target):
            return _image_tag_or_captioned_figure(target, alt, block)
        reason = local_image_refusal(target)
        if reason:
            return self._refuse_image(alt, target, block, reason)
        return self._embed_local_image(alt, target, block)

    def _embed_local_image(self, alt: str, target: str, block: bool) -> str:
        document_folder = self.base_dir.resolve()
        path = (document_folder / target).resolve()
        if not path.exists():
            return _image_tag_or_captioned_figure(target, alt, block)
        reason = _local_image_file_refusal(document_folder, path)
        if reason:
            return self._refuse_image(alt, target, block, reason)
        data = path.read_bytes()
        mime = sniff_image_mime(data)
        if mime is None:
            return self._refuse_image(alt, target, block, "its content is not a PNG, JPEG, GIF, WebP, AVIF or SVG image")
        svg = _svg_markup_when_safe(data) if mime == "image/svg+xml" else None
        if svg is not None:
            return _inline_svg_image(svg, alt, block)
        return _data_uri_image(data, mime, alt, block)

    def _render_blocks(self, lines: List[str], top_level: bool = False, allow_glossary: bool = True) -> str:
        source = _BlockSource(lines, top_level, allow_glossary)
        out: List[str] = []
        index = 0
        while index < len(lines):
            if not lines[index].strip():
                index += 1
                continue
            block_html, index = self._render_next_block(source, index)
            out.append(block_html)
        return "\n".join(out)

    def _render_next_block(self, source: _BlockSource, index: int) -> Tuple[str, int]:
        renderers_in_priority_order = (
            self._directive_block,
            self._fenced_code_block,
            self._raw_html_block,
            self._standalone_image_block,
            self._heading_block,
            self._horizontal_rule_block,
            self._blockquote_block,
            self._table_block,
            self._list_block,
        )
        for render in renderers_in_priority_order:
            rendered = render(source, index)
            if rendered is not None:
                return rendered
        return self._paragraph_block(source, index)

    def _directive_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        opener = _DIRECTIVE_OPEN.match(source.lines[index].strip())
        if not opener:
            return None
        kind, arg = opener.group(2).lower(), (opener.group(3) or "").strip()
        inner, next_index, closed = directive_body(source.lines, index + 1)
        if self._nesting.exceeded():
            return source_lines_as_text(source.lines[index:next_index]), next_index
        if not closed:
            self.warnings.append(f":::{kind} is never closed: it runs to the end of the document")
        if kind not in KNOWN_DIRECTIVES:
            self.warnings.append(f"unknown directive :::{kind}: its title is dropped and its body is shown as plain blocks")
        return self._nesting.inside(self._render_directive, kind, arg, inner), next_index

    def _fenced_code_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        fence = _FENCE_RE.match(source.lines[index].strip())
        if not fence:
            return None
        closing_fence = re.compile(rf"^\s*{re.escape(fence.group(1)[0])}{{{len(fence.group(1))},}}\s*$")
        end = _first_index_where(source.lines, index + 1, closing_fence.match)
        code_text = html.escape("\n".join(source.lines[index + 1 : end]))
        language = fence.group(2).strip()
        language_html = f'<span class="dk-code-lang">{html.escape(language) if language else "code"}</span>'
        copy_label = self._localized("コピー", "Copy")
        code_html = (
            f'<div class="dk-code">'
            f'<div class="dk-code-bar">{language_html}'
            f'<button type="button" class="dk-btn dk-btn-xs" data-copy>{copy_label}</button>'
            f"</div><pre><code>{code_text}</code></pre></div>"
        )
        return code_html, min(end + 1, len(source.lines))

    def _raw_html_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        stripped = source.lines[index].strip()
        raw_open = _RAW_HTML_OPEN.match(stripped)
        if not raw_open:
            return None
        closing_tag = f"</{raw_open.group(1).lower()}>"
        closes_on_first_line = closing_tag in stripped.lower()
        last = index if closes_on_first_line else _first_index_where(source.lines, index + 1, lambda line: closing_tag in line.lower())
        raw_html = "\n".join(source.lines[index : last + 1])
        block_html = raw_html if raw_html_safe(raw_html) else f"<p>{html.escape(raw_html, quote=False)}</p>"
        return block_html, min(last + 1, len(source.lines))

    def _standalone_image_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        image = _STANDALONE_IMAGE.fullmatch(source.lines[index].strip())
        if not image:
            return None
        alt, target = unescape_references_the_text_keeps(image.group(1)), unescape_references_the_text_keeps(image.group(2).strip())
        return self._embed_image(alt, target, block=True), index + 1

    def _heading_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        heading = _HEADING_RE.match(source.lines[index].strip())
        if not heading:
            return None
        level = len(heading.group(1))
        if level == 2:
            self._seen_in_section.clear()
        rendered_title = self._inline(heading.group(2).strip(), allow_glossary=False)
        plain_title = plain_text(rendered_title).strip()
        if level == 1 and self.h1_text is None:
            self.h1_text = plain_title
            return f"<h1>{rendered_title}</h1>", index + 1
        return self._section_heading_html(level, rendered_title, plain_title, source.top_level), index + 1

    def _section_heading_html(self, level: int, rendered_title: str, plain_title: str, top_level: bool) -> str:
        slug = self.slugger.slug(plain_title)
        is_outline_heading = level in (2, 3)
        is_top_level_section = level == 2 and top_level
        if top_level and is_outline_heading:
            self._add_heading_to_outline_and_search(level, slug, plain_title)
        number_html = self._section_number_html(plain_title) if is_top_level_section else ""
        aria_title = html.escape(plain_title, quote=True)
        link_label = self._localized(f"{aria_title}へのリンク", f"Link to {aria_title}")
        anchor = f'<a class="dk-anchor" href="#{slug}" aria-label="{link_label}">#</a>' if is_outline_heading else ""
        speak_button = self._speak_section_button(aria_title) if is_top_level_section else ""
        return f'<h{level} id="{slug}">{number_html}{rendered_title}{anchor}{speak_button}</h{level}>'

    def _add_heading_to_outline_and_search(self, level: int, slug: str, plain_title: str) -> None:
        self.headings.append((level, slug, plain_title))
        self.search_items.append({"title": plain_title, "sub": "", "href": f"#{slug}", "q": plain_title.lower()})
        self._pending_search_idx = len(self.search_items) - 1

    def _section_number_html(self, plain_title: str) -> str:
        if re.match(r"^\d+[.)\s]", plain_title):
            return ""
        self._sec_num += 1
        return f'<span class="dk-sec-num" aria-hidden="true">{self._sec_num:02d}</span>'

    def _speak_section_button(self, aria_title: str) -> str:
        label = self._localized("聴く", "Listen")
        aria = self._localized(f"{aria_title}を読み上げる", f"Read {aria_title} aloud")
        return f'<button type="button" class="dk-speak-sec" data-speak-section aria-pressed="false" aria-label="{aria}">{label}</button>'

    def _horizontal_rule_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        if not _HR_RE.match(source.lines[index].strip()):
            return None
        return "<hr>", index + 1

    def _blockquote_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        if not source.lines[index].strip().startswith(">"):
            return None
        end = _first_index_where(source.lines, index, lambda line: not line.strip().startswith(">"))
        if self._nesting.exceeded():
            return source_lines_as_text(source.lines[index:end]), end
        quoted_lines = [re.sub(r"^\s*>\s?", "", line) for line in source.lines[index:end]]
        body = self._nesting.inside(self._render_blocks, quoted_lines, allow_glossary=source.allow_glossary)
        return f"<blockquote>{body}</blockquote>", end

    def _table_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        if not _starts_table(source.lines, index):
            return None
        header_cells = self._split_table_row(source.lines[index].strip())
        first_row = index + 2
        end = _first_index_where(source.lines, first_row, lambda line: not (line.strip() and "|" in line))
        rows = [self._split_table_row(line.strip()) for line in source.lines[first_row:end]]
        table_class, colgroup = self._table_layout(header_cells, rows)
        header_html = "".join(f"<th>{self._inline(cell, allow_glossary=False)}</th>" for cell in header_cells)
        body_html = "".join(self._table_row_html(row) for row in rows)
        class_attribute = f' class="{table_class}"' if table_class else ""
        table_html = (
            f'<div class="dk-table-wrap"><table{class_attribute}>{colgroup}<thead><tr>{header_html}</tr></thead>'
            f"<tbody>{body_html}</tbody></table></div>"
        )
        return table_html, end

    def _table_row_html(self, row: List[str]) -> str:
        first_cell_is_row_header = len(row) > 1
        cells = []
        for position, cell in enumerate(row):
            tag = "th" if position == 0 and first_cell_is_row_header else "td"
            cells.append(f"<{tag}>{self._inline(cell, allow_glossary=False)}</{tag}>")
        return f"<tr>{''.join(cells)}</tr>"

    def _list_block(self, source: _BlockSource, index: int) -> RenderedBlock:
        if not _starts_list(source.lines[index]):
            return None
        return self._parse_list(source.lines, index, allow_glossary=source.allow_glossary)

    def _paragraph_block(self, source: _BlockSource, index: int) -> Tuple[str, int]:
        lines = source.lines
        end = next((position for position in range(index, len(lines)) if _interrupts_paragraph(lines, position)), len(lines))
        paragraph_lines = [line.strip() for line in lines[index:end]]
        for line in paragraph_lines:
            if _DIRECTIVE_CLOSE.fullmatch(line):
                self.warnings.append("a ':::' line closes no directive: it is shown as text")
        paragraph_source = " ".join(paragraph_lines)
        self._describe_pending_search_item_with(paragraph_source)
        return f"<p>{self._inline(paragraph_source, allow_glossary=source.allow_glossary)}</p>", end

    def _describe_pending_search_item_with(self, paragraph_source: str) -> None:
        if self._pending_search_idx is None:
            return
        snippet = unescape_references_the_text_keeps(re.sub(r"[`*~\[\]{}|]+", "", paragraph_source)).strip()
        item = self.search_items[self._pending_search_idx]
        item["sub"] = snippet[:96]
        item["q"] = f"{item['q']} {snippet.lower()}"
        self._pending_search_idx = None

    @staticmethod
    def _split_table_row(line: str) -> List[str]:
        s = line.strip()
        if s.startswith("|"):
            s = s[1:]
        if s.endswith("|"):
            s = s[:-1]
        return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]

    @classmethod
    def _table_layout(cls, header: List[str], rows: List[List[str]]) -> Tuple[str, str]:
        if len(header) < 2 or not rows:
            return "", ""
        scores = _column_width_scores(header, rows)
        widest_score = max(scores)
        if widest_score < _PROSE_TABLE_MIN_COLUMN_SCORE:
            return "", ""
        fill_column = scores.index(widest_score)
        tiers = [_FILL_COLUMN_TIER if column == fill_column else _column_tier(score) for column, score in enumerate(scores)]
        tiers = _shrink_tiers_to_leave_room_for_the_fill_column(tiers)
        cols_html = "".join(f'<col class="{_column_class(tier)}">' for tier in tiers)
        return "dk-table-prose", f"<colgroup>{cols_html}</colgroup>"

    def _parse_list(self, lines: List[str], start: int, allow_glossary: bool = True) -> Tuple[str, int]:
        if self._nesting.exceeded():
            end = end_of_list_shown_as_text(lines, start)
            return source_lines_as_text(lines[start:end]), end
        return self._nesting.inside(self._parse_list_within_the_cap, lines, start, allow_glossary)

    def _parse_list_within_the_cap(self, lines: List[str], start: int, allow_glossary: bool) -> Tuple[str, int]:
        shape = _list_shape_at(lines, start)
        entries: List[ListEntry] = []
        index = start
        while index < len(lines) and _is_sibling_item(lines[index], shape):
            entry, index = self._parse_list_item(lines, index, shape, allow_glossary)
            entries.append(entry)
            index = _skip_blank_lines_before_next_sibling(lines, index, shape)
        if _is_top_level_checklist(shape, entries):
            return self._checklist_html(entries), index
        return self._list_html(shape, entries), index

    def _parse_list_item(self, lines: List[str], index: int, shape: _ListShape, allow_glossary: bool) -> Tuple[ListEntry, int]:
        first_line_text = shape.marker_pattern.match(lines[index]).group(2).strip()
        text_lines, nested_lists_html, index = self._item_text_and_nested_lists(lines, index + 1, shape, allow_glossary)
        indented_blocks_html, index = self._item_indented_blocks(lines, index, shape, allow_glossary)
        sub_html = nested_lists_html + indented_blocks_html
        item_text = " ".join([first_line_text, *text_lines])
        task = _TASK_ITEM.match(item_text)
        if task:
            return (task.group(1).lower() == "x", self._inline(task.group(2), allow_glossary=allow_glossary), sub_html), index
        return (None, self._inline(item_text, allow_glossary=allow_glossary), sub_html), index

    def _item_text_and_nested_lists(
        self, lines: List[str], index: int, shape: _ListShape, allow_glossary: bool
    ) -> Tuple[List[str], str, int]:
        text_lines: List[str] = []
        nested_lists_html = ""
        while index < len(lines) and lines[index].strip():
            marker = _list_marker(lines[index])
            if marker and len(marker.group(1)) > shape.base_indent:
                nested_list_html, index = self._parse_list(lines, index, allow_glossary=allow_glossary)
                nested_lists_html += nested_list_html
                continue
            if marker or not _continues_item_text(lines[index], shape):
                break
            text_lines.append(lines[index].strip())
            index += 1
        return text_lines, nested_lists_html, index

    def _item_indented_blocks(self, lines: List[str], index: int, shape: _ListShape, allow_glossary: bool) -> Tuple[str, int]:
        end = next((position for position in range(index, len(lines)) if not _belongs_to_item_body(lines, position, shape)), len(lines))
        if end == index:
            return "", index
        body = lines[index:end]
        common_indent = min(_indent(line) for line in body if line.strip())
        return self._render_blocks([line[common_indent:] for line in body], allow_glossary=allow_glossary), end

    def _next_checklist_id(self) -> str:
        self._check_seq += 1
        return f"cl-{self._check_seq}"

    def _checklist_html(self, entries: List[ListEntry]) -> str:
        checklist_id = self._next_checklist_id()
        done_count = sum(1 for done, _, _ in entries if done)
        done_label = self._localized(f"{done_count} / {len(entries)} 完了", f"{done_count} / {len(entries)} done")
        items_html = "".join(
            f'<li><label class="dk-check-item">'
            f'<input type="checkbox" data-chk="{checklist_id}-{position}"{" checked" if done else ""}>'
            f"<span>{content}</span></label>{sub_html}</li>"
            for position, (done, content, sub_html) in enumerate(entries)
        )
        return (
            f'<div class="dk-check-wrap" data-checklist="{checklist_id}">'
            f'<div class="dk-check-head"><span data-chk-count>{done_label}</span>'
            f'<span class="dk-check-bar" aria-hidden="true"><i></i></span></div>'
            f'<ul class="dk-checklist">{items_html}</ul></div>'
        )

    def _list_html(self, shape: _ListShape, entries: List[ListEntry]) -> str:
        persist_tasks = shape.base_indent == 0 and any(done is not None for done, _, _ in entries)
        checklist_id = self._next_checklist_id() if persist_tasks else ""
        items_html: List[str] = []
        task_position = 0
        for done, content, sub_html in entries:
            if done is None:
                items_html.append(f"<li>{content}{sub_html}</li>")
                continue
            checkbox_key_attribute = f' data-chk="{checklist_id}-{task_position}"' if persist_tasks else ""
            task_position += 1
            items_html.append(_task_list_item_html(done, content, sub_html, checkbox_key_attribute))
        list_attributes = f' data-checklist="{checklist_id}"' if persist_tasks else ""
        if shape.start_number != 1:
            list_attributes += f' start="{shape.start_number}"'
        return f"<{shape.tag}{list_attributes}>{''.join(items_html)}</{shape.tag}>"

    def _render_directive(self, kind: str, arg: str, inner: List[str]) -> str:
        if kind in _CALLOUT_VARIANT_BY_KIND:
            return self._render_callout(_CALLOUT_VARIANT_BY_KIND[kind], arg, inner)
        renderer = self._directive_renderers().get(kind)
        if renderer is None:
            return self._render_blocks(inner)
        return renderer(arg, inner)

    def _directive_renderers(self) -> Dict[str, Callable[[str, List[str]], str]]:
        return {
            "tldr": self._render_summary,
            "summary": self._render_summary,
            "analogy": self._render_analogy,
            "simple": self._render_simple,
            "deep": self._render_deep,
            "steps": self._render_steps,
            "glossary": self._render_glossary,
            "picker": self._render_picker,
            "flow": self._render_flow_svg,
            "details": self._render_details,
            "lead": self._render_lead,
            "abstract": self._render_lead,
            "how": self._render_how,
            "ba": self._render_before_after,
            "cards": self._render_cards,
            "vals": self._render_values,
            "home": self._render_home,
            "view": self._render_view,
            "section": self._render_section,
        }

    def _title_html(self, title: str) -> str:
        return self._inline(title, allow_glossary=False)

    def _render_callout(self, variant: str, arg: str, inner: List[str]) -> str:
        title = arg or self._localized(*_CALLOUT_DEFAULT_TITLE_JA_EN[variant])
        body = self._render_blocks(inner)
        return (
            f'<div class="dk-callout dk-callout-{variant}" role="note">'
            f'<p class="dk-callout-title">{self._title_html(title)}</p>{body}</div>'
        )

    def _render_summary(self, arg: str, inner: List[str]) -> str:
        title = arg or self._localized("このページでわかること", "Key takeaways")
        body = self._render_blocks(inner)
        return f'<section class="dk-tldr" aria-label="{html.escape(title, quote=True)}"><p class="dk-tldr-title">{self._title_html(title)}</p>{body}</section>'

    def _render_analogy(self, arg: str, inner: List[str]) -> str:
        title = arg or self._localized("たとえ話", "Everyday analogy")
        body = self._render_blocks(inner)
        return f'<aside class="dk-analogy" aria-label="{html.escape(title, quote=True)}"><p class="dk-analogy-title">{self._title_html(title)}</p>{body}</aside>'

    def _render_simple(self, arg: str, inner: List[str]) -> str:
        self.has_deep = True
        title = arg or self._localized("かんたん説明", "In plain words")
        body = self._render_blocks(inner)
        return f'<div class="dk-simple"><p class="dk-simple-title">{self._title_html(title)}</p>{body}</div>'

    def _render_deep(self, arg: str, inner: List[str]) -> str:
        self.has_deep = True
        title = arg or self._localized("くわしい技術解説", "Technical detail")
        peek_label = self._localized("開く", "Show")
        body = self._render_blocks(inner)
        return (
            f'<div class="dk-deep" data-deep>'
            f'<div class="dk-deep-bar"><span class="dk-deep-label">{self._title_html(title)}</span>'
            f'<button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">{peek_label}</button></div>'
            f'<div class="dk-deep-body">{body}</div></div>'
        )

    def _render_steps(self, _arg: str, inner: List[str]) -> str:
        parts: List[str] = []
        lines_between_lists: List[str] = []
        index = 0
        while index < len(inner):
            if not _starts_list(inner[index]):
                lines_between_lists.append(inner[index])
                index += 1
                continue
            parts.append(self._render_blocks(lines_between_lists))
            lines_between_lists = []
            list_html, index = self._parse_list(inner, index)
            parts.append(re.sub(r"^<(?:ol|ul)\b([^>]*)>([\s\S]*)</(?:ol|ul)>$", r'<ol class="dk-steps"\1>\2</ol>', list_html))
        parts.append(self._render_blocks(lines_between_lists))
        return "".join(parts)

    def _render_glossary(self, _arg: str, inner: List[str]) -> str:
        rows = []
        for line in inner:
            names_and_description = _glossary_names_and_description(line)
            if names_and_description is None:
                continue
            rows.append(self._glossary_row_html(*names_and_description))
        return f'<dl class="dk-glossary">{"".join(rows)}</dl>'

    def _glossary_row_html(self, names: List[str], description: str) -> str:
        item = self.glossary_by_word.get(names[0])
        gid = str(item["id"]) if item else ("glossary-" + self.slugger.slug(names[0]))
        alias_html = ' <span class="dk-note">(' + html.escape(" / ".join(names[1:])) + ")</span>" if len(names) > 1 else ""
        return (
            f'<div class="dk-glossary-item" id="{html.escape(gid, quote=True)}">'
            f"<dt>{html.escape(names[0])}{alias_html}</dt>"
            f"<dd>{self._inline(description, allow_glossary=False)}</dd></div>"
        )

    def _render_picker(self, arg: str, inner: List[str]) -> str:
        title = arg or self._localized("やりたいことから選ぶ", "Quick picker")
        intro, options = _split_at_h3_headings(inner)
        buttons, panels = [], []
        for position, (label, body_lines) in enumerate(options):
            is_first = position == 0
            buttons.append(
                f'<button type="button" class="dk-picker-btn" role="tab" data-pick="{position}" aria-selected="{"true" if is_first else "false"}">'
                f"{self._title_html(label)}</button>"
            )
            panels.append(
                f'<div class="dk-picker-panel" role="tabpanel" data-panel="{position}"{"" if is_first else " hidden"}>{self._render_blocks(body_lines)}</div>'
            )
        title_html = self._title_html(title)
        intro_html = self._render_blocks(intro)
        return (
            f'<section class="dk-picker" data-picker aria-label="{html.escape(title, quote=True)}">'
            f'<p class="dk-picker-title">{title_html}</p>'
            f"{intro_html}"
            f'<div class="dk-picker-tabs" role="tablist">{"".join(buttons)}</div>'
            f"{''.join(panels)}</section>"
        )

    def _render_details(self, arg: str, inner: List[str]) -> str:
        summary = arg or self._localized("詳細を見る", "Details")
        body = self._render_blocks(inner)
        return f'<details><summary>{self._title_html(summary)}</summary><div class="dk-details-body">{body}</div></details>'

    def _render_lead(self, _arg: str, inner: List[str]) -> str:
        text = " ".join(line.strip() for line in inner if line.strip())
        return f'<p class="dk-lead">{self._inline(text)}</p>'

    def _render_how(self, _arg: str, inner: List[str]) -> str:
        text = " ".join(line.strip() for line in inner if line.strip())
        return f'<p class="dk-how">{self._inline(text)}</p>'

    def _render_before_after(self, arg: str, inner: List[str]) -> str:
        default_labels = ["いま", "こうなる"] if self.ja else ["Before", "After"]
        labels = [label.strip() for label in arg.split("|", 1)] if "|" in arg else default_labels
        before_lines, after_lines = _split_before_and_after(inner)
        before_html = self._render_blocks(before_lines)
        after_html = self._render_blocks(after_lines)
        return (
            f'<div class="dk-ba">'
            f'<div class="dk-ba-side"><span class="dk-ba-label">{html.escape(labels[0])}</span>{before_html}</div>'
            f'<span class="dk-ba-to" aria-hidden="true">→</span>'
            f'<div class="dk-ba-side"><span class="dk-ba-label">{html.escape(labels[1])}</span>{after_html}</div>'
            f"</div>"
        )

    def _render_cards(self, arg: str, inner: List[str]) -> str:
        grid_class = "dk-cards dk-cards-2" if "2" in arg.lower().split() else "dk-cards"
        intro, sections = _split_at_h3_headings(inner)
        cards = [(*_split_card_heading_and_tag(heading), body_lines) for heading, body_lines in sections]
        groups = list(dict.fromkeys(tag for _, tag, _ in cards if tag))
        cards_html = "".join(self._card_html(heading, tag, body_lines) for heading, tag, body_lines in cards)
        filter_html = self._card_filter_html(groups) if len(groups) >= 2 else ""
        intro_html = self._render_blocks(intro)
        if filter_html:
            return f'{intro_html}<div data-filter-scope>{filter_html}<div class="{grid_class}">{cards_html}</div></div>'
        return f'{intro_html}<div class="{grid_class}">{cards_html}</div>'

    def _card_html(self, heading: str, tag: str, body_lines: List[str]) -> str:
        link = re.fullmatch(r"\[([^\]]+)\]" + LINK_DEST, heading)
        body_html = self._render_blocks(body_lines)
        group_attribute = f' data-group="{html.escape(tag, quote=True)}"' if tag else ""
        tag_pill = f'<span class="dk-badge">{html.escape(tag)}</span>' if tag else ""
        if not link:
            return f'<div class="dk-card"{group_attribute}><h3 class="dk-card-title">{self._card_heading_html(heading)}</h3>{tag_pill}{body_html}</div>'
        href = self._rewrite_link(link.group(2).strip())
        return (
            f'<a class="dk-card"{group_attribute} href="{html.escape(href, quote=True)}">'
            f'<h3 class="dk-card-title"><span>{self._title_html(link.group(1))}</span>'
            f'<span class="dk-card-arrow" aria-hidden="true">→</span></h3>'
            f"{tag_pill}{body_html}</a>"
        )

    def _card_heading_html(self, heading: str) -> str:
        numbered_step = re.match(r"^(\d+)\.\s+(.+)$", heading)
        if not numbered_step:
            return self._title_html(heading)
        return (
            f'<span class="dk-badge dk-badge-step">{numbered_step.group(1)}</span><span>{self._title_html(numbered_step.group(2))}</span>'
        )

    def _card_filter_html(self, groups: List[str]) -> str:
        all_label = self._localized("すべて", "All")
        buttons = [f'<button type="button" class="dk-filter-btn" data-filter="all" aria-pressed="true">{all_label}</button>']
        buttons.extend(
            f'<button type="button" class="dk-filter-btn" data-filter="{html.escape(group, quote=True)}" aria-pressed="false">{html.escape(group)}</button>'
            for group in groups
        )
        return f'<div class="dk-filters" role="group" aria-label="{self._localized("絞り込み", "Filter")}">{"".join(buttons)}</div>'

    def _render_values(self, arg: str, inner: List[str]) -> str:
        gallery_class = "dk-vals dk-vals-few" if "few" in arg.lower() else "dk-vals"
        return f'<div class="{gallery_class}">{self._render_blocks(inner)}</div>'

    def _render_home(self, _arg: str, inner: List[str]) -> str:
        self.has_home = True
        return f'<div class="dk-home" id="home">{self._render_blocks(inner)}</div>'

    def _render_view(self, arg: str, inner: List[str]) -> str:
        view_id = re.sub(r"[^\w-]+", "-", arg.strip().lower()).strip("-") or "view"
        back_label = self._localized("戻る", "Back")
        self._seen_in_section.clear()
        body = self._render_blocks(inner)
        first_h2 = re.search(r"<h2\b[^>]*>(.*?)</h2>", body, re.S)
        view_title = plain_text(first_h2.group(1)).replace("#", "").strip() if first_h2 else view_id
        self.views.append((view_id, view_title))
        return (
            f'<section class="dk-view" id="{html.escape(view_id, quote=True)}">'
            f'<a class="dk-btn dk-btn-ghost" href="#home"><span class="dk-ico-back" aria-hidden="true">←</span><span>{back_label}</span></a>'
            f"{body}</section>"
        )

    def _render_section(self, _arg: str, inner: List[str]) -> str:
        return f"<section>{self._render_blocks(inner)}</section>"

    def _render_flow_svg(self, caption: str, inner: List[str]) -> str:
        rows = _parse_flow_rows(inner)
        if not rows:
            return ""
        elements: List[str] = []
        diagram_width = 0
        y = _FLOW_PADDING_Y
        for nodes, edge_labels in rows:
            row_elements, row_right_x = _flow_row_svg(nodes, edge_labels, y)
            elements.extend(row_elements)
            diagram_width = max(diagram_width, row_right_x + _FLOW_PADDING_X)
            y += _FLOW_BOX_HEIGHT + _FLOW_ROW_GAP
        diagram_height = y - _FLOW_ROW_GAP + _FLOW_PADDING_Y
        aria = html.escape(caption or self._localized("フロー図", "Flow diagram"), quote=True)
        caption_html = f"<figcaption>{self._title_html(caption)}</figcaption>" if caption else ""
        return (
            f'<figure class="dk-flow" role="img" aria-label="{aria}">'
            f'<svg viewBox="0 0 {diagram_width} {diagram_height}" width="{diagram_width}" height="{diagram_height}">'
            f"{''.join(elements)}</svg>{caption_html}</figure>"
        )
