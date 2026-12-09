"""The deterministic page gate: WCAG contrast of the inlined kit.css, self-contained assets, anchors."""

import html.parser
import re
from typing import Dict, List, Optional, Tuple

from .css import audit_wcag_css

# ---------------------------------------------------------------------------
# Fast Deterministic Page Checker (< 15ms)
# ---------------------------------------------------------------------------
_URL_RE = re.compile(r"""(?is)url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)""")


_NETWORK_JS_RE = re.compile(
    r"\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b"
)


def _is_internal_uri(uri: str) -> bool:
    u = uri.strip().lower()
    return not u or u.startswith(("#", "data:"))


class _PageInspector(html.parser.HTMLParser):
    FETCH_ATTRS = {"src", "poster", "background"}
    FORBIDDEN_TAGS = {"iframe", "frame", "object", "embed"}
    URL_ATTRS = {"href", "src", "action", "formaction", "xlink:href", "data", "poster", "background"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.styles: List[Tuple[bool, str]] = []
        self.in_style = False
        self.in_script = False
        self.scripts: List[str] = []
        self.in_fig = 0
        self.ids: set = set()
        self.duplicate_ids: List[str] = []
        self.internal_links: List[Tuple[str, int]] = []
        self.inline_styles: List[str] = []
        self.external_fetches: List[str] = []
        self.script_markup: List[str] = []
        self.card_links: List[Tuple[str, str]] = []
        self.view_headings: Dict[str, str] = {}
        self._card_target: Optional[str] = None
        self._capture_card = False
        self._card_buf: List[str] = []
        self._view_id: Optional[str] = None
        self._capture_h2 = False
        self._h2_buf: List[str] = []

    def _loc(self, msg: str) -> str:
        return f"{msg} (line {self.getpos()[0]})"

    def handle_starttag(self, tag: str, attrs):
        ad = dict(reversed(attrs))
        classes = set((ad.get("class") or "").split())

        if "id" in ad and ad["id"]:
            if ad["id"] in self.ids:
                self.duplicate_ids.append(self._loc(ad["id"]))
            self.ids.add(ad["id"])

        if tag == "figure" and ("dk-fig" in classes or self.in_fig):
            self.in_fig += 1

        if not self.in_fig and "style" in ad:
            self.inline_styles.append(self._loc(f"<{tag} style=>"))

        if tag in self.FORBIDDEN_TAGS:
            self.external_fetches.append(self._loc(f"<{tag}>"))
        elif tag == "meta" and (ad.get("http-equiv") or "").lower() == "refresh":
            self.external_fetches.append(self._loc("<meta http-equiv=refresh>"))

        for k, v in ad.items():
            v = v or ""
            if k.startswith("on"):
                self.script_markup.append(self._loc(f"<{tag} {k}=>"))
            elif k in self.URL_ATTRS:
                scheme = re.match(r"(?i)(javascript|vbscript|livescript):", re.sub(r"[\x00-\x20]+", "", v))
                if scheme:
                    self.script_markup.append(self._loc(f"<{tag} {k}={scheme.group(1).lower()}:>"))
                    continue
            if k in self.FETCH_ATTRS and not _is_internal_uri(v):
                self.external_fetches.append(self._loc(f"<{tag} {k}>"))
            elif k in ("href", "xlink:href") and tag in ("link", "base", "image", "use", "feimage") and not _is_internal_uri(v):
                self.external_fetches.append(self._loc(f"<{tag} {k}>"))
            elif k == "ping" or (k == "action" and tag == "form" and not _is_internal_uri(v)):
                self.external_fetches.append(self._loc(f"<{tag} {k}>"))
            elif k == "style" and any(not _is_internal_uri(m.group(1) or m.group(2) or m.group(3) or "") for m in _URL_RE.finditer(v)):
                self.external_fetches.append(self._loc(f"<{tag} style=url()>"))
            elif k in ("srcset", "imagesrcset"):
                for part in v.split(","):
                    tok = part.strip().split()[0] if part.strip() else ""
                    if tok and not _is_internal_uri(tok):
                        self.external_fetches.append(self._loc(f"<{tag} {k}>"))

        if tag == "a":
            href = (ad.get("href") or "").strip()
            if href.startswith("#") and len(href) > 1:
                self.internal_links.append((href[1:], self.getpos()[0]))
                if "dk-card" in classes:
                    self._card_target = href[1:]

        if self._card_target and "dk-card-title" in classes:
            self._capture_card = True
            self._card_buf = []

        if tag == "section" and "dk-view" in classes and ad.get("id"):
            self._view_id = ad["id"]
        elif self._view_id and tag == "h2" and self._view_id not in self.view_headings:
            self._capture_h2 = True
            self._h2_buf = []

        if tag == "style":
            self.styles.append(("data-doc-kit" in ad, ""))
            self.in_style = True
        if tag == "script":
            self.in_script = True
            self.scripts.append("")

    def handle_endtag(self, tag: str):
        if tag == "script":
            self.in_script = False
        if tag == "style":
            self.in_style = False
        elif tag == "figure" and self.in_fig:
            self.in_fig -= 1
        elif tag == "h3" and self._capture_card:
            self._capture_card = False
            title = " ".join("".join(self._card_buf).replace("→", "").split())
            if self._card_target:
                self.card_links.append((self._card_target, title))
        elif tag == "a" and self._card_target:
            self._card_target = None
        elif tag == "h2" and self._capture_h2:
            self._capture_h2 = False
            if self._view_id:
                self.view_headings[self._view_id] = " ".join("".join(self._h2_buf).replace("#", "").split())
        elif tag == "section" and self._view_id:
            self._view_id = None

    def handle_data(self, data: str):
        if self.in_script and self.scripts:
            self.scripts[-1] += data
        if self.in_style and self.styles:
            is_kit, prev = self.styles[-1]
            self.styles[-1] = (is_kit, prev + data)
        if self._capture_card:
            self._card_buf.append(data)
        if self._capture_h2:
            self._h2_buf.append(data)


def check_page_html(page_html: str, expected_kit: Optional[str] = None) -> List[str]:
    insp = _PageInspector()
    insp.feed(page_html)
    insp.close()

    problems: List[str] = []
    kit_styles = [css for is_kit, css in insp.styles if is_kit]
    if not kit_styles:
        problems.append("missing <style data-doc-kit>: build with dockit build or dockit wrap")
    else:
        if expected_kit is not None and kit_styles[0].strip() != expected_kit.strip():
            problems.append("kit.css is outdated: rebuild with dockit build")
        problems.extend(audit_wcag_css(kit_styles[0]))

    for _, css in insp.styles:
        stripped = re.sub(r"/\*[\s\S]*?\*/", "", css)
        if re.search(r"(?i)@import\b", stripped):
            problems.append("external @import in <style>")
        for m in _URL_RE.finditer(stripped):
            addr = m.group(1) or m.group(2) or m.group(3) or ""
            if not _is_internal_uri(addr):
                problems.append(f"external url({addr[:40]}) in <style>")

    for js in insp.scripts:
        call = _NETWORK_JS_RE.search(js)
        if call:
            problems.append(f"network call in <script> forbidden (page must be self-contained): {call.group(0)}")

    if insp.inline_styles:
        problems.append("inline style= forbidden (use kit tokens/classes): " + ", ".join(insp.inline_styles[:5]))
    if insp.script_markup:
        problems.append("script-capable markup forbidden (event handlers, script URLs): " + ", ".join(insp.script_markup[:5]))
    if insp.external_fetches:
        problems.append("external fetch forbidden (page must be self-contained): " + ", ".join(insp.external_fetches[:5]))

    for dup in insp.duplicate_ids:
        problems.append(f"duplicate id: {dup}")

    for target, line_no in insp.internal_links:
        if target not in insp.ids:
            problems.append(f"broken internal link #{target} (line {line_no})")

    for target, card_title in insp.card_links:
        if target in insp.view_headings and card_title != insp.view_headings[target]:
            problems.append(f"card heading '{card_title}' != view #{target} heading '{insp.view_headings[target]}'")

    return problems
