import html
import json
import pathlib
import re
import sys
from typing import Dict, List, Optional, Tuple

from . import paths
from .markdown import MarkdownCompiler
from .text import estimate_reading_minutes

_ENHANCE_JS = (paths.PKG_DIR / "assets" / "enhance.js").read_text(encoding="utf-8").rstrip("\n")
_OFFLINE_PAGE_CSP = (
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"
    "; base-uri 'none'; form-action 'none'"
)
_PREVIEW_RELOAD_STREAM_CSP = "; connect-src 'self'"
_PREVIEW_RELOAD_SCRIPT = "\n<script>new EventSource('/__events').onmessage=()=>location.reload();</script>"
_DEEP_BLOCK_OPENER = '<div class="dk-deep" data-deep>'
_DIV_OPEN_OR_CLOSE = re.compile(r"<div\b|</div>", re.I)
_FIRST_H1_WITH_SURROUNDING_SPACE = re.compile(r"\s*(<h1\b[^>]*>[\s\S]*?</h1>)\s*")


def _page_csp(dev_reload: bool) -> str:
    return _OFFLINE_PAGE_CSP + (_PREVIEW_RELOAD_STREAM_CSP if dev_reload else "")


def _in_language(lang: str, japanese: str, english: str) -> str:
    return japanese if lang == "ja" else english


def _end_of_div_whose_content_starts_at(markup: str, content_start: int) -> int:
    depth = 1
    for tag in _DIV_OPEN_OR_CLOSE.finditer(markup, content_start):
        depth += 1 if tag.group(0).lower().startswith("<div") else -1
        if depth == 0:
            return tag.end()
    return len(markup)


def _strip_deep_blocks(markup: str) -> str:
    kept: List[str] = []
    position = 0
    while position < len(markup):
        opener_index = markup.find(_DEEP_BLOCK_OPENER, position)
        if opener_index < 0:
            kept.append(markup[position:])
            break
        kept.append(markup[position:opener_index])
        position = _end_of_div_whose_content_starts_at(markup, opener_index + len(_DEEP_BLOCK_OPENER))
    return "".join(kept)


def _eyebrow_html(meta: Dict[str, str], lang: str, mins_full: int, mins_simple: int, init_mins: int) -> str:
    read_label = _in_language(lang, f"約 {init_mins} 分で読めます", f"~{init_mins} min read")
    badge = f'<span class="dk-badge">{html.escape(meta["badge"])}</span>' if meta.get("badge") else ""
    read_time = f'<span class="dk-readtime" data-mins-full="{mins_full}" data-mins-simple="{mins_simple}">{read_label}</span>'
    return f'<div class="dk-eyebrow">{badge}{read_time}</div>'


def _depth_control_html(lang: str, default_simple: bool) -> str:
    depth_aria = _in_language(lang, "詳しさの切替", "Reading depth")
    lbl_simple = _in_language(lang, "かんたん", "Simple")
    lbl_full = _in_language(lang, "くわしく", "Full")
    return (
        f'<div class="dk-seg" role="group" aria-label="{depth_aria}">'
        f'<button type="button" data-set-depth="simple" aria-pressed="{"true" if default_simple else "false"}">{lbl_simple}</button>'
        f'<button type="button" data-set-depth="full" aria-pressed="{"false" if default_simple else "true"}">{lbl_full}</button>'
        f"</div>"
    )


def _glossary_control_html(lang: str, term_count: int) -> str:
    g_lbl = _in_language(lang, "用語", "Terms")
    g_aria = _in_language(lang, f"用語集を開く（{term_count}語・gキー）", f"Open glossary ({term_count} terms, key g)")
    return (
        f'<div class="dk-seg">'
        f'<button type="button" data-open-glossary aria-expanded="false" aria-controls="dk-drawer" aria-label="{g_aria}" title="g">'
        f'{g_lbl}<span class="dk-count">{term_count}</span></button></div>'
    )


