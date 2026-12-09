"""Confluence Storage Format export and import (dockit export / dockit import)."""

import html
import pathlib
import re
import sys
import time
from typing import List

from .files import _guard_markdown_overwrite, _guard_output_not_input, _resolve_output_path
from .markdown import (
    _DIRECTIVE_OPEN,
    _FENCE_RE,
    _HEADING_RE,
    _HR_RE,
    _OL_RE,
    _TABLE_SEP_RE,
    _UL_RE,
    MarkdownCompiler,
    _restore_placeholders,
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

    def inline_cf(text: str) -> str:
        # Strip doc-kit specific inline wrappers into strict Confluence XHTML
        text = text.replace("\x00", "")
        placeholders: List[str] = []

        def hold(s: str) -> str:
            placeholders.append(s)
            return f"\x00CF{len(placeholders) - 1}\x00"

        text = re.sub(r"`([^`\n]+)`", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
        text = re.sub(r"\{([^|{}\n]+)\|([^|{}\n]+)\}", r"\1(\2)", text)
        text = re.sub(
            r'\[([^\]]+)\]\{tip=(?:"([^"]+)"|\'([^\']+)\')\}',
            lambda m: hold(f"<strong>{html.escape(m.group(1))}</strong>（{html.escape(m.group(2) or m.group(3) or '')}）"),
            text,
        )
        text = re.sub(r"\[\[([^\]]+)\]\]", lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"), text)
        text = re.sub(
            r"\[([^\]]+)\]\{\.badge\}",
            lambda m: hold(
                f'<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">{html.escape(m.group(1))}</ac:parameter></ac:structured-macro>'
            ),
            text,
        )
        text = re.sub(
            r"\[([^\]]+)\]\(([^)]+)\)\{\.(?:btn-primary|btn)\}",
            lambda m: hold(f'<a href="{safe_cf_url(m.group(2))}"><strong>{html.escape(m.group(1))}</strong></a>'),
            text,
        )
        text = re.sub(
            r"\[([^\]]+)\]\(([^)]+)\)",
            lambda m: hold(f'<a href="{safe_cf_url(m.group(2))}">{html.escape(m.group(1))}</a>'),
            text,
        )
        text = html.escape(text, quote=False)
        text = re.sub(r"==(.+?)==", r"<strong>\1</strong>", text)
        text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
        text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)
        text = re.sub(r"(?:^|\s)---(?:\s|$)", " — ", text)
        text = re.sub(r"(?<=\d)--(?=\d)", "–", text)
        return _restore_placeholders(text, placeholders, "CF")

    def macro(name: str, body_html: str, title: str = "") -> str:
        t_param = f'<ac:parameter ac:name="title">{html.escape(title)}</ac:parameter>' if title else ""
        return f'<ac:structured-macro ac:name="{name}">{t_param}<ac:rich-text-body>{body_html}</ac:rich-text-body></ac:structured-macro>'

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
                depth, inner = 1, []
                i += 1
                while i < n and depth > 0:
                    s = blk_lines[i].strip()
                    if _DIRECTIVE_OPEN.match(s):
                        depth += 1
                        inner.append(blk_lines[i])
                    elif re.fullmatch(r":{3,}", s):
                        depth -= 1
                        if depth > 0:
                            inner.append(blk_lines[i])
                    else:
                        inner.append(blk_lines[i])
                    i += 1
                if kind in ("info", "note", "tip"):
                    out.append(macro("info", render_cf(inner), arg or ("補足" if ja else "Note")))
                elif kind in ("warn", "warning", "danger"):
                    out.append(macro("warning", render_cf(inner), arg or ("注意" if ja else "Warning")))
                elif kind == "ok":
                    out.append(macro("tip", render_cf(inner), arg or ("ポイント" if ja else "Tip")))
                elif kind in ("tldr", "summary", "analogy", "simple"):
                    out.append(macro("panel", render_cf(inner), arg or kind.upper()))
                elif kind in ("details", "deep"):
                    out.append(macro("expand", render_cf(inner), arg or ("詳細を見る" if ja else "Details")))
                elif kind == "glossary":
                    rows = []
                    for gl in inner:
                        e = re.sub(r"^\s*[-*+]\s+", "", gl.strip())
                        sep = ":" if ":" in e else ("：" if "：" in e else None)
                        if sep:
                            t, dsc = e.split(sep, 1)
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
                is_ol = bool(_OL_RE.match(blk_lines[i]))
                pat = _OL_RE if is_ol else _UL_RE
                lis = []
                while i < n and pat.match(blk_lines[i]):
                    txt = pat.match(blk_lines[i]).group(2).strip()
                    txt = re.sub(r"^\[([ xX])\]\s+", lambda m: "☑ " if m.group(1).lower() == "x" else "☐ ", txt)
                    lis.append(f"<li>{inline_cf(txt)}</li>")
                    i += 1
                tag = "ol" if is_ol else "ul"
                out.append(f"<{tag}>{''.join(lis)}</{tag}>")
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
                )
            ):
                pl.append(blk_lines[i].strip())
                i += 1
            out.append(f"<p>{inline_cf(' '.join(pl))}</p>")
        return "\n".join(out)

    head_parts = []
    if meta.get("lead"):
        head_parts.append(macro("info", f"<p>{html.escape(meta['lead'])}</p>", meta.get("badge", "")))
    return "\n".join(head_parts + [render_cf(lines)]) + "\n"


