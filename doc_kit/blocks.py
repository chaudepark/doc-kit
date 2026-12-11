import re
import sys
from dataclasses import dataclass
from typing import Callable, Dict, Iterable, List, NamedTuple, Optional, Tuple, TypeVar, Union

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
_QUOTE_MARKER = re.compile(r"^\s*>\s?")

_LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES = r"((?:[^()\n]|\([^()\n]*\))+?)"
_OPTIONAL_QUOTED_LINK_TITLE = r"(?:\s+\"([^\"\n]*)\")?"
LINK_DEST = r"\(" + _LINK_URL_WITH_ONE_LEVEL_OF_BALANCED_PARENTHESES + _OPTIONAL_QUOTED_LINK_TITLE + r"\)"

_STANDALONE_IMAGE = re.compile(r"!\[([^\]]*)\]" + LINK_DEST)

MAX_NESTING_DEPTH = 50
NESTING_TOO_DEEP_WARNING = f"lists, blockquotes and ::: blocks nest more than {MAX_NESTING_DEPTH} deep: the deeper ones are shown as text"
_Parsed = TypeVar("_Parsed")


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


class CompileWarning(NamedTuple):
    line: int
    message: str


class NumberedLines(list):
    def __init__(self, lines: Iterable[str], first: int) -> None:
        super().__init__(lines)
        self.first = first


def source_line(lines: List[str], index: int) -> int:
    return lines.first + index


def print_warnings(file_name: str, warnings: List[CompileWarning]) -> None:
    for warning in warnings:
        print(f"dockit: warning: {file_name}:{warning.line}: {warning.message}", file=sys.stderr)


def warn_nesting_too_deep(warnings: List[CompileWarning], line: int) -> None:
    earlier = next((warning for warning in warnings if warning.message == NESTING_TOO_DEEP_WARNING), None)
    if earlier is not None and earlier.line <= line:
        return
    if earlier is not None:
        warnings.remove(earlier)
    warnings.append(CompileWarning(line, NESTING_TOO_DEEP_WARNING))


class NestingDepth:
    def __init__(self) -> None:
        self.level = 0

    def exceeded(self) -> bool:
        return self.level >= MAX_NESTING_DEPTH

    def inside(self, parse: Callable[..., _Parsed], *args: object) -> _Parsed:
        self.level += 1
        try:
            return parse(*args)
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
        or _STANDALONE_IMAGE.fullmatch(stripped)
        or stripped.startswith(">")
        or _starts_list(line)
        or _starts_table(lines, index)
    )


class _ListShape(NamedTuple):
    is_ordered: bool
    marker_pattern: "re.Pattern[str]"
    base_indent: int
    start_number: int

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


def _fence_closer_after(stripped: str, open_fence_closer: Optional[str]) -> Optional[str]:
    if open_fence_closer:
        return None if re.fullmatch(open_fence_closer, stripped) else open_fence_closer
    fence = _FENCE_RE.match(stripped)
    return _fence_closer_pattern(fence.group(1)) if fence else None


def _lines_of_code_fences(inner: List[str]) -> List[bool]:
    in_fence: List[bool] = []
    open_fence_closer: Optional[str] = None
    for line in inner:
        stripped = line.strip()
        in_fence.append(bool(open_fence_closer or _FENCE_RE.match(stripped)))
        open_fence_closer = _fence_closer_after(stripped, open_fence_closer)
    return in_fence


def _split_at_h3_headings(inner: List[str]) -> Tuple[List[str], List[Tuple[str, List[str]]]]:
    intro: List[str] = NumberedLines([], inner.first)
    sections: List[Tuple[str, List[str]]] = []
    for position, (line, in_fence) in enumerate(zip(inner, _lines_of_code_fences(inner))):
        heading = None if in_fence else _H3_HEADING_LINE.match(line.strip())
        if heading:
            sections.append((heading.group(1).strip(), NumberedLines([], source_line(inner, position + 1))))
            continue
        lines_of_current_part = sections[-1][1] if sections else intro
        lines_of_current_part.append(line)
    return intro, sections


