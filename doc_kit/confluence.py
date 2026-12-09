"""Confluence Storage Format conversion, both ways (dockit confluence)."""

import html
import pathlib
import re
import sys
import time
from typing import List, Tuple

from .files import _guard_output_not_input, _refuse_markdown_output, _resolve_output_path, free_path
from .interactive import need_file, tell_written
from .markdown import (
    _DIRECTIVE_OPEN,
    _FENCE_RE,
    _HEADING_RE,
    _HR_RE,
    _OL_RE,
    _TABLE_SEP_RE,
    _UL_RE,
    LINK_DEST,
    MarkdownCompiler,
    _restore_placeholders,
    directive_body,
    split_glossary_entry,
)
from .text import _normalize_text_input, is_japanese, parse_frontmatter


# ---------------------------------------------------------------------------
# Atlassian Confluence Bidirectional Converter (Export & Import)
# ---------------------------------------------------------------------------
def markdown_to_confluence(src: str) -> str:
    """Convert doc-kit Markdown into Atlassian Confluence Storage Format (XHTML + native macros)."""
    meta, body = parse_frontmatter(src)
    ja = is_japanese(body)
    lines = body.split("\n")

    def safe_cf_url(url: str) -> str:
        if "\x00" in url:
            return "#"
        clean = re.sub(r"[\x00-\x1f\s]+", "", url)
        if re.match(r"(?i)^(?:javascript|vbscript|data|file):", clean):
            return "#"
        return html.escape(url.strip(), quote=True)

    def emphasis_cf(text: str) -> str:
        text = re.sub(r"==(.+?)==", r"<strong>\1</strong>", text)
        text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
        text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)
        return re.sub(r"~~(.+?)~~", r"<s>\1</s>", text)

    def image_cf(alt: str, url: str) -> str:
        """An http(s) image by URL, a local one as a page attachment (its file name), anything else as its alt text."""
        a = html.escape(alt, quote=True)
        if re.match(r"(?i)^https?://", url) and safe_cf_url(url) != "#":
            return f'<ac:image ac:alt="{a}"><ri:url ri:value="{html.escape(url, quote=True)}" /></ac:image>'
        if not re.match(r"^[A-Za-z][A-Za-z0-9+.-]+:", url) and "\x00" not in url:
            name = re.split(r"[/\\]", re.split(r"[?#]", url, maxsplit=1)[0])[-1]
            if name:
                return f'<ac:image ac:alt="{a}"><ri:attachment ri:filename="{html.escape(name, quote=True)}" /></ac:image>'
        return html.escape(alt, quote=False)

    def inline_cf(text: str) -> str:
        # Strip doc-kit specific inline wrappers into strict Confluence XHTML
        text = text.replace("\x00", "")
        placeholders: List[str] = []

        def hold(s: str) -> str:
            placeholders.append(s)
            return f"\x00CF{len(placeholders) - 1}\x00"

        text = re.sub(r"`([^`\n]+)`", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
        text = re.sub(r"!\[([^\[\]]*)\]" + LINK_DEST, lambda m: hold(image_cf(m.group(1), m.group(2).strip())), text)
        text = re.sub(r"\{([^|{}\n]+)\|([^|{}\n]+)\}", r"\1(\2)", text)
        text = re.sub(
            r'\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|\'([^\']+)\')\}',
            lambda m: hold(f"<strong>{html.escape(m.group(1))}</strong>（{html.escape(m.group(2) or m.group(3) or '')}）"),
            text,
        )
        text = re.sub(r"\[\[([^\[\]]+)\]\]", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
        text = re.sub(
            r"\[([^\[\]]+)\]\{\.badge\}",
            lambda m: hold(
                f'<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">{html.escape(m.group(1))}</ac:parameter></ac:structured-macro>'
            ),
            text,
        )
        text = re.sub(
            r"\[([^\[\]]+)\]" + LINK_DEST + r"\{\.(?:btn-primary|btn)\}",
            lambda m: hold(f'<a href="{safe_cf_url(m.group(2))}"><strong>{emphasis_cf(html.escape(m.group(1), quote=False))}</strong></a>'),
            text,
        )
        text = re.sub(
            r"\[([^\[\]]+)\]" + LINK_DEST,
            lambda m: hold(f'<a href="{safe_cf_url(m.group(2))}">{emphasis_cf(html.escape(m.group(1), quote=False))}</a>'),
            text,
        )
        text = emphasis_cf(html.escape(text, quote=False))
        text = re.sub(r"(?:^|\s)---(?:\s|$)", " — ", text)
        text = re.sub(r"(?<=\d)--(?=\d)", "–", text)
        return _restore_placeholders(text, placeholders, "CF")

    def macro(name: str, body_html: str, title: str = "") -> str:
        t_param = f'<ac:parameter ac:name="title">{html.escape(title)}</ac:parameter>' if title else ""
        return f'<ac:structured-macro ac:name="{name}">{t_param}<ac:rich-text-body>{body_html}</ac:rich-text-body></ac:structured-macro>'

    def list_cf(blk_lines: List[str], start: int) -> Tuple[str, int]:
        """A list as the HTML compiler reads it: nested by indent, continuation lines joined, blank lines between
        items and blocks indented under an item kept in the list."""
        is_ol = bool(_OL_RE.match(blk_lines[start]))
        pat = _OL_RE if is_ol else _UL_RE
        base = len(pat.match(blk_lines[start]).group(1))
        n = len(blk_lines)

        def indent(line: str) -> int:
            return len(line) - len(line.lstrip())

        def next_filled(j: int) -> int:
            while j < n and not blk_lines[j].strip():
                j += 1
            return j

        lis: List[str] = []
        i = start
        while i < n:
            m = pat.match(blk_lines[i])
            if not m or len(m.group(1)) != base:
                break
            text, sub = [m.group(2).strip()], ""
            i += 1
            while i < n and blk_lines[i].strip():
                nu, no = _UL_RE.match(blk_lines[i]), _OL_RE.match(blk_lines[i])
                if (nu and len(nu.group(1)) > base) or (no and len(no.group(1)) > base):
                    nested, i = list_cf(blk_lines, i)
                    sub += nested
                    continue
                if nu or no:
                    break
                if blk_lines[i].startswith(" " * (base + 2)) and not _FENCE_RE.match(blk_lines[i].strip()):
                    text.append(blk_lines[i].strip())
                    i += 1
                else:
                    break
            j = next_filled(i)
            if j < n and indent(blk_lines[j]) >= base + 2:
                block: List[str] = []
                while i < n and (not blk_lines[i].strip() or indent(blk_lines[i]) >= base + 2):
                    if not blk_lines[i].strip() and (next_filled(i) >= n or indent(blk_lines[next_filled(i)]) < base + 2):
                        break
                    block.append(blk_lines[i])
                    i += 1
                cut = min(indent(b) for b in block if b.strip())
                sub += render_cf([b[cut:] for b in block])
            txt = re.sub(r"^\[([ xX])\]\s+", lambda m: "☑ " if m.group(1).lower() == "x" else "☐ ", " ".join(text))
            lis.append(f"<li>{inline_cf(txt)}{sub}</li>")
            j = next_filled(i)
            nm = pat.match(blk_lines[j]) if j < n else None
            if j > i and nm and len(nm.group(1)) == base:
                i = j
        tag = "ol" if is_ol else "ul"
        return f"<{tag}>{''.join(lis)}</{tag}>", i

    def render_cf(blk_lines: List[str]) -> str:
        out: List[str] = []
        i, n = 0, len(blk_lines)
        while i < n:
            st = blk_lines[i].strip()
            if not st:
                i += 1
                continue
            dm = _DIRECTIVE_OPEN.match(st)
            if dm:
                kind, arg = dm.group(2).lower(), (dm.group(3) or "").strip()
                inner, i, _closed = directive_body(blk_lines, i + 1)
                if kind in ("info", "note", "tip"):
                    out.append(macro("info", render_cf(inner), arg or ("補足" if ja else "Note")))
                elif kind in ("warn", "warning", "danger"):
                    out.append(macro("warning", render_cf(inner), arg or ("注意" if ja else "Warning")))
                elif kind == "ok":
                    out.append(macro("tip", render_cf(inner), arg or ("ポイント" if ja else "Tip")))
                elif kind in ("tldr", "summary", "analogy", "simple"):
                    panel_titles = {
                        "tldr": "このページでわかること" if ja else "Key takeaways",
                        "summary": "このページでわかること" if ja else "Key takeaways",
                        "analogy": "たとえ話" if ja else "Everyday analogy",
                        "simple": "かんたん説明" if ja else "In plain words",
                    }
                    out.append(macro("panel", render_cf(inner), arg or panel_titles[kind]))
                elif kind in ("details", "deep"):
                    out.append(macro("expand", render_cf(inner), arg or ("詳細を見る" if ja else "Details")))
                elif kind == "glossary":
                    rows = []
                    for gl in inner:
                        split = split_glossary_entry(gl)
                        if split:
                            t, dsc = split
                            rows.append(f"<tr><th>{html.escape(t.strip())}</th><td>{inline_cf(dsc.strip())}</td></tr>")
                    out.append(
                        f"<table><thead><tr><th>{'用語' if ja else 'Term'}</th><th>{'説明' if ja else 'Definition'}</th></tr></thead><tbody>{''.join(rows)}</tbody></table>"
                    )
                elif kind == "flow":
                    flow_lines = [html.escape(l.strip()) for l in inner if l.strip()]
                    out.append(macro("panel", f"<p><code>{' / '.join(flow_lines)}</code></p>", arg or ("フロー" if ja else "Flow")))
                else:
                    out.append(render_cf(inner))
                continue

            fm = _FENCE_RE.match(st)
            if fm:
                fc, flen, lang = fm.group(1)[0], len(fm.group(1)), fm.group(2).strip()
                code_l = []
                i += 1
                while i < n:
                    if re.match(rf"^\s*{re.escape(fc)}{{{flen},}}\s*$", blk_lines[i]):
                        i += 1
                        break
                    code_l.append(blk_lines[i])
                    i += 1
                lp = f'<ac:parameter ac:name="language">{html.escape(lang)}</ac:parameter>' if lang else ""
                cdata = "\n".join(code_l).replace("]]>", "]]]]><![CDATA[>")
                out.append(
                    f'<ac:structured-macro ac:name="code">{lp}<ac:plain-text-body><![CDATA[{cdata}]]></ac:plain-text-body></ac:structured-macro>'
                )
                continue

            hm = _HEADING_RE.match(st)
            if hm:
                lvl = len(hm.group(1))
                out.append(f"<h{lvl}>{inline_cf(hm.group(2).strip())}</h{lvl}>")
                i += 1
                continue

            if _HR_RE.match(st):
                out.append("<hr />")
                i += 1
                continue

            if st.startswith(">"):
                ql = []
                while i < n and blk_lines[i].strip().startswith(">"):
                    ql.append(re.sub(r"^\s*>\s?", "", blk_lines[i]))
                    i += 1
                out.append(f"<blockquote>{render_cf(ql)}</blockquote>")
                continue

            if "|" in st and i + 1 < n and _TABLE_SEP_RE.match(blk_lines[i + 1].strip()):
                hdr = MarkdownCompiler._split_table_row(st)
                i += 2
                rows = []
                while i < n and blk_lines[i].strip() and "|" in blk_lines[i]:
                    rows.append(MarkdownCompiler._split_table_row(blk_lines[i].strip()))
                    i += 1
                th = "".join(f"<th>{inline_cf(c)}</th>" for c in hdr)
                tb = "".join("<tr>" + "".join(f"<td>{inline_cf(c)}</td>" for c in r) + "</tr>" for r in rows)
                out.append(f"<table><thead><tr>{th}</tr></thead><tbody>{tb}</tbody></table>")
                continue

            if _UL_RE.match(blk_lines[i]) or _OL_RE.match(blk_lines[i]):
                list_html, i = list_cf(blk_lines, i)
                out.append(list_html)
                continue

            pl = []
            while (
                i < n
                and blk_lines[i].strip()
                and not (
                    _DIRECTIVE_OPEN.match(blk_lines[i].strip())
                    or _FENCE_RE.match(blk_lines[i].strip())
                    or _HEADING_RE.match(blk_lines[i].strip())
                    or _HR_RE.match(blk_lines[i].strip())
                    or blk_lines[i].strip().startswith(">")
                    or _UL_RE.match(blk_lines[i])
                    or _OL_RE.match(blk_lines[i])
                    or ("|" in blk_lines[i] and i + 1 < n and _TABLE_SEP_RE.match(blk_lines[i + 1].strip()))
                )
            ):
                pl.append(blk_lines[i].strip())
                i += 1
            out.append(f"<p>{inline_cf(' '.join(pl))}</p>")
        return "\n".join(out)

    head_parts = []
    if meta.get("lead"):
        head_parts.append(macro("info", f"<p>{html.escape(meta['lead'])}</p>", meta.get("badge", "")))
    # Characters XML 1.0 does not allow (\x0b, \x0c, other C0 controls) would make the page ill-formed
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", "\n".join(head_parts + [render_cf(lines)])) + "\n"


_REF_AMP = re.compile(r"&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)")


_CALLOUT_MACROS = {"info": "info", "note": "info", "warning": "warn", "tip": "ok", "expand": "details", "panel": "info"}
_INNERMOST_MACRO = re.compile(r"(?is)<ac:structured-macro\b([^>]*)>((?:(?!<ac:structured-macro\b)[\s\S])*?)</ac:structured-macro>")
_INNERMOST_LIST = re.compile(r"(?is)<(ul|ol)\b([^>]*)>((?:(?!<(?:ul|ol)\b)[\s\S])*?)</\1>")
_CALLOUT_DIV = re.compile(r'(?i)<div\b[^>]*\bclass="((?:[^"]*\s)?confluence-information-macro(?:\s[^"]*)?)"[^>]*>')
_LIST_LINE = "\x02"  # marks a line a converted list wrote, so the item around a nested list can indent it


def _div_inner(s: str, pos: int) -> Tuple[str, int]:
    """The content of the <div> whose start tag ends at `pos`, up to its own </div>, and where that end tag ends."""
    depth = 1
    for m in re.finditer(r"(?i)<(/?)div\b[^>]*>", s[pos:]):
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return s[pos : pos + m.start()], pos + m.end()
    return s[pos:], len(s)


def _attr(tag_text: str, name: str) -> str:
    m = re.search(r"(?<![\w:-])" + re.escape(name) + r'="([^"]*)"', tag_text)
    return m.group(1) if m else ""


def _md_image(alt: str, url: str) -> str:
    alt = re.sub(r"[\[\]\n]", "", alt).strip()
    url = url.strip().replace(" ", "%20").replace("(", "%28").replace(")", "%29")
    return f"![{alt}]({url})" if url else alt


def _flat_text(fragment: str) -> str:
    """A fragment as one line: block tags become spaces, other tags go, whitespace collapses."""
    fragment = re.sub(r"(?i)</?(?:p|div|br|li|ul|ol|h[1-6])\b[^>]*>", " ", fragment)
    return " ".join(re.sub(r"<[^>]+>", "", fragment).split())


def confluence_to_markdown(raw: str) -> str:
    """Convert Atlassian Confluence Storage Format (XHTML) or exported HTML into clean doc-kit Markdown."""
    held: List[str] = []
    return _restore_placeholders(_cf_to_md(_normalize_text_input(raw), held), held, "CK")


def _cf_to_md(s: str, held: List[str]) -> str:
    """One Confluence fragment to Markdown; code is held in `held` until the whole page is done, so no later pass touches it.

    Text is decoded once, at the end, and then written so the next build cannot read it as markup: a '<' that
    could open a tag becomes &lt; and an '&' that would start a character reference becomes &amp; (both compilers
    pass references through).
    """

    def hold(markdown: str) -> str:
        held.append(markdown)
        return f"\x00CK{len(held) - 1}\x00"

    # Extract <body> if full HTML export, and of a Confluence HTML export only the page content (#71)
    bm = re.search(r"(?is)<body\b[^>]*>([\s\S]*?)</body>", s)
    if bm:
        s = bm.group(1)
    mc = re.search(r'(?i)<div\b[^>]*\bid="main-content"[^>]*>', s)
    if mc:
        s = _div_inner(s, mc.end())[0]
    # Remove scripts, styles, TOC macros, Confluence chrome
    s = re.sub(r"(?is)<(script|style|nav|footer)\b[\s\S]*?</\1>", "", s)
    s = re.sub(r'(?is)<ac:structured-macro[^>]*ac:name="toc"[^>]*>[\s\S]*?</ac:structured-macro>', "", s)

    # 1. Code macros -> fenced code blocks
    def repl_code(m: re.Match) -> str:
        body = m.group(0)
        lm = re.search(r'ac:name="language"[^>]*>([^<]+)<', body)
        lang = lm.group(1).strip() if lm else ""
        cm = re.search(r"<!\[CDATA\[([\s\S]*?)\]\]>", body)
        code = cm.group(1) if cm else re.sub(r"<[^>]+>", "", body)
        return "\n\n" + hold(f"```{lang}\n{code.strip()}\n```") + "\n\n"

    s = re.sub(r'(?is)<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?</ac:structured-macro>', repl_code, s)

    # 2. Page links, images and tasks (#71)
    def repl_ac_link(m: re.Match) -> str:
        lb = re.search(r"(?is)<ac:(plain-text-)?link-body>([\s\S]*?)</ac:(?:plain-text-)?link-body>", m.group(1))
        if lb:
            cd = re.fullmatch(r"\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*", lb.group(2))
            return html.escape(cd.group(1), quote=False) if cd else lb.group(2)
        tm = re.search(r'ri:(?:content-title|filename|value)="([^"]*)"', m.group(1))
        return tm.group(1) if tm else ""

    s = re.sub(r"(?is)<ac:link\b[^>]*>([\s\S]*?)</ac:link>", repl_ac_link, s)
    s = re.sub(
        r"(?is)<ac:image\b([^>]*)>([\s\S]*?)</ac:image>",
        lambda m: _md_image(_attr(m.group(1), "ac:alt"), _attr(m.group(2), "ri:value") or _attr(m.group(2), "ri:filename")),
        s,
    )
    s = re.sub(r"(?is)<img\b([^>]*)>", lambda m: _md_image(_attr(m.group(1), "alt"), _attr(m.group(1), "src")), s)

    def repl_task(m: re.Match) -> str:
        st = re.search(r"(?is)<ac:task-status>\s*([^<]*?)\s*</ac:task-status>", m.group(1))
        tb = re.search(r"(?is)<ac:task-body>([\s\S]*?)</ac:task-body>", m.group(1))
        return f"<li>{'[x]' if st and st.group(1).lower() == 'complete' else '[ ]'} {tb.group(1) if tb else ''}</li>"

    s = re.sub(r"(?is)<ac:task\b[^>]*>([\s\S]*?)</ac:task>", repl_task, s)
    s = re.sub(r"(?is)<(/?)ac:task-list\b[^>]*>", r"<\1ul>", s)

    # 3. Macros, innermost first so a macro inside another keeps its own place: info / warning / tip / note / expand /
    # panel -> doc-kit :::directives, status -> [.badge], any other macro -> its body without its parameters
    def repl_macro(m: re.Match) -> str:
        name = _attr(m.group(1), "ac:name").lower()
        inner = m.group(2)
        tm = re.search(r'(?is)<ac:parameter[^>]*ac:name="title"[^>]*>([^<]*)<', inner)
        title = tm.group(1).strip() if tm else ""
        if name == "status":
            return f"[{title}]{{.badge}}" if title else ""
        rm = re.search(r"(?is)<ac:rich-text-body>([\s\S]*?)</ac:rich-text-body>", inner)
        content = rm.group(1) if rm else re.sub(r"(?is)<ac:parameter\b[^>]*>[\s\S]*?</ac:parameter>", "", inner)
        if name in _CALLOUT_MACROS:
            return f"\n\n:::{_CALLOUT_MACROS[name]}{' ' + title if title else ''}\n{_cf_to_md(content, held).strip()}\n:::\n\n"
        body = _cf_to_md(content, held).strip()
        return f"\n\n{body}\n\n" if body else ""

    while True:
        nxt = _INNERMOST_MACRO.sub(repl_macro, s)
        if nxt == s:
            break
        s = nxt

    # 4. Exported Confluence HTML div callouts (the whole div, however many divs it holds)
    while True:
        cm = _CALLOUT_DIV.search(s)
        if not cm:
            break
        inner, after = _div_inner(s, cm.end())
        cls = cm.group(1).lower()
        kind = "warn" if "warning" in cls else ("ok" if "tip" in cls else "info")
        s = s[: cm.start()] + f"\n\n:::{kind}\n{_cf_to_md(inner, held).strip()}\n:::\n\n" + s[after:]

    # 5. Headings, pre, blockquote, inline tags
    for lvl in range(1, 7):
        s = re.sub(
            rf"(?is)<h{lvl}\b[^>]*>([\s\S]*?)</h{lvl}>",
            lambda m, lv=lvl: f"\n\n{'#' * lv} {re.sub(r'<[^>]+>', '', m.group(1)).strip()}\n\n",
            s,
        )
    s = re.sub(
        r"(?is)<pre\b[^>]*>([\s\S]*?)</pre>",
        lambda m: "\n\n" + hold(f"```\n{html.unescape(re.sub(r'<[^>]+>', '', m.group(1))).strip()}\n```") + "\n\n",
        s,
    )
    s = re.sub(
        r"(?is)<blockquote\b[^>]*>([\s\S]*?)</blockquote>",
        lambda m: "\n\n" + "\n".join("> " + l for l in _cf_to_md(m.group(1), held).strip().splitlines()) + "\n\n",
        s,
    )
    s = re.sub(
        r"(?is)<a\b[^<>]*href=[\"']([^\"'<>]+)[\"'][^<>]*>([\s\S]*?)</a>",
        lambda m: f"[{re.sub(r'<[^>]+>', '', m.group(2)).strip()}]({m.group(1)})",
        s,
    )
    s = re.sub(r"(?is)<(strong|b)\b[^>]*>([\s\S]*?)</\1>", r"**\2**", s)
    s = re.sub(r"(?is)<(em|i)\b[^>]*>([\s\S]*?)</\1>", r"*\2*", s)
    s = re.sub(r"(?is)<code\b[^>]*>([\s\S]*?)</code>", lambda m: hold(f"`{html.unescape(re.sub(r'<[^>]+>', '', m.group(1)))}`"), s)

    # 6. Tables -> Markdown tables; a cell keeps its links and code, its paragraphs become spaces
    def repl_table(m: re.Match) -> str:
        trs = re.findall(r"(?is)<tr\b[^>]*>([\s\S]*?)</tr>", m.group(1))
        md_rows = []
        for tr in trs:
            cells = re.findall(r"(?is)<t[hd]\b[^>]*>([\s\S]*?)</t[hd]>", tr)
            cleaned = [_flat_text(c).replace("|", "\\|") for c in cells]
            if cleaned:
                md_rows.append(cleaned)
        if not md_rows:
            return ""
        ncols = max(len(r) for r in md_rows)
        norm = [r + [""] * (ncols - len(r)) for r in md_rows]
        out = ["| " + " | ".join(norm[0]) + " |", "| " + " | ".join(["---"] * ncols) + " |"]
        for r in norm[1:]:
            out.append("| " + " | ".join(r) + " |")
        return "\n\n" + "\n".join(out) + "\n\n"

    s = re.sub(r"(?is)<table\b[^>]*>([\s\S]*?)</table>", repl_table, s)

    # 7. Lists, innermost first: numbered, nested under their item, task boxes kept
    def repl_list(m: re.Match) -> str:
        ordered, tasks = m.group(1).lower() == "ol", "inline-task-list" in m.group(2)
        out: List[str] = []
        for k, li in enumerate(re.finditer(r"(?is)<li\b([^>]*)>([\s\S]*?)</li>", m.group(3))):
            marker = f"{k + 1}. " if ordered else "- "
            box = ("[x] " if re.search(r'class="[^"]*\bchecked\b', li.group(1)) else "[ ] ") if tasks else ""
            lines = li.group(2).split("\n")
            text = _flat_text("\n".join(l for l in lines if not l.startswith(_LIST_LINE)))
            out.append(_LIST_LINE + marker + box + text)
            out.extend(_LIST_LINE + " " * len(marker) + l[1:] for l in lines if l.startswith(_LIST_LINE))
        return "\n\n" + "\n".join(out) + "\n\n"

    while True:
        nxt = _INNERMOST_LIST.sub(repl_list, s)
        if nxt == s:
            break
        s = nxt
    s = re.sub(r"(?is)<li\b[^>]*>([\s\S]*?)</li>", lambda m: "\n- " + _flat_text(m.group(1)), s)
    s = s.replace(_LIST_LINE, "")
    s = re.sub(r"(?is)<hr\b[^>]*/?>", "\n\n---\n\n", s)
    s = re.sub(r"(?is)<br\b[^>]*/?>", " ", s)
    s = re.sub(r"(?is)</?(p|div|ul|ol|section|article|span|thead|tbody)[^>]*>", "\n", s)
    s = re.sub(r"<[^<>]+>", "", s)  # a tag holds no "<": unclosed runs cost O(n) (#110)
    s = re.sub(r"<(?=[A-Za-z/!?])", "&lt;", _REF_AMP.sub("&amp;", html.unescape(s)))
    lines_clean = [l.rstrip() for l in s.splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines_clean)).strip() + "\n"


_MD_EXTS = (".md", ".markdown")
_CONFLUENCE_EXTS = (".html", ".htm", ".xml")


def cmd_confluence(args) -> int:
    """Markdown in: Confluence Storage Format out. Confluence HTML/XML in: Markdown out, never over an existing file."""
    t0 = time.perf_counter()
    raw_in = args.input or need_file("confluence", _MD_EXTS + _CONFLUENCE_EXTS, "guide.md")
    src = pathlib.Path(raw_in).resolve()
    if not src.is_file():
        sys.exit(f"dockit confluence: file not found: {src}")
    ext = src.suffix.lower()
    if ext in _MD_EXTS:
        out = _resolve_output_path(args.out, src.with_name(f"{src.stem}.confluence.xml"), f"{src.stem}.confluence.xml", "confluence")
        _guard_output_not_input(out, [src], "confluence")
        _refuse_markdown_output(out, "confluence")
        converted = markdown_to_confluence(src.read_text(encoding="utf-8"))
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(converted, encoding="utf-8")
        ms = (time.perf_counter() - t0) * 1000.0
        size = len(converted.encode("utf-8"))
        tell_written(f"wrote Confluence Storage Format {out} ({size / 1024:.1f} KB) in {ms:.2f}ms", out, size)
        return 0
    if ext in _CONFLUENCE_EXTS:
        stem = src.stem[: -len(".confluence")] if src.stem.lower().endswith(".confluence") else src.stem
        out = _resolve_output_path(args.out, src.with_name(f"{stem}.md"), f"{stem}.md", "confluence")
        _guard_output_not_input(out, [src], "confluence")
        out = free_path(out)
        md = confluence_to_markdown(src.read_text(encoding="utf-8"))
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(md, encoding="utf-8")
        ms = (time.perf_counter() - t0) * 1000.0
        size = len(md.encode("utf-8"))
        tell_written(f"wrote Markdown {out} ({size / 1024:.1f} KB) in {ms:.2f}ms", out, size)
        return 0
    print(
        f"dockit confluence: give a .md file (to Confluence) or a Confluence .html / .xml file (to Markdown): {src.name}", file=sys.stderr
    )
    return 2
