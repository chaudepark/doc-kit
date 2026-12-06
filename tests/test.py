#!/usr/bin/env python3
"""doc-kit v2 test suite — design-system contract, WCAG AA math, compiler, gates, performance."""
import importlib.machinery
import importlib.util
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import unittest

REPO = pathlib.Path(__file__).resolve().parent.parent
DOCKIT_BIN = REPO / "skills" / "doc-kit" / "scripts" / "dockit"
SRC_CSS = REPO / "src" / "kit.css"
BUILT_CSS = REPO / "skills" / "doc-kit" / "kit.css"
SRC_SAMPLE = REPO / "src" / "sample.md"
BUILT_SAMPLE = REPO / "skills" / "doc-kit" / "sample.html"


def _load_dockit():
    loader = importlib.machinery.SourceFileLoader("dockit_mod", str(DOCKIT_BIN))
    spec = importlib.util.spec_from_loader("dockit_mod", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


dockit = _load_dockit()


def run_cli(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(DOCKIT_BIN), *args],
        cwd=str(REPO),
        capture_output=True,
        text=True,
    )


class TestDesignSystem(unittest.TestCase):
    def test_built_css_matches_src(self):
        expected = dockit.minify_css(SRC_CSS.read_text(encoding="utf-8")) + "\n"
        actual = BUILT_CSS.read_text(encoding="utf-8")
        self.assertEqual(actual, expected, "skills/doc-kit/kit.css is behind src/kit.css — run dockit minify")

    def test_built_sample_matches_src(self):
        kit_css = BUILT_CSS.read_text(encoding="utf-8").strip()
        expected = dockit.build_markdown_file(SRC_SAMPLE, kit_css=kit_css)
        actual = BUILT_SAMPLE.read_text(encoding="utf-8")
        self.assertEqual(actual, expected, "skills/doc-kit/sample.html is behind src/sample.md — run dockit build")

    def test_zero_purple_and_zero_framework_bloat(self):
        css = BUILT_CSS.read_text(encoding="utf-8")
        self.assertNotIn("daisyui", css.lower())
        self.assertNotIn("tailwindcss", css.lower())
        self.assertNotIn("277.117", css)  # old daisyUI purple hue
        self.assertLess(len(css.encode("utf-8")), 45 * 1024, "kit.css should remain lightweight (< 45 KB)")

    def test_wcag_aa_contrast_all_pairs(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        errors = dockit.audit_wcag_css(css)
        self.assertEqual(errors, [], f"WCAG AA contrast errors: {errors}")

        # Verify low-contrast failure is caught on BOTH dark and light themes
        bad_dark = ":root{--bg-canvas:#111214;--ink-primary:#555555;}"
        bad_light = ':root[data-theme="light"]{--bg-canvas:#f7f8fa;--ink-muted:#aaaaaa;}'
        self.assertTrue(dockit.audit_wcag_css(bad_dark), "Low contrast in dark theme must fail WCAG AA audit")
        self.assertTrue(dockit.audit_wcag_css(bad_light), "Low contrast in light theme must fail WCAG AA audit")

    def test_spacing_tokens_are_multiples_of_4px_in_rem(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        tokens = re.findall(r"(--s-\d+)\s*:\s*([0-9.]+)rem", css)
        self.assertGreaterEqual(len(tokens), 8)
        for name, val in tokens:
            px = float(val) * 16.0
            self.assertAlmostEqual(px % 4.0, 0.0, msg=f"{name} ({val}rem = {px}px) is not a multiple of 4px")

    def test_typography_optical_and_motion_rules(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        self.assertIn("--t-fast: 150ms", css)
        self.assertIn("prefers-reduced-motion: reduce", css)
        self.assertIn("margin-inline-start: -0.045em", css)  # optical h1 alignment
        self.assertIn('font-feature-settings: "palt" 1', css)
        self.assertIn("[data-tip]", css)
        # Inline code must NOT use --accent
        code_block = re.search(r"\.dk-main code\s*\{([^}]+)\}", css)
        self.assertIsNotNone(code_block)
        self.assertNotIn("var(--accent)", code_block.group(1))

    def test_minifier_preserves_critical_selectors(self):
        css = BUILT_CSS.read_text(encoding="utf-8")
        self.assertIn(".dk-main :is(h2,h3):hover", css)
        self.assertIn(".dk-main a:not(.dk-btn,.dk-tab,.dk-card,.dk-anchor)", css)
        # Regression guards: card titles must not inherit h3 top margin; mobile TOC must follow header (never order:-1)
        self.assertIn(".dk-main h3:not(.dk-card-title)", css)
        self.assertNotIn("order:-1", css)
        self.assertIn('"header" "toc" "main"', css)


class TestCompilerAndGates(unittest.TestCase):
    def test_sample_passes_check_cli(self):
        r = run_cli("check", str(BUILT_SAMPLE))
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_language_detection_ignores_code(self):
        self.assertFalse(dockit.is_japanese("<p>English prose</p><pre><code>日本語コード</code></pre>"))
        self.assertTrue(dockit.is_japanese("<p>Settings を開いて Model を選びます。</p>"))

    def test_directives_and_views(self):
        md = """---
badge: manual
lead: Fast test manual.
---

# Tool Manual

:::home
:::cards 2
### [Adjust Speed](#speed)

Change timing quickly.
:::
:::

:::view speed
## Adjust Speed

:::how
[Settings]{.badge} Set `speed` to `fast`
:::

:::ba Slow | Fast
Old way

---

New way with [[⌘]] [[K]] and [tip]{tip="Helpful explanation"}
:::
:::
"""
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "manual.md"
            out = pathlib.Path(td) / "manual.html"
            src.write_text(md, encoding="utf-8")
            r = run_cli("build", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('<html lang="en">', built)
            self.assertIn('class="dk-tabs"', built)
            self.assertIn('href="#speed"', built)
            self.assertIn('class="dk-btn dk-btn-ghost"', built)
            self.assertIn('<kbd class="dk-kbd">⌘</kbd>', built)
            self.assertIn('class="dk-help"', built)
            self.assertIn("Helpful explanation", built)

    def test_universal_readability_glossary_ruby_mark_dash_tldr_steps(self):
        md = """# Universal Doc

:::tldr 3行まとめ
- ==結論==を先に示します。
:::

## Section 1

{錯視|さくし} と WCAG AA について --- 4--8px の範囲で説明します。2回目の WCAG AA はうるさくしない。

## Section 2

別セクションで WCAG AA が出たら再度 `?` バルーンが付きます。

:::steps
1. First step
2. Second step
:::

:::glossary
- WCAG AA: 4.5:1 以上のコントラスト基準。
:::
"""
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "u.md"
            out = pathlib.Path(td) / "u.html"
            src.write_text(md, encoding="utf-8")
            r = run_cli("build", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('<section class="dk-tldr"', built)
            self.assertIn('<mark class="dk-mark">結論</mark>', built)
            self.assertIn("<ruby>錯視<rp>(</rp><rt>さくし</rt><rp>)</rp></ruby>", built)
            self.assertIn('<span class="dk-dash" aria-hidden="true">—</span>', built)
            self.assertIn("4–8px", built)
            self.assertIn('<ol class="dk-steps">', built)
            self.assertIn('<dl class="dk-glossary">', built)
            self.assertIn('class="dk-progress"', built)
            self.assertIn('data-set-scale="xl"', built)
            self.assertIn('data-toggle-theme', built)
            self.assertIn('data-speak-page', built)
            self.assertIn('data-speak-section', built)
            # Without :::deep blocks, the depth toggle button stays cleanly absent
            self.assertNotIn('data-set-depth="simple"', built)
            # First occurrence in Section 1 + first occurrence in Section 2 = exactly 2 auto-balloons!
            self.assertEqual(built.count('class="dk-help"'), 2)

    def test_analogy_deep_toggle_and_depth_frontmatter(self):
        md = """---
depth: simple
---

# Layered Guide

## Overview

:::analogy Everyday example
Like organizing a desk.
:::

:::simple Plain summary
Short explanation for beginners.
:::

:::deep Under the hood
Complex binary format internals.
:::
"""
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "d.md"
            out = pathlib.Path(td) / "d.html"
            src.write_text(md, encoding="utf-8")
            r = run_cli("build", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('<html lang="en" data-depth="simple">', built)
            self.assertIn('class="dk-analogy"', built)
            self.assertIn('class="dk-simple"', built)
            self.assertIn('class="dk-deep"', built)
            self.assertIn('data-set-depth="simple"', built)
            self.assertIn('data-deep-peek', built)
            self.assertIn('data-mins-simple=', built)

    def test_prose_table_assigns_fill_column_and_allows_wrapping(self):
        md = """# Table Test

| 設定（画面の表示） | 使う Role | 中身 | 既定 |
| --- | --- | --- | --- |
| Input | input | 入力クリップの種類を判定し、コード・ベース・メロディを自動で切り替える非常に詳しい説明文が入ります。 | auto |
| Mode | input | 弾いた和音を積み直すかそのままの高さで使うかを選ぶ詳しい説明文が入ります。 | revoice |
| Cands の右の ms（Live のパラメータ名は Window） | input | 少しズレて弾いた音を同じ和音としてまとめる許容幅の詳しい説明文です。 | 40 |
"""
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "t.md"
            out = pathlib.Path(td) / "t.html"
            src.write_text(md, encoding="utf-8")
            r = run_cli("build", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('class="dk-table-prose"', built)
            self.assertIn('<col class="dk-col-fill">', built)
            # tbody th must NOT carry white-space:nowrap so outlier labels wrap instead of crushing prose cells
            css = BUILT_CSS.read_text(encoding="utf-8")
            self.assertNotIn("tbody th{font-weight:600;color:var(--ink-primary);white-space:nowrap", css)

    def test_init_command_en_and_ja_build_cleanly(self):
        with tempfile.TemporaryDirectory() as td:
            en_md = pathlib.Path(td) / "en.md"
            ja_md = pathlib.Path(td) / "ja.md"
            self.assertEqual(run_cli("init", str(en_md)).returncode, 0)
            self.assertEqual(run_cli("init", str(ja_md), "--ja").returncode, 0)
            self.assertEqual(run_cli("build", str(en_md), "-o", str(pathlib.Path(td) / "en.html")).returncode, 0)
            self.assertEqual(run_cli("build", str(ja_md), "-o", str(pathlib.Path(td) / "ja.html")).returncode, 0)
            self.assertIn('<html lang="en">', (pathlib.Path(td) / "en.html").read_text(encoding="utf-8"))
            self.assertIn('<html lang="ja">', (pathlib.Path(td) / "ja.html").read_text(encoding="utf-8"))

    def test_v23_search_aliases_picker_filters_and_shared_balloon(self):
        md = """# Interactive Manual

## First Section

Using 光学揃え and Optical Alignment here.

:::picker Choose Goal
### Beginner
Start with simple mode.

### Advanced
Open deep blocks.
:::

## Second Section

:::cards 2 filter
### Card A [Basic]
First card.

### Card B [Pro]
Second card.
:::

:::glossary
- Optical Alignment | 光学揃え: Balance for the human eye.
:::
"""
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "v23.md"
            out = pathlib.Path(td) / "v23.html"
            src.write_text(md, encoding="utf-8")
            r = run_cli("build", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('id="dk-search"', built)
            self.assertIn('id="dk-balloon"', built)
            self.assertIn('id="dk-drawer"', built)
            self.assertIn('data-open-glossary', built)
            self.assertIn('id="dk-data"', built)
            self.assertIn('id="glossary-optical-alignment"', built)
            self.assertIn('class="dk-sec-num"', built)
            self.assertIn('data-picker', built)
            self.assertIn('data-filter="Basic"', built)
            self.assertIn('data-filter="Pro"', built)
            # Both alias and canonical term map to the same glossary ID -> linked once in Section 1!
            self.assertEqual(built.count('data-term="glossary-optical-alignment"'), 1)

    def test_book_mode_rewrites_links_and_adds_nav(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "README.md").write_text("# Book\n\nSee [Chapter 1](01-start.md).\n", encoding="utf-8")
            (p / "01-start.md").write_text("# Chapter 1\n\nHello world.\n", encoding="utf-8")
            dist = p / "dist"
            r = run_cli("build", str(p / "README.md"), str(p / "01-start.md"), "-o", str(dist))
            self.assertEqual(r.returncode, 0, r.stderr)
            idx = (dist / "index.html").read_text(encoding="utf-8")
            ch1 = (dist / "01-start.html").read_text(encoding="utf-8")
            self.assertIn('href="01-start.html"', idx)
            self.assertIn('class="dk-book dk-book-top"', ch1)
            self.assertIn('class="dk-book dk-book-bottom"', ch1)
            self.assertIn("← Book", ch1)

    def test_asset_inlining_svg_and_png(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "diag.svg").write_text('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', encoding="utf-8")
            # Minimal valid 1x1 PNG header bytes
            (p / "dot.png").write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            (p / "doc.md").write_text("# Assets\n\n![Diagram](diag.svg)\n\n![Dot](dot.png)\n", encoding="utf-8")
            out = p / "doc.html"
            r = run_cli("build", str(p / "doc.md"), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn("<svg viewBox=", built)
            self.assertIn("data:image/png;base64,", built)

    def test_security_and_consistency_gates_refuse_bad_pages(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()

        def wrap_body(body: str) -> str:
            return dockit.assemble_document(title="T", lang="en", body_html=body, kit_css=kit, enable_toc=False)

        self.assertTrue(dockit.check_page_html(wrap_body('<p style="color:red">bad</p>'), expected_kit=kit))
        self.assertTrue(dockit.check_page_html(wrap_body('<img src="https://evil.test/x.png" alt="x">'), expected_kit=kit))
        self.assertTrue(dockit.check_page_html(wrap_body('<iframe srcdoc="x"></iframe>'), expected_kit=kit))
        self.assertTrue(dockit.check_page_html(wrap_body('<a href="#nonexistent">broken</a>'), expected_kit=kit))
        self.assertTrue(
            dockit.check_page_html(
                wrap_body('<a class="dk-card" href="#v"><h3 class="dk-card-title">Card A</h3></a><section class="dk-view" id="v"><h2>View B</h2></section>'),
                expected_kit=kit,
            )
        )
        # External figure keeps its own inline styles safely
        self.assertEqual(
            dockit.check_page_html(wrap_body('<figure class="dk-fig"><svg><rect style="fill:red"/></svg></figure>'), expected_kit=kit),
            [],
        )

    def test_v3_flow_checklist_doctor_confluence_and_playground(self):
        md = """---
badge: v3.0
lead: Quick runbook with flow and checklist.
---

# Release Runbook

:::flow Release Pipeline
Write Markdown -> Run doctor -> Publish HTML & PDF
:::

## Checklist

- [x] Verify tests pass
- [ ] Export Confluence page

:::warn Caution
Double-check staging before release.
:::

```sh
dockit build release.md
```
"""
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "rel.md"
            out_html = p / "rel.html"
            out_cf = p / "rel.xml"
            out_rt = p / "roundtrip.md"
            out_pg = p / "playground.html"
            src.write_text(md, encoding="utf-8")

            # 1. Build HTML with :::flow SVG & interactive checklist
            r_build = run_cli("build", str(src), "-o", str(out_html))
            self.assertEqual(r_build.returncode, 0, r_build.stderr)
            built = out_html.read_text(encoding="utf-8")
            self.assertIn('class="dk-flow"', built)
            self.assertIn("<svg ", built)
            self.assertIn("Write Markdown", built)
            self.assertIn("Publish HTML &amp; PDF", built)
            self.assertIn('class="dk-check-wrap"', built)
            self.assertIn('class="dk-checklist"', built)
            self.assertIn("1 / 2 done", built)

            # 2. Zero-LLM doctor scores good doc high, and catches wall-of-text bad doc
            r_doc = run_cli("doctor", str(src))
            self.assertEqual(r_doc.returncode, 0, r_doc.stderr)
            self.assertIn("100/100 (A)", r_doc.stdout)
            bad_score, bad_findings = dockit.diagnose_markdown(
                "# Bad\n\n#### Skipped\n\n" + ("Very long unformatted sentence without breaks. " * 25) + "\n\n![](img.png)\n"
            )
            self.assertLess(bad_score, 80)
            self.assertGreaterEqual(len(bad_findings), 3)

            # 3. Bidirectional Confluence export & import round-trip
            r_exp = run_cli("export", str(src), "--to", "confluence", "-o", str(out_cf))
            self.assertEqual(r_exp.returncode, 0, r_exp.stderr)
            cf_xml = out_cf.read_text(encoding="utf-8")
            self.assertIn('ac:name="warning"', cf_xml)
            self.assertIn('ac:name="code"', cf_xml)
            self.assertIn("☑ Verify tests pass", cf_xml)
            self.assertIn("☐ Export Confluence page", cf_xml)

            r_imp = run_cli("import", str(out_cf), "-o", str(out_rt))
            self.assertEqual(r_imp.returncode, 0, r_imp.stderr)
            rt_md = out_rt.read_text(encoding="utf-8")
            self.assertIn(":::warn Caution", rt_md)
            self.assertIn("```sh", rt_md)
            self.assertIn("# Release Runbook", rt_md)

            # 4. Standalone Studio / Playground build substitutes CSS & JS cleanly + desktop app config valid
            r_pg = run_cli("playground", "-o", str(out_pg))
            self.assertEqual(r_pg.returncode, 0, r_pg.stderr)
            pg_html = out_pg.read_text(encoding="utf-8")
            self.assertNotIn("__KIT_CSS__", pg_html)
            self.assertNotIn("__KIT_JS__", pg_html)
            self.assertNotIn("__STUDIO_CSS__", pg_html)
            self.assertNotIn("__STUDIO_JS__", pg_html)
            self.assertIn("dk-flow", pg_html)
            self.assertIn("data-checklist", pg_html)
            self.assertIn('id="btn-doctor"', pg_html)
            self.assertIn('id="btn-undo"', pg_html)
            self.assertIn('id="btn-redo"', pg_html)
            self.assertIn('id="cmd-palette"', pg_html)
            self.assertIn('id="slash-menu"', pg_html)
            self.assertIn('id="side-handle"', pg_html)
            self.assertIn('id="split-handle"', pg_html)
            self.assertIn('id="find-bar"', pg_html)
            self.assertIn('id="proj-search-in"', pg_html)
            self.assertIn("data-preview-calm", pg_html)
            self.assertIn('data-ins="tldr"', pg_html)
            self.assertIn("pick_open_file", pg_html)
            tauri_cfg = REPO / "desktop" / "src-tauri" / "tauri.conf.json"
            self.assertTrue(tauri_cfg.exists())
            cfg_text = tauri_cfg.read_text(encoding="utf-8")
            self.assertIn("doc-kit Studio", cfg_text)
            self.assertIn("default-src 'none'", cfg_text)
            self.assertIn("connect-src ipc: http://ipc.localhost", cfg_text)
            self.assertIn('sandbox="allow-scripts allow-same-origin allow-modals"', pg_html)
            self.assertIn('referrerpolicy="no-referrer"', pg_html)
            info_plist = REPO / "desktop" / "src-tauri" / "Info.plist"
            self.assertTrue(info_plist.exists())
            self.assertIn("public.folder", info_plist.read_text(encoding="utf-8"))
            # Verify dangerous URL schemes are neutralized in CLI Markdown compiler
            bad_md = p / "xss.md"
            bad_out = p / "xss.html"
            bad_md.write_text("# XSS Test\n\n[Click](javascript:alert(1))\n", encoding="utf-8")
            self.assertEqual(run_cli("build", str(bad_md), "-o", str(bad_out)).returncode, 0)
            self.assertNotIn("javascript:", bad_out.read_text(encoding="utf-8"))
            for ico in ("32x32.png", "128x128.png", "128x128@2x.png", "icon.ico", "icon.icns"):
                self.assertTrue((REPO / "desktop" / "src-tauri" / "icons" / ico).exists(), f"missing desktop icon {ico}")

    def test_wrap_subcommand(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            body = p / "body.html"
            out = p / "page.html"
            body.write_text("<h1>Wrapped Title</h1><p>Clean body.</p>", encoding="utf-8")
            r = run_cli("wrap", str(body), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("<title>Wrapped Title</title>", out.read_text(encoding="utf-8"))

    def test_performance_under_50ms(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()
        raw = SRC_SAMPLE.read_text(encoding="utf-8")
        t0 = time.perf_counter()
        comp = dockit.MarkdownCompiler(SRC_SAMPLE.parent)
        meta, body = comp.compile(raw)
        page = dockit.assemble_document(
            title=comp.h1_text or "Sample",
            lang="ja",
            body_html=body,
            kit_css=kit,
            meta=meta,
            headings=comp.headings,
        )
        probs = dockit.check_page_html(page, expected_kit=kit)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.assertEqual(probs, [])
        self.assertLess(elapsed_ms, 50.0, f"Build+check took {elapsed_ms:.2f}ms (budget: < 50ms)")


if __name__ == "__main__":
    unittest.main(verbosity=2)
