"""Assemble a compiled body into one self-contained HTML page (kit.css + the enhancement script inlined)."""

import html
import json
import pathlib
import re
import sys
from typing import Dict, List, Optional, Tuple

from . import paths
from .markdown import MarkdownCompiler
from .text import estimate_reading_minutes

# ---------------------------------------------------------------------------
# Progressive Enhancement JS (assets/enhance.js, inlined into every page; 0 external deps, 100% graceful)
#   - Shared viewport-clamped floating speech balloon (hover, Tab, tap-pin, jump-to-glossary)
#   - Instant in-page search (/ shortcut, auto-expands :::deep, target .dk-flash)
#   - Interactive :::picker tabs & :::cards filter chips
#   - Progressive depth toggle (Simple / Full) + per-block peek + live reading time + toast
#   - Web Speech API read-aloud (full page or per-section) with .is-reading focus highlight
#   - Reader font-size scale (A / A+ / A++) & dark/light theme toggle + 2px progress bar
# ---------------------------------------------------------------------------
_ENHANCE_JS = (paths.PKG_DIR / "assets" / "enhance.js").read_text(encoding="utf-8").rstrip("\n")


def _page_csp(dev_reload: bool) -> str:
    """The browser keeps the page offline: only inline styles, the inline scripts and data: images and fonts load.

    A `dockit preview` page may also open its own reload event stream.
    """
    policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"
    policy += "; base-uri 'none'; form-action 'none'"
    return policy + ("; connect-src 'self'" if dev_reload else "")


def _strip_deep_blocks(markup: str) -> str:
    """Nesting-safe removal of <div class="dk-deep" data-deep>...</div> for simple-mode reading time."""
    out, pos, n = [], 0, len(markup)
    marker = '<div class="dk-deep" data-deep>'
    while pos < n:
        idx = markup.find(marker, pos)
        if idx < 0:
            out.append(markup[pos:])
            break
        out.append(markup[pos:idx])
        depth, i = 1, idx + len(marker)
        for m in re.finditer(r"<div\b|</div>", markup[i:], re.I):
            depth += 1 if m.group(0).lower().startswith("<div") else -1
            if depth == 0:
                pos = i + m.end()
                break
        else:
            pos = n
    return "".join(out)


