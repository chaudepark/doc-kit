"""dockit — turn Markdown into a self-contained, accessible HTML page, a PDF or a Confluence page.

Most people write in doc-kit Studio (the desktop app). In a terminal, plain `dockit` opens a menu.

Commands (the only flag is -o/--out):
  dockit -V | --version               print the version
  dockit <file.md>...                 same as `dockit html`: guide.md -> guide.html next to it
  dockit new [name.md]                start a document from a template (never overwrites: name-2.md)
  dockit html <file.md|folder|fragment.html>... [-o OUT]
                                      self-contained HTML page(s), checked as they are written
  dockit pdf <file.md|page.html> [-o OUT]
                                      PDF through a local Chrome / Edge / Chromium
  dockit confluence <file> [-o OUT]   .md -> Confluence Storage Format; Confluence .html/.xml -> .md
  dockit check <file>...              .md: readability score; .html: WCAG AA + self-contained page check
  dockit studio [file|folder]         the Studio editor in the browser, saving to disk
  dockit preview <file.md>            live-reload preview while you edit

Exit codes: 0 ok, 1 failed (a page check), 2 usage error, 130 interrupted.
Without a terminal (or with CI set) dockit never asks and never opens a browser.

Python 3.9+, standard library only.
"""

import argparse
import html
import pathlib
import re
import statistics
import sys
import time
from typing import Dict, List, Optional, Tuple

from . import paths
from .check import check_page_html
from .confluence import cmd_confluence
from .css import audit_wcag_css, load_kit_css, minify_css
from .dev import cmd_preview
from .doctor import report_markdown
from .files import _guard_output_not_input, _norm_filename_key, _refuse_markdown_output, _resolve_output_path, free_path
from .interactive import is_interactive, need_file, run_menu, tell_written, ui_lang
from .markdown import MarkdownCompiler
from .page import _out_name, assemble_document, build_markdown_file
from .pdf import cmd_pdf
from .studio import _is_repo_checkout, cmd_playground, cmd_studio
from .text import is_japanese, parse_frontmatter
from .version import _get_version

USER_COMMANDS = ("html", "pdf", "confluence", "check", "new", "studio", "preview")
MAINTAINER_COMMANDS = ("playground", "minify", "bench")

SHORT_USAGE = """\
usage: dockit <file.md>                     make guide.html next to guide.md
       dockit new [name.md]                 start a new document
       dockit html <file>  |  dockit pdf <file>  [-o OUT]
       dockit confluence <file> [-o OUT]    to Confluence, or back to Markdown
       dockit check <file>                  readability (.md) or page check (.html)
       dockit studio [folder]  |  dockit preview <file.md>
In a terminal, plain `dockit` opens a menu. More: dockit --help
"""

_MD_EXTS = (".md", ".markdown")
_HTML_EXTS = (".html", ".htm")


_TEMPLATE_JA = """---
badge: v1.0
lead: このドキュメントで伝えたい結論を 1〜2 文で書きます。
toc: auto
---

# ドキュメントのタイトル

:::tldr このページでわかること（3行まとめ）
- **結論 1** --- 最初に要点を示すと読む負荷が下がります。
- **結論 2** --- 専門用語は末尾の `:::glossary` に書くと `?` バルーンが自動で付きます。
- **結論 3** --- 細かい仕様は `:::deep` に入れると `かんたん / くわしく` で切り替えられます。
:::

## はじめに

:::analogy たとえるなら「地図つきのガイドブック」
全体像を先に見せてから細部に入ると、読み手は迷わずに進めます。
:::

:::steps
1. **手順 1** --- まず行う操作を短く書きます。
2. **手順 2** --- 次のステップを書きます（例：[[⌘]] [[S]] で保存）。
:::

:::deep くわしい仕様・技術詳細
ここは「かんたん」モードでは 1 行に折りたたまれます。
:::

## 用語集

:::glossary
- 用語例: 専門知識がない人にも伝わるやさしい説明を 1〜2 文で書きます。
:::
"""