def _split_before_and_after(inner: List[str]) -> Tuple[List[str], List[str]]:
    in_fence = _lines_of_code_fences(inner)
    divider = next((index for index, line in enumerate(inner) if not in_fence[index] and _HR_RE.match(line.strip())), None)
    if divider is None:
        return inner, NumberedLines([], source_line(inner, len(inner)))
    return NumberedLines(inner[:divider], inner.first), NumberedLines(inner[divider + 1 :], source_line(inner, divider + 1))


def split_table_row(line: str) -> List[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]


@dataclass
class Heading:
    level: int
    text: str
    line: int


@dataclass
class Paragraph:
    lines: List[str]
    line: int


@dataclass
class CodeBlock:
    language: str
    lines: List[str]
    line: int


@dataclass
class RawHtml:
    markup: str
    line: int


@dataclass
class BlockImage:
    alt: str
    target: str
    line: int


@dataclass
class Rule:
    line: int


@dataclass
class Quote:
    blocks: List["Block"]
    line: int


@dataclass
class Table:
    header: List[str]
    rows: List[List[str]]
    line: int


@dataclass
class ListItem:
    done: Optional[bool]
    text: str
    sublists: List["Block"]
    blocks: List["Block"]
    line: int


@dataclass
class ListBlock:
    ordered: bool
    indent: int
    start: int
    items: List[ListItem]
    line: int


@dataclass
class ShownAsText:
    lines: List[str]
    line: int


@dataclass
class GlossaryEntries:
    entries: List[Tuple[str, str]]


@dataclass
class FlowLines:
    lines: List[str]


@dataclass
class Steps:
    runs: List[List["Block"]]
    lists: List["Block"]


@dataclass
class Sections:
    intro: List["Block"]
    sections: List[Tuple[str, List["Block"]]]


@dataclass
class BeforeAfter:
    before: List["Block"]
    after: List["Block"]


@dataclass
class JoinedText:
    text: str


DirectiveBody = Union[List["Block"], GlossaryEntries, FlowLines, Steps, Sections, BeforeAfter, JoinedText]


@dataclass
class Directive:
    kind: str
    arg: str
    closed: bool
    body: DirectiveBody
    line: int


Block = Union[Heading, Paragraph, CodeBlock, RawHtml, BlockImage, Rule, Quote, Table, ListBlock, Directive, ShownAsText]
DirectiveLayout = Callable[["_BlockParser", List[str]], DirectiveBody]
ParsedBlock = Optional[Tuple[Block, int]]


class BlockSyntax(NamedTuple):
    directive_layouts: Dict[str, DirectiveLayout]


