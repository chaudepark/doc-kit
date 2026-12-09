#!/usr/bin/env python3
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


def relative_link_problem(root: pathlib.Path, page: pathlib.Path, url: str) -> str | None:
    if url.startswith(("#", "//")) or SCHEME.match(url):
        return None
    path = urllib.parse.unquote(urllib.parse.urlsplit(url).path)
    if not path:
        return None
    if path.startswith("/"):
        return f"{page.relative_to(root)}: {url} -> root-relative; the Pages site lives under /doc-kit/"
    if not (page.parent / path).exists():
        return f"{page.relative_to(root)}: {url} -> no such file"
    return None


def broken_links(root: pathlib.Path) -> list[str]:
    problems = []
    for page in sorted(root.rglob("*.html")):
        parser = _Links()
        parser.feed(page.read_text(encoding="utf-8"))
        page_problems = (relative_link_problem(root, page, url) for url in parser.urls)
        problems.extend(problem for problem in page_problems if problem)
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