_TEMPLATE_EN = """---
badge: v1.0
lead: State the main takeaway in one or two crisp sentences right under the title.
toc: auto
---

# Document Title

:::tldr Key takeaways
- **Lead with the answer** --- readers decide in seconds whether this page helps them.
- **Zero-memory jargon** --- define terms once in `:::glossary` to auto-attach `?` speech balloons.
- **Layered depth** --- wrap specs in `:::deep` to enable the `Simple | Full` toggle.
:::

## Getting Started

:::analogy Think of it like a map before a hike
Showing the route first makes every detail along the trail effortless to follow.
:::

:::steps
1. **Write clean Markdown** --- use plain headings, lists, tables, and `:::directives`.
2. **Preview live** --- run `dockit preview` and press [[⌘]] [[S]] to see instant updates.
:::

:::deep Technical details
In `Simple` mode this block folds into a clean one-line bar; readers can still peek anytime.
:::

## Glossary

:::glossary
- Progressive Disclosure: Revealing complex details only when the reader asks for them, keeping the main flow calm and scannable.
:::
"""


# ---------------------------------------------------------------------------
# User commands
# ---------------------------------------------------------------------------
def cmd_new(args) -> int:
    out = pathlib.Path(args.name or "doc.md")
    if out.suffix.lower() not in _MD_EXTS:
        out = out.with_name(out.name + ".md")
    template = _TEMPLATE_JA if ui_lang() == "ja" else _TEMPLATE_EN
    out.parent.mkdir(parents=True, exist_ok=True)
    while True:
        out = free_path(out)
        try:
            with open(out, "x", encoding="utf-8") as fh:  # "x": a file that appeared meanwhile is never overwritten
                fh.write(template)
            break
        except FileExistsError:
            continue
    tell_written(f"created {out} — preview it while you edit: dockit preview {out}", out, len(template.encode("utf-8")))
    return 0


def html_output_for(src: pathlib.Path) -> pathlib.Path:
    """Where `dockit html` puts the page for `src` without -o: next to it (an HTML fragment gets `.page.html`)."""
    if src.suffix.lower() in _HTML_EXTS:
        return src.with_name(f"{src.stem}.page.html")
    return src.with_name(_out_name(src))


def _expand_html_inputs(raw: List[str]) -> Tuple[List[pathlib.Path], bool]:
    """Files as given; a folder stands for its Markdown files (README / index first, then by name)."""
    files: List[pathlib.Path] = []
    had_dir = False
    for item in raw:
        p = pathlib.Path(item)
        if p.is_dir():
            had_dir = True
            mds = [c for c in p.iterdir() if c.is_file() and c.suffix.lower() in _MD_EXTS and not c.name.startswith(".")]
            if not mds:
                sys.exit(f"dockit html: no Markdown files in {p}")
            mds.sort(key=lambda c: (c.stem.lower() not in ("readme", "index"), c.name.lower()))
            files.extend(c.resolve() for c in mds)
        else:
            rp = p.resolve()
            if not rp.is_file():
                sys.exit(f"dockit html: file not found: {rp}")
            files.append(rp)
    return files, had_dir


def _wrap_fragment(src: pathlib.Path, kit_css: str) -> str:
    body = src.read_text(encoding="utf-8")
    if re.search(r"(?i)<!doctype\s+html|<html[\s>]", body):
        print(f"dockit html: {src.name} is already a whole page; check it with: dockit check {src.name}", file=sys.stderr)
        sys.exit(2)
    bare = re.sub(r"(?is)<!--.*?-->|<(style|script|svg)\b.*?</\1>", " ", body)
    h1 = re.search(r"(?is)<h1\b[^>]*>(.*?)</h1>", bare)
    title = re.sub(r"<[^>]+>", "", html.unescape(h1.group(1))).strip() if h1 else ""
    if not title:
        sys.exit(f"dockit html: {src.name} has no <h1> with text")
    lang = "ja" if is_japanese(body) else "en"
    return assemble_document(title=title, lang=lang, body_html=body.strip(), kit_css=kit_css, enable_toc=False)


