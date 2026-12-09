"""The Markdown + readability-directive compiler (MarkdownCompiler) and its block-level helpers."""

import base64
import html
import pathlib
import re
from typing import Dict, List, Optional, Set, Tuple

from .text import PAGE_IDS, Slugger, is_japanese, parse_frontmatter

# ---------------------------------------------------------------------------
# Fast Markdown + Universal Readability Directives Compiler
# ---------------------------------------------------------------------------
_DIRECTIVE_OPEN = re.compile(r"^(:{3,})\s*([a-zA-Z][\w-]*)(?:\s+(.*))?$")
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$")
_FENCE_RE = re.compile(r"^(`{3,}|~{3,})([^\s`~]*)(.*)$")
_HR_RE = re.compile(r"^(?:[-*_]\s*){3,}$")
_UL_RE = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_OL_RE = re.compile(r"^(\s*)\d+[.)]\s+(.*)$")
_TABLE_SEP_RE = re.compile(r"^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$")
_RAW_HTML_OPEN = re.compile(r"^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b", re.I)


# '&' that does not start a character reference (&amp; &copy; &#169; &#x2014;): references pass through
_BARE_AMP = re.compile(r"&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)")


# A link or image destination: (url) or (url "title"); the url may hold one level of balanced parentheses (#59)
LINK_DEST = r"\(((?:[^()\n]|\([^()\n]*\))+?)(?:\s+\"([^\"\n]*)\")?\)"


def escape_text(text: str) -> str:
    """Escape document text for HTML once: '<' and '>' always, '&' unless it already starts a character reference."""
    return _BARE_AMP.sub("&amp;", text).replace("<", "&lt;").replace(">", "&gt;")


def _title_attr(title: Optional[str]) -> str:
    """A link title (already escaped document text, no double quote) as an attribute."""
    return f' title="{title}"' if title else ""


def plain_text(markup: str) -> str:
    """The text a reader sees in compiled inline markup: tags dropped, character references decoded."""
    return html.unescape(re.sub(r"<[^>]+>", "", markup))


_RAW_SCRIPT_TAG = re.compile(
    r"<\s*/?\s*(?:script|iframe|frame|frameset|object|embed|applet|base|meta|link|form|portal|noscript|template|math)\b", re.I
)


def raw_html_safe(markup: str) -> bool:
    """True when raw HTML from a document holds nothing that can run script (Studio's _rawHtmlSafe).

    Event-handler attributes, script-capable elements, script URLs (even entity-encoded or split by
    control characters), non-image data: URLs, srcdoc, formaction and @import all make it unsafe;
    unsafe raw HTML is shown as text instead of passed through.
    """
    flat = re.sub(r"[\x00-\x20\x7f-\x9f]+", "", html.unescape(markup))
    return not (
        re.search(r"[\s\"'/]on[a-z]+\s*=", markup, re.I)
        or _RAW_SCRIPT_TAG.search(markup)
        or re.search(r"(?:javascript|vbscript|livescript):", flat, re.I)
        or re.search(r"data:(?!image/(?:png|jpe?g|gif|webp|avif)[;,])", flat, re.I)
        or re.search(r"srcdoc|formaction|@import", flat, re.I)
    )


def safe_image_src(target: str) -> str:
    """An image source, or '#' when it could run script: javascript:, vbscript:, file: and non-image data: URLs."""
    if "\x00" in target or re.match(r"(?i)^(?:javascript|vbscript|file):|^data:(?!image/)", re.sub(r"[\x00-\x20\s]+", "", target)):
        return "#"
    return target


# Local images (#74): only image files inside the document's own folder tree are ever read
MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg")


def is_local_image_target(target: str) -> bool:
    """A path, not a URL: no scheme (a one-letter 'scheme' is a Windows drive, so it is a path)."""
    return not re.match(r"^[A-Za-z][A-Za-z0-9+.-]+:", target)


def local_image_refusal(target: str) -> Optional[str]:
    """Why a local image path is refused before any file is touched (the rule Studio shares), or None."""
    path = re.split(r"[?#]", target, maxsplit=1)[0]
    if re.match(r"^(?:[/\\~]|[A-Za-z]:)", path):
        return "absolute paths are not read"
    if ".." in re.split(r"[/\\]", path):
        return "'..' leaves the document's folder"
    if not path.lower().endswith(IMAGE_EXTENSIONS):
        return "only " + ", ".join(IMAGE_EXTENSIONS) + " files are embedded"
    return None


def sniff_image_mime(data: bytes) -> Optional[str]:
    """The image type the bytes themselves show, whatever the file is called; None when they are no image."""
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


def split_glossary_entry(line: str) -> Optional[Tuple[str, str]]:
    """`- Term | Alias: description` -> ('Term | Alias', 'description'), split at the first ':' or '：', whichever comes first."""
    entry = re.sub(r"^\s*[-*+]\s+", "", line.strip())
    m = re.search(r"[:：]", entry)
    return (entry[: m.start()], entry[m.end() :].strip()) if m else None


def _extract_glossary(lines: List[str]) -> Tuple[List[Dict[str, object]], Dict[str, Dict[str, object]]]:
    """Pre-scan :::glossary blocks (supports aliases: '- Term | Alias1 | Alias2: Desc')."""
    entries: List[Dict[str, object]] = []
    by_word: Dict[str, Dict[str, object]] = {}
    slugger = Slugger()
    i, n = 0, len(lines)
    while i < n:
        dm = _DIRECTIVE_OPEN.match(lines[i].strip())
        if dm and dm.group(2).lower() == "glossary":
            i += 1
            while i < n and not re.fullmatch(r":{3,}", lines[i].strip()):
                split = split_glossary_entry(lines[i])
                if split:
                    left, desc = split
                    names = [x.strip() for x in left.split("|") if x.strip()]
                    desc = desc.strip()
                    if names and desc:
                        gid = "glossary-" + slugger.slug(names[0])
                        item = {"id": gid, "term": names[0], "aliases": names[1:], "desc": desc}
                        entries.append(item)
                        for w in names:
                            by_word[w] = item
                i += 1
        i += 1
    return entries, by_word