class _BlockParser:
    def __init__(self, syntax: BlockSyntax) -> None:
        self.syntax = syntax
        self.nesting = NestingDepth()

    def parse(self, lines: NumberedLines) -> List[Block]:
        blocks: List[Block] = []
        index = 0
        while index < len(lines):
            if not lines[index].strip():
                index += 1
                continue
            block, index = self._next_block(lines, index)
            blocks.append(block)
        return blocks

    def _next_block(self, lines: List[str], index: int) -> Tuple[Block, int]:
        readers_in_priority_order = (
            self._directive,
            self._fenced_code,
            self._raw_html,
            self._block_image,
            self._heading,
            self._rule,
            self._quote,
            self._table,
            self._list_if_any,
        )
        for read in readers_in_priority_order:
            block = read(lines, index)
            if block is not None:
                return block
        return self._paragraph(lines, index)

    def _directive(self, lines: List[str], index: int) -> ParsedBlock:
        opener = _DIRECTIVE_OPEN.match(lines[index].strip())
        if not opener:
            return None
        kind, arg = opener.group(2).lower(), (opener.group(3) or "").strip()
        inner, after, closed = directive_body(lines, index + 1)
        line = source_line(lines, index)
        if self.nesting.exceeded():
            return ShownAsText(lines[index:after], line), after
        layout = self.syntax.directive_layouts.get(kind, _blocks)
        return Directive(kind, arg, closed, self.nesting.inside(layout, self, NumberedLines(inner, line + 1)), line), after

    def _fenced_code(self, lines: List[str], index: int) -> ParsedBlock:
        fence = _FENCE_RE.match(lines[index].strip())
        if not fence:
            return None
        closing_fence = re.compile(rf"^\s*{re.escape(fence.group(1)[0])}{{{len(fence.group(1))},}}\s*$")
        end = _first_index_where(lines, index + 1, closing_fence.match)
        return CodeBlock(fence.group(2).strip(), lines[index + 1 : end], source_line(lines, index)), min(end + 1, len(lines))

    def _raw_html(self, lines: List[str], index: int) -> ParsedBlock:
        stripped = lines[index].strip()
        raw_open = _RAW_HTML_OPEN.match(stripped)
        if not raw_open:
            return None
        closing_tag = f"</{raw_open.group(1).lower()}>"
        closes_on_first_line = closing_tag in stripped.lower()
        last = index if closes_on_first_line else _first_index_where(lines, index + 1, lambda line: closing_tag in line.lower())
        return RawHtml("\n".join(lines[index : last + 1]), source_line(lines, index)), min(last + 1, len(lines))

    def _block_image(self, lines: List[str], index: int) -> ParsedBlock:
        image = _STANDALONE_IMAGE.fullmatch(lines[index].strip())
        if not image:
            return None
        return BlockImage(image.group(1), image.group(2).strip(), source_line(lines, index)), index + 1

    def _heading(self, lines: List[str], index: int) -> ParsedBlock:
        heading = _HEADING_RE.match(lines[index].strip())
        if not heading:
            return None
        return Heading(len(heading.group(1)), heading.group(2).strip(), source_line(lines, index)), index + 1

    def _rule(self, lines: List[str], index: int) -> ParsedBlock:
        if not _HR_RE.match(lines[index].strip()):
            return None
        return Rule(source_line(lines, index)), index + 1

    def _quote(self, lines: List[str], index: int) -> ParsedBlock:
        if not lines[index].strip().startswith(">"):
            return None
        end = _first_index_where(lines, index, lambda line: not line.strip().startswith(">"))
        line = source_line(lines, index)
        if self.nesting.exceeded():
            return ShownAsText(lines[index:end], line), end
        quoted_lines = NumberedLines((_QUOTE_MARKER.sub("", quoted) for quoted in lines[index:end]), line)
        return Quote(self.nesting.inside(self.parse, quoted_lines), line), end

    def _table(self, lines: List[str], index: int) -> ParsedBlock:
        if not _starts_table(lines, index):
            return None
        first_row = index + 2
        end = _first_index_where(lines, first_row, lambda line: not (line.strip() and "|" in line))
        rows = [split_table_row(line.strip()) for line in lines[first_row:end]]
        return Table(split_table_row(lines[index].strip()), rows, source_line(lines, index)), end

    def _list_if_any(self, lines: List[str], index: int) -> ParsedBlock:
        if not _starts_list(lines[index]):
            return None
        return self.list_at(lines, index)

    def list_at(self, lines: List[str], start: int) -> Tuple[Block, int]:
        if self.nesting.exceeded():
            end = end_of_list_shown_as_text(lines, start)
            return ShownAsText(lines[start:end], source_line(lines, start)), end
        return self.nesting.inside(self._list_within_the_cap, lines, start)

    def _list_within_the_cap(self, lines: List[str], start: int) -> Tuple[Block, int]:
        shape = _list_shape_at(lines, start)
        items: List[ListItem] = []
        index = start
        while index < len(lines) and _is_sibling_item(lines[index], shape):
            item, index = self._list_item(lines, index, shape)
            items.append(item)
            index = _skip_blank_lines_before_next_sibling(lines, index, shape)
        return ListBlock(shape.is_ordered, shape.base_indent, shape.start_number, items, source_line(lines, start)), index

    def _list_item(self, lines: List[str], index: int, shape: _ListShape) -> Tuple[ListItem, int]:
        line = source_line(lines, index)
        first_line_text = shape.marker_pattern.match(lines[index]).group(2).strip()
        text_lines, sublists, index = self._item_text_and_sublists(lines, index + 1, shape)
        blocks, index = self._item_indented_blocks(lines, index, shape)
        item_text = " ".join([first_line_text, *text_lines])
        task = _TASK_ITEM.match(item_text)
        if task:
            return ListItem(task.group(1).lower() == "x", task.group(2), sublists, blocks, line), index
        return ListItem(None, item_text, sublists, blocks, line), index

    def _item_text_and_sublists(self, lines: List[str], index: int, shape: _ListShape) -> Tuple[List[str], List[Block], int]:
        text_lines: List[str] = []
        sublists: List[Block] = []
        while index < len(lines) and lines[index].strip():
            marker = _list_marker(lines[index])
            if marker and len(marker.group(1)) > shape.base_indent:
                sublist, index = self.list_at(lines, index)
                sublists.append(sublist)
                continue
            if marker or not _continues_item_text(lines[index], shape):
                break
            text_lines.append(lines[index].strip())
            index += 1
        return text_lines, sublists, index

    def _item_indented_blocks(self, lines: List[str], index: int, shape: _ListShape) -> Tuple[List[Block], int]:
        end = next((position for position in range(index, len(lines)) if not _belongs_to_item_body(lines, position, shape)), len(lines))
        if end == index:
            return [], index
        body = lines[index:end]
        common_indent = min(_indent(line) for line in body if line.strip())
        return self.parse(NumberedLines((line[common_indent:] for line in body), source_line(lines, index))), end

    def _paragraph(self, lines: List[str], index: int) -> Tuple[Block, int]:
        end = next((position for position in range(index, len(lines)) if _interrupts_paragraph(lines, position)), len(lines))
        return Paragraph([line.strip() for line in lines[index:end]], source_line(lines, index)), end