def cmd_html(args) -> int:
    t0 = time.perf_counter()
    kit_css = load_kit_css()
    raw = args.inputs or [need_file("html", _MD_EXTS, "guide.md")]
    inputs, had_dir = _expand_html_inputs(raw)
    md_inputs = [p for p in inputs if p.suffix.lower() not in _HTML_EXTS]
    many = len(inputs) > 1 or had_dir

    out_dir: Optional[pathlib.Path] = None
    if many and args.out:
        out_dir = pathlib.Path(args.out)
        if out_dir.exists() and not out_dir.is_dir():
            sys.exit(f"dockit html: output directory path is an existing file: {out_dir}")
    elif many and len({p.parent for p in md_inputs}) > 1:
        sys.exit("dockit html: these files are in different folders; put their pages together with -o DIR")

    seen: Dict[str, pathlib.Path] = {}
    planned: List[Tuple[pathlib.Path, pathlib.Path]] = []
    for src in inputs:
        default = html_output_for(src)
        if out_dir is not None:
            out_path = out_dir / default.name
        elif many:
            out_path = default
        else:
            out_path = _resolve_output_path(args.out, default, default.name, "html")
        key = _norm_filename_key(str(out_path.parent.resolve() / out_path.name))
        if key in seen:
            sys.exit(f"dockit html: output filename collision: {out_path.name} (from {seen[key]} and {src})")
        seen[key] = src
        if out_path.exists() and out_path.is_dir():
            sys.exit(f"dockit html: output path is an existing directory: {out_path}")
        _guard_output_not_input(out_path, inputs, "html")
        _refuse_markdown_output(out_path, "html")
        planned.append((src, out_path))

    is_book = len(md_inputs) > 1
    titles: Dict[pathlib.Path, str] = {}
    if is_book:
        for p in md_inputs:
            meta, body = parse_frontmatter(p.read_text(encoding="utf-8"))
            h1 = re.search(r"^#\s+(.+)$", body, re.M)
            titles[p] = meta.get("title") or (h1.group(1).strip() if h1 else p.stem)

    outputs: List[Tuple[pathlib.Path, str]] = []
    for src, out_path in planned:
        if src.suffix.lower() in _HTML_EXTS:
            outputs.append((out_path, _wrap_fragment(src, kit_css)))
            continue
        book_nav = ""
        if is_book:
            idx = md_inputs.index(src)
            ja = is_japanese(src.read_text(encoding="utf-8"))
            prev_p = md_inputs[idx - 1] if idx > 0 else None
            next_p = md_inputs[idx + 1] if idx < len(md_inputs) - 1 else None
            prev_html = f'<a href="{_out_name(prev_p)}">← {html.escape(titles[prev_p])}</a>' if prev_p else "<span></span>"
            toc_html = f'<a href="{_out_name(md_inputs[0])}">{"目次" if ja else "Contents"}</a>' if idx > 0 else ""
            next_html = f'<a href="{_out_name(next_p)}">{html.escape(titles[next_p])} →</a>' if next_p else "<span></span>"
            book_nav = f'<nav class="dk-book" aria-label="{"章の移動" if ja else "Chapters"}">{prev_html}{toc_html}{next_html}</nav>'
            book_files = {p.name: _out_name(p) for p in md_inputs}
        elif out_path.parent.resolve() != src.parent:
            # Built away from its source (e.g. into a site directory), a link to a sibling .md cannot open it;
            # point it at that file's page, as a book does. Next to its source, the .md link still works: keep it.
            book_files = {p.name: _out_name(p) for p in src.parent.glob("*.md") if p.is_file()}
        else:
            book_files = {}
        page = build_markdown_file(src, kit_css=kit_css, book_files=book_files, book_nav=book_nav)
        outputs.append((out_path, page))

    for out_path, page in outputs:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(page, encoding="utf-8")

    rc = 0
    for out_path, page in outputs:
        probs = check_page_html(page, expected_kit=kit_css)
        if probs:
            rc = 1
            for pr in probs:
                print(f"{out_path}: {pr}", file=sys.stderr)

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    for out_path, page in outputs:
        size = len(page.encode("utf-8"))
        tell_written(f"built {out_path} ({size / 1024:.1f} KB) in {elapsed_ms:.2f}ms", out_path, size)
    return rc


def cmd_check(args) -> int:
    files = args.files or [need_file("check", _MD_EXTS + _HTML_EXTS, "guide.md")]
    kit_css = ""
    pages = bad = 0
    t0 = time.perf_counter()
    for f in files:
        path = pathlib.Path(f)
        if path.suffix.lower() not in _HTML_EXTS:
            report_markdown(f)
            continue
        kit_css = kit_css or load_kit_css()
        probs = check_page_html(path.read_text(encoding="utf-8"), expected_kit=kit_css)
        for pr in probs:
            print(f"{path}: {pr}", file=sys.stderr)
        pages += 1
        bad += bool(probs)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    if pages and not bad:
        print(f"ok ({pages} page(s), dark+light WCAG AA + self-contained verified in {elapsed_ms:.2f}ms)")
    return 1 if bad else 0