def assemble_document(
    *,
    title: str,
    lang: str,
    body_html: str,
    kit_css: str,
    meta: Optional[Dict[str, str]] = None,
    headings: Optional[List[Tuple[int, str, str]]] = None,
    views: Optional[List[Tuple[str, str]]] = None,
    has_home: bool = False,
    has_deep: bool = False,
    terms_payload: Optional[Dict[str, Dict[str, str]]] = None,
    glossary_entries: Optional[List[Dict[str, object]]] = None,
    search_items: Optional[List[Dict[str, str]]] = None,
    book_nav: str = "",
    enable_toc: bool = True,
    dev_reload: bool = False,
) -> str:
    meta = meta or {}
    headings = headings or []
    views = views or []
    terms_payload = terms_payload or {}
    glossary_entries = glossary_entries or []
    search_items = search_items or []

    # Reading time (full vs simple without :::deep blocks)
    mins_full = estimate_reading_minutes(body_html)
    body_simple = _strip_deep_blocks(body_html) if has_deep else body_html
    mins_simple = estimate_reading_minutes(body_simple)
    default_simple = has_deep and meta.get("depth", "full").lower() == "simple"
    init_mins = mins_simple if default_simple else mins_full
    read_label = f"約 {init_mins} 分で読めます" if lang == "ja" else f"~{init_mins} min read"

    eyebrow_items = []
    if meta.get("badge"):
        eyebrow_items.append(f'<span class="dk-badge">{html.escape(meta["badge"])}</span>')
    eyebrow_items.append(f'<span class="dk-readtime" data-mins-full="{mins_full}" data-mins-simple="{mins_simple}">{read_label}</span>')

    depth_ctrl = ""
    if has_deep:
        depth_aria = "詳しさの切替" if lang == "ja" else "Reading depth"
        lbl_simple = "かんたん" if lang == "ja" else "Simple"
        lbl_full = "くわしく" if lang == "ja" else "Full"
        depth_ctrl = (
            f'<div class="dk-seg" role="group" aria-label="{depth_aria}">'
            f'<button type="button" data-set-depth="simple" aria-pressed="{"true" if default_simple else "false"}">{lbl_simple}</button>'
            f'<button type="button" data-set-depth="full" aria-pressed="{"false" if default_simple else "true"}">{lbl_full}</button>'
            f"</div>"
        )

    gloss_ctrl = ""
    if glossary_entries:
        g_lbl = "用語" if lang == "ja" else "Terms"
        g_aria = (
            f"用語集を開く（{len(glossary_entries)}語・gキー）" if lang == "ja" else f"Open glossary ({len(glossary_entries)} terms, key g)"
        )
        gloss_ctrl = (
            f'<div class="dk-seg">'
            f'<button type="button" data-open-glossary aria-expanded="false" aria-controls="dk-drawer" aria-label="{g_aria}" title="g">'
            f'{g_lbl}<span class="dk-count">{len(glossary_entries)}</span></button></div>'
        )

    speak_lbl = "聴く" if lang == "ja" else "Listen"
    speak_aria = "ページ全体を読み上げる" if lang == "ja" else "Read page aloud"
    theme_lbl = "明" if lang == "ja" else "Light"
    theme_aria = "明るいテーマに切替" if lang == "ja" else "Toggle light theme"
    size_aria = "文字サイズ" if lang == "ja" else "Text size"
    controls_html = (
        f'<div class="dk-controls">'
        f"{depth_ctrl}"
        f"{gloss_ctrl}"
        f'<div class="dk-seg" role="group" aria-label="{size_aria}">'
        f'<button type="button" data-set-scale="md" aria-pressed="true" title="100%">A</button>'
        f'<button type="button" data-set-scale="lg" aria-pressed="false" title="112.5%">A+</button>'
        f'<button type="button" data-set-scale="xl" aria-pressed="false" title="125%">A++</button>'
        f"</div>"
        f'<div class="dk-seg">'
        f'<button type="button" data-speak-page aria-pressed="false" aria-label="{speak_aria}">{speak_lbl}</button>'
        f"</div>"
        f'<div class="dk-seg">'
        f'<button type="button" data-toggle-theme aria-pressed="false" aria-label="{theme_aria}">{theme_lbl}</button>'
        f"</div>"
        f"</div>"
    )

    header_parts: List[str] = [f'<div class="dk-topbar"><div class="dk-eyebrow">{"".join(eyebrow_items)}</div>{controls_html}</div>']

    # The first H1 is the page title wherever it sits (after a :::tldr, say): one <h1>, in the header
    h1_match = re.search(r"\s*(<h1\b[^>]*>[\s\S]*?</h1>)\s*", body_html)
    if h1_match:
        header_parts.append(h1_match.group(1))
        body_html = body_html[: h1_match.start()] + ("\n" if h1_match.start() else "") + body_html[h1_match.end() :]
    elif title:
        header_parts.append(f"<h1>{html.escape(title)}</h1>")

    if meta.get("lead"):
        header_parts.append(f'<p class="dk-lead">{html.escape(meta["lead"])}</p>')

    if views:
        start_label = "一覧" if lang == "ja" else "Overview"
        all_label = "すべて表示" if lang == "ja" else "All on one page"
        tab_items = []
        if has_home:
            tab_items.append(f'<a class="dk-tab" href="#home">{start_label}</a>')
        for vid, vtitle in views:
            tab_items.append(f'<a class="dk-tab" href="#{html.escape(vid, quote=True)}">{html.escape(vtitle)}</a>')
        tab_items.append(f'<a class="dk-tab" href="#all">{all_label}</a>')
        nav_label = "目次" if lang == "ja" else "Views"
        header_parts.append(f'<nav class="dk-tabs" aria-label="{nav_label}">{"".join(tab_items)}</nav>')

    header_html = f'<header class="dk-header">{"".join(header_parts)}</header>'

    toc_setting = meta.get("toc", "auto").lower()
    h2_count = sum(1 for lvl, _, _ in headings if lvl == 2)
    show_toc = enable_toc and not views and (toc_setting == "true" or (toc_setting == "auto" and h2_count >= 2))
    search_placeholder = "ページ内検索（/）" if lang == "ja" else "Search page (/)"
    search_html = (
        f'<div class="dk-search-wrap">'
        f'<svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">'
        f'<circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg>'
        f'<input id="dk-search" class="dk-search" type="search" placeholder="{search_placeholder}" autocomplete="off" aria-label="{search_placeholder}">'
        f'<div id="dk-search-res" class="dk-search-results" role="region" aria-label="{"検索結果" if lang == "ja" else "Search results"}"></div>'
        f"</div>"
        if search_items
        else ""
    )
    toc_html = ""
    if show_toc and headings:
        toc_title = "目次" if lang == "ja" else "On this page"
        items = []
        for lvl, slug, text in headings:
            sub_cls = ' class="dk-toc-sub"' if lvl == 3 else ""
            items.append(f'<li><a{sub_cls} href="#{html.escape(slug, quote=True)}">{html.escape(text)}</a></li>')
        toc_gloss_btn = (
            f'<button type="button" class="dk-toc-gloss" data-open-glossary aria-expanded="false" aria-controls="dk-drawer">'
            f"<span>{'用語一覧（g）' if lang == 'ja' else 'Glossary (g)'}</span>"
            f'<span class="dk-count">{len(glossary_entries)}</span></button>'
            if glossary_entries
            else ""
        )
        toc_html = f'<aside class="dk-toc" aria-label="{toc_title}">{search_html}<p class="dk-toc-title">{toc_title}</p><ol>{"".join(items)}</ol>{toc_gloss_btn}</aside>'

    shell_cls = "dk-shell dk-shell-toc" if toc_html else "dk-shell"
    more_lbl = "用語集で見る →" if lang == "ja" else "See in glossary →"
    balloon_html = (
        f'<div class="dk-balloon-pop" id="dk-balloon" role="tooltip">'
        f'<span class="dk-balloon-term" id="dk-balloon-t"></span>'
        f'<div id="dk-balloon-b"></div>'
        f'<a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>{more_lbl}</a>'
        f"</div>"
        if terms_payload
        else ""
    )
    drawer_html = ""
    if glossary_entries:
        d_title = f"用語集（{len(glossary_entries)} 語）" if lang == "ja" else f"Glossary ({len(glossary_entries)})"
        d_sub = (
            "読む前の予習にも、途中の確認にも使えます（Esc で閉じる）"
            if lang == "ja"
            else "Preview terms before reading or review anytime (Esc to close)"
        )
        d_ph = "用語を絞り込む…" if lang == "ja" else "Filter terms…"
        d_close = "閉じる" if lang == "ja" else "Close"
        drawer_html = (
            f'<div class="dk-drawer-backdrop" id="dk-drawer-bg" aria-hidden="true"></div>\n'
            f'<aside class="dk-drawer" id="dk-drawer" role="dialog" aria-modal="true" aria-labelledby="dk-drawer-h">'
            f'<div class="dk-drawer-head"><div><h2 class="dk-drawer-title" id="dk-drawer-h">{d_title}</h2>'
            f'<p class="dk-drawer-sub">{d_sub}</p></div>'
            f'<button type="button" class="dk-btn dk-btn-xs" data-close-glossary aria-label="{d_close}">✕</button></div>'
            f'<div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="{d_ph}" autocomplete="off" aria-label="{d_ph}"></div>'
            f'<dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>'
        )
    payload_json = json.dumps(
        {"terms": terms_payload, "search": search_items, "glossary": glossary_entries},
        ensure_ascii=False,
        separators=(",", ":"),
    ).replace("<", "\\u003c")  # no '<' at all: neither </script> nor <!-- <script can end or hide the island
    data_tag = (
        f'<script id="dk-data" type="application/json">{payload_json}</script>\n'
        if (terms_payload or search_items or glossary_entries)
        else ""
    )
    dev_js = "\n<script>new EventSource('/__events').onmessage=()=>location.reload();</script>" if dev_reload else ""

    book_top = book_nav.replace('class="dk-book"', 'class="dk-book dk-book-top"') if book_nav else ""
    book_bottom = book_nav.replace('class="dk-book"', 'class="dk-book dk-book-bottom"') if book_nav else ""
    depth_attr = ' data-depth="simple"' if default_simple else ""
    return (
        f"<!doctype html>\n"
        f'<html lang="{html.escape(lang)}"{depth_attr}>\n'
        f"<head>\n"
        f'<meta charset="utf-8">\n'
        f'<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f'<meta http-equiv="Content-Security-Policy" content="{_page_csp(dev_reload)}">\n'
        f"<title>{html.escape(title)}</title>\n"
        f"<style data-doc-kit>{kit_css}</style>\n"
        f"</head>\n"
        f"<body>\n"
        f'<div class="dk-progress" aria-hidden="true"></div>\n'
        f'<div class="{shell_cls}">\n'
        f"{book_top}\n"
        f"{header_html}\n"
        f"{toc_html}\n"
        f'<main class="dk-main" id="all">\n'
        f"{body_html}\n"
        f"</main>\n"
        f"{book_bottom}\n"
        f"</div>\n"
        f"{balloon_html}\n"
        f"{drawer_html}\n"
        f"{data_tag}<script>{_ENHANCE_JS}</script>{dev_js}\n"
        f"</body>\n"
        f"</html>\n"
    )


