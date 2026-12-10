import html.parser
import re
from typing import Dict, List, Optional, Tuple

from .css import audit_wcag_css, purple_colors

_URL_RE = re.compile(r"""(?is)url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)""")


_NETWORK_JS_RE = re.compile(
    r"\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b"
)

_SCRIPT_URL_SCHEME_RE = re.compile(r"(?i)(javascript|vbscript|livescript):")
_TAGS_THAT_FETCH_THEIR_HREF = ("link", "base", "image", "use", "feimage")
_SHOWN_LOCATIONS_PER_PROBLEM = 5


def _is_internal_uri(uri: str) -> bool:
    u = uri.strip().lower()
    return not u or u.startswith(("#", "data:"))


def _css_url_addresses(css: str) -> List[str]:
    return [m.group(1) or m.group(2) or m.group(3) or "" for m in _URL_RE.finditer(css)]


def _count_external_srcset_candidates(srcset: str) -> int:
    candidate_urls = [part.strip().split()[0] if part.strip() else "" for part in srcset.split(",")]
    return sum(1 for url in candidate_urls if url and not _is_internal_uri(url))


def _text_without_whitespace_runs(fragments: List[str], removed_mark: str) -> str:
    return " ".join("".join(fragments).replace(removed_mark, "").split())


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
        self._record_id(ad)
        self._enter_figure(tag, classes)
        self._record_inline_style(tag, ad)
        self._record_forbidden_tag(tag, ad)
        for name, value in ad.items():
            self._inspect_attribute(tag, name, value or "")
        self._record_internal_link(tag, ad, classes)
        self._start_card_title_capture(classes)
        self._enter_view_or_capture_its_heading(tag, ad, classes)
        self._enter_style_or_script(tag, ad)

    def _record_id(self, ad: Dict[str, Optional[str]]) -> None:
        element_id = ad.get("id")
        if not element_id:
            return
        if element_id in self.ids:
            self.duplicate_ids.append(self._loc(element_id))
        self.ids.add(element_id)

    def _enter_figure(self, tag: str, classes: set) -> None:
        if tag == "figure" and ("dk-fig" in classes or self.in_fig):
            self.in_fig += 1

    def _record_inline_style(self, tag: str, ad: Dict[str, Optional[str]]) -> None:
        if not self.in_fig and "style" in ad:
            self.inline_styles.append(self._loc(f"<{tag} style=>"))

    def _record_forbidden_tag(self, tag: str, ad: Dict[str, Optional[str]]) -> None:
        if tag in self.FORBIDDEN_TAGS:
            self.external_fetches.append(self._loc(f"<{tag}>"))
            return
        if tag == "meta" and (ad.get("http-equiv") or "").lower() == "refresh":
            self.external_fetches.append(self._loc("<meta http-equiv=refresh>"))

    def _inspect_attribute(self, tag: str, name: str, value: str) -> None:
        if name.startswith("on"):
            self.script_markup.append(self._loc(f"<{tag} {name}=>"))
        elif name in self.URL_ATTRS and self._record_script_url(tag, name, value):
            return
        self._record_external_fetch_attribute(tag, name, value)

    def _record_script_url(self, tag: str, name: str, value: str) -> bool:
        scheme = _SCRIPT_URL_SCHEME_RE.match(re.sub(r"[\x00-\x20]+", "", value))
        if not scheme:
            return False
        self.script_markup.append(self._loc(f"<{tag} {name}={scheme.group(1).lower()}:>"))
        return True

    def _record_external_fetch_attribute(self, tag: str, name: str, value: str) -> None:
        location = self._loc(f"<{tag} {name}>")
        points_outside = not _is_internal_uri(value)
        if name in self.FETCH_ATTRS and points_outside:
            self.external_fetches.append(location)
            return
        if name in ("href", "xlink:href") and tag in _TAGS_THAT_FETCH_THEIR_HREF and points_outside:
            self.external_fetches.append(location)
            return
        if name == "ping" or (name == "action" and tag == "form" and points_outside):
            self.external_fetches.append(location)
            return
        if name == "style" and any(not _is_internal_uri(address) for address in _css_url_addresses(value)):
            self.external_fetches.append(self._loc(f"<{tag} style=url()>"))
            return
        if name in ("srcset", "imagesrcset"):
            self.external_fetches.extend([location] * _count_external_srcset_candidates(value))

    def _record_internal_link(self, tag: str, ad: Dict[str, Optional[str]], classes: set) -> None:
        if tag != "a":
            return
        href = (ad.get("href") or "").strip()
        if not (href.startswith("#") and len(href) > 1):
            return
        self.internal_links.append((href[1:], self.getpos()[0]))
        if "dk-card" in classes:
            self._card_target = href[1:]

    def _start_card_title_capture(self, classes: set) -> None:
        if self._card_target and "dk-card-title" in classes:
            self._capture_card = True
            self._card_buf = []

    def _enter_view_or_capture_its_heading(self, tag: str, ad: Dict[str, Optional[str]], classes: set) -> None:
        if tag == "section" and "dk-view" in classes and ad.get("id"):
            self._view_id = ad["id"]
            return
        if self._view_id and tag == "h2" and self._view_id not in self.view_headings:
            self._capture_h2 = True
            self._h2_buf = []

    def _enter_style_or_script(self, tag: str, ad: Dict[str, Optional[str]]) -> None:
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
            return
        self._leave_figure_card_or_view(tag)

    def _leave_figure_card_or_view(self, tag: str) -> None:
        if tag == "figure" and self.in_fig:
            self.in_fig -= 1
            return
        if tag == "h3" and self._capture_card:
            self._finish_card_title()
            return
        if tag == "a" and self._card_target:
            self._card_target = None
            return
        if tag == "h2" and self._capture_h2:
            self._finish_view_heading()
            return
        if tag == "section" and self._view_id:
            self._view_id = None

    def _finish_card_title(self) -> None:
        self._capture_card = False
        title = _text_without_whitespace_runs(self._card_buf, "→")
        if self._card_target:
            self.card_links.append((self._card_target, title))

    def _finish_view_heading(self) -> None:
        self._capture_h2 = False
        if self._view_id:
            self.view_headings[self._view_id] = _text_without_whitespace_runs(self._h2_buf, "#")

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