def _controls_html(lang: str, depth_ctrl: str, gloss_ctrl: str) -> str:
    speak_lbl = _in_language(lang, "聴く", "Listen")
    speak_aria = _in_language(lang, "ページ全体を読み上げる", "Read page aloud")
    theme_lbl = _in_language(lang, "明", "Light")
    theme_aria = _in_language(lang, "明るいテーマに切替", "Toggle light theme")
    size_aria = _in_language(lang, "文字サイズ", "Text size")
    return (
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


def _move_first_h1_into_header(body_html: str, title: str) -> Tuple[str, str]:
    h1_match = _FIRST_H1_WITH_SURROUNDING_SPACE.search(body_html)
    if not h1_match:
        return (f"<h1>{html.escape(title)}</h1>" if title else ""), body_html
    line_break_where_h1_was = "\n" if h1_match.start() else ""
    body_without_h1 = body_html[: h1_match.start()] + line_break_where_h1_was + body_html[h1_match.end() :]
    return h1_match.group(1), body_without_h1


def _view_tabs_html(lang: str, views: List[Tuple[str, str]], has_home: bool) -> str:
    start_label = _in_language(lang, "一覧", "Overview")
    all_label = _in_language(lang, "すべて表示", "All on one page")
    home_tab = [f'<a class="dk-tab" href="#home">{start_label}</a>'] if has_home else []
    view_tabs = [f'<a class="dk-tab" href="#{html.escape(vid, quote=True)}">{html.escape(vtitle)}</a>' for vid, vtitle in views]
    all_tab = [f'<a class="dk-tab" href="#all">{all_label}</a>']
    nav_label = _in_language(lang, "目次", "Views")
    return f'<nav class="dk-tabs" aria-label="{nav_label}">{"".join(home_tab + view_tabs + all_tab)}</nav>'


def _search_html(lang: str) -> str:
    search_placeholder = _in_language(lang, "ページ内検索（/）", "Search page (/)")
    return (
        f'<div class="dk-search-wrap">'
        f'<svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">'
        f'<circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg>'
        f'<input id="dk-search" class="dk-search" type="search" placeholder="{search_placeholder}" autocomplete="off" aria-label="{search_placeholder}">'
        f'<div id="dk-search-res" class="dk-search-results" role="region" aria-label="{_in_language(lang, "検索結果", "Search results")}"></div>'
        f"</div>"
    )


def _shows_toc(meta: Dict[str, str], headings: List[Tuple[int, str, str]], has_views: bool, enable_toc: bool) -> bool:
    toc_setting = meta.get("toc", "auto").lower()
    h2_count = sum(1 for lvl, _, _ in headings if lvl == 2)
    toc_wanted = toc_setting == "true" or (toc_setting == "auto" and h2_count >= 2)
    return enable_toc and not has_views and toc_wanted and bool(headings)


def _toc_html(lang: str, headings: List[Tuple[int, str, str]], search_html: str, glossary_count: int) -> str:
    toc_title = _in_language(lang, "目次", "On this page")
    items = []
    for lvl, slug, text in headings:
        sub_cls = ' class="dk-toc-sub"' if lvl == 3 else ""
        items.append(f'<li><a{sub_cls} href="#{html.escape(slug, quote=True)}">{html.escape(text)}</a></li>')
    toc_gloss_btn = (
        f'<button type="button" class="dk-toc-gloss" data-open-glossary aria-expanded="false" aria-controls="dk-drawer">'
        f"<span>{_in_language(lang, '用語一覧（g）', 'Glossary (g)')}</span>"
        f'<span class="dk-count">{glossary_count}</span></button>'
        if glossary_count
        else ""
    )
    return f'<aside class="dk-toc" aria-label="{toc_title}">{search_html}<p class="dk-toc-title">{toc_title}</p><ol>{"".join(items)}</ol>{toc_gloss_btn}</aside>'


def _balloon_html(lang: str) -> str:
    more_lbl = _in_language(lang, "用語集で見る →", "See in glossary →")
    return (
        f'<div class="dk-balloon-pop" id="dk-balloon" role="tooltip">'
        f'<span class="dk-balloon-term" id="dk-balloon-t"></span>'
        f'<div id="dk-balloon-b"></div>'
        f'<a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>{more_lbl}</a>'
        f"</div>"
    )


def _glossary_drawer_html(lang: str, term_count: int) -> str:
    d_title = _in_language(lang, f"用語集（{term_count} 語）", f"Glossary ({term_count})")
    d_sub = _in_language(
        lang,
        "読む前の予習にも、途中の確認にも使えます（Esc で閉じる）",
        "Preview terms before reading or review anytime (Esc to close)",
    )
    d_ph = _in_language(lang, "用語を絞り込む…", "Filter terms…")
    d_close = _in_language(lang, "閉じる", "Close")
    return (
        f'<div class="dk-drawer-backdrop" id="dk-drawer-bg" aria-hidden="true"></div>\n'
        f'<aside class="dk-drawer" id="dk-drawer" role="dialog" aria-modal="true" aria-labelledby="dk-drawer-h">'
        f'<div class="dk-drawer-head"><div><h2 class="dk-drawer-title" id="dk-drawer-h">{d_title}</h2>'
        f'<p class="dk-drawer-sub">{d_sub}</p></div>'
        f'<button type="button" class="dk-btn dk-btn-xs" data-close-glossary aria-label="{d_close}">✕</button></div>'
        f'<div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="{d_ph}" autocomplete="off" aria-label="{d_ph}"></div>'
        f'<dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>'
    )


def _json_that_cannot_end_or_hide_its_script_island(payload: object) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def _data_island_html(
    terms_payload: Dict[str, Dict[str, str]],
    search_items: List[Dict[str, str]],
    glossary_entries: List[Dict[str, object]],
) -> str:
    if not (terms_payload or search_items or glossary_entries):
        return ""
    payload_json = _json_that_cannot_end_or_hide_its_script_island(
        {"terms": terms_payload, "search": search_items, "glossary": glossary_entries}
    )
    return f'<script id="dk-data" type="application/json">{payload_json}</script>\n'


def _book_nav_at(book_nav: str, placement_class: str) -> str:
    return book_nav.replace('class="dk-book"', f'class="dk-book {placement_class}"') if book_nav else ""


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

    mins_full = estimate_reading_minutes(body_html)
    mins_simple = estimate_reading_minutes(_strip_deep_blocks(body_html) if has_deep else body_html)
    default_simple = has_deep and meta.get("depth", "full").lower() == "simple"
    init_mins = mins_simple if default_simple else mins_full

    depth_ctrl = _depth_control_html(lang, default_simple) if has_deep else ""
    gloss_ctrl = _glossary_control_html(lang, len(glossary_entries)) if glossary_entries else ""
    eyebrow = _eyebrow_html(meta, lang, mins_full, mins_simple, init_mins)
    topbar = f'<div class="dk-topbar">{eyebrow}{_controls_html(lang, depth_ctrl, gloss_ctrl)}</div>'
    page_title_html, body_html = _move_first_h1_into_header(body_html, title)
    lead_html = f'<p class="dk-lead">{html.escape(meta["lead"])}</p>' if meta.get("lead") else ""
    tabs_html = _view_tabs_html(lang, views, has_home) if views else ""
    header_html = f'<header class="dk-header">{topbar}{page_title_html}{lead_html}{tabs_html}</header>'

    search_html = _search_html(lang) if search_items else ""
    show_toc = _shows_toc(meta, headings, bool(views), enable_toc)
    toc_html = _toc_html(lang, headings, search_html, len(glossary_entries)) if show_toc else ""
    shell_cls = "dk-shell dk-shell-toc" if toc_html else "dk-shell"
    balloon_html = _balloon_html(lang) if terms_payload else ""
    drawer_html = _glossary_drawer_html(lang, len(glossary_entries)) if glossary_entries else ""
    data_tag = _data_island_html(terms_payload, search_items, glossary_entries)
    dev_js = _PREVIEW_RELOAD_SCRIPT if dev_reload else ""

    book_top = _book_nav_at(book_nav, "dk-book-top")
    book_bottom = _book_nav_at(book_nav, "dk-book-bottom")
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
