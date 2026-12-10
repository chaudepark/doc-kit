import html
import itertools
import pathlib
import re
import sys
import time
from typing import Callable, Iterator, List, NamedTuple, Optional, Pattern, Tuple, Union

from .blocks import (
    _DIRECTIVE_OPEN,
    _FENCE_RE,
    _HEADING_RE,
    _HR_RE,
    _OL_RE,
    _TABLE_SEP_RE,
    _UL_RE,
    LINK_DEST,
    MAX_NESTING_DEPTH,
    NestingDepth,
    directive_body,
    end_of_list_shown_as_text,
    split_glossary_entry,
    split_table_row,
    warn_nesting_too_deep,
)
from .files import _guard_output_not_input, _refuse_markdown_output, _resolve_output_path, free_path
from .interactive import need_file, tell_written
from .markdown import (
    _TAG_END,
    LazyPair,
    LazyPairMatch,
    _FirstMatchFrom,
    _restore_placeholders,
    lazy_pair_matches,
    source_lines_as_text,
    sub_lazy_pair_matches,
)
from .text import _normalize_text_input, is_japanese, parse_frontmatter

_CHARACTERS_XML_1_0_FORBIDS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]")
_SCRIPT_CAPABLE_URL_SCHEME = re.compile(r"(?i)^(?:javascript|vbscript|data|file):")
_HTTP_URL = re.compile(r"(?i)^https?://")
_ANY_URL_SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]+:")
_TASK_BOX = re.compile(r"^\[([ xX])\]\s+")

_CALLOUT_MACRO_AND_DEFAULT_TITLES = {
    "info": ("info", "補足", "Note"),
    "note": ("info", "補足", "Note"),
    "tip": ("info", "補足", "Note"),
    "warn": ("warning", "注意", "Warning"),
    "warning": ("warning", "注意", "Warning"),
    "danger": ("warning", "注意", "Warning"),
    "ok": ("tip", "ポイント", "Tip"),
    "tldr": ("panel", "このページでわかること", "Key takeaways"),
    "summary": ("panel", "このページでわかること", "Key takeaways"),
    "analogy": ("panel", "たとえ話", "Everyday analogy"),
    "simple": ("panel", "かんたん説明", "In plain words"),
    "details": ("expand", "詳細を見る", "Details"),
    "deep": ("expand", "詳細を見る", "Details"),
}


def _safe_cf_url(url: str) -> str:
    if "\x00" in url:
        return "#"
    clean = re.sub(r"[\x00-\x1f\s]+", "", url)
    if _SCRIPT_CAPABLE_URL_SCHEME.match(clean):
        return "#"
    return html.escape(url.strip(), quote=True)


def _emphasis_cf(text: str) -> str:
    text = re.sub(r"==(.+?)==", r"<strong>\1</strong>", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)
    return re.sub(r"~~(.+?)~~", r"<s>\1</s>", text)


def _local_attachment_file_name(url: str) -> str:
    if _ANY_URL_SCHEME.match(url) or "\x00" in url:
        return ""
    return re.split(r"[/\\]", re.split(r"[?#]", url, maxsplit=1)[0])[-1]


def _image_by_url_attachment_or_alt_text(alt: str, url: str) -> str:
    a = html.escape(alt, quote=True)
    if _HTTP_URL.match(url) and _safe_cf_url(url) != "#":
        return f'<ac:image ac:alt="{a}"><ri:url ri:value="{html.escape(url, quote=True)}" /></ac:image>'
    attachment_name = _local_attachment_file_name(url)
    if attachment_name:
        return f'<ac:image ac:alt="{a}"><ri:attachment ri:filename="{html.escape(attachment_name, quote=True)}" /></ac:image>'
    return html.escape(alt, quote=False)


def _status_macro(title: str) -> str:
    return f'<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">{html.escape(title)}</ac:parameter></ac:structured-macro>'


def _link_cf(label: str, url: str, bold: bool) -> str:
    label_html = _emphasis_cf(html.escape(label, quote=False))
    if bold:
        label_html = f"<strong>{label_html}</strong>"
    return f'<a href="{_safe_cf_url(url)}">{label_html}</a>'