def _kit_stylesheet_problems(insp: _PageInspector, expected_kit: Optional[str]) -> List[str]:
    kit_styles = [css for is_kit, css in insp.styles if is_kit]
    if not kit_styles:
        return ["missing <style data-doc-kit>: build with dockit html"]
    problems: List[str] = []
    if expected_kit is not None and kit_styles[0].strip() != expected_kit.strip():
        problems.append("kit.css is outdated: rebuild with dockit html")
    problems.extend(audit_wcag_css(kit_styles[0]))
    return problems


def _style_element_problems(css: str) -> List[str]:
    without_css_comments = re.sub(r"/\*[\s\S]*?\*/", "", css)
    problems: List[str] = []
    if re.search(r"(?i)@import\b", without_css_comments):
        problems.append("external @import in <style>")
    problems.extend(
        f"external url({address[:40]}) in <style>" for address in _css_url_addresses(without_css_comments) if not _is_internal_uri(address)
    )
    purple = purple_colors(css)
    if purple:
        problems.append("purple colour in <style> (keep to the neutral palette): " + ", ".join(purple[:_SHOWN_LOCATIONS_PER_PROBLEM]))
    return problems


def _script_problems(scripts: List[str]) -> List[str]:
    calls = [_NETWORK_JS_RE.search(js) for js in scripts]
    return [f"network call in <script> forbidden (page must be self-contained): {call.group(0)}" for call in calls if call]


def _forbidden_markup_problems(insp: _PageInspector) -> List[str]:
    reports = [
        ("inline style= forbidden (use kit tokens/classes): ", insp.inline_styles),
        ("script-capable markup forbidden (event handlers, script URLs): ", insp.script_markup),
        ("external fetch forbidden (page must be self-contained): ", insp.external_fetches),
    ]
    return [message + ", ".join(locations[:_SHOWN_LOCATIONS_PER_PROBLEM]) for message, locations in reports if locations]


def _anchor_problems(insp: _PageInspector) -> List[str]:
    problems = [f"duplicate id: {dup}" for dup in insp.duplicate_ids]
    problems.extend(f"broken internal link #{target} (line {line_no})" for target, line_no in insp.internal_links if target not in insp.ids)
    problems.extend(
        f"card heading '{card_title}' != view #{target} heading '{insp.view_headings[target]}'"
        for target, card_title in insp.card_links
        if target in insp.view_headings and card_title != insp.view_headings[target]
    )
    return problems


def check_page_html(page_html: str, expected_kit: Optional[str] = None) -> List[str]:
    insp = _PageInspector()
    insp.feed(page_html)
    insp.close()

    problems = _kit_stylesheet_problems(insp, expected_kit)
    for _, css in insp.styles:
        problems.extend(_style_element_problems(css))
    problems.extend(_script_problems(insp.scripts))
    problems.extend(_forbidden_markup_problems(insp))
    problems.extend(_anchor_problems(insp))
    return problems