_REF_AMP = re.compile(r"&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)")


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

    # Extract <body> if full HTML export
    bm = re.search(r"(?is)<body\b[^>]*>([\s\S]*?)</body>", s)
    if bm:
        s = bm.group(1)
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

    # 2. Info / Warning / Tip / Note / Expand / Panel macros -> doc-kit :::directives
    macro_map = {"info": "info", "note": "info", "warning": "warn", "tip": "ok", "expand": "details", "panel": "info"}

    def repl_macro(m: re.Match) -> str:
        kind = macro_map.get(m.group(1).lower(), "info")
        inner = m.group(2)
        tm = re.search(r'ac:name="title"[^>]*>([^<]+)<', inner)
        title = f" {tm.group(1).strip()}" if tm else ""
        rm = re.search(r"(?is)<ac:rich-text-body>([\s\S]*?)</ac:rich-text-body>", inner)
        content = rm.group(1) if rm else inner
        return f"\n\n:::{kind}{title}\n{_cf_to_md(content, held).strip()}\n:::\n\n"

    s = re.sub(
        r'(?is)<ac:structured-macro[^>]*ac:name="(info|note|warning|tip|expand|panel)"[^>]*>([\s\S]*?)</ac:structured-macro>',
        repl_macro,
        s,
    )

    # 3. Exported Confluence HTML div callouts
    def repl_div_macro(m: re.Match) -> str:
        cls = m.group(1).lower()
        kind = "warn" if "warning" in cls else ("ok" if "tip" in cls else "info")
        return f"\n\n:::{kind}\n{_cf_to_md(m.group(2), held).strip()}\n:::\n\n"

    s = re.sub(r'(?is)<div[^>]*class="[^"]*confluence-information-macro([^"]*)"[^>]*>([\s\S]*?)</div>', repl_div_macro, s)

    # 4. Status macro -> [.badge]
    s = re.sub(
        r'(?is)<ac:structured-macro[^>]*ac:name="status"[^>]*>[\s\S]*?ac:name="title"[^>]*>([^<]+)<[\s\S]*?</ac:structured-macro>',
        lambda m: f"[{m.group(1).strip()}]{{.badge}}",
        s,
    )

    # 5. Tables -> Markdown tables
    def repl_table(m: re.Match) -> str:
        trs = re.findall(r"(?is)<tr\b[^>]*>([\s\S]*?)</tr>", m.group(1))
        md_rows = []
        for tr in trs:
            cells = re.findall(r"(?is)<t[hd]\b[^>]*>([\s\S]*?)</t[hd]>", tr)
            cleaned = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", c)).strip().replace("|", "\\|") for c in cells]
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

    # 6. Headings, lists, pre, blockquote, inline tags
    for lvl in range(1, 5):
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
        r"(?is)<a\b[^>]*href=[\"']([^\"']+)[\"'][^>]*>([\s\S]*?)</a>",
        lambda m: f"[{re.sub(r'<[^>]+>', '', m.group(2)).strip()}]({m.group(1)})",
        s,
    )
    s = re.sub(r"(?is)<(strong|b)\b[^>]*>([\s\S]*?)</\1>", r"**\2**", s)
    s = re.sub(r"(?is)<(em|i)\b[^>]*>([\s\S]*?)</\1>", r"*\2*", s)
    s = re.sub(r"(?is)<code\b[^>]*>([\s\S]*?)</code>", lambda m: hold(f"`{html.unescape(re.sub(r'<[^>]+>', '', m.group(1)))}`"), s)
    s = re.sub(r"(?is)<li\b[^>]*>([\s\S]*?)</li>", lambda m: "\n- " + " ".join(re.sub(r"<[^>]+>", "", m.group(1)).split()), s)
    s = re.sub(r"(?is)<hr\b[^>]*/?>", "\n\n---\n\n", s)
    s = re.sub(r"(?is)<br\b[^>]*/?>", " ", s)
    s = re.sub(r"(?is)</?(p|div|ul|ol|section|article|span|thead|tbody)[^>]*>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"<(?=[A-Za-z/!?])", "&lt;", _REF_AMP.sub("&amp;", html.unescape(s)))
    lines_clean = [l.rstrip() for l in s.splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines_clean)).strip() + "\n"


def cmd_export(args) -> int:
    t0 = time.perf_counter()
    src = pathlib.Path(args.input).resolve()
    if not src.is_file():
        sys.exit(f"dockit export: file not found: {src}")
    if args.to == "confluence":
        out = _resolve_output_path(args.out, src.with_suffix(".confluence.xml"), f"{src.stem}.confluence.xml", "export")
        _guard_output_not_input(out, [src], "export")
        _guard_markdown_overwrite(out, bool(getattr(args, "force", False)), "export")
        raw = src.read_text(encoding="utf-8")
        converted = markdown_to_confluence(raw)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(converted, encoding="utf-8")
        ms = (time.perf_counter() - t0) * 1000.0
        print(f"exported Confluence Storage Format -> {out} ({len(converted.encode('utf-8')) / 1024:.1f} KB) in {ms:.2f}ms")
        return 0
    sys.exit(f"dockit export: unsupported format: {args.to}")


def cmd_import(args) -> int:
    t0 = time.perf_counter()
    src = pathlib.Path(args.input).resolve()
    if not src.is_file():
        sys.exit(f"dockit import: file not found: {src}")
    out = _resolve_output_path(args.out, src.with_suffix(".md"), f"{src.stem}.md", "import")
    _guard_output_not_input(out, [src], "import")
    if out.exists() and not getattr(args, "force", False):
        sys.exit(f"dockit import: {out} already exists (use --force to overwrite)")
    raw = src.read_text(encoding="utf-8")
    md = confluence_to_markdown(raw)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(md, encoding="utf-8")
    ms = (time.perf_counter() - t0) * 1000.0
    print(f"imported {src.name} -> {out} ({len(md.encode('utf-8')) / 1024:.1f} KB) in {ms:.2f}ms")
    return 0
