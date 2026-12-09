#!/usr/bin/env python3
"""Fail when a page under a built site links to a relative path that is not there.

`make site` runs it on `_site/` before anything is deployed: a page built on its own
cannot know which other pages will sit next to it, so the site is checked as a whole.
Links with a scheme (https:, mailto:, data:, ...) and in-page `#fragments` are not
checked here; `dockit check` already holds each page's own anchors.
"""

from __future__ import annotations

import html.parser
import pathlib
import re
import sys
import urllib.parse

SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")


class _Links(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.urls: list[str] = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("href", "src") and value:
                self.urls.append(value)


def broken_links(root: pathlib.Path) -> list[str]:
    problems = []
    for page in sorted(root.rglob("*.html")):
        parser = _Links()
        parser.feed(page.read_text(encoding="utf-8"))
        for url in parser.urls:
            if url.startswith(("#", "//")) or SCHEME.match(url):
                continue
            path = urllib.parse.unquote(urllib.parse.urlsplit(url).path)
            if not path:
                continue
            if path.startswith("/"):
                problems.append(f"{page.relative_to(root)}: {url} -> root-relative; the Pages site lives under /doc-kit/")
            elif not (page.parent / path).exists():
                problems.append(f"{page.relative_to(root)}: {url} -> no such file")
    return problems


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: check-site-links.py <site-dir>", file=sys.stderr)
        return 2
    root = pathlib.Path(argv[0])
    problems = broken_links(root)
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    if problems:
        return 1
    print(f"ok (relative links under {root} all resolve)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