def _blocks(parser: _BlockParser, inner: List[str]) -> List[Block]:
    return parser.parse(inner)


def _glossary_entries(_parser: _BlockParser, inner: List[str]) -> GlossaryEntries:
    return GlossaryEntries([entry for entry in (split_glossary_entry(line) for line in inner) if entry])


def _flow_lines(_parser: _BlockParser, inner: List[str]) -> FlowLines:
    return FlowLines([line.strip() for line in inner if line.strip()])


def _steps(parser: _BlockParser, inner: List[str]) -> Steps:
    steps = Steps([], [])
    in_fence = _lines_of_code_fences(inner)
    lines_between_lists = NumberedLines([], inner.first)
    index = 0
    while index < len(inner):
        if in_fence[index] or not _starts_list(inner[index]):
            lines_between_lists.append(inner[index])
            index += 1
            continue
        steps.runs.append(parser.parse(lines_between_lists))
        step_list, index = parser.list_at(inner, index)
        lines_between_lists = NumberedLines([], source_line(inner, index))
        steps.lists.append(step_list)
    steps.runs.append(parser.parse(lines_between_lists))
    return steps


def _sections_at_h3_headings(parser: _BlockParser, inner: List[str]) -> Sections:
    intro, sections = _split_at_h3_headings(inner)
    return Sections(parser.parse(intro), [(heading, parser.parse(body)) for heading, body in sections])


def _before_and_after(parser: _BlockParser, inner: List[str]) -> BeforeAfter:
    before, after = _split_before_and_after(inner)
    return BeforeAfter(parser.parse(before), parser.parse(after))


def _joined_text(_parser: _BlockParser, inner: List[str]) -> JoinedText:
    return JoinedText(" ".join(line.strip() for line in inner if line.strip()))


_LAYOUTS_BOTH_FORMATS_READ: Dict[str, DirectiveLayout] = {
    "glossary": _glossary_entries,
    "flow": _flow_lines,
    "ba": _before_and_after,
    "lead": _joined_text,
    "abstract": _joined_text,
    "how": _joined_text,
}

HTML_BLOCK_SYNTAX = BlockSyntax(
    directive_layouts={
        **_LAYOUTS_BOTH_FORMATS_READ,
        "steps": _steps,
        "picker": _sections_at_h3_headings,
        "cards": _sections_at_h3_headings,
    },
)
CONFLUENCE_BLOCK_SYNTAX = BlockSyntax(directive_layouts=_LAYOUTS_BOTH_FORMATS_READ)


def parse_blocks(lines: List[str], syntax: BlockSyntax, first_line: int = 1) -> List[Block]:
    return _BlockParser(syntax).parse(NumberedLines(lines, first_line))