# ---------------------------------------------------------------------------
# High-Level Build Pipeline
# ---------------------------------------------------------------------------
def build_markdown_file(
    src_path: pathlib.Path,
    *,
    kit_css: str,
    book_files: Optional[Dict[str, str]] = None,
    book_nav: str = "",
    enable_toc: bool = True,
    dev_reload: bool = False,
) -> str:
    raw = src_path.read_text(encoding="utf-8")
    compiler = MarkdownCompiler(src_path.parent, book_files=book_files)
    meta, body_html = compiler.compile(raw)
    for warning in compiler.warnings:
        print(f"dockit: warning: {src_path.name}: {warning}", file=sys.stderr)
    title = meta.get("title") or compiler.h1_text or src_path.stem
    lang = meta.get("lang") or ("ja" if compiler.ja else "en")
    return assemble_document(
        title=title,
        lang=lang,
        body_html=body_html,
        kit_css=kit_css,
        meta=meta,
        headings=compiler.headings,
        views=compiler.views,
        has_home=compiler.has_home,
        has_deep=compiler.has_deep,
        terms_payload=compiler.terms_payload,
        glossary_entries=compiler.glossary_entries,
        search_items=compiler.search_items,
        book_nav=book_nav,
        enable_toc=enable_toc,
        dev_reload=dev_reload,
    )


def _out_name(md_path: pathlib.Path) -> str:
    return "index.html" if md_path.name.lower() == "readme.md" else md_path.with_suffix(".html").name