KNOWN_DIRECTIVES = frozenset(
    "note info warn warning danger ok tip tldr summary analogy simple deep steps glossary picker flow details"
    " lead abstract how ba cards vals home view section".split()
)


def directive_body(lines: List[str], start: int) -> Tuple[List[str], int, bool]:
    """The lines of a directive whose opener is just before `start`, up to its matching `:::`.

    Returns (inner lines, index after the closer, closed?). A `:::` line inside a code fence is code, not a closer.
    """
    depth, inner, fence = 1, [], None
    i, n = start, len(lines)
    while i < n:
        s = lines[i].strip()
        if fence:
            if re.fullmatch(rf"{re.escape(fence[0])}{{{fence[1]},}}", s):
                fence = None
        elif _FENCE_RE.match(s):
            fm = _FENCE_RE.match(s)
            fence = (fm.group(1)[0], len(fm.group(1)))
        elif _DIRECTIVE_OPEN.match(s):
            depth += 1
        elif re.fullmatch(r":{3,}", s):
            depth -= 1
            if depth == 0:
                return inner, i + 1, True
        inner.append(lines[i])
        i += 1
    return inner, i, False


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

    def compile(self, src: str) -> Tuple[Dict[str, str], str]:
        meta, body = parse_frontmatter(src)
        for key, allowed in (("toc", ("auto", "true", "false")), ("depth", ("simple", "full"))):
            if key in meta and meta[key].lower() not in allowed:
                self.warnings.append(f"frontmatter {key}: {meta[key]!r} is not {', '.join(allowed[:-1])} or {allowed[-1]}")
        self.ja = is_japanese(body)
        lines = body.split("\n")
        self.glossary_entries, self.glossary_by_word = _extract_glossary(lines)
        for item in self.glossary_entries:
            gid = str(item["id"])
            term = str(item["term"])
            aliases = list(item["aliases"])
            desc = str(item["desc"])
            self.terms_payload[gid] = {"title": term, "desc": desc, "href": f"#{gid}"}
            kw = " ".join([term, *aliases, desc]).lower()
            self.search_items.append({"title": term, "sub": desc[:100], "href": f"#{gid}", "q": kw})
        if self.glossary_by_word:
            ordered = sorted(self.glossary_by_word.keys(), key=len, reverse=True)
            alts = []
            for t in ordered:
                esc = re.escape(t)
                if re.fullmatch(r"[A-Za-z0-9 _-]+", t):
                    alts.append(rf"(?<![A-Za-z0-9_&#]){esc}(?![A-Za-z0-9_])")  # never inside &amp; or &#x3c;
                else:
                    alts.append(esc)
            self._glossary_re = re.compile("|".join(alts))
        rendered = self._render_blocks(lines, top_level=True)
        return meta, rendered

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

    # ---- Inline Markdown ----
    def _inline(self, text: str, allow_glossary: bool = True) -> str:
        text = text.replace("\x00", "")
        placeholders: List[str] = []

        def hold(snippet: str) -> str:
            idx = len(placeholders)
            placeholders.append(snippet)
            return f"\x00INL{idx}\x00"

        # 1. Inline code `...` (protected from dashes, ruby, glossary, markdown)
        text = re.sub(
            r"`([^`\n]+)`",
            lambda m: hold(f"<code>{html.escape(m.group(1))}</code>"),
            text,
        )

        # 2. Preserve explicit inline SVG / kbd / span / ruby / br, unless they could run script (then they stay text)
        text = re.sub(
            r"<(svg\b[\s\S]*?</svg>|kbd\b[^>]*>.*?</kbd>|span\b[^>]*>.*?</span>|ruby\b[^>]*>.*?</ruby>|br\s*/?>)",
            lambda m: hold(m.group(0)) if raw_html_safe(m.group(0)) else m.group(0),
            text,
        )

        # 3. Escape remaining raw HTML (character references the author wrote pass through: AT&amp;T, &copy;)
        text = escape_text(text)

        # 4. Japanese Ruby (ふりがな): {漢字|かんじ}
        text = re.sub(
            r"\{([^|{}\n]+)\|([^|{}\n]+)\}",
            lambda m: hold(f"<ruby>{m.group(1)}<rp>(</rp><rt>{m.group(2)}</rt><rp>)</rp></ruby>"),
            text,
        )

        # 5. Keyboard shortcut [[Key]]
        text = re.sub(
            r"\[\[([^\[\]]+)\]\]",
            lambda m: hold(f'<kbd class="dk-kbd">{m.group(1)}</kbd>'),
            text,
        )

        # 6. Explicit Jargon Balloon [term]{tip="..."} or [term]{tip='...'}
        def repl_tip(m: re.Match) -> str:
            raw_label = m.group(1)
            raw_desc = m.group(2) or m.group(3)
            plain_label = _placeholder_plain_text(raw_label, placeholders, "INL")
            plain_desc = _placeholder_plain_text(raw_desc, placeholders, "INL")
            return hold(self._make_balloon(raw_label, plain_desc, plain_label=plain_label))

        text = re.sub(
            r'\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|\'([^\']+)\')\}',
            repl_tip,
            text,
        )

        # 7. Inline images ![alt](path) (targets in 7, 8 and 10 come from escaped text: unescape before re-escaping)
        text = re.sub(
            r"!\[([^\[\]]*)\]" + LINK_DEST,
            lambda m: hold(
                self._embed_image(
                    _placeholder_plain_text(m.group(1), placeholders, "INL"),
                    html.unescape(m.group(2).strip()),
                    block=False,
                )
            ),
            text,
        )

        # 8. Action button [label](url){.btn} / {.btn-primary}
        def repl_btn(m: re.Match) -> str:
            label, url, cls = m.group(1), self._rewrite_link(html.unescape(m.group(2).strip())), m.group(4)
            btn_cls = "dk-btn dk-btn-primary" if cls == "btn-primary" else "dk-btn"
            return hold(f'<a class="{btn_cls}" href="{html.escape(url, quote=True)}"{_title_attr(m.group(3))}>{label}</a>')

        text = re.sub(r"\[([^\[\]]+)\]" + LINK_DEST + r"\{\.(btn-primary|btn)\}", repl_btn, text)

        # 9. Neutral static badge [text]{.badge}
        text = re.sub(
            r"\[([^\[\]]+)\]\{\.badge\}",
            lambda m: hold(f'<span class="dk-badge">{m.group(1)}</span>'),
            text,
        )

        # 10. Links [label](url)
        def repl_link(m: re.Match) -> str:
            label = m.group(1)
            url = self._rewrite_link(html.unescape(m.group(2).strip()))
            return hold(f'<a href="{html.escape(url, quote=True)}"{_title_attr(m.group(3))}>{label}</a>')

        text = re.sub(r"\[([^\[\]]+)\]" + LINK_DEST, repl_link, text)

        # 11. Auto-attach ? balloons for :::glossary terms (including aliases; once per section)
        if allow_glossary and self._glossary_re is not None:

            def repl_gloss(m: re.Match) -> str:
                word = m.group(0)
                item = self.glossary_by_word[word]
                gid = str(item["id"])
                if gid in self._seen_in_section:
                    return word
                self._seen_in_section.add(gid)
                return hold(self._make_balloon(word, str(item["desc"]), key=gid, href=f"#{gid}"))

            parts = re.split(r"(\x00INL\d+\x00)", text)
            text = "".join(seg if idx % 2 == 1 else self._glossary_re.sub(repl_gloss, seg) for idx, seg in enumerate(parts))

        # 12. Smart Typography: em-dash ( --- / — ) & en-dash ( -- )
        text = re.sub(r"(?:^|\s)(?:---|—)(?:\s|$)", lambda m: hold('<span class="dk-dash" aria-hidden="true">—</span>'), text)
        text = re.sub(r"(?<=\d)--(?=\d)", "–", text)
        text = re.sub(r"\s--\s", " – ", text)

        # 13. Highlight ==important==, Strong **bold**, Emphasis *italic*, Strikethrough ~~del~~
        text = re.sub(r"==(.+?)==", r'<mark class="dk-mark">\1</mark>', text)
        text = re.sub(r"\*\*\*(.+?)\*\*\*", r"<strong><em>\1</em></strong>", text)
        text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
        text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)
        text = re.sub(r"~~(.+?)~~", r"<del>\1</del>", text)

        # 14. Restore placeholders
        return _restore_placeholders(text, placeholders, "INL")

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

    def _embed_image(self, alt: str, target: str, block: bool) -> str:
        safe_alt = html.escape(alt, quote=True)

        def linked(src: str) -> str:
            img = f'<img src="{html.escape(src, quote=True)}" alt="{safe_alt}">'
            return f'<figure class="dk-fig">{img}<figcaption>{html.escape(alt, quote=False)}</figcaption></figure>' if block else img

        def refused(reason: str) -> str:
            self.warnings.append(f"image {target!r} not embedded: {reason}; its alt text is shown instead")
            text = html.escape(alt, quote=False)
            return (f"<p>{text}</p>" if text else "") if block else text

        if safe_image_src(target) == "#":
            return linked("#")
        if not is_local_image_target(target):
            return linked(target)
        reason = local_image_refusal(target)
        if reason:
            return refused(reason)
        base = self.base_dir.resolve()
        path = (base / target).resolve()
        if not path.exists():
            return linked(target)
        if base not in path.parents:
            return refused("it resolves outside the document's folder")
        if not path.is_file():
            return refused("it is not a file")
        if path.stat().st_size > MAX_IMAGE_BYTES:
            return refused(f"it is larger than {MAX_IMAGE_BYTES // (1024 * 1024)} MB")
        data = path.read_bytes()
        mime = sniff_image_mime(data)
        if mime is None:
            return refused("its content is not a PNG, JPEG, GIF, WebP, AVIF or SVG image")
        if mime == "image/svg+xml":
            text = data.decode("utf-8-sig")
            if raw_html_safe(text):
                svg = re.sub(r"<\?xml[^>]*\?>", "", text).replace("\x00", "").strip()
                if block:
                    cap = f"<figcaption>{html.escape(alt, quote=False)}</figcaption>" if alt else ""
                    return f'<figure class="dk-fig" role="img" aria-label="{safe_alt}">{svg}{cap}</figure>'
                return svg
        b64 = base64.b64encode(data).decode("ascii")
        img = f'<img src="data:{mime};base64,{b64}" alt="{safe_alt}">'
        if block:
            cap = f"<figcaption>{html.escape(alt, quote=False)}</figcaption>" if alt else ""
            return f'<figure class="dk-fig">{img}{cap}</figure>'
        return img

    # ---- Block Markdown ----
    def _render_blocks(self, lines: List[str], top_level: bool = False, allow_glossary: bool = True) -> str:
        out: List[str] = []
        i, n = 0, len(lines)
        while i < n:
            line = lines[i]
            stripped = line.strip()

            if not stripped:
                i += 1
                continue

            # 1. Semantic Directive :::name [args] ... :::
            dm = _DIRECTIVE_OPEN.match(stripped)
            if dm:
                kind, arg = dm.group(2).lower(), (dm.group(3) or "").strip()
                inner, i, closed = directive_body(lines, i + 1)
                if not closed:
                    self.warnings.append(f":::{kind} is never closed: it runs to the end of the document")
                if kind not in KNOWN_DIRECTIVES:
                    self.warnings.append(f"unknown directive :::{kind}: its title is dropped and its body is shown as plain blocks")
                out.append(self._render_directive(kind, arg, inner))
                continue

            # 2. Fenced Code Block
            fm = _FENCE_RE.match(stripped)
            if fm:
                fence_char = fm.group(1)[0]
                fence_len = len(fm.group(1))
                lang = fm.group(2).strip()
                code_lines: List[str] = []
                i += 1
                while i < n:
                    if re.match(rf"^\s*{re.escape(fence_char)}{{{fence_len},}}\s*$", lines[i]):
                        i += 1
                        break
                    code_lines.append(lines[i])
                    i += 1
                code_text = html.escape("\n".join(code_lines))
                copy_label = "コピー" if self.ja else "Copy"
                lang_html = f'<span class="dk-code-lang">{html.escape(lang)}</span>' if lang else '<span class="dk-code-lang">code</span>'
                out.append(
                    f'<div class="dk-code">'
                    f'<div class="dk-code-bar">{lang_html}'
                    f'<button type="button" class="dk-btn dk-btn-xs" data-copy>{copy_label}</button>'
                    f"</div><pre><code>{code_text}</code></pre></div>"
                )
                continue

            # 3. Raw HTML Block pass-through
            hm = _RAW_HTML_OPEN.match(stripped)
            if hm:
                tag = hm.group(1).lower()
                raw_lines = [line]
                i += 1
                if f"</{tag}>" not in stripped.lower():
                    while i < n:
                        raw_lines.append(lines[i])
                        if f"</{tag}>" in lines[i].lower():
                            i += 1
                            break
                        i += 1
                raw_html = "\n".join(raw_lines)
                out.append(raw_html if raw_html_safe(raw_html) else f"<p>{html.escape(raw_html, quote=False)}</p>")
                continue

            # 4. Standalone Image Block
            im = re.fullmatch(r"!\[([^\]]*)\]" + LINK_DEST, stripped)
            if im:
                out.append(self._embed_image(html.unescape(im.group(1)), html.unescape(im.group(2).strip()), block=True))
                i += 1
                continue

            # 5. Headings (reset section glossary tracker on h2 so jumped sections re-offer ? help!)
            hd = _HEADING_RE.match(stripped)
            if hd:
                level = len(hd.group(1))
                if level == 2:
                    self._seen_in_section.clear()
                raw_title = hd.group(2).strip()
                rendered_title = self._inline(raw_title, allow_glossary=False)
                plain_title = plain_text(rendered_title).strip()
                if level == 1 and self.h1_text is None:
                    self.h1_text = plain_title
                    out.append(f"<h1>{rendered_title}</h1>")
                else:
                    slug = self.slugger.slug(plain_title)
                    if top_level and level in (2, 3):
                        self.headings.append((level, slug, plain_title))
                        self.search_items.append(
                            {
                                "title": plain_title,
                                "sub": "",
                                "href": f"#{slug}",
                                "q": plain_title.lower(),
                            }
                        )
                        self._pending_search_idx = len(self.search_items) - 1
                    num_html = ""
                    if level == 2 and top_level and not re.match(r"^\d+[.)\s]", plain_title):
                        self._sec_num += 1
                        num_html = f'<span class="dk-sec-num" aria-hidden="true">{self._sec_num:02d}</span>'
                    aria_title = html.escape(plain_title, quote=True)
                    link_lbl = f"{aria_title}へのリンク" if self.ja else f"Link to {aria_title}"
                    anchor = f'<a class="dk-anchor" href="#{slug}" aria-label="{link_lbl}">#</a>' if level in (2, 3) else ""
                    speak_btn = ""
                    if level == 2 and top_level:
                        sp_lbl = "聴く" if self.ja else "Listen"
                        sp_aria = f"{aria_title}を読み上げる" if self.ja else f"Read {aria_title} aloud"
                        speak_btn = f'<button type="button" class="dk-speak-sec" data-speak-section aria-pressed="false" aria-label="{sp_aria}">{sp_lbl}</button>'
                    out.append(f'<h{level} id="{slug}">{num_html}{rendered_title}{anchor}{speak_btn}</h{level}>')
                i += 1
                continue

            # 6. Horizontal Rule
            if _HR_RE.match(stripped):
                out.append("<hr>")
                i += 1
                continue

            # 7. Blockquote
            if stripped.startswith(">"):
                q_lines: List[str] = []
                while i < n and lines[i].strip().startswith(">"):
                    q_lines.append(re.sub(r"^\s*>\s?", "", lines[i]))
                    i += 1
                out.append(f"<blockquote>{self._render_blocks(q_lines, allow_glossary=allow_glossary)}</blockquote>")
                continue

            # 8. GFM Table
            if "|" in stripped and i + 1 < n and _TABLE_SEP_RE.match(lines[i + 1].strip()):
                header_cells = self._split_table_row(stripped)
                i += 2
                rows: List[List[str]] = []
                while i < n and lines[i].strip() and "|" in lines[i]:
                    rows.append(self._split_table_row(lines[i].strip()))
                    i += 1
                table_cls, colgroup = self._table_layout(header_cells, rows)
                thead = "".join(f"<th>{self._inline(c, allow_glossary=False)}</th>" for c in header_cells)
                tbody_rows = []
                for row in rows:
                    cells = []
                    for ci, cell in enumerate(row):
                        tag = "th" if ci == 0 and len(row) > 1 else "td"
                        cells.append(f"<{tag}>{self._inline(cell, allow_glossary=False)}</{tag}>")
                    tbody_rows.append(f"<tr>{''.join(cells)}</tr>")
                cls_attr = f' class="{table_cls}"' if table_cls else ""
                out.append(
                    f'<div class="dk-table-wrap"><table{cls_attr}>{colgroup}<thead><tr>{thead}</tr></thead>'
                    f"<tbody>{''.join(tbody_rows)}</tbody></table></div>"
                )
                continue

            # 9. Lists
            if _UL_RE.match(line) or _OL_RE.match(line):
                list_html, i = self._parse_list(lines, i, allow_glossary=allow_glossary)
                out.append(list_html)
                continue

            # 10. Paragraph
            p_lines: List[str] = []
            while i < n:
                cur = lines[i]
                cs = cur.strip()
                if (
                    not cs
                    or _DIRECTIVE_OPEN.match(cs)
                    or _FENCE_RE.match(cs)
                    or _HEADING_RE.match(cs)
                    or _HR_RE.match(cs)
                    or _RAW_HTML_OPEN.match(cs)
                    or cs.startswith(">")
                    or _UL_RE.match(cur)
                    or _OL_RE.match(cur)
                    or re.fullmatch(r"!\[([^\]]*)\]" + LINK_DEST, cs)
                    or ("|" in cs and i + 1 < n and _TABLE_SEP_RE.match(lines[i + 1].strip()))
                ):
                    break
                if re.fullmatch(r":{3,}", cs):
                    self.warnings.append("a ':::' line closes no directive: it is shown as text")
                p_lines.append(cs)
                i += 1
            para_raw = " ".join(p_lines)
            if self._pending_search_idx is not None:
                snip = html.unescape(re.sub(r"[`*~\[\]{}|]+", "", para_raw)).strip()
                item = self.search_items[self._pending_search_idx]
                item["sub"] = snip[:96]
                item["q"] = f"{item['q']} {snip.lower()}"
                self._pending_search_idx = None
            out.append(f"<p>{self._inline(para_raw, allow_glossary=allow_glossary)}</p>")

        return "\n".join(out)

    @staticmethod
    def _split_table_row(line: str) -> List[str]:
        s = line.strip()
        if s.startswith("|"):
            s = s[1:]
        if s.endswith("|"):
            s = s[:-1]
        return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]

    @staticmethod
    def _visual_width(cell: str) -> int:
        plain = re.sub(r"<[^>]+>|[`*~\[\]]", "", cell)
        return sum(2 if ch > "\u2e7f" else 1 for ch in plain.strip())

    @classmethod
    def _table_layout(cls, header: List[str], rows: List[List[str]]) -> Tuple[str, str]:
        """Assign content-proportional colgroup classes when a table has a prose/description column."""
        ncols = len(header)
        if ncols < 2 or not rows:
            return "", ""
        scores: List[int] = []
        for ci in range(ncols):
            col_vals = sorted(cls._visual_width(r[ci]) for r in rows if ci < len(r))
            p75 = col_vals[int((len(col_vals) - 1) * 0.75)] if col_vals else 0
            hdr_w = min(cls._visual_width(header[ci]), 18)
            scores.append(max(p75, hdr_w))
        max_s = max(scores)
        if max_s < 44:
            return "", ""
        # Give the widest prose column dk-col-fill (auto -> takes all remaining width)
        fill_idx = scores.index(max_s)
        tiers = [("dk-col-xs", 11), ("dk-col-sm", 16), ("dk-col-md", 22), ("dk-col-lg", 34)]
        assigned: List[int] = []
        for ci, sc in enumerate(scores):
            if ci == fill_idx:
                assigned.append(-1)
            elif sc <= 12:
                assigned.append(0)
            elif sc <= 22:
                assigned.append(1)
            elif sc <= 38:
                assigned.append(2)
            else:
                assigned.append(3)
        # Ensure non-fill columns leave at least 38% width for the primary prose column
        while sum(tiers[t][1] for t in assigned if t >= 0) > 62:
            widest = max((ci for ci, t in enumerate(assigned) if t > 0), key=lambda ci: assigned[ci], default=None)
            if widest is None:
                break
            assigned[widest] -= 1
        cols_html = "".join(f'<col class="{"dk-col-fill" if t < 0 else tiers[t][0]}">' for t in assigned)
        return "dk-table-prose", f"<colgroup>{cols_html}</colgroup>"

    def _parse_list(self, lines: List[str], start: int, allow_glossary: bool = True) -> Tuple[str, int]:
        is_ol = bool(_OL_RE.match(lines[start]))
        tag = "ol" if is_ol else "ul"
        pat = _OL_RE if is_ol else _UL_RE
        base_indent = len(pat.match(lines[start]).group(1))
        start_num = int(re.match(r"\s*(\d+)", lines[start]).group(1)) if is_ol else 1
        entries: List[Tuple[Optional[bool], str, str]] = []
        i, n = start, len(lines)

        def indent(line: str) -> int:
            return len(line) - len(line.lstrip())

        def next_filled(j: int) -> int:
            while j < n and not lines[j].strip():
                j += 1
            return j

        while i < n:
            m = pat.match(lines[i])
            if not m or len(m.group(1)) != base_indent:
                break
            item_text = [m.group(2).strip()]
            i += 1
            sub_html = ""
            while i < n and lines[i].strip():
                next_ul = _UL_RE.match(lines[i])
                next_ol = _OL_RE.match(lines[i])
                if next_ul and len(next_ul.group(1)) > base_indent:
                    nested, i = self._parse_list(lines, i, allow_glossary=allow_glossary)
                    sub_html += nested
                    continue
                if next_ol and len(next_ol.group(1)) > base_indent:
                    nested, i = self._parse_list(lines, i, allow_glossary=allow_glossary)
                    sub_html += nested
                    continue
                if (next_ul and len(next_ul.group(1)) <= base_indent) or (next_ol and len(next_ol.group(1)) <= base_indent):
                    break
                if lines[i].startswith(" " * (base_indent + 2)) and not _FENCE_RE.match(lines[i].strip()):
                    item_text.append(lines[i].strip())
                    i += 1
                else:
                    break
            # Blocks indented under the item (after a blank line, or a fence) belong to it: paragraphs, code, lists
            j = next_filled(i)
            if j < n and indent(lines[j]) >= base_indent + 2:
                block: List[str] = []
                while i < n and (not lines[i].strip() or indent(lines[i]) >= base_indent + 2):
                    if not lines[i].strip() and (next_filled(i) >= n or indent(lines[next_filled(i)]) < base_indent + 2):
                        break
                    block.append(lines[i])
                    i += 1
                cut = min(indent(b) for b in block if b.strip())
                sub_html += self._render_blocks([b[cut:] for b in block], allow_glossary=allow_glossary)
            joined = " ".join(item_text)
            tm = re.match(r"^\[([ xX])\]\s+(.*)$", joined)
            if tm:
                entries.append((tm.group(1).lower() == "x", self._inline(tm.group(2), allow_glossary=allow_glossary), sub_html))
            else:
                entries.append((None, self._inline(joined, allow_glossary=allow_glossary), sub_html))
            # A blank line between two items of the same list does not end it
            j = next_filled(i)
            nm = pat.match(lines[j]) if j < n else None
            if j > i and nm and len(nm.group(1)) == base_indent:
                i = j

        has_tasks = any(done is not None for done, _, _ in entries)
        all_tasks = bool(entries) and all(done is not None for done, _, _ in entries)
        if not is_ol and base_indent == 0 and all_tasks:
            self._check_seq += 1
            cid = f"cl-{self._check_seq}"
            done_n = sum(1 for done, _, _ in entries if done)
            total_n = len(entries)
            done_lbl = f"{done_n} / {total_n} 完了" if self.ja else f"{done_n} / {total_n} done"
            li_html = []
            for idx, (done, content, sub_html) in enumerate(entries):
                chk = " checked" if done else ""
                li_html.append(
                    f'<li><label class="dk-check-item">'
                    f'<input type="checkbox" data-chk="{cid}-{idx}"{chk}>'
                    f"<span>{content}</span></label>{sub_html}</li>"
                )
            return (
                f'<div class="dk-check-wrap" data-checklist="{cid}">'
                f'<div class="dk-check-head"><span data-chk-count>{done_lbl}</span>'
                f'<span class="dk-check-bar" aria-hidden="true"><i></i></span></div>'
                f'<ul class="dk-checklist">{"".join(li_html)}</ul></div>'
            ), i

        persist_tasks = base_indent == 0 and has_tasks
        cid = ""
        if persist_tasks:
            self._check_seq += 1
            cid = f"cl-{self._check_seq}"
        li_html = []
        task_idx = 0
        for done, content, sub_html in entries:
            if done is not None:
                chk = " checked" if done else ""
                chk_attr = f' data-chk="{cid}-{task_idx}"' if persist_tasks else ""
                task_idx += 1
                li_html.append(
                    f'<li class="dk-task-li"><label class="dk-check-item">'
                    f'<input type="checkbox"{chk_attr}{chk}>'
                    f"<span>{content}</span></label>{sub_html}</li>"
                )
            else:
                li_html.append(f"<li>{content}{sub_html}</li>")
        wrap_attr = f' data-checklist="{cid}"' if persist_tasks else ""
        if start_num != 1:
            wrap_attr += f' start="{start_num}"'
        return f"<{tag}{wrap_attr}>{''.join(li_html)}</{tag}>", i

    # ---- Semantic Directives ----
    def _render_directive(self, kind: str, arg: str, inner: List[str]) -> str:
        # Callouts
        if kind in ("note", "info", "warn", "warning", "danger", "ok", "tip"):
            variant = {"note": "info", "tip": "info", "warning": "warn"}.get(kind, kind)
            default_titles = {
                "info": "補足" if self.ja else "Note",
                "warn": "注意" if self.ja else "Warning",
                "danger": "警告" if self.ja else "Danger",
                "ok": "ポイント" if self.ja else "Good to know",
            }
            title = arg or default_titles[variant]
            body = self._render_blocks(inner)
            return (
                f'<div class="dk-callout dk-callout-{variant}" role="note">'
                f'<p class="dk-callout-title">{self._inline(title, allow_glossary=False)}</p>{body}</div>'
            )

        # TL;DR (3-Point Summary Card)
        if kind in ("tldr", "summary"):
            title = arg or ("このページでわかること" if self.ja else "Key takeaways")
            body = self._render_blocks(inner)
            return f'<section class="dk-tldr" aria-label="{html.escape(title, quote=True)}"><p class="dk-tldr-title">{self._inline(title, allow_glossary=False)}</p>{body}</section>'

        # Everyday Analogy Block (:::analogy [title])
        if kind == "analogy":
            title = arg or ("たとえ話" if self.ja else "Everyday analogy")
            body = self._render_blocks(inner)
            return f'<aside class="dk-analogy" aria-label="{html.escape(title, quote=True)}"><p class="dk-analogy-title">{self._inline(title, allow_glossary=False)}</p>{body}</aside>'

        # Simple-mode plain explanation (:::simple [title])
        if kind == "simple":
            self.has_deep = True
            title = arg or ("かんたん説明" if self.ja else "In plain words")
            body = self._render_blocks(inner)
            return f'<div class="dk-simple"><p class="dk-simple-title">{self._inline(title, allow_glossary=False)}</p>{body}</div>'

        # Progressive Disclosure Technical Detail (:::deep [title])
        if kind == "deep":
            self.has_deep = True
            title = arg or ("くわしい技術解説" if self.ja else "Technical detail")
            peek_lbl = "開く" if self.ja else "Show"
            body = self._render_blocks(inner)
            return (
                f'<div class="dk-deep" data-deep>'
                f'<div class="dk-deep-bar"><span class="dk-deep-label">{self._inline(title, allow_glossary=False)}</span>'
                f'<button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">{peek_lbl}</button></div>'
                f'<div class="dk-deep-body">{body}</div></div>'
            )

        # Numbered Visual Steps (:::steps)
        if kind == "steps":
            # Each list is a full list (continuation lines, code, sub-points); text around it stays as blocks
            parts: List[str] = []
            pending: List[str] = []
            i = 0
            while i < len(inner):
                if _UL_RE.match(inner[i]) or _OL_RE.match(inner[i]):
                    parts.append(self._render_blocks(pending))
                    pending = []
                    list_html, i = self._parse_list(inner, i)
                    parts.append(re.sub(r"^<(?:ol|ul)\b([^>]*)>([\s\S]*)</(?:ol|ul)>$", r'<ol class="dk-steps"\1>\2</ol>', list_html))
                else:
                    pending.append(inner[i])
                    i += 1
            parts.append(self._render_blocks(pending))
            return "".join(parts)

        # Glossary Definition List (:::glossary — supports aliases: Term | Alias: Desc)
        if kind == "glossary":
            rows = []
            for l in inner:
                split = split_glossary_entry(l)
                if not split:
                    continue
                left, desc = split
                names = [x.strip() for x in left.split("|") if x.strip()]
                desc = desc.strip()
                if names and desc:
                    item = self.glossary_by_word.get(names[0])
                    gid = str(item["id"]) if item else ("glossary-" + self.slugger.slug(names[0]))
                    alias_html = ' <span class="dk-note">(' + html.escape(" / ".join(names[1:])) + ")</span>" if len(names) > 1 else ""
                    rows.append(
                        f'<div class="dk-glossary-item" id="{html.escape(gid, quote=True)}">'
                        f"<dt>{html.escape(names[0])}{alias_html}</dt>"
                        f"<dd>{self._inline(desc, allow_glossary=False)}</dd></div>"
                    )
            return f'<dl class="dk-glossary">{"".join(rows)}</dl>'

        # Interactive Decision Picker (:::picker [title] — each ### Heading is a selectable option)
        if kind == "picker":
            title = arg or ("やりたいことから選ぶ" if self.ja else "Quick picker")
            opts: List[Tuple[str, List[str]]] = []
            intro: List[str] = []
            cur_opt: Optional[str] = None
            cur_body: List[str] = []
            for l in inner:
                m = re.match(r"^###\s+(.+)$", l.strip())
                if m:
                    if cur_opt is not None:
                        opts.append((cur_opt, cur_body))
                    cur_opt = m.group(1).strip()
                    cur_body = []
                elif cur_opt is not None:
                    cur_body.append(l)
                else:
                    intro.append(l)
            if cur_opt is not None:
                opts.append((cur_opt, cur_body))
            btns, panels = [], []
            for idx, (label, body_lines) in enumerate(opts):
                sel = "true" if idx == 0 else "false"
                hid = "" if idx == 0 else " hidden"
                btns.append(
                    f'<button type="button" class="dk-picker-btn" role="tab" data-pick="{idx}" aria-selected="{sel}">'
                    f"{self._inline(label, allow_glossary=False)}</button>"
                )
                panels.append(
                    f'<div class="dk-picker-panel" role="tabpanel" data-panel="{idx}"{hid}>{self._render_blocks(body_lines)}</div>'
                )
            return (
                f'<section class="dk-picker" data-picker aria-label="{html.escape(title, quote=True)}">'
                f'<p class="dk-picker-title">{self._inline(title, allow_glossary=False)}</p>'
                f"{self._render_blocks(intro)}"
                f'<div class="dk-picker-tabs" role="tablist">{"".join(btns)}</div>'
                f"{''.join(panels)}</section>"
            )

        # Zero-Dependency Auto SVG Flow Diagram (:::flow [caption])
        if kind == "flow":
            return self._render_flow_svg(arg, inner)

        # Collapsible disclosure
        if kind == "details":
            summary = arg or ("詳細を見る" if self.ja else "Details")
            body = self._render_blocks(inner)
            return f'<details><summary>{self._inline(summary, allow_glossary=False)}</summary><div class="dk-details-body">{body}</div></details>'

        # Lead / Abstract
        if kind in ("lead", "abstract"):
            text = " ".join(l.strip() for l in inner if l.strip())
            return f'<p class="dk-lead">{self._inline(text)}</p>'

        # Action line (How)
        if kind == "how":
            text = " ".join(l.strip() for l in inner if l.strip())
            return f'<p class="dk-how">{self._inline(text)}</p>'

        # Before -> After comparison
        if kind == "ba":
            labels = [x.strip() for x in arg.split("|", 1)] if "|" in arg else (["いま", "こうなる"] if self.ja else ["Before", "After"])
            left_lines, right_lines, side = [], [], 0
            for l in inner:
                if _HR_RE.match(l.strip()) and side == 0:
                    side = 1
                    continue
                (left_lines if side == 0 else right_lines).append(l)
            l_html = self._render_blocks(left_lines)
            r_html = self._render_blocks(right_lines)
            return (
                f'<div class="dk-ba">'
                f'<div class="dk-ba-side"><span class="dk-ba-label">{html.escape(labels[0])}</span>{l_html}</div>'
                f'<span class="dk-ba-to" aria-hidden="true">→</span>'
                f'<div class="dk-ba-side"><span class="dk-ba-label">{html.escape(labels[1])}</span>{r_html}</div>'
                f"</div>"
            )

        # Card Grid (supports :::cards [2] [filter] and trailing [Tag] on ### headings)
        if kind == "cards":
            tokens = arg.lower().split()
            cls = "dk-cards dk-cards-2" if "2" in tokens else "dk-cards"
            want_filter = "filter" in tokens
            cards: List[Tuple[str, str, List[str]]] = []
            intro = []
            cur_head: Optional[str] = None
            cur_tag = ""
            cur_body: List[str] = []
            for l in inner:
                m = re.match(r"^###\s+(.+)$", l.strip())
                if m:
                    if cur_head is not None:
                        cards.append((cur_head, cur_tag, cur_body))
                    raw_h = m.group(1).strip()
                    tm = re.search(r"\s+\[([^\]]+)\]$", raw_h)
                    if tm and not raw_h.startswith("[") or (tm and "](" in raw_h and tm.start() > raw_h.find(")")):
                        cur_tag = tm.group(1).strip()
                        cur_head = raw_h[: tm.start()].strip()
                    else:
                        cur_tag = ""
                        cur_head = raw_h
                    cur_body = []
                elif cur_head is not None:
                    cur_body.append(l)
                else:
                    intro.append(l)
            if cur_head is not None:
                cards.append((cur_head, cur_tag, cur_body))
            groups = []
            for _, tag, _ in cards:
                if tag and tag not in groups:
                    groups.append(tag)
            card_html = []
            for head, tag, body_lines in cards:
                link_m = re.fullmatch(r"\[([^\]]+)\]" + LINK_DEST, head)
                body_rendered = self._render_blocks(body_lines)
                grp_attr = f' data-group="{html.escape(tag, quote=True)}"' if tag else ""
                tag_pill = f'<span class="dk-badge">{html.escape(tag)}</span>' if tag else ""
                if link_m:
                    title_str, href = link_m.group(1), self._rewrite_link(link_m.group(2).strip())
                    card_html.append(
                        f'<a class="dk-card"{grp_attr} href="{html.escape(href, quote=True)}">'
                        f'<h3 class="dk-card-title"><span>{self._inline(title_str, allow_glossary=False)}</span>'
                        f'<span class="dk-card-arrow" aria-hidden="true">→</span></h3>'
                        f"{tag_pill}{body_rendered}</a>"
                    )
                else:
                    step_m = re.match(r"^(\d+)\.\s+(.+)$", head)
                    if step_m:
                        head_inner = f'<span class="dk-badge dk-badge-step">{step_m.group(1)}</span><span>{self._inline(step_m.group(2), allow_glossary=False)}</span>'
                    else:
                        head_inner = self._inline(head, allow_glossary=False)
                    card_html.append(
                        f'<div class="dk-card"{grp_attr}><h3 class="dk-card-title">{head_inner}</h3>{tag_pill}{body_rendered}</div>'
                    )
            filter_html = ""
            if (want_filter or groups) and len(groups) >= 2:
                all_lbl = "すべて" if self.ja else "All"
                f_btns = [f'<button type="button" class="dk-filter-btn" data-filter="all" aria-pressed="true">{all_lbl}</button>']
                for g in groups:
                    f_btns.append(
                        f'<button type="button" class="dk-filter-btn" data-filter="{html.escape(g, quote=True)}" aria-pressed="false">{html.escape(g)}</button>'
                    )
                filter_html = (
                    f'<div class="dk-filters" role="group" aria-label="{"絞り込み" if self.ja else "Filter"}">{"".join(f_btns)}</div>'
                )
            intro_html = self._render_blocks(intro)
            if filter_html:
                return f'{intro_html}<div data-filter-scope>{filter_html}<div class="{cls}">{"".join(card_html)}</div></div>'
            return f'{intro_html}<div class="{cls}">{"".join(card_html)}</div>'

        # Value Gallery
        if kind == "vals":
            cls = "dk-vals dk-vals-few" if "few" in arg.lower() else "dk-vals"
            return f'<div class="{cls}">{self._render_blocks(inner)}</div>'

        # Home wrapper
        if kind == "home":
            self.has_home = True
            return f'<div class="dk-home" id="home">{self._render_blocks(inner)}</div>'

        # Single-screen view
        if kind == "view":
            vid = re.sub(r"[^\w-]+", "-", arg.strip().lower()).strip("-") or "view"
            back_label = "戻る" if self.ja else "Back"
            self._seen_in_section.clear()
            body = self._render_blocks(inner)
            h2_m = re.search(r"<h2\b[^>]*>(.*?)</h2>", body, re.S)
            v_title = plain_text(h2_m.group(1)).replace("#", "").strip() if h2_m else vid
            self.views.append((vid, v_title))
            return (
                f'<section class="dk-view" id="{html.escape(vid, quote=True)}">'
                f'<a class="dk-btn dk-btn-ghost" href="#home"><span class="dk-ico-back" aria-hidden="true">←</span><span>{back_label}</span></a>'
                f"{body}</section>"
            )

        if kind == "section":
            return f"<section>{self._render_blocks(inner)}</section>"

        return self._render_blocks(inner)

    def _render_flow_svg(self, caption: str, inner: List[str]) -> str:
        """Render clean theme-reactive SVG flow diagram from 'A -> *B* (sub) -[lbl]-> C' lines."""
        rows = []
        for raw_line in inner:
            line = raw_line.strip()
            if not line:
                continue
            # Split by -[label]-> or -> or →
            parts = re.split(r"\s*(?:-\[([^\]]+)\]->|->|→)\s*", line)
            nodes, edges = [], []
            for idx, p in enumerate(parts):
                if idx % 2 == 0:
                    tok = (p or "").strip()
                    hi = tok.startswith("*") and tok.endswith("*") and len(tok) > 2
                    if hi:
                        tok = tok[1:-1].strip()
                    sub = ""
                    sm = re.match(r"^(.+?)\s*[（(]([^）)]+)[）)]$", tok)
                    if sm:
                        tok, sub = sm.group(1).strip(), sm.group(2).strip()
                    nodes.append((tok, sub, hi))
                else:
                    edges.append((p or "").strip())
            if nodes:
                rows.append((nodes, edges))
        if not rows:
            return ""
        pad_x, pad_y, row_gap, edge_gap = 16, 16, 24, 48
        box_h = 54
        svg_els: List[str] = []
        max_w = 0
        y = pad_y
        for nodes, edges in rows:
            # Measure node widths proportionally
            widths = []
            for tok, sub, _ in nodes:
                w_main = self._visual_width(tok) * 8 + 32
                w_sub = self._visual_width(sub) * 6.5 + 28 if sub else 0
                widths.append(max(116, int(max(w_main, w_sub))))
            x = pad_x
            for ni, ((tok, sub, hi), bw) in enumerate(zip(nodes, widths)):
                bcls = "dk-flow-box-hi" if hi else "dk-flow-box"
                svg_els.append(f'<rect class="{bcls}" x="{x}" y="{y}" width="{bw}" height="{box_h}" rx="8"/>')
                cx = x + bw / 2
                if sub:
                    svg_els.append(f'<text class="dk-flow-label" x="{cx:.1f}" y="{y + 23}" text-anchor="middle">{html.escape(tok)}</text>')
                    svg_els.append(f'<text class="dk-flow-sub" x="{cx:.1f}" y="{y + 41}" text-anchor="middle">{html.escape(sub)}</text>')
                else:
                    svg_els.append(f'<text class="dk-flow-label" x="{cx:.1f}" y="{y + 32}" text-anchor="middle">{html.escape(tok)}</text>')
                if ni < len(nodes) - 1:
                    elbl = edges[ni] if ni < len(edges) else ""
                    eg = max(edge_gap, self._visual_width(elbl) * 7 + 26) if elbl else edge_gap
                    x1, x2 = x + bw, x + bw + eg
                    cy = y + box_h / 2
                    svg_els.append(f'<line class="dk-flow-edge" x1="{x1}" y1="{cy:.1f}" x2="{x2 - 8}" y2="{cy:.1f}"/>')
                    svg_els.append(
                        f'<polygon class="dk-flow-arrow" points="{x2 - 8},{cy - 4.5:.1f} {x2},{cy:.1f} {x2 - 8},{cy + 4.5:.1f}"/>'
                    )
                    if elbl:
                        svg_els.append(
                            f'<text class="dk-flow-edge-lbl" x="{(x1 + x2 - 4) / 2:.1f}" y="{cy - 8:.1f}" text-anchor="middle">{html.escape(elbl)}</text>'
                        )
                    x = x2
                else:
                    x += bw
            max_w = max(max_w, x + pad_x)
            y += box_h + row_gap
        total_h = y - row_gap + pad_y
        aria = html.escape(caption or ("フロー図" if self.ja else "Flow diagram"), quote=True)
        cap_html = f"<figcaption>{self._inline(caption, allow_glossary=False)}</figcaption>" if caption else ""
        return (
            f'<figure class="dk-flow" role="img" aria-label="{aria}">'
            f'<svg viewBox="0 0 {max_w} {total_h}" width="{max_w}" height="{total_h}">'
            f"{''.join(svg_els)}</svg>{cap_html}</figure>"
        )