# ---------------------------------------------------------------------------
# Maintainer commands (hidden from --help; used by the Makefile and the desktop build)
# ---------------------------------------------------------------------------
def cmd_minify(args) -> int:
    t0 = time.perf_counter()
    if args.src:
        src = pathlib.Path(args.src)
    elif paths.SRC_CSS_PATH.is_file():
        src = paths.SRC_CSS_PATH
    else:
        sys.exit("dockit minify: no input CSS specified (pass a CSS file, e.g. `dockit minify in.css -o out.css`)")
    if not src.is_file():
        sys.exit(f"dockit minify: source CSS not found: {src}")
    if args.out:
        out = _resolve_output_path(args.out, paths.KIT_CSS_PATH, src.name, "minify")
    elif _is_repo_checkout():
        out = paths.KIT_CSS_PATH
    else:
        sys.exit("dockit minify: -o <out.css> is required outside a doc-kit checkout")
    _guard_output_not_input(out, [src], "minify")
    raw = src.read_text(encoding="utf-8")
    errors = audit_wcag_css(raw)
    if errors:
        for e in errors:
            print(f"{src}: {e}", file=sys.stderr)
        return 1
    minified = minify_css(raw)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(minified + "\n", encoding="utf-8")
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    print(f"minified {src.name} -> {out} ({len(minified) / 1024:.1f} KB) in {elapsed_ms:.2f}ms")
    return 0


_BENCH_RUNS = 100
_BENCH_PROCESS_RUNS = 5


def cmd_bench(args) -> int:
    if args.input:
        src = pathlib.Path(args.input).resolve()
    else:
        default_src = paths.REPO_ROOT / "src" / "sample.md"
        if not default_src.is_file():
            sys.exit("dockit bench: no input file specified (pass a Markdown file, e.g. `dockit bench doc.md`)")
        src = default_src
    if not src.is_file():
        sys.exit(f"dockit bench: file not found: {src}")
    kit_css = load_kit_css()
    raw = src.read_text(encoding="utf-8")
    times: List[float] = []
    last_page = ""
    for _ in range(_BENCH_RUNS):
        t0 = time.perf_counter()
        comp = MarkdownCompiler(src.parent)
        meta, body = comp.compile(raw)
        title = meta.get("title") or comp.h1_text or src.stem
        lang = meta.get("lang") or ("ja" if comp.ja else "en")
        last_page = assemble_document(
            title=title,
            lang=lang,
            body_html=body,
            kit_css=kit_css,
            meta=meta,
            headings=comp.headings,
            views=comp.views,
            has_home=comp.has_home,
            has_deep=comp.has_deep,
            terms_payload=comp.terms_payload,
            glossary_entries=comp.glossary_entries,
            search_items=comp.search_items,
        )
        probs = check_page_html(last_page, expected_kit=kit_css)
        times.append((time.perf_counter() - t0) * 1000.0)
        if probs:
            sys.exit("dockit bench: check failed: " + "; ".join(probs))

    mean_ms = statistics.mean(times)
    med_ms = statistics.median(times)
    p95_ms = sorted(times)[int(len(times) * 0.95) - 1]
    # What one `dockit html` from the shell costs: Python start-up and imports come on top of the above
    import subprocess
    import tempfile

    runs: List[float] = []
    with tempfile.TemporaryDirectory() as td:
        cmd = [sys.executable, "-m", "doc_kit", "html", str(src), "-o", str(pathlib.Path(td) / "bench.html")]
        for _ in range(_BENCH_PROCESS_RUNS):
            t0 = time.perf_counter()
            r = subprocess.run(cmd, capture_output=True, text=True, cwd=str(paths.REPO_ROOT))
            runs.append((time.perf_counter() - t0) * 1000.0)
            if r.returncode != 0:
                sys.exit(f"dockit bench: dockit html failed: {r.stderr.strip()}")
    print(
        f"dockit {_get_version()} benchmark ({_BENCH_RUNS} runs on {src.name})\n"
        f"  in-process build + WCAG check : mean {mean_ms:.2f}ms | median {med_ms:.2f}ms | p95 {p95_ms:.2f}ms\n"
        f"  throughput (one process)      : {1000.0 / mean_ms:.0f} pages/sec\n"
        f"  one `dockit html` process     : median {statistics.median(runs):.0f}ms over {len(runs)} runs (Python start-up + imports + build)\n"
        f"  css payload                   : {len(kit_css.encode('utf-8')) / 1024:.2f} KB\n"
        f"  html output                   : {len(last_page.encode('utf-8')) / 1024:.2f} KB"
    )
    return 0


