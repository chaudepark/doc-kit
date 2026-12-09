"""dockit — Ultra-fast, zero-dependency universal document platform & WCAG checker.

Commands:
  dockit [-V|--version]
      Print the installed doc-kit version.
  dockit init [<doc.md>] [--ja] [-f|--force]
      Create a ready-to-edit Markdown starter template demonstrating doc-kit features.
  dockit build <src.md...> -o <out.html|dir> [-f|--force] [--no-check] [--no-toc] [-q|--quiet]
      Compile Markdown (+ :::directives, :::flow SVGs, :::glossary, checklists) into HTML in ms.
  dockit pdf <src.md|page.html> -o <out.pdf>
      Export an executive-ready, high-contrast PDF using local Chromium + @media print rules.
  dockit export <src.md> --to confluence -o <out.xml> [-f|--force]
      Export doc-kit Markdown into Atlassian Confluence Storage Format (native macros).
  dockit import <confluence.html|xml> [-o <out.md>] [-f|--force]
      Import Atlassian Confluence HTML / Storage Format XHTML into clean doc-kit Markdown.
  dockit doctor <src.md>
      Zero-LLM cognitive-load & readability coach (~1 ms of analysis): score + concrete improvements.
  dockit wrap <body.html> -o <page.html> [-f|--force] [--no-check]
      Wrap an HTML fragment with the doc-kit design system into a self-contained HTML page.
  dockit check <page.html...> [-q|--quiet]
      Deterministic gate (< 15ms): mathematical WCAG AA contrast (>= 4.5:1) on BOTH dark and
      light themes, self-contained assets, zero inline styles, valid anchors, current kit.css.
  dockit studio [<file_or_dir>] [--port 4174] [--no-open]
      Launch local doc-kit Studio Markdown editor with real disk save & live preview.
  dockit playground [-o <docs/playground.html>] [--template <name>]
      Build standalone zero-install browser Playground / Studio HTML.
  dockit dev <src.md> [--port 4173]
      Zero-dependency live-reload preview server (rebuilds in < 10ms on save).
  dockit minify [<src/kit.css>] [-o <doc_kit/assets/kit.css>]
      Minify source CSS into the bundled kit.css with zero external build tools.
  dockit bench [<src.md>] [-n 100]
      Benchmark end-to-end Markdown -> HTML + WCAG check latency.

Python 3.9+, standard library only.
"""

import argparse
import html
import pathlib
import re
import statistics
import sys
import time
from typing import Dict, List, Tuple

from . import paths
from .check import check_page_html
from .confluence import cmd_export, cmd_import
from .css import audit_wcag_css, load_kit_css, minify_css
from .dev import cmd_dev
from .doctor import cmd_doctor
from .files import _guard_markdown_overwrite, _guard_output_not_input, _norm_filename_key, _resolve_output_path
from .markdown import MarkdownCompiler
from .page import _out_name, assemble_document, build_markdown_file
from .pdf import cmd_pdf
from .studio import _is_repo_checkout, cmd_playground, cmd_studio
from .text import is_japanese, parse_frontmatter
from .version import _get_version


# ---------------------------------------------------------------------------
# CLI Subcommands
# ---------------------------------------------------------------------------
def cmd_init(args) -> int:
    out = pathlib.Path(args.output)
    if out.exists() and not args.force:
        sys.exit(f"dockit init: {out} already exists (pass --force to overwrite)")
    if args.ja:
        template = """---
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
    else:
        template = """---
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
2. **Preview live** --- run `dockit dev` and press [[⌘]] [[S]] to see instant updates.
:::

:::deep Technical details
In `Simple` mode this block folds into a clean one-line bar; readers can still peek anytime.
:::

## Glossary