def _inline_markdown_to_strict_confluence_xhtml(text: str) -> str:
    text = text.replace("\x00", "")
    placeholders: List[str] = []

    def hold(s: str) -> str:
        placeholders.append(s)
        return f"\x00CF{len(placeholders) - 1}\x00"

    text = re.sub(r"`([^`\n]+)`", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
    text = re.sub(
        r"!\[([^\[\]]*)\]" + LINK_DEST, lambda m: hold(_image_by_url_attachment_or_alt_text(m.group(1), m.group(2).strip())), text
    )
    text = re.sub(r"\{([^|{}\n]+)\|([^|{}\n]+)\}", r"\1(\2)", text)
    text = re.sub(
        r'\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|\'([^\']+)\')\}',
        lambda m: hold(f"<strong>{html.escape(m.group(1))}</strong>（{html.escape(m.group(2) or m.group(3) or '')}）"),
        text,
    )
    text = re.sub(r"\[\[([^\[\]]+)\]\]", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
    text = re.sub(r"\[([^\[\]]+)\]\{\.badge\}", lambda m: hold(_status_macro(m.group(1))), text)
    text = re.sub(
        r"\[([^\[\]]+)\]" + LINK_DEST + r"\{\.(?:btn-primary|btn)\}", lambda m: hold(_link_cf(m.group(1), m.group(2), bold=True)), text
    )
    text = re.sub(r"\[([^\[\]]+)\]" + LINK_DEST, lambda m: hold(_link_cf(m.group(1), m.group(2), bold=False)), text)
    text = _emphasis_cf(html.escape(text, quote=False))
    text = re.sub(r"(?:^|\s)---(?:\s|$)", " — ", text)
    text = re.sub(r"(?<=\d)--(?=\d)", "–", text)
    return _restore_placeholders(text, placeholders, "CF")


def _macro(name: str, body_html: str, title: str = "") -> str:
    t_param = f'<ac:parameter ac:name="title">{html.escape(title)}</ac:parameter>' if title else ""
    return f'<ac:structured-macro ac:name="{name}">{t_param}<ac:rich-text-body>{body_html}</ac:rich-text-body></ac:structured-macro>'


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _next_filled(lines: List[str], j: int) -> int:
    while j < len(lines) and not lines[j].strip():
        j += 1
    return j


def _next_filled_line_is_indented(lines: List[str], i: int, min_indent: int) -> bool:
    j = _next_filled(lines, i)
    return j < len(lines) and _indent(lines[j]) >= min_indent


def _end_of_indented_block(lines: List[str], i: int, min_indent: int) -> int:
    while i < len(lines) and (not lines[i].strip() or _indent(lines[i]) >= min_indent):
        if not lines[i].strip() and not _next_filled_line_is_indented(lines, i, min_indent):
            break
        i += 1
    return i


def _is_list_item_deeper_than(line: str, base: int) -> bool:
    nu, no = _UL_RE.match(line), _OL_RE.match(line)
    return bool((nu and len(nu.group(1)) > base) or (no and len(no.group(1)) > base))


def _is_list_item(line: str) -> bool:
    return bool(_UL_RE.match(line) or _OL_RE.match(line))


def _is_table_start(lines: List[str], i: int) -> bool:
    return "|" in lines[i] and i + 1 < len(lines) and bool(_TABLE_SEP_RE.match(lines[i + 1].strip()))


def _starts_another_block(lines: List[str], i: int) -> bool:
    st = lines[i].strip()
    return bool(
        _DIRECTIVE_OPEN.match(st)
        or _FENCE_RE.match(st)
        or _HEADING_RE.match(st)
        or _HR_RE.match(st)
        or st.startswith(">")
        or _is_list_item(lines[i])
        or _is_table_start(lines, i)
    )


def _skip_blank_lines_before_sibling_item(lines: List[str], i: int, pat: Pattern[str], base: int) -> int:
    j = _next_filled(lines, i)
    nm = pat.match(lines[j]) if j < len(lines) else None
    if j > i and nm and len(nm.group(1)) == base:
        return j
    return i


def _with_task_box_symbol(text: str) -> str:
    return _TASK_BOX.sub(lambda m: "☑ " if m.group(1).lower() == "x" else "☐ ", text)


BlockReader = Callable[[List[str], int], Optional[Tuple[str, int]]]


class _StorageFormatWriter:
    def __init__(self, ja: bool, warnings: List[str]) -> None:
        self.ja = ja
        self.warnings = warnings
        self.nesting = NestingDepth()

    def _in_page_language(self, japanese: str, english: str) -> str:
        return japanese if self.ja else english

    def render(self, lines: List[str]) -> str:
        out: List[str] = []
        i = 0
        while i < len(lines):
            if not lines[i].strip():
                i += 1
                continue
            block_html, i = self._read_block(lines, i)
            out.append(block_html)
        return "\n".join(out)

    def _read_block(self, lines: List[str], i: int) -> Tuple[str, int]:
        readers: List[BlockReader] = [
            self._directive,
            self._fenced_code,
            self._heading,
            self._horizontal_rule,
            self._blockquote,
            self._table,
            self._list_if_any,
        ]
        for read in readers:
            block = read(lines, i)
            if block is not None:
                return block
        return self._paragraph(lines, i)

    def _directive(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        dm = _DIRECTIVE_OPEN.match(lines[i].strip())
        if not dm:
            return None
        kind, arg = dm.group(2).lower(), (dm.group(3) or "").strip()
        inner, after, _closed = directive_body(lines, i + 1)
        if self.nesting.exceeded():
            warn_nesting_too_deep(self.warnings)
            return source_lines_as_text(lines[i:after]), after
        return self.nesting.inside(self._directive_html, kind, arg, inner), after

    def _directive_html(self, kind: str, arg: str, inner: List[str]) -> str:
        if kind in _CALLOUT_MACRO_AND_DEFAULT_TITLES:
            macro_name, japanese_title, english_title = _CALLOUT_MACRO_AND_DEFAULT_TITLES[kind]
            return _macro(macro_name, self.render(inner), arg or self._in_page_language(japanese_title, english_title))
        if kind == "glossary":
            return self._glossary_table(inner)
        if kind == "flow":
            flow_lines = [html.escape(line.strip()) for line in inner if line.strip()]
            return _macro("panel", f"<p><code>{' / '.join(flow_lines)}</code></p>", arg or self._in_page_language("フロー", "Flow"))
        return self.render(inner)

    def _glossary_table(self, inner: List[str]) -> str:
        entries = [entry for entry in (split_glossary_entry(line) for line in inner) if entry]
        rows = [
            f"<tr><th>{html.escape(term.strip())}</th><td>{_inline_markdown_to_strict_confluence_xhtml(description.strip())}</td></tr>"
            for term, description in entries
        ]
        term_heading = self._in_page_language("用語", "Term")
        definition_heading = self._in_page_language("説明", "Definition")
        return f"<table><thead><tr><th>{term_heading}</th><th>{definition_heading}</th></tr></thead><tbody>{''.join(rows)}</tbody></table>"

    def _fenced_code(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        fm = _FENCE_RE.match(lines[i].strip())
        if not fm:
            return None
        fc, flen, lang = fm.group(1)[0], len(fm.group(1)), fm.group(2).strip()
        closing_fence = re.compile(rf"^\s*{re.escape(fc)}{{{flen},}}\s*$")
        code_l = []
        i += 1
        while i < len(lines) and not closing_fence.match(lines[i]):
            code_l.append(lines[i])
            i += 1
        after_closing_fence = i + 1 if i < len(lines) else i
        lp = f'<ac:parameter ac:name="language">{html.escape(lang)}</ac:parameter>' if lang else ""
        cdata = "\n".join(code_l).replace("]]>", "]]]]><![CDATA[>")
        code_macro = (
            f'<ac:structured-macro ac:name="code">{lp}<ac:plain-text-body><![CDATA[{cdata}]]></ac:plain-text-body></ac:structured-macro>'
        )
        return code_macro, after_closing_fence

    def _heading(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        hm = _HEADING_RE.match(lines[i].strip())
        if not hm:
            return None
        lvl = len(hm.group(1))
        return f"<h{lvl}>{_inline_markdown_to_strict_confluence_xhtml(hm.group(2).strip())}</h{lvl}>", i + 1

    def _horizontal_rule(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        if not _HR_RE.match(lines[i].strip()):
            return None
        return "<hr />", i + 1

    def _blockquote(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        if not lines[i].strip().startswith(">"):
            return None
        start = i
        ql = []
        while i < len(lines) and lines[i].strip().startswith(">"):
            ql.append(re.sub(r"^\s*>\s?", "", lines[i]))
            i += 1
        if self.nesting.exceeded():
            warn_nesting_too_deep(self.warnings)
            return source_lines_as_text(lines[start:i]), i
        return f"<blockquote>{self.nesting.inside(self.render, ql)}</blockquote>", i

    def _table(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        if not _is_table_start(lines, i):
            return None
        hdr = split_table_row(lines[i].strip())
        i += 2
        rows = []
        while i < len(lines) and lines[i].strip() and "|" in lines[i]:
            rows.append(split_table_row(lines[i].strip()))
            i += 1
        cell = _inline_markdown_to_strict_confluence_xhtml
        th = "".join(f"<th>{cell(c)}</th>" for c in hdr)
        tb = "".join("<tr>" + "".join(f"<td>{cell(c)}</td>" for c in r) + "</tr>" for r in rows)
        return f"<table><thead><tr>{th}</tr></thead><tbody>{tb}</tbody></table>", i

    def _list_if_any(self, lines: List[str], i: int) -> Optional[Tuple[str, int]]:
        if not _is_list_item(lines[i]):
            return None
        return self._list(lines, i)

    def _list(self, lines: List[str], start: int) -> Tuple[str, int]:
        if self.nesting.exceeded():
            warn_nesting_too_deep(self.warnings)
            end = end_of_list_shown_as_text(lines, start)
            return source_lines_as_text(lines[start:end]), end
        return self.nesting.inside(self._list_within_the_cap, lines, start)

    def _list_within_the_cap(self, lines: List[str], start: int) -> Tuple[str, int]:
        is_ol = bool(_OL_RE.match(lines[start]))
        pat = _OL_RE if is_ol else _UL_RE
        base = len(pat.match(lines[start]).group(1))
        lis: List[str] = []
        i = start
        while i < len(lines):
            m = pat.match(lines[i])
            if not m or len(m.group(1)) != base:
                break
            item_html, i = self._list_item(lines, i, m.group(2), base)
            lis.append(item_html)
            i = _skip_blank_lines_before_sibling_item(lines, i, pat, base)
        tag = "ol" if is_ol else "ul"
        return f"<{tag}>{''.join(lis)}</{tag}>", i

    def _list_item(self, lines: List[str], i: int, first_line_text: str, base: int) -> Tuple[str, int]:
        text, nested_lists, i = self._item_lines_and_nested_lists(lines, i + 1, first_line_text, base)
        indented_block, i = self._indented_block_under_item(lines, i, base)
        item_text = _inline_markdown_to_strict_confluence_xhtml(_with_task_box_symbol(" ".join(text)))
        return f"<li>{item_text}{nested_lists}{indented_block}</li>", i

    def _item_lines_and_nested_lists(self, lines: List[str], i: int, first_line_text: str, base: int) -> Tuple[List[str], str, int]:
        text, nested_lists = [first_line_text.strip()], ""
        continuation_prefix = " " * (base + 2)
        while i < len(lines) and lines[i].strip():
            if _is_list_item_deeper_than(lines[i], base):
                nested, i = self._list(lines, i)
                nested_lists += nested
                continue
            if _is_list_item(lines[i]):
                break
            if not lines[i].startswith(continuation_prefix) or _FENCE_RE.match(lines[i].strip()):
                break
            text.append(lines[i].strip())
            i += 1
        return text, nested_lists, i

    def _indented_block_under_item(self, lines: List[str], i: int, base: int) -> Tuple[str, int]:
        if not _next_filled_line_is_indented(lines, i, base + 2):
            return "", i
        end = _end_of_indented_block(lines, i, base + 2)
        block = lines[i:end]
        cut = min(_indent(b) for b in block if b.strip())
        return self.render([b[cut:] for b in block]), end

    def _paragraph(self, lines: List[str], i: int) -> Tuple[str, int]:
        pl = []
        while i < len(lines) and lines[i].strip() and not _starts_another_block(lines, i):
            pl.append(lines[i].strip())
            i += 1
        return f"<p>{_inline_markdown_to_strict_confluence_xhtml(' '.join(pl))}</p>", i


def markdown_to_confluence(src: str, warnings: Optional[List[str]] = None) -> str:
    meta, body = parse_frontmatter(src)
    writer = _StorageFormatWriter(is_japanese(body), [] if warnings is None else warnings)
    head_parts = []
    if meta.get("lead"):
        head_parts.append(_macro("info", f"<p>{html.escape(meta['lead'])}</p>", meta.get("badge", "")))
    page = "\n".join(head_parts + [writer.render(body.split("\n"))])
    return _CHARACTERS_XML_1_0_FORBIDS.sub("", page) + "\n"


_REF_AMP = re.compile(r"&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)")


_CALLOUT_MACROS = {"info": "info", "note": "info", "warning": "warn", "tip": "ok", "expand": "details", "panel": "info"}
_LINE_WRITTEN_BY_A_CONVERTED_LIST = "\x02"
_TAG_WITHOUT_INNER_LT_SO_UNCLOSED_RUNS_STAY_LINEAR = re.compile(r"<[^<>]+>")
_ANY_TAG = re.compile(r"<[^>]+>")
_LINE_BREAKING_TAG = re.compile(r"(?i)</?(?:p|div|br|li|ul|ol|h[1-6])\b[^>]*>")
_HR_TAG = re.compile(r"(?is)<hr\b[^>]*/?>")
_BR_TAG = re.compile(r"(?is)<br\b[^>]*/?>")
_BLOCK_TAG = re.compile(r"(?is)</?(p|div|ul|ol|section|article|span|thead|tbody)[^>]*>")
_IMG_TAG = re.compile(r"(?is)<img\b([^>]*)>")
_TASK_LIST_TAG = re.compile(r"(?is)<(/?)ac:task-list\b[^>]*>")
_DIV_TAG = re.compile(r"(?i)<(/?)div\b[^>]*>")
_DIV_START = re.compile(r"(?i)<div\b")
_CLASS_ATTRIBUTE_START = re.compile(r'(?i)\bclass="')
_CALLOUT_CLASSES = re.compile(r'(?i)(?:[^"]*\s)?confluence-information-macro(?:\s[^"]*)?')
_NOTHING = re.compile("")


class _Element(NamedTuple):
    opener: Pattern[str]
    pairs: Tuple[LazyPair, ...]


def _element(*names: str, attributes_before_the_body: bool = True) -> _Element:
    opener = re.compile("(?i)<(?:" + "|".join(f"({re.escape(name)})" for name in names) + r")\b")
    return _Element(opener, tuple(LazyPair(re.compile(f"(?i)</{re.escape(name)}>"), attributes_before_the_body) for name in names))


def _element_without_attributes(name: str) -> _Element:
    return _Element(re.compile(f"(?i)<({re.escape(name)})>"), (LazyPair(re.compile(f"(?i)</{re.escape(name)}>"), False),))


def _macro_named(name: str) -> _Element:
    closer = re.compile(r"(?i)</ac:structured-macro>")
    return _Element(
        re.compile(r"(?i)<(ac:structured-macro)"), (LazyPair(closer, True, attributes_contain=re.compile(f'(?i)ac:name="{name}"')),)
    )


_BODY = _element("body")
_MAIN_CONTENT_START_TAG = _Element(
    re.compile(r"(?i)<(div)\b"), (LazyPair(_NOTHING, True, attributes_contain=re.compile(r'(?i)\bid="main-content"')),)
)
_SCRIPTS_STYLES_AND_CHROME = _element("script", "style", "nav", "footer", attributes_before_the_body=False)
_TOC_MACRO = _macro_named("toc")
_CODE_MACRO = _macro_named("code")
_PAGE_LINK = _element("ac:link")
_LINK_BODY = _Element(
    re.compile(r"(?i)<(ac:(?:plain-text-)?link-body)>"), (LazyPair(re.compile(r"(?i)</ac:(?:plain-text-)?link-body>"), False),)
)
_IMAGE = _element("ac:image")
_TASK = _element("ac:task")
_TASK_BODY = _element_without_attributes("ac:task-body")
_INNERMOST_MACRO = _Element(
    re.compile(r"(?i)<(ac:structured-macro)\b"),
    (LazyPair(re.compile(r"(?i)</ac:structured-macro>"), True, re.compile(r"(?i)<ac:structured-macro\b")),),
)
_RICH_TEXT_BODY = _element_without_attributes("ac:rich-text-body")
_PARAMETER = _element("ac:parameter")
_TITLE_PARAMETER = _Element(
    re.compile(r"(?i)<(ac:parameter)"), (LazyPair(re.compile("<"), True, attributes_contain=re.compile(r'(?i)ac:name="title"')),)
)
_HEADINGS = tuple((level, _element(f"h{level}")) for level in range(1, 7))
_PRE = _element("pre")
_BLOCKQUOTE = _element("blockquote")
_LINK = _Element(re.compile(r"""(?i)<a\b[^<>]*href=["']([^"'<>]+)["'][^<>]*>"""), (LazyPair(re.compile(r"(?i)</a>"), False),))
_BOLD = _element("strong", "b")
_ITALIC = _element("em", "i")
_CODE = _element("code")
_TABLE = _element("table")
_TABLE_ROW = _element("tr")
_TABLE_CELL = _Element(re.compile(r"(?i)<(t[hd])\b"), (LazyPair(re.compile(r"(?i)</t[hd]>"), True),))
_INNERMOST_LIST = _Element(
    re.compile(r"(?i)<(?:(ul)|(ol))\b"),
    tuple(LazyPair(re.compile(f"(?i)</{name}>"), True, re.compile(r"(?i)<(?:ul|ol)\b")) for name in ("ul", "ol")),
)
_LIST_ITEM = _element("li")


def _matches(s: str, element: _Element) -> Iterator[LazyPairMatch]:
    return lazy_pair_matches(s, element.opener, element.pairs)


def _first(s: str, element: _Element) -> Optional[LazyPairMatch]:
    return next(_matches(s, element), None)


def _sub(s: str, element: _Element, repl: Callable[[LazyPairMatch], str]) -> str:
    return sub_lazy_pair_matches(s, element.opener, element.pairs, repl)


def _sub_complete_tags(pattern: Pattern[str], repl: Union[str, Callable[["re.Match[str]"], str]], s: str) -> str:
    tags_end = s.rfind(">") + 1
    return pattern.sub(repl, s[:tags_end]) + s[tags_end:]


def _without_tags(s: str) -> str:
    return _sub_complete_tags(_ANY_TAG, "", s)


def _div_content_and_end(s: str, start_tag_end: int, tags_end: int) -> Tuple[str, int]:
    depth = 1
    for m in _DIV_TAG.finditer(s, start_tag_end, tags_end):
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return s[start_tag_end : m.start()], m.end()
    return s[start_tag_end:], len(s)


class _CalloutDivs:
    def __init__(self, s: str) -> None:
        self._s = s
        self._div_starts = _DIV_START.finditer(s)
        self._class_starts = _CLASS_ATTRIBUTE_START.finditer(s)
        self._next_class_start = next(self._class_starts, None)
        self._div_tag_ends = _FirstMatchFrom(_TAG_END, s)
        self._tag_ends_after_classes = _FirstMatchFrom(_TAG_END, s)
        self._last_callout_class: Optional[Tuple[int, int, str]] = None

    def first_at_or_after(self, position: int) -> Optional[Tuple[int, int, str]]:
        for div in self._div_starts:
            if div.start() < position:
                continue
            tag_end = self._div_tag_ends.at_or_after(div.end())
            if tag_end is None:
                return None
            self._read_class_attributes_before(tag_end.start())
            callout = self._last_callout_class
            if callout is not None and callout[0] >= div.end():
                return div.start(), callout[1], callout[2]
        return None

    def _read_class_attributes_before(self, limit: int) -> None:
        while self._next_class_start is not None and self._next_class_start.start() < limit:
            self._remember_if_callout(self._next_class_start)
            self._next_class_start = next(self._class_starts, None)

    def _remember_if_callout(self, class_start: "re.Match[str]") -> None:
        value_end = self._s.find('"', class_start.end())
        if value_end < 0 or not _CALLOUT_CLASSES.fullmatch(self._s, class_start.end(), value_end):
            return
        tag_end = self._tag_ends_after_classes.at_or_after(value_end + 1)
        if tag_end is not None:
            self._last_callout_class = (class_start.start(), tag_end.end(), self._s[class_start.end() : value_end])


def _attr(tag_text: str, name: str) -> str:
    m = re.search(r"(?<![\w:-])" + re.escape(name) + r'="([^"]*)"', tag_text)
    return m.group(1) if m else ""


def _md_image(alt: str, url: str) -> str:
    alt = re.sub(r"[\[\]\n]", "", alt).strip()
    url = url.strip().replace(" ", "%20").replace("(", "%28").replace(")", "%29")
    return f"![{alt}]({url})" if url else alt


def _fragment_as_one_line(fragment: str) -> str:
    fragment = _sub_complete_tags(_LINE_BREAKING_TAG, " ", fragment)
    return " ".join(_without_tags(fragment).split())


def _hold(held: List[str], markdown: str) -> str:
    held.append(markdown)
    return f"\x00CK{len(held) - 1}\x00"


def _replace_until_stable(step: Callable[[str], str], s: str) -> str:
    while True:
        nxt = step(s)
        if nxt == s:
            return s
        s = nxt


def confluence_to_markdown(raw: str) -> str:
    held_code: List[str] = []
    markdown = _fragment_to_markdown_holding_code(_normalize_text_input(raw), held_code, 0)
    return _restore_placeholders(markdown, held_code, "CK")


def _fragment_to_markdown_holding_code(s: str, held: List[str], callout_depth: int) -> str:
    s = _page_content_only(s)
    s = _without_scripts_styles_chrome_and_toc(s)
    s = _code_macros_to_held_fences(s, held)
    s = _links_images_and_tasks_to_markdown(s)
    s = _replace_until_stable(lambda text: _sub(text, _INNERMOST_MACRO, lambda m: _macro_to_markdown(m, held, callout_depth)), s)
    s = _callout_divs_to_directives(s, held, callout_depth)
    s = _headings_pre_and_blockquotes_to_markdown(s, held, callout_depth)
    s = _inline_tags_to_markdown(s, held)
    s = _sub(s, _TABLE, lambda m: _table_to_markdown(m.body))
    s = _replace_until_stable(lambda text: _sub(text, _INNERMOST_LIST, _list_to_markdown), s)
    s = _sub(s, _LIST_ITEM, lambda m: "\n- " + _fragment_as_one_line(m.body))
    s = s.replace(_LINE_WRITTEN_BY_A_CONVERTED_LIST, "")
    s = _remaining_tags_to_text(s)
    s = _decode_once_then_escape_what_would_read_as_markup(s)
    lines_clean = [line.rstrip() for line in s.splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines_clean)).strip() + "\n"


def _page_content_only(s: str) -> str:
    body = _first(s, _BODY)
    if body is not None:
        s = body.body
    main_content = _first(s, _MAIN_CONTENT_START_TAG)
    if main_content is not None:
        s = _div_content_and_end(s, main_content.end, s.rfind(">") + 1)[0]
    return s


def _without_scripts_styles_chrome_and_toc(s: str) -> str:
    s = _sub(s, _SCRIPTS_STYLES_AND_CHROME, lambda _m: "")
    return _sub(s, _TOC_MACRO, lambda _m: "")


def _code_macro_to_held_fence(macro: str, held: List[str]) -> str:
    lm = re.search(r'ac:name="language"[^>]*>([^<]+)<', macro)
    lang = lm.group(1).strip() if lm else ""
    cm = re.search(r"<!\[CDATA\[([\s\S]*?)\]\]>", macro)
    code = cm.group(1) if cm else _without_tags(macro)
    return "\n\n" + _hold(held, f"```{lang}\n{code.strip()}\n```") + "\n\n"


def _code_macros_to_held_fences(s: str, held: List[str]) -> str:
    return _sub(s, _CODE_MACRO, lambda m: _code_macro_to_held_fence(m.whole, held))


def _page_link_to_text(link: str) -> str:
    link_body = _first(link, _LINK_BODY)
    if link_body is not None:
        cd = re.fullmatch(r"\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*", link_body.body)
        return html.escape(cd.group(1), quote=False) if cd else link_body.body
    tm = re.search(r'ri:(?:content-title|filename|value)="([^"]*)"', link)
    return tm.group(1) if tm else ""


def _task_to_list_item(task: str) -> str:
    st = re.search(r"(?is)<ac:task-status>\s*([^<]*?)\s*</ac:task-status>", task)
    task_body = _first(task, _TASK_BODY)
    return f"<li>{'[x]' if st and st.group(1).lower() == 'complete' else '[ ]'} {task_body.body if task_body else ''}</li>"


def _links_images_and_tasks_to_markdown(s: str) -> str:
    s = _sub(s, _PAGE_LINK, lambda m: _page_link_to_text(m.body))
    s = _sub(s, _IMAGE, lambda m: _md_image(_attr(m.attributes, "ac:alt"), _attr(m.body, "ri:value") or _attr(m.body, "ri:filename")))
    s = _sub_complete_tags(_IMG_TAG, lambda m: _md_image(_attr(m.group(1), "alt"), _attr(m.group(1), "src")), s)
    s = _sub(s, _TASK, lambda m: _task_to_list_item(m.body))
    return _sub_complete_tags(_TASK_LIST_TAG, r"<\1ul>", s)


def _macro_body(inner: str) -> str:
    rich_text = _first(inner, _RICH_TEXT_BODY)
    if rich_text is not None:
        return rich_text.body
    return _sub(inner, _PARAMETER, lambda _m: "")


def _macro_to_markdown(m: LazyPairMatch, held: List[str], callout_depth: int) -> str:
    name = _attr(m.attributes, "ac:name").lower()
    title_parameter = _first(m.body, _TITLE_PARAMETER)
    title = title_parameter.body.strip() if title_parameter else ""
    if name == "status":
        return f"[{title}]{{.badge}}" if title else ""
    body = _fragment_to_markdown_holding_code(_macro_body(m.body), held, callout_depth).strip()
    if name in _CALLOUT_MACROS:
        return f"\n\n:::{_CALLOUT_MACROS[name]}{' ' + title if title else ''}\n{body}\n:::\n\n"
    return f"\n\n{body}\n\n" if body else ""


def _callout_kind(div_class: str) -> str:
    if "warning" in div_class:
        return "warn"
    if "tip" in div_class:
        return "ok"
    return "info"


def _callout_divs_to_directives(s: str, held: List[str], callout_depth: int) -> str:
    if callout_depth >= MAX_NESTING_DEPTH:
        return s
    callouts = _CalloutDivs(s)
    tags_end = s.rfind(">") + 1
    parts: List[str] = []
    done = 0
    callout = callouts.first_at_or_after(done)
    while callout is not None:
        start, start_tag_end, classes = callout
        inner, after = _div_content_and_end(s, start_tag_end, tags_end)
        directive_body = _fragment_to_markdown_holding_code(inner, held, callout_depth + 1).strip()
        parts.append(s[done:start] + f"\n\n:::{_callout_kind(classes.lower())}\n{directive_body}\n:::\n\n")
        done = after
        callout = callouts.first_at_or_after(done)
    parts.append(s[done:])
    return "".join(parts)


def _quoted_markdown(fragment: str, held: List[str], callout_depth: int) -> str:
    markdown = _fragment_to_markdown_holding_code(fragment, held, callout_depth).strip()
    return "\n\n" + "\n".join("> " + line for line in markdown.splitlines()) + "\n\n"


def _headings_pre_and_blockquotes_to_markdown(s: str, held: List[str], callout_depth: int) -> str:
    for level, heading in _HEADINGS:
        s = _sub(s, heading, lambda m, lv=level: f"\n\n{'#' * lv} {_without_tags(m.body).strip()}\n\n")
    s = _sub(s, _PRE, lambda m: "\n\n" + _hold(held, f"```\n{html.unescape(_without_tags(m.body)).strip()}\n```") + "\n\n")
    return _sub(s, _BLOCKQUOTE, lambda m: _quoted_markdown(m.body, held, callout_depth))


def _inline_tags_to_markdown(s: str, held: List[str]) -> str:
    s = _sub(s, _LINK, lambda m: f"[{_without_tags(m.body).strip()}]({m.opener.group(1)})")
    s = _sub(s, _BOLD, lambda m: f"**{m.body}**")
    s = _sub(s, _ITALIC, lambda m: f"*{m.body}*")
    return _sub(s, _CODE, lambda m: _hold(held, f"`{html.unescape(_without_tags(m.body))}`"))


def _table_row_cells(tr: str) -> List[str]:
    return [_fragment_as_one_line(cell.body).replace("|", "\\|") for cell in _matches(tr, _TABLE_CELL)]


def _markdown_table_row(cells: List[str]) -> str:
    return "| " + " | ".join(cells) + " |"


def _table_to_markdown(table: str) -> str:
    md_rows = [cells for cells in (_table_row_cells(row.body) for row in _matches(table, _TABLE_ROW)) if cells]
    if not md_rows:
        return ""
    ncols = max(len(r) for r in md_rows)
    norm = [r + [""] * (ncols - len(r)) for r in md_rows]
    out = [_markdown_table_row(norm[0]), _markdown_table_row(["---"] * ncols)]
    out.extend(_markdown_table_row(r) for r in norm[1:])
    return "\n\n" + "\n".join(out) + "\n\n"


def _list_item_box(li_attributes: str, is_task_list: bool) -> str:
    if not is_task_list:
        return ""
    return "[x] " if re.search(r'class="[^"]*\bchecked\b', li_attributes) else "[ ] "


def _list_item_lines(number: int, li: LazyPairMatch, ordered: bool, is_task_list: bool) -> List[str]:
    marker = f"{number}. " if ordered else "- "
    box = _list_item_box(li.attributes, is_task_list)
    lines = li.body.split("\n")
    nested_list_lines = [line for line in lines if line.startswith(_LINE_WRITTEN_BY_A_CONVERTED_LIST)]
    own_text = _fragment_as_one_line("\n".join(line for line in lines if not line.startswith(_LINE_WRITTEN_BY_A_CONVERTED_LIST)))
    first = _LINE_WRITTEN_BY_A_CONVERTED_LIST + marker + box + own_text
    return [first] + [_LINE_WRITTEN_BY_A_CONVERTED_LIST + " " * len(marker) + line[1:] for line in nested_list_lines]


def _list_to_markdown(m: LazyPairMatch) -> str:
    ordered, is_task_list = m.opener.group(m.opener.lastindex).lower() == "ol", "inline-task-list" in m.attributes
    items = _matches(m.body, _LIST_ITEM)
    out = list(itertools.chain.from_iterable(_list_item_lines(k + 1, li, ordered, is_task_list) for k, li in enumerate(items)))
    return "\n\n" + "\n".join(out) + "\n\n"


def _remaining_tags_to_text(s: str) -> str:
    s = _sub_complete_tags(_HR_TAG, "\n\n---\n\n", s)
    s = _sub_complete_tags(_BR_TAG, " ", s)
    s = _sub_complete_tags(_BLOCK_TAG, "\n", s)
    return _TAG_WITHOUT_INNER_LT_SO_UNCLOSED_RUNS_STAY_LINEAR.sub("", s)


def _decode_once_then_escape_what_would_read_as_markup(s: str) -> str:
    return re.sub(r"<(?=[A-Za-z/!?])", "&lt;", _REF_AMP.sub("&amp;", html.unescape(s)))


_MD_EXTS = (".md", ".markdown")
_CONFLUENCE_EXTS = (".html", ".htm", ".xml")


def _write_and_tell(out: pathlib.Path, text: str, what: str, t0: float) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    ms = (time.perf_counter() - t0) * 1000.0
    size = len(text.encode("utf-8"))
    tell_written(f"wrote {what} {out} ({size / 1024:.1f} KB) in {ms:.2f}ms", out, size)


def _markdown_file_to_confluence(args, src: pathlib.Path, t0: float) -> int:
    out = _resolve_output_path(args.out, src.with_name(f"{src.stem}.confluence.xml"), f"{src.stem}.confluence.xml", "confluence")
    _guard_output_not_input(out, [src], "confluence")
    _refuse_markdown_output(out, "confluence")
    warnings: List[str] = []
    converted = markdown_to_confluence(src.read_text(encoding="utf-8"), warnings)
    for warning in warnings:
        print(f"dockit: warning: {src.name}: {warning}", file=sys.stderr)
    _write_and_tell(out, converted, "Confluence Storage Format", t0)
    return 0


def _confluence_file_to_markdown_never_overwriting(args, src: pathlib.Path, t0: float) -> int:
    stem = src.stem[: -len(".confluence")] if src.stem.lower().endswith(".confluence") else src.stem
    out = _resolve_output_path(args.out, src.with_name(f"{stem}.md"), f"{stem}.md", "confluence")
    _guard_output_not_input(out, [src], "confluence")
    out = free_path(out)
    md = confluence_to_markdown(src.read_text(encoding="utf-8"))
    _write_and_tell(out, md, "Markdown", t0)
    return 0


def cmd_confluence(args) -> int:
    t0 = time.perf_counter()
    raw_in = args.input or need_file("confluence", _MD_EXTS + _CONFLUENCE_EXTS, "guide.md")
    src = pathlib.Path(raw_in).resolve()
    if not src.is_file():
        sys.exit(f"dockit confluence: file not found: {src}")
    ext = src.suffix.lower()
    if ext in _MD_EXTS:
        return _markdown_file_to_confluence(args, src, t0)
    if ext in _CONFLUENCE_EXTS:
        return _confluence_file_to_markdown_never_overwriting(args, src, t0)
    print(
        f"dockit confluence: give a .md file (to Confluence) or a Confluence .html / .xml file (to Markdown): {src.name}", file=sys.stderr
    )
    return 2