# ---------------------------------------------------------------------------
# Parser and entry point
# ---------------------------------------------------------------------------
_HELP_EPILOG = """\
dockit <file.md> is the same as dockit html <file.md>.
-o/--out is the only option: without it, output goes next to the input.
In a terminal, plain `dockit` opens a menu, and a command run without its
file asks for one. Without a terminal (or with CI set) dockit never asks and
never opens a browser. Exit codes: 0 ok, 1 failed check, 2 usage error,
130 interrupted. Most people write in doc-kit Studio, the desktop app.
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dockit",
        description="doc-kit — Markdown to a self-contained, accessible HTML page, a PDF or Confluence.",
        epilog=_HELP_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("-V", "--version", action="version", version=f"dockit {_get_version()}")
    sub = parser.add_subparsers(dest="cmd", metavar="<command>")

    def user(name: str, summary: str, run) -> argparse.ArgumentParser:
        sp = sub.add_parser(name, help=summary, description=summary)
        sp.set_defaults(run=run)
        return sp

    def out_option(sp: argparse.ArgumentParser, what: str) -> None:
        sp.add_argument("-o", "--out", default=None, metavar="OUT", help=what)

    n = user("new", "start a new document (never overwrites)", cmd_new)
    n.add_argument("name", nargs="?", default=None, metavar="name.md")

    h = user("html", "make a checked, self-contained HTML page", cmd_html)
    h.add_argument("inputs", nargs="*", metavar="file.md|folder|fragment.html")
    out_option(h, "output file, or a folder for several pages (default: next to the input)")

    pf = user("pdf", "make a PDF (uses a local Chrome or Edge)", cmd_pdf)
    pf.add_argument("input", nargs="?", default=None, metavar="file.md|page.html")
    out_option(pf, "output file (default: next to the input)")

    cf = user("confluence", ".md to Confluence, or Confluence back to .md", cmd_confluence)
    cf.add_argument("input", nargs="?", default=None, metavar="file")
    out_option(cf, "output file (default: next to the input; Markdown never overwrites: name-2.md)")

    ck = user("check", "readability (.md) or page check (.html)", cmd_check)
    ck.add_argument("files", nargs="*", metavar="file")

    st = user("studio", "write in the Studio editor (in the browser)", cmd_studio)
    st.add_argument("target", nargs="?", default=None, metavar="file|folder")

    pv = user("preview", "live preview while you edit a .md file", cmd_preview)
    pv.add_argument("input", nargs="?", default=None, metavar="file.md")

    # Maintainer commands: callable, but not listed (no help=) in --help or the usage.
    pg = sub.add_parser("playground")
    pg.add_argument("-o", "--out", default=None)
    pg.set_defaults(run=cmd_playground)

    m = sub.add_parser("minify")
    m.add_argument("src", nargs="?", default=None)
    m.add_argument("-o", "--out", default=None)
    m.set_defaults(run=cmd_minify)

    bn = sub.add_parser("bench")
    bn.add_argument("input", nargs="?", default=None)
    bn.set_defaults(run=cmd_bench)
    return parser


def _looks_like_a_path(arg: str) -> bool:
    return pathlib.Path(arg).exists() or "/" in arg or "\\" in arg or pathlib.Path(arg).suffix.lower() in _MD_EXTS + _HTML_EXTS


def _main(argv: List[str]) -> int:
    if not argv:
        if is_interactive():
            return run_menu(sys.stdin, sys.stdout, dispatch)
        sys.stderr.write(SHORT_USAGE)
        return 2
    first = argv[0]
    if not first.startswith("-") and first not in USER_COMMANDS + MAINTAINER_COMMANDS:
        if not _looks_like_a_path(first):
            print(f"dockit: unknown command: {first}", file=sys.stderr)
            sys.stderr.write(SHORT_USAGE)
            return 2
        argv = ["html", *argv]
    return dispatch(argv)


def dispatch(argv: List[str]) -> int:
    """Parse `argv` and run the command; errors end in one line on stderr, never a traceback."""
    args = build_parser().parse_args(argv)
    if args.cmd is None:
        sys.stderr.write(SHORT_USAGE)
        return 2
    try:
        return args.run(args)
    except UnicodeDecodeError as exc:
        sys.exit(f"dockit {args.cmd}: input is not UTF-8 text ({exc.reason} at byte {exc.start}); save it as UTF-8")
    except OSError as exc:
        sys.exit(f"dockit {args.cmd}: {exc.strerror or exc}: {exc.filename}" if exc.filename else f"dockit {args.cmd}: {exc}")


def main(argv: Optional[List[str]] = None) -> None:
    try:
        code = _main(list(sys.argv[1:] if argv is None else argv))
    except KeyboardInterrupt:
        print(file=sys.stderr)
        code = 130
    sys.exit(code)