:::glossary
- Progressive Disclosure: Revealing complex details only when the reader asks for them, keeping the main flow calm and scannable.
:::
"""
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(template, encoding="utf-8")
    print(f"created {out} — preview with: dockit dev {out}")
    return 0


def cmd_build(args) -> int:
    t0 = time.perf_counter()
    kit_css = load_kit_css()
    inputs = [pathlib.Path(p).resolve() for p in args.inputs]
    for p in inputs:
        if not p.is_file():
            sys.exit(f"dockit build: file not found: {p}")

    is_book = len(inputs) > 1
    force = bool(getattr(args, "force", False))

    if is_book:
        if args.out:
            out_dir = pathlib.Path(args.out)
            if out_dir.exists() and not out_dir.is_dir():
                sys.exit(f"dockit build: output directory path is an existing file: {out_dir}")
        else:
            parents = {p.parent for p in inputs}
            if len(parents) > 1:
                sys.exit("dockit build: -o <dir> is required when building files from multiple directories")
            out_dir = inputs[0].parent / "dist"

        seen_names: Dict[str, pathlib.Path] = {}
        planned: List[Tuple[pathlib.Path, pathlib.Path]] = []
        for src in inputs:
            out_name = _out_name(src)
            key = _norm_filename_key(out_name)
            if key in seen_names:
                sys.exit(f"dockit build: output filename collision: {out_name} (from {seen_names[key]} and {src})")
            seen_names[key] = src
            out_path = out_dir / out_name
            if out_path.exists() and out_path.is_dir():
                sys.exit(f"dockit build: output path is an existing directory: {out_path}")
            _guard_output_not_input(out_path, inputs, "build")
            _guard_markdown_overwrite(out_path, force, "build")
            planned.append((src, out_path))
    else:
        src = inputs[0]
        out_path = _resolve_output_path(args.out, src.parent / "dist" / _out_name(src), _out_name(src), "build")
        _guard_output_not_input(out_path, inputs, "build")
        _guard_markdown_overwrite(out_path, force, "build")
        planned = [(src, out_path)]

    if is_book:
        book_files = {p.name: _out_name(p) for p in inputs}
    elif out_path.parent.resolve() != src.parent:
        # Built away from its source (e.g. into a site directory), a link to a sibling .md cannot open it;
        # point it at that file's page, as a book does. Next to its source, the .md link still works: keep it.
        book_files = {p.name: _out_name(p) for p in src.parent.glob("*.md") if p.is_file()}
    else:
        book_files = {}

    titles: List[str] = []
    if is_book:
        for p in inputs:
            meta, body = parse_frontmatter(p.read_text(encoding="utf-8"))
            h1 = re.search(r"^#\s+(.+)$", body, re.M)
            titles.append(meta.get("title") or (h1.group(1).strip() if h1 else p.stem))

    outputs: List[Tuple[pathlib.Path, str]] = []
    for idx, (src, out_path) in enumerate(planned):
        book_nav = ""
        if is_book:
            ja = is_japanese(src.read_text(encoding="utf-8"))
            prev_html = f'<a href="{_out_name(inputs[idx - 1])}">← {html.escape(titles[idx - 1])}</a>' if idx > 0 else "<span></span>"
            toc_html = f'<a href="{_out_name(inputs[0])}">{"目次" if ja else "Contents"}</a>' if idx > 0 else ""
            next_html = (
                f'<a href="{_out_name(inputs[idx + 1])}">{html.escape(titles[idx + 1])} →</a>' if idx < len(inputs) - 1 else "<span></span>"
            )
            book_nav = f'<nav class="dk-book" aria-label="{"章の移動" if ja else "Chapters"}">{prev_html}{toc_html}{next_html}</nav>'

        page = build_markdown_file(
            src,
            kit_css=kit_css,
            book_files=book_files,
            book_nav=book_nav,
            enable_toc=not args.no_toc,
        )
        outputs.append((out_path, page))

    for out_path, page in outputs:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(page, encoding="utf-8")

    rc = 0
    if not args.no_check:
        for out_path, page in outputs:
            probs = check_page_html(page, expected_kit=kit_css)
            if probs:
                rc = 1
                for pr in probs:
                    print(f"{out_path}: {pr}", file=sys.stderr)

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    if not args.quiet:
        for out_path, page in outputs:
            print(f"built {out_path} ({len(page.encode('utf-8')) / 1024:.1f} KB) in {elapsed_ms:.2f}ms")
    return rc


def cmd_wrap(args) -> int:
    t0 = time.perf_counter()
    kit_css = load_kit_css()
    src = pathlib.Path(args.body).resolve()
    if not src.is_file():
        sys.exit(f"dockit wrap: file not found: {src}")
    out_path = _resolve_output_path(args.out, src.with_suffix(".html"), f"{src.stem}.html", "wrap")
    _guard_output_not_input(out_path, [src], "wrap")
    _guard_markdown_overwrite(out_path, bool(getattr(args, "force", False)), "wrap")
    body = src.read_text(encoding="utf-8")
    bare = re.sub(r"(?is)<!--.*?-->|<(style|script|svg)\b.*?</\1>", " ", body)
    h1 = re.search(r"(?is)<h1\b[^>]*>(.*?)</h1>", bare)
    title = re.sub(r"<[^>]+>", "", html.unescape(h1.group(1))).strip() if h1 else ""
    if not title:
        sys.exit(f"dockit wrap: {args.body} has no <h1> with text")
    lang = "ja" if is_japanese(body) else "en"
    page = assemble_document(
        title=title,
        lang=lang,
        body_html=body.strip(),
        kit_css=kit_css,
        enable_toc=False,
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(page, encoding="utf-8")

    rc = 0
    if not args.no_check:
        probs = check_page_html(page, expected_kit=kit_css)
        if probs:
            rc = 1
            for pr in probs:
                print(f"{out_path}: {pr}", file=sys.stderr)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    print(f"wrapped {out_path} ({len(page.encode('utf-8')) / 1024:.1f} KB) in {elapsed_ms:.2f}ms")
    return rc


def cmd_check(args) -> int:
    t0 = time.perf_counter()
    kit_css = load_kit_css()
    bad = 0
    for p in args.pages:
        path = pathlib.Path(p)
        probs = check_page_html(path.read_text(encoding="utf-8"), expected_kit=kit_css)
        for pr in probs:
            print(f"{path}: {pr}", file=sys.stderr)
        bad += bool(probs)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    if not bad and not args.quiet:
        print(f"ok ({len(args.pages)} page(s), dark+light WCAG AA + self-contained verified in {elapsed_ms:.2f}ms)")
    return 1 if bad else 0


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


_BENCH_PROCESS_RUNS = 5


def cmd_bench(args) -> int:
    if args.iterations < 1:
        sys.exit("dockit bench: -n/--iterations must be at least 1")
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
    for _ in range(args.iterations):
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
    # What one `dockit build` from the shell costs: Python start-up and imports come on top of the above
    import subprocess
    import tempfile

    runs: List[float] = []
    with tempfile.TemporaryDirectory() as td:
        cmd = [sys.executable, "-m", "doc_kit", "build", str(src), "-o", str(pathlib.Path(td) / "bench.html")]
        for _ in range(_BENCH_PROCESS_RUNS):
            t0 = time.perf_counter()
            r = subprocess.run(cmd, capture_output=True, text=True, cwd=str(paths.REPO_ROOT))
            runs.append((time.perf_counter() - t0) * 1000.0)
            if r.returncode != 0:
                sys.exit(f"dockit bench: dockit build failed: {r.stderr.strip()}")
    print(
        f"dockit {_get_version()} benchmark ({args.iterations} runs on {src.name})\n"
        f"  in-process build + WCAG check : mean {mean_ms:.2f}ms | median {med_ms:.2f}ms | p95 {p95_ms:.2f}ms\n"
        f"  throughput (one process)      : {1000.0 / mean_ms:.0f} pages/sec\n"
        f"  one `dockit build` process    : median {statistics.median(runs):.0f}ms over {len(runs)} runs (Python start-up + imports + build)\n"
        f"  css payload                   : {len(kit_css.encode('utf-8')) / 1024:.2f} KB\n"
        f"  html output                   : {len(last_page.encode('utf-8')) / 1024:.2f} KB"
    )
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(prog="dockit", description="doc-kit — fast, universal HTML/PDF/Confluence doc platform")
    parser.add_argument("-V", "--version", action="version", version=f"dockit {_get_version()}")
    sub = parser.add_subparsers(dest="cmd", required=True)

    i_cmd = sub.add_parser("init", help="Create a ready-to-edit Markdown starter file")
    i_cmd.add_argument("output", nargs="?", default="doc.md")
    i_cmd.add_argument("--ja", action="store_true", help="Generate a Japanese starter template")
    i_cmd.add_argument("-f", "--force", action="store_true", help="Overwrite existing file")
    i_cmd.set_defaults(run=cmd_init)

    b = sub.add_parser("build", help="Compile Markdown (+ :::directives) into self-contained HTML")
    b.add_argument("inputs", nargs="+")
    b.add_argument("-o", "--out", default=None)
    b.add_argument("-f", "--force", action="store_true", help="Allow overwriting an existing Markdown file")
    b.add_argument("--no-check", action="store_true")
    b.add_argument("--no-toc", action="store_true")
    b.add_argument("-q", "--quiet", action="store_true")
    b.set_defaults(run=cmd_build)

    w = sub.add_parser("wrap", help="Wrap an HTML fragment with kit.css")
    w.add_argument("body")
    w.add_argument("-o", "--out", required=True)
    w.add_argument("-f", "--force", action="store_true", help="Allow overwriting an existing Markdown file")
    w.add_argument("--no-check", action="store_true")
    w.set_defaults(run=cmd_wrap)

    c = sub.add_parser("check", help="Run dark+light WCAG AA contrast + self-contained + link checks")
    c.add_argument("pages", nargs="+")
    c.add_argument("-q", "--quiet", action="store_true")
    c.set_defaults(run=cmd_check)

    dr = sub.add_parser("doctor", help="Zero-LLM cognitive-load & readability diagnosis")
    dr.add_argument("input")
    dr.set_defaults(run=cmd_doctor)

    pf = sub.add_parser("pdf", help="Export Markdown or HTML to executive-ready PDF")
    pf.add_argument("input")
    pf.add_argument("-o", "--out", default=None)
    pf.set_defaults(run=cmd_pdf)

    ex = sub.add_parser("export", help="Export Markdown to Atlassian Confluence Storage Format")
    ex.add_argument("input")
    ex.add_argument("--to", choices=["confluence"], default="confluence")
    ex.add_argument("-o", "--out", default=None)
    ex.add_argument("-f", "--force", action="store_true", help="Allow overwriting an existing Markdown file")
    ex.set_defaults(run=cmd_export)

    im = sub.add_parser("import", help="Import Confluence HTML / Storage Format into clean doc-kit Markdown")
    im.add_argument("input")
    im.add_argument("-o", "--out", default=None)
    im.add_argument("-f", "--force", action="store_true", help="Overwrite existing output file")
    im.set_defaults(run=cmd_import)

    pg = sub.add_parser("playground", help="Build standalone zero-install browser Playground / Studio HTML")
    pg.add_argument("-o", "--out", default=None)
    pg.add_argument("--template", default=None)
    pg.set_defaults(run=cmd_playground)

    st = sub.add_parser("studio", help="Launch local doc-kit Studio Markdown editor for a file or folder")
    st.add_argument("target", nargs="?", default=None)
    st.add_argument("--port", type=int, default=4174)
    st.add_argument("--no-open", action="store_true")
    st.set_defaults(run=cmd_studio)

    m = sub.add_parser("minify", help="Minify src/kit.css -> doc_kit/assets/kit.css")
    m.add_argument("src", nargs="?", default=None)
    m.add_argument("-o", "--out", default=None)
    m.set_defaults(run=cmd_minify)

    d = sub.add_parser("dev", help="Live-reload preview server")
    d.add_argument("input")
    d.add_argument("--port", type=int, default=4173)
    d.set_defaults(run=cmd_dev)

    bn = sub.add_parser("bench", help="Benchmark build + check latency")
    bn.add_argument("input", nargs="?", default=None)
    bn.add_argument("-n", "--iterations", type=int, default=100)
    bn.set_defaults(run=cmd_bench)

    args = parser.parse_args()
    try:
        code = args.run(args)
    except UnicodeDecodeError as exc:
        sys.exit(f"dockit {args.cmd}: input is not UTF-8 text ({exc.reason} at byte {exc.start}); save it as UTF-8")
    except OSError as exc:
        sys.exit(f"dockit {args.cmd}: {exc.strerror or exc}: {exc.filename}" if exc.filename else f"dockit {args.cmd}: {exc}")
    sys.exit(code)
