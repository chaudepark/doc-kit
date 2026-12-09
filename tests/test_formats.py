#!/usr/bin/env python3
import html
import html.parser
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

REPO = pathlib.Path(__file__).resolve().parent.parent
DOCKIT_BIN = REPO / "skills" / "doc-kit" / "scripts" / "dockit"
STUDIO_COMPILER_JS = REPO / "doc_kit" / "studio" / "js" / "compiler.js"
STUDIO_JS_PREAMBLE = (
    "const KIT_CSS = ''; const KIT_JS = '';\n"
    "const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');\n"
    r"const visW = s => [...s.replace(/<[^>]+>|[`*~\[\]]/g, '')].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);"
    "\n"
)
KITCHEN_SINK = REPO / "tests" / "fixtures" / "kitchen_sink.md"
STUDIO_JS_DIR = REPO / "doc_kit" / "studio" / "js"
DANGEROUS_URI_SCHEMES = ("javascript:", "vbscript:", "data:", "file:")


def studio_js_modules_in_the_load_order_dockit_bundles_with():
    return json.loads((STUDIO_JS_DIR / "manifest.json").read_text(encoding="utf-8"))["modules"]


def studio_js_source_in_manifest_order(leaving_out_modules_the_harness_stubs=()):
    load_order = studio_js_modules_in_the_load_order_dockit_bundles_with()
    unknown = set(leaving_out_modules_the_harness_stubs) - set(load_order)
    assert not unknown, f"not in studio/js/manifest.json: {sorted(unknown)}"
    return "\n".join((STUDIO_JS_DIR / n).read_text(encoding="utf-8") for n in load_order if n not in leaving_out_modules_the_harness_stubs)


STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES = ("preview.js", "resizer.js")
STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE = r"""const __TAURI_INTERNALS__ = (typeof STUB_TAURI !== 'undefined' && STUB_TAURI) ? { invoke: async () => null } : undefined;
const assert = require('assert');
function makeEl(id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = new Map();
  return {
    id, value: '', textContent: '', innerHTML: '', title: '', disabled: false, hidden: false,
    selectionStart: 0, selectionEnd: 0, dataset: {},
    style: { setProperty() {} },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, v) { if (v === undefined) { if (classes.has(c)) { classes.delete(c); return false; } classes.add(c); return true; } if (v) classes.add(c); else classes.delete(c); return Boolean(v); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute(k) { return k in attrs; },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    dispatch(ev, evt) { for (const fn of (listeners.get(ev) || [])) fn(evt); },
    setRangeText(rep, s, e) {
      this.value = this.value.slice(0, s) + rep + this.value.slice(e);
      this.selectionStart = this.selectionEnd = s + rep.length;
    },
    querySelectorAll() { return []; },
    appendChild() {},
    focus() {},
    select() {},
    click() {},
  };
}
const els = new Map();
const getEl = id => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
const docListeners = new Map();
global.window = {
  __TAURI_INTERNALS__: __TAURI_INTERNALS__,
  addEventListener() {},
  confirm: () => true,
};
global.location = { protocol: 'file:' };
global.document = {
  title: '',
  activeElement: null,
  documentElement: makeEl('html'),
  getElementById: getEl,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: tag => makeEl(tag),
  addEventListener(ev, fn) { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); },
  dispatch(ev, evt) { for (const fn of (docListeners.get(ev) || [])) fn(evt); },
};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
function render() {}
function updateCursorStats() {}
function toggleSyncScroll() {}
"""
CF_HTML_FIXTURE = REPO / "tests" / "fixtures" / "confluence_export.html"
CF_STORAGE_SAMPLE = (
    '<p>See <ac:link><ri:page ri:content-title="Setup" /><ac:plain-text-link-body><![CDATA[the setup page]]>'
    '</ac:plain-text-link-body></ac:link> and <ac:link><ri:page ri:content-title="Other" /></ac:link>.</p>'
    '<p><ac:image ac:alt="Diagram"><ri:url ri:value="https://example.com/d.png" /></ac:image>'
    '<ac:image><ri:attachment ri:filename="shot.png" /></ac:image></p>'
    "<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status>"
    "<ac:task-body>done thing</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id>"
    "<ac:task-status>incomplete</ac:task-status><ac:task-body>open thing</ac:task-body></ac:task></ac:task-list>"
    '<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">More</ac:parameter><ac:rich-text-body>'
    '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Inner</p></ac:rich-text-body></ac:structured-macro>'
    "<p>Outer tail</p></ac:rich-text-body></ac:structured-macro>"
)
CF_HTML_EXPORT_FIXTURE = REPO / "tests" / "fixtures" / "confluence_html_export.html"

PREVIEW_INJECTED_SCRIPT_WITH_PAGE_SCRIPT_PRIVILEGES_ANSWERING_PROBE_MESSAGES = r"""
;(() => {
  const gen = Math.random().toString(36).slice(2);
  const siv = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (o) { window.__siv = JSON.stringify(o); return siv.call(this, o); };
  window.__inl = 0;
  document.body.insertAdjacentHTML('beforeend', '<img alt="" src="data:," onerror="window.__inl=1">');
  const dyn = document.createElement('script');
  dyn.textContent = 'window.__dyn = 1';
  document.body.appendChild(dyn);
  addEventListener('message', e => {
    const m = e.data;
    if (!m || !m.test || m.test === 'reply') return;
    const q = s => document.querySelector(s);
    const r = { test: 'reply', id: m.id, gen };
    if (m.test === 'state') {
      r.scrollY = Math.round(scrollY);
      r.max = document.documentElement.scrollHeight - innerHeight;
      r.checks = [...document.querySelectorAll('input[data-chk]')].map(b => b.checked);
      r.count = (q('[data-chk-count]') || {}).textContent || '';
      r.pct = (q('[data-checklist]') || { style: { getPropertyValue: () => '' } }).style.getPropertyValue('--dk-check-pct');
      r.hash = location.hash;
      r.scrolledWith = window.__siv || '';
      r.h1 = (q('header h1') || {}).textContent || '';
      r.title = document.title;
      r.theme = document.documentElement.getAttribute('data-theme') || '';
      r.text = (q('main') || {}).textContent || '';
      r.badge = (q('header .dk-eyebrow') || {}).textContent || '';
      r.balloon = (q('#dk-balloon-b') || {}).textContent || '';
      r.current = (q('.dk-toc a[aria-current]') || { getAttribute: () => '' }).getAttribute('href');
    } else if (m.test === 'search') {
      const box = q('#dk-search');
      box.value = m.arg;
      box.dispatchEvent(new Event('input'));
      r.results = (q('#dk-search-res') || {}).textContent || '';
    } else if (m.test === 'click') {
      const el = q(m.arg);
      r.found = Boolean(el);
      if (el) el.click();
    } else if (m.test === 'eval') {
      try { r.value = String(new Function('return (' + m.arg + ')')()); } catch (err) { r.value = 'blocked:' + err.name; }
    } else if (m.test === 'attack') {
      const t = (k, f) => { try { r[k] = String(f()); } catch (err) { r[k] = 'blocked:' + err.name; } };
      t('parentDoc', () => parent.document.title);
      t('parentTauri', () => typeof parent.__TAURI_INTERNALS__.invoke);
      t('parentStorage', () => parent.localStorage.getItem('dk-app-secret'));
      t('storage', () => localStorage.getItem('dk-app-secret'));
      t('origin', () => self.origin);
      t('evalRan', () => eval('1 + 1'));
      r.inlineHandlerRan = String(window.__inl);
      r.scriptWithoutNonceRan = String(window.__dyn || 0);
    }
    parent.postMessage(r, '*');
  });
})();
"""

ANIMATION_FRAMES_AS_SHORT_TIMERS_BECAUSE_HEADLESS_VIRTUAL_TIME_PAINTS_ONE_FRAME_JS = (
    "window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16);window.cancelAnimationFrame = id => clearTimeout(id);"
)
KEEP_SANDBOXED_PREVIEW_IN_PROCESS_SO_VIRTUAL_TIME_DELIVERS_ITS_MESSAGES_ORIGINS_STAY_APART = "--disable-features=IsolateSandboxedIframes"
STUDIO_PAGE_PROBE_HELPERS_OPENING_AN_ASYNC_FUNCTION_BODY = r"""
  const out = {};
  // If the virtual-time budget runs out first, the dump still shows how far the probe got
  const partial = window.__probePartial = setInterval(() => { document.documentElement.dataset.probe = JSON.stringify(Object.assign({ unfinished: true }, out)); }, 250);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, n = 200) => { for (let i = 0; i < n; i++) { const v = await f(); if (v) return v; await wait(25); } return null; };
  await until(() => document.documentElement.dataset.studioReady);
  const ed = document.getElementById('ed');
  const pv = document.getElementById('pv');
  const type = text => { ed.value = text; ed.selectionStart = ed.selectionEnd = text.length; ed.dispatchEvent(new Event('input')); };
  let seq = 0;
  const replies = new Map();
  addEventListener('message', e => { const m = e.data; if (m && m.test === 'reply') replies.set(m.id, m); });
  const askOnce = async (cmd, arg) => { const id = ++seq; pv.contentWindow.postMessage({ test: cmd, id, arg }, '*'); return until(() => replies.get(id), 8); };
  const ask = async (cmd, arg, ok = () => true) => until(async () => { const r = await askOnce(cmd, arg); return r && ok(r) ? r : null; }, 200);
"""


sys.path.insert(0, str(REPO))

import doc_kit.confluence
import doc_kit.doctor
import doc_kit.markdown
import doc_kit.page
import doc_kit.pdf
import doc_kit.text


def run_cli(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(DOCKIT_BIN), *args],
        cwd=str(REPO),
        capture_output=True,
        text=True,
    )


def assert_strict_confluence_xhtml(xml_fragment: str) -> ET.Element:
    fragment_under_atlassian_namespaces = (
        f'<root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">{xml_fragment}</root>'
    )
    return ET.fromstring(fragment_under_atlassian_namespaces)


def osascript_when_on_macos():
    if sys.platform != "darwin":
        return None
    return shutil.which("osascript")


def run_studio_compiler_then_output(epilogue_js: str, result_variable: str) -> subprocess.CompletedProcess:
    node_bin = shutil.which("node")
    script_before_output = STUDIO_JS_PREAMBLE + STUDIO_COMPILER_JS.read_text(encoding="utf-8") + epilogue_js
    with tempfile.TemporaryDirectory() as td:
        script_path = pathlib.Path(td) / "run_compiler.js"
        if node_bin:
            script_path.write_text(script_before_output + f"process.stdout.write({result_variable});\n", encoding="utf-8")
            return subprocess.run([node_bin, str(script_path)], capture_output=True, text=True, timeout=30)
        script_path.write_text(script_before_output + f"{result_variable};\n", encoding="utf-8")
        osascript_command = [osascript_when_on_macos(), "-l", "JavaScript", str(script_path)]
        return subprocess.run(osascript_command, capture_output=True, text=True, timeout=30)


STUDIO_BOOT_MARKERS = ("startStudio", "get_initial_target", "studioReady", "dk-studio-draft", "dk-last-folder")
CONTINUATION_OR_COMMENT_PREFIXES = ("}", ")", "]", "//")


def starts_a_top_level_statement(line: str) -> bool:
    return bool(line.strip()) and not line[0].isspace() and not line.startswith(CONTINUATION_OR_COMMENT_PREFIXES)


def studio_boot_source(app_src: str) -> str:
    boot_statement_offsets = []
    current_statement_offset = 0
    line_offset = 0
    for line in app_src.splitlines(keepends=True):
        if starts_a_top_level_statement(line):
            current_statement_offset = line_offset
        if any(marker in line for marker in STUDIO_BOOT_MARKERS):
            boot_statement_offsets.append(current_statement_offset)
        line_offset += len(line)
    assert boot_statement_offsets, f"none of {STUDIO_BOOT_MARKERS} found in studio/js/app.js"
    return app_src[min(boot_statement_offsets) :]


def browser_is_required() -> bool:
    return os.environ.get("DOCKIT_REQUIRE_BROWSER") == "1"


def chromium_blocked_by_os_sandbox(stderr: str) -> bool:
    return "sandbox" in stderr.lower() or "Operation not permitted" in stderr


SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST = (".studio.html", ".meta.json", ".html")


def spec_case_stem_of_expectation_file(file_name: str):
    for suffix in SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST:
        if file_name.endswith(suffix):
            return file_name[: -len(suffix)]
    return None


def collapse_whitespace_between_tags_only(html_fragment: str) -> str:
    return re.sub(r">\s+<", "><", html_fragment.strip())


def seconds_to_run(fn, argument) -> float:
    t0 = time.perf_counter()
    fn(argument)
    return time.perf_counter() - t0


def run_node_script(node_bin: str, script: str, file_name: str) -> subprocess.CompletedProcess:
    with tempfile.TemporaryDirectory() as td:
        script_path = pathlib.Path(td) / file_name
        script_path.write_text(script, encoding="utf-8")
        return subprocess.run([node_bin, str(script_path)], capture_output=True, text=True, timeout=30)


class EventAttributeAndHtmlInHrefCollector(html.parser.HTMLParser):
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


class TestAllDocumentFormats(unittest.TestCase):
    def test_html_full_rendering_and_gates(self):
        with tempfile.TemporaryDirectory() as td:
            out_html = pathlib.Path(td) / "kitchen_sink.html"
            r = run_cli("html", str(KITCHEN_SINK), "-o", str(out_html))
            self.assertEqual(r.returncode, 0, r.stderr)
            page = out_html.read_text(encoding="utf-8")

            for every_major_visual_or_semantic_construct in (
                '<section class="dk-tldr"',
                '<figure class="dk-flow"',
                "<svg ",
                '<aside class="dk-analogy"',
                'class="dk-callout dk-callout-info"',
                'class="dk-callout dk-callout-warn"',
                'class="dk-callout dk-callout-ok"',
                '<ol class="dk-steps">',
                'class="dk-check-wrap"',
                'class="dk-table-prose"',
                'class="dk-ba"',
                'class="dk-deep"',
                "<details>",
                '<dl class="dk-glossary">',
                "<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>",
                '<mark class="dk-mark">ハイライト</mark>',
                '<kbd class="dk-kbd">⌘</kbd>',
            ):
                self.assertIn(
                    every_major_visual_or_semantic_construct,
                    page,
                    f"Missing expected HTML construct: {every_major_visual_or_semantic_construct}",
                )

            self.assertNotIn("javascript:", page, "XSS: javascript: URLs are neutralized")
            self.assertEqual(run_cli("check", str(out_html)).returncode, 0, "the page passes dockit check (self-contained)")

            readability_coach_on_kitchen_sink = run_cli("check", str(KITCHEN_SINK))
            self.assertEqual(readability_coach_on_kitchen_sink.returncode, 0, readability_coach_on_kitchen_sink.stderr)
            self.assertIn("Readability Score", readability_coach_on_kitchen_sink.stdout)

    def test_confluence_storage_format_strict_xml_well_formedness(self):
        with tempfile.TemporaryDirectory() as td:
            out_xml = pathlib.Path(td) / "kitchen_sink.confluence.xml"
            r = run_cli("confluence", str(KITCHEN_SINK), "-o", str(out_xml))
            self.assertEqual(r.returncode, 0, r.stderr)
            xml_text = out_xml.read_text(encoding="utf-8")

            root = assert_strict_confluence_xhtml(xml_text)

            ac_ns = "{http://atlassian.com/content}"
            macros = [el.attrib.get(f"{ac_ns}name") for el in root.findall(f".//{ac_ns}structured-macro")]
            for expected_macro in ("info", "warning", "tip", "panel", "expand", "code", "status"):
                self.assertIn(expected_macro, macros, f"Missing Confluence macro: {expected_macro}")

            self.assertIn("https://example.com/search?a=1&amp;b=2", xml_text, "a query-string & is escaped once")
            self.assertNotIn("&amp;amp;b=2", xml_text, "a query-string & is not escaped twice")
            self.assertNotIn("javascript:", xml_text, "a javascript: URL is blocked")

            self.assertIn("]]]]><![CDATA[>", xml_text, "]]> inside CDATA is split")
            self.assertIn("☑ HTML レンダリング検証", xml_text, "a done checklist item")
            self.assertIn("☐ Confluence 貼り付け実機確認", xml_text, "an open checklist item")
            self.assertIn("<hr />", xml_text, "a self-closing <hr />")
            self.assertGreaterEqual(len(root.findall(".//table")), 2)

    def test_confluence_import_roundtrip_xml_and_html_export(self):
        with tempfile.TemporaryDirectory() as td:
            self._assert_storage_format_xml_round_trips_to_markdown_and_valid_html(pathlib.Path(td))
            self._assert_confluence_html_export_imports_to_markdown_and_valid_html(pathlib.Path(td))

    def _assert_storage_format_xml_round_trips_to_markdown_and_valid_html(self, p: pathlib.Path):
        cf_xml = p / "exported.xml"
        rt_md = p / "roundtrip.md"
        rt_html = p / "roundtrip.html"
        self.assertEqual(run_cli("confluence", str(KITCHEN_SINK), "-o", str(cf_xml)).returncode, 0)
        self.assertEqual(run_cli("confluence", str(cf_xml), "-o", str(rt_md)).returncode, 0)
        rt_text = rt_md.read_text(encoding="utf-8")
        self.assertIn("# 全形式レンダリング検証ドキュメント", rt_text)
        self.assertIn(":::warn 注意事項", rt_text)
        self.assertIn("```xml", rt_text)
        self.assertEqual(run_cli("html", str(rt_md), "-o", str(rt_html)).returncode, 0)

    def _assert_confluence_html_export_imports_to_markdown_and_valid_html(self, p: pathlib.Path):
        imp_md = p / "from_cf_html.md"
        imp_html = p / "from_cf_html.html"
        r_imp = run_cli("confluence", str(CF_HTML_FIXTURE), "-o", str(imp_md))
        self.assertEqual(r_imp.returncode, 0, r_imp.stderr)
        md_text = imp_md.read_text(encoding="utf-8")
        self.assertIn("# 社内運用マニュアル（Confluence 出力）", md_text)
        self.assertIn(":::warn", md_text)
        self.assertIn(":::info 前提条件", md_text)
        self.assertIn(":::details トラブルシューティング", md_text)
        self.assertIn("| 項目 | 設定値 |", md_text)
        self.assertIn("```sh", md_text)
        self.assertNotIn("should be stripped", md_text, "scripts from the Confluence export chrome are stripped")
        self.assertNotIn(".confluence-chrome", md_text, "styles from the Confluence export chrome are stripped")
        rebuild_through_wcag_aa_and_self_contained_gates = run_cli("html", str(imp_md), "-o", str(imp_html))
        self.assertEqual(
            rebuild_through_wcag_aa_and_self_contained_gates.returncode, 0, rebuild_through_wcag_aa_and_self_contained_gates.stderr
        )

    def test_pdf_rendering_when_chromium_available(self):
        browser = doc_kit.pdf._find_browser()
        if not browser:
            self.skipTest("No Chromium-family browser installed in this environment")
        with tempfile.TemporaryDirectory() as td:
            out_pdf = pathlib.Path(td) / "kitchen_sink.pdf"
            r = run_cli("pdf", str(KITCHEN_SINK), "-o", str(out_pdf))
            if r.returncode != 0 and ("Operation not permitted" in r.stderr or "sandbox" in r.stderr.lower() or "Abort" in r.stderr):
                self.skipTest("Headless Chromium blocked by OS sandbox")
            self.assertEqual(r.returncode, 0, r.stderr)
            pdf_bytes = out_pdf.read_bytes()
            self.assertTrue(pdf_bytes.startswith(b"%PDF-1."), "Output must start with valid %PDF-1. header")
            self.assertIn(b"%%EOF", pdf_bytes[-1024:], "Output must end with %%EOF trailer")
            self.assertGreater(len(pdf_bytes), 10_000, "Rendered PDF should be non-trivial (> 10 KB)")
            self.assertGreaterEqual(pdf_bytes.count(b"/Type /Page"), 1, "PDF must contain at least 1 page")

    def test_studio_js_bundle_contains_strict_confluence_parity(self):
        with tempfile.TemporaryDirectory() as td:
            out_pg = pathlib.Path(td) / "studio.html"
            r = run_cli("playground", "-o", str(out_pg))
            self.assertEqual(r.returncode, 0, r.stderr)
            bundle = out_pg.read_text(encoding="utf-8")
            self.assertIn("function toConfluence(", bundle)
            self.assertIn("function _safeUrl(", bundle)
            self.assertIn("]]]]><![CDATA[>", bundle)
            self.assertIn("confluence-information-macro", bundle)
            self.assertIn("☑ ", bundle)

    def test_studio_js_runtime_html_and_strict_confluence_parity(self):
        if not shutil.which("node") and not osascript_when_on_macos():
            self.skipTest("No JavaScript runtime (node or macOS osascript) available")
        self._assert_studio_kitchen_sink_html_strict_confluence_export_and_import()
        self._assert_studio_resists_placeholder_forgery_and_nesting_issue_78()
        self._assert_cli_and_studio_render_pure_mixed_and_ordered_task_lists_alike_issue_62()

    def _assert_studio_kitchen_sink_html_strict_confluence_export_and_import(self):
        md_json = json.dumps(KITCHEN_SINK.read_text(encoding="utf-8"))
        cf_html_json = json.dumps(CF_HTML_FIXTURE.read_text(encoding="utf-8"))
        epilogue = (
            f"\nconst _md = {md_json};\n"
            f"const _cfHtml = {cf_html_json};\n"
            "const _out = JSON.stringify({\n"
            "  html: compileMd(_md).fullHtml,\n"
            "  cfXml: toConfluence(_md),\n"
            "  importedMd: fromConfluence(_cfHtml),\n"
            "  doctor: diagnoseMd(_md),\n"
            "});\n"
        )
        r = run_studio_compiler_then_output(epilogue, "_out")
        self.assertEqual(r.returncode, 0, r.stderr)
        res = json.loads(r.stdout)

        studio_live_html = res["html"]
        for expected in (
            'class="dk-tldr"',
            'class="dk-flow"',
            "<svg ",
            'class="dk-callout dk-callout-ok"',
            'class="dk-check-wrap"',
            'class="dk-glossary"',
            "<ruby>漢字",
        ):
            self.assertIn(expected, studio_live_html, f"Studio JS HTML missing: {expected}")
        self.assertNotIn("javascript:", studio_live_html)

        root = assert_strict_confluence_xhtml(res["cfXml"])
        ac_ns = "{http://atlassian.com/content}"
        macros = [el.attrib.get(f"{ac_ns}name") for el in root.findall(f".//{ac_ns}structured-macro")]
        for expected_macro in ("info", "warning", "tip", "panel", "expand", "code", "status"):
            self.assertIn(expected_macro, macros, f"Studio JS missing Confluence macro: {expected_macro}")
        self.assertIn("https://example.com/search?a=1&amp;b=2", res["cfXml"])
        self.assertNotIn("&amp;amp;b=2", res["cfXml"])
        self.assertNotIn("javascript:", res["cfXml"])
        self.assertIn("]]]]><![CDATA[>", res["cfXml"])
        self.assertIn("☑ HTML レンダリング検証", res["cfXml"])

        imported_markdown = res["importedMd"]
        self.assertIn("# 社内運用マニュアル（Confluence 出力）", imported_markdown)
        self.assertIn(":::warn", imported_markdown)
        self.assertIn(":::info 前提条件", imported_markdown)
        self.assertIn(":::details トラブルシューティング", imported_markdown)
        self.assertIn("| 項目 | 設定値 |", imported_markdown)
        self.assertNotIn("should be stripped", imported_markdown)
        self.assertGreaterEqual(res["doctor"]["score"], 70)

    def _assert_studio_resists_placeholder_forgery_and_nesting_issue_78(self):
        sec_cases = {
            "nulLink": "[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00I0\x00)",
            "nulCf": "[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00CF0\x00)",
            "nulOob": "oob \x00I999\x00 and \x00CF999\x00",
            "nestedUrl": "[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))",
            "glossaryI": ":::glossary\n- I: current\n:::\n\nUse `code` and [l](u) when I is big.",
            "nest4": "[x [[{`c`|b}]] y](https://example.com)",
            "tipKbd": '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
            "okNested": "[`code`](https://example.com)",
        }
        sec_epilogue = (
            f"\nconst _cases = {json.dumps(sec_cases)};\n"
            "const _sec = {};\n"
            "for (const [k, v] of Object.entries(_cases)) {\n"
            "  const c = compileMd(v);\n"
            "  _sec[k] = { body: c.bodyHtml, full: c.fullHtml, cf: toConfluence(v) };\n"
            "}\n"
            "const _secOut = JSON.stringify(_sec);\n"
        )
        r2 = run_studio_compiler_then_output(sec_epilogue, "_secOut")
        self.assertEqual(r2.returncode, 0, r2.stderr)
        sec_res = json.loads(r2.stdout)

        for name, out_obj in sec_res.items():
            for field in ("body", "full", "cf"):
                txt = out_obj[field]
                self.assertNotIn("\x00", txt, f"NUL leaked in Studio JS {name}.{field}")
                self.assertNotIn("\\u0000", txt, f"escaped NUL leaked in Studio JS {name}.{field}")
                chk = EventAttributeAndHtmlInHrefCollector()
                chk.feed(txt)
                self.assertEqual(chk.bad_events, [], f"event attr in Studio JS {name}.{field}: {chk.bad_events}")
                self.assertEqual(chk.bad_hrefs, [], f"HTML in href in Studio JS {name}.{field}: {chk.bad_hrefs}")

        assert_strict_confluence_xhtml(sec_res["nulCf"]["cf"])
        assert_strict_confluence_xhtml(sec_res["nestedUrl"]["cf"])
        self.assertNotIn("undefined", sec_res["nulOob"]["body"])
        self.assertNotIn("undefined", sec_res["nulOob"]["cf"])
        self.assertIn("<code>code</code>", sec_res["glossaryI"]["body"])
        self.assertIn('data-term="glossary-i"', sec_res["glossaryI"]["body"])
        self.assertIn("<code>c</code>", sec_res["nest4"]["body"])
        self.assertIn("<ruby>", sec_res["nest4"]["body"])
        self.assertIn('<kbd class="dk-kbd">', sec_res["nest4"]["body"])
        self.assertIn('href="#"', sec_res["nestedUrl"]["body"])
        self.assertIn('<a href="https://example.com"><code>code</code></a>', sec_res["okNested"]["body"])
        self.assertIn('"title":" a onmouseover=1"', sec_res["tipKbd"]["full"])
        self.assertIn('"desc":"d k"', sec_res["tipKbd"]["full"])

    def _assert_cli_and_studio_render_pure_mixed_and_ordered_task_lists_alike_issue_62(self):
        list_cases = {
            "pure": "- [ ] first\n- [x] second\n",
            "mixed": "- [ ] task one\n- plain item\n- [x] task two\n",
            "ordered": "1. [ ] step one\n2. plain step\n3. [x] step three\n",
        }
        list_epilogue = (
            f"\nconst _lcases = {json.dumps(list_cases)};\n"
            "const _lres = {};\n"
            "for (const [k, v] of Object.entries(_lcases)) { _lres[k] = compileMd(v).bodyHtml; }\n"
            "const _lout = JSON.stringify(_lres);\n"
        )
        r3 = run_studio_compiler_then_output(list_epilogue, "_lout")
        self.assertEqual(r3.returncode, 0, r3.stderr)
        js_lists = json.loads(r3.stdout)
        with tempfile.TemporaryDirectory() as td4:
            for name, md_src in list_cases.items():
                comp = doc_kit.markdown.MarkdownCompiler(pathlib.Path(td4))
                _, py_html = comp.compile(md_src)
                self.assertEqual(js_lists[name].strip(), py_html.strip(), f"CLI vs Studio JS mismatch for {name} task list")

    def test_studio_js_save_target_isolation(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available for Studio workspace runtime test")

        studio_js = REPO / "doc_kit" / "studio" / "js"
        modules_src = "\n".join(
            (studio_js / name).read_text(encoding="utf-8")
            for name in ("state.js", "presets.js", "compiler.js", "history.js", "workspace.js")
        )
        harness = r"""
const assert = require('assert');
function makeEl(id = '') {
  const classes = new Set();
  const attrs = {};
  return {
    id, value: '', textContent: '', innerHTML: '', title: '', disabled: false, hidden: false,
    selectionStart: 0, selectionEnd: 0, dataset: {},
    style: { setProperty() {} },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, v) { if (v === undefined) { if (classes.has(c)) { classes.delete(c); return false; } classes.add(c); return true; } if (v) classes.add(c); else classes.delete(c); return Boolean(v); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    addEventListener() {},
    querySelectorAll() { return []; },
    appendChild() {},
    focus() {},
    select() {},
    click() { global._downloads.push(this.download); },
  };
}
const els = new Map();
const getEl = id => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
global._downloads = [];
global.document = {
  title: '',
  documentElement: makeEl('html'),
  getElementById: getEl,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: tag => makeEl(tag),
};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL() {} };
global.Blob = class Blob { constructor(parts) { this.parts = parts; } };
function closeMenus() {}
function render() {}
function jumpToLine() {}

function makeHandle(name, text) {
  const writes = [];
  return {
    name,
    writes,
    async getFile() { return { name, async text() { return text; } }; },
    async createWritable() { return { async write(c) { writes.push(c); }, async close() {} }; },
  };
}

async function runBrowserSuite() {
  global.window = {};
  const tauriCalls = [];
  const fetchCalls = [];
  global.fetch = async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true, async text() { return '# Server'; } }; };
  __MODULES__

  // (a) Picker opens A -> Drop B -> Save must NOT write to A's handle
  const handleA = makeHandle('a.md', '# File A');
  window.showOpenFilePicker = async () => [handleA];
  await openFile();
  assert.strictEqual(appState.fileHandle, handleA);
  await loadIncomingText('b.md', '# File B');
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentPath, null);
  window.showSaveFilePicker = undefined;
  await saveFile();
  assert.deepStrictEqual(handleA.writes, [], 'dropped file must not overwrite previous picker handle');

  // (b) Picker opens Confluence .html -> Save must NOT overwrite .html handle
  const handleHtml = makeHandle('page.html', '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Hi</p></ac:rich-text-body></ac:structured-macro>');
  window.showOpenFilePicker = async () => [handleHtml];
  await openFile();
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentName, 'page.md');
  assert.strictEqual(appState.isDirty, true);
  await saveFile();
  assert.deepStrictEqual(handleHtml.writes, [], 'Confluence import must not overwrite original .html');

  // (M-A) Event-object argument (e.g. click handler) must trigger normal save, not Save As
  const handleEvt = makeHandle('evt.md', '# Evt');
  window.showOpenFilePicker = async () => [handleEvt];
  await openFile();
  window.showSaveFilePicker = async () => { throw new Error('must not open save picker'); };
  await saveFile({ type: 'click' });
  assert.strictEqual(handleEvt.writes.length, 1, 'saveFile(MouseEvent) must save to existing handle');

  // (N1) Cancelling Save As picker preserves existing fileHandle
  const handleKeep = makeHandle('keep.md', '# Keep');
  window.showOpenFilePicker = async () => [handleKeep];
  await openFile();
  window.showSaveFilePicker = async () => { throw new Error('AbortError'); };
  await saveFileAs();
  assert.strictEqual(appState.fileHandle, handleKeep, 'cancelling Save As must keep existing fileHandle');

  // (c-studio) Studio server: loadPreset clears currentPath & undo restores text without old path; saveFileAs skips POST
  appState.isStudioServer = true;
  await openByPath('/work/doc.md', 'doc.md');
  assert.strictEqual(appState.currentPath, '/work/doc.md');
  ed.value = '# Unsaved edit';
  pushHistory(true);
  await loadPreset('runbook', 'Runbook loaded');
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentName, 'untitled.md');
  assert.strictEqual(appState.isDirty, false);
  doUndo();
  assert.strictEqual(ed.value, '# Unsaved edit', 'undo must restore pre-preset text');
  assert.strictEqual(appState.currentPath, null, 'undo must not restore old currentPath');
  fetchCalls.length = 0;
  window.showSaveFilePicker = undefined;
  await saveFile();
  assert.strictEqual(fetchCalls.filter(c => c.opts && c.opts.method === 'POST').length, 0, 'save after preset+undo must not POST to old path');

  // Studio server Save As must not POST to existing currentPath
  await openByPath('/work/doc.md', 'doc.md');
  fetchCalls.length = 0;
  await saveFileAs();
  assert.strictEqual(fetchCalls.filter(c => c.opts && c.opts.method === 'POST').length, 0, 'Save As in studio server must not POST to existing path');

  // (#81) Unsaved changes guard blocks openByPath, loadIncomingText, newDocument, loadPreset, applyOpenedFolder when cancelled
  await openByPath('/work/doc.md', 'doc.md');
  ed.value = '# Dirty content';
  markDirty(true);
  let confirmCalls = 0;
  window.confirm = () => { confirmCalls++; return false; };
  assert.strictEqual(await openByPath('/work/other.md', 'other.md'), false);
  assert.strictEqual(await loadIncomingText('drop.md', '# Dropped'), false);
  assert.strictEqual(await newDocument(), false);
  assert.strictEqual(await loadPreset('ja', 'Welcome'), false);
  const prevRoot = appState.workspaceRoot;
  assert.strictEqual(await applyOpenedFolder({ root: '/other', name: 'other', files: [{ name: 'a.md', path: '/other/a.md' }] }), false);
  assert.strictEqual(appState.workspaceRoot, prevRoot, 'cancelled applyOpenedFolder must not update workspaceRoot');
  assert.strictEqual(ed.value, '# Dirty content');
  assert.strictEqual(appState.currentPath, '/work/doc.md');
  assert.strictEqual(appState.isDirty, true);
  assert.strictEqual(confirmCalls, 5);

  // (#81) Confirming OK proceeds with switching document
  window.confirm = () => true;
  assert.strictEqual(await newDocument(), true);
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.isDirty, false);

  // (#81 M3 / #80 N4) In-flight Save As where document switches mid-await must not rebind new document's handle/path
  const hInit = makeHandle('init.md', '# Init');
  setDocument({ name: 'init.md', path: null, handle: hInit, text: '# Init', dirty: true });
  const hNew = makeHandle('new.md', '');
  let resolvePicker;
  window.showSaveFilePicker = () => new Promise(res => { resolvePicker = res; });
  const savePromise = saveFileAs();
  setDocument({ name: 'other.md', path: '/work/other.md', handle: null, text: '# Other', dirty: true });
  resolvePicker(hNew);
  await savePromise;
  assert.strictEqual(appState.currentPath, '/work/other.md', 'in-flight Save As must not overwrite switched document path');
  assert.strictEqual(appState.fileHandle, null, 'in-flight Save As must not attach old save handle to switched document');
  assert.strictEqual(appState.isDirty, true, 'in-flight Save As must not clear dirty on switched document');

  // (#81 N4) Editing during in-flight save keeps dirty=true while updating save handle on same document
  setDocument({ name: 'same.md', path: null, handle: null, text: '# V1', dirty: true });
  let resolvePicker2;
  const hSame = makeHandle('same-saved.md', '');
  window.showSaveFilePicker = () => new Promise(res => { resolvePicker2 = res; });
  const savePromise2 = saveFileAs();
  ed.value = '# V2 typed during save';
  resolvePicker2(hSame);
  await savePromise2;
  assert.strictEqual(appState.fileHandle, hSame, 'same-doc Save As updates handle');
  assert.strictEqual(appState.isDirty, true, 'typing during save must keep dirty=true');
}

async function runTauriSuite() {
  const tauriCalls = [];
  let confirmResult = true;
  let pickSaveResolver = null;
  global.window = {
    __TAURI_INTERNALS__: {
      async invoke(cmd, args) {
        tauriCalls.push({ cmd, args });
        if (cmd === 'read_text_file') return '# Desktop file';
        if (cmd === 'confirm_discard_unsaved') return confirmResult;
        if (cmd === 'pick_save_file') {
          if (pickSaveResolver) {
            return await new Promise(res => { pickSaveResolver = () => res({ name: 'saved.md', path: '/work/saved.md' }); });
          }
          return { name: 'saved.md', path: '/work/saved.md' };
        }
        return null;
      },
    },
  };
  __MODULES__

  // (c-tauri + M1) Open desktop path -> edit -> loadPreset -> undo -> save calls pick_save_file, never write_text_file
  await openByPath('/work/orig.md', 'orig.md');
  assert.strictEqual(appState.currentPath, '/work/orig.md');
  ed.value = '# Important edit';
  pushHistory(true);
  await loadPreset('ja', 'Welcome');
  assert.strictEqual(appState.currentPath, null);
  doUndo();
  assert.strictEqual(ed.value, '# Important edit');
  assert.strictEqual(appState.currentPath, null);
  tauriCalls.length = 0;
  await saveFile();
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'write_text_file'), false, 'must not overwrite orig.md');
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'pick_save_file'), true, 'must prompt pick_save_file');

  // (M-A-tauri) Event-object argument must call write_text_file, not pick_save_file
  await openByPath('/work/orig.md', 'orig.md');
  tauriCalls.length = 0;
  await saveFile({ type: 'click' });
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'write_text_file'), true, 'Tauri saveFile(MouseEvent) must write_text_file');
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'pick_save_file'), false, 'Tauri saveFile(MouseEvent) must not pick_save_file');

  // (b-native) Native openFile on Confluence .html clears currentPath and never overwrites .html
  await openByPath('/work/orig.md', 'orig.md');
  await loadIncomingText('export.html', '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>X</p></ac:rich-text-body></ac:structured-macro>');
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.currentName, 'export.md');
  tauriCalls.length = 0;
  await saveFile();
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'write_text_file'), false, 'native Confluence import must not overwrite previous or html path');
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'pick_save_file'), true);

  // (#81) Tauri syncs dirty state via set_dirty_state and prompts via confirm_discard_unsaved
  tauriCalls.length = 0;
  markDirty(true);
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'set_dirty_state' && c.args.dirty === true), true);
  confirmResult = false;
  assert.strictEqual(await openByPath('/work/other.md', 'other.md'), false);
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'confirm_discard_unsaved' && c.args.kind === 'discard'), true);
  assert.strictEqual(appState.isDirty, true);
}

(async () => {
  await runBrowserSuite();
  await runTauriSuite();
  process.stdout.write('SAVE_TARGET_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        script = harness.replace("__MODULES__", modules_src)
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_save_targets.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "SAVE_TARGET_OK")

    def test_studio_js_ime_composition_guards(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available for Studio IME runtime test")

        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        harness = r"""
__DOM_STUB__
__MODULES__

function makeKeyEvent(props) {
  return Object.assign({
    key: '', keyCode: 0, isComposing: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  }, props);
}

// 1. Editor list continuation & Tab must be ignored during IME composition
ed.value = '- item';
ed.selectionStart = ed.selectionEnd = ed.value.length;
for (const props of [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Process', keyCode: 229 },
  { key: 'Tab', isComposing: true },
  { key: 'Tab', keyCode: 229 },
]) {
  const ev = makeKeyEvent(props);
  ed.dispatch('keydown', ev);
  assert.strictEqual(ev.defaultPrevented, false, 'IME event must not be prevented in editor: ' + JSON.stringify(props));
  assert.strictEqual(ed.value, '- item', 'IME event must not mutate editor text');
}

// Non-composing Enter continues list normally
const enterOk = makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false });
ed.dispatch('keydown', enterOk);
assert.strictEqual(enterOk.defaultPrevented, true);
assert.strictEqual(ed.value, '- item\n- ');

// 2. Command palette must ignore IME Enter / Arrow / Escape
ed.value = '# Keep my document';
openCmd();
cmdIn.value = '白紙';
renderCmdList();
for (const props of [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Escape', isComposing: true },
]) {
  const ev = makeKeyEvent(props);
  cmdIn.dispatch('keydown', ev);
  document.dispatch('keydown', ev);
  assert.strictEqual(ev.defaultPrevented, false, 'IME event must not trigger palette: ' + JSON.stringify(props));
  assert.strictEqual(cmdBg.classList.contains('open'), true, 'palette must stay open during IME');
  assert.strictEqual(ed.value, '# Keep my document', 'IME Enter in palette must not run command');
}

// 3. Find / Replace inputs must ignore IME Enter & Escape
openFind(true);
findIn.value = 'Keep';
for (const props of [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Escape', isComposing: true },
]) {
  const ev = makeKeyEvent(props);
  findIn.dispatch('keydown', ev);
  repIn.dispatch('keydown', ev);
  document.dispatch('keydown', ev);
  assert.strictEqual(ev.defaultPrevented, false, 'IME event must not trigger find bar: ' + JSON.stringify(props));
  assert.strictEqual(findBar.classList.contains('open'), true, 'find bar must stay open during IME');
}

process.stdout.write('IME_GUARD_OK');
"""
        script = harness.replace("__DOM_STUB__", STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE).replace(
            "__MODULES__", modules_src
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_ime.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "IME_GUARD_OK")

    def test_studio_undo_groups_typing_by_what_was_typed_not_by_how_the_document_ends_issue_82(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        harness = r"""
__DOM_STUB__
__MODULES__
let now = 1000;
Date.now = () => now;
const typeAt = (pos, text) => {
  for (const ch of text) {
    ed.value = ed.value.slice(0, pos) + ch + ed.value.slice(pos);
    pos += ch.length;
    ed.selectionStart = ed.selectionEnd = pos;
    now += 100;
    ed.dispatch('input', {});
  }
};
const steps = start => {
  setDocument({ text: start });
  return () => hist.length;
};

// Typing a word is one step, whether or not the document ends with a newline
for (const [start, at] of [['abc', 3], ['abc\n', 3], ['abc\n', 4], ['x\n\n', 1]]) {
  const n = steps(start);
  typeAt(at, 'hello');
  assert.strictEqual(n(), 2, `typing a word in ${JSON.stringify(start)} at ${at} must be one undo step, got ${n() - 1}`);
}

// A new line starts a new step, so undo walks back line by line
for (const start of ['', 'end\n']) {
  steps(start);
  typeAt(0, 'a\nb\nc');
  const seen = [];
  while (histIdx > 0) { doUndo(); seen.push(ed.value); }
  assert.deepStrictEqual(seen, ['a\nb' + start, 'a' + start, start], `undo after typing lines into ${JSON.stringify(start)}`);
}

// A pause still ends a step
steps('');
typeAt(0, 'ab');
now += 2000;
typeAt(2, 'cd');
assert.strictEqual(hist.length, 3);
process.stdout.write('UNDO_GROUPING_OK');
"""
        script = harness.replace("__DOM_STUB__", STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE).replace(
            "__MODULES__", modules_src
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_undo.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "UNDO_GROUPING_OK")

    def test_studio_tells_the_user_with_a_notice_when_saving_opening_or_exporting_fails_issue_87(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        common = r"""
const created = [], revoked = [];
URL.createObjectURL = () => { const u = 'blob:' + created.length; created.push(u); return u; };
URL.revokeObjectURL = u => revoked.push(u);
const later = [];
const realSetTimeout = setTimeout;
const flushLater = () => { while (later.length) later.shift()(); };
"""
        browser = r"""
__DOM_STUB__
__MODULES__
__COMMON__
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  // A save into a file handle that the browser refuses
  setDocument({ name: 'a.md', text: '# A', handle: { name: 'a.md', createWritable: async () => { throw new Error('NotAllowedError: denied'); } } });
  toastEl.textContent = '';
  await runCommand('file-save');
  assert.ok(/保存に失敗/.test(toastEl.textContent), 'refused save: ' + toastEl.textContent);

  // Save As: cancelling the picker is silent, a failed write is not
  setDocument({ name: 'b.md', text: '# B' });
  window.showSaveFilePicker = async () => { const e = new Error('The user aborted a request.'); e.name = 'AbortError'; throw e; };
  toastEl.textContent = '';
  await runCommand('file-save-as');
  assert.strictEqual(toastEl.textContent, '', 'a cancelled picker says nothing');
  window.showSaveFilePicker = async () => ({ name: 'b.md', createWritable: async () => { throw new Error('disk full'); } });
  await runCommand('file-save-as');
  assert.ok(/保存に失敗.*disk full/.test(toastEl.textContent), 'failed Save As: ' + toastEl.textContent);
  window.showSaveFilePicker = undefined;

  // Opening: a picked file that cannot be read
  window.showOpenFilePicker = async () => [{ getFile: async () => { throw new Error('NotReadableError'); } }];
  toastEl.textContent = '';
  await runCommand('file-open');
  assert.ok(/開けませんでした.*NotReadableError/.test(toastEl.textContent), 'unreadable file: ' + toastEl.textContent);
  window.showOpenFilePicker = undefined;

  // Downloads free their object URL afterwards
  global.setTimeout = (fn, ms) => (ms >= 1000 ? later.push(fn) : realSetTimeout(fn, ms));
  await runCommand('file-save');
  await runCommand('file-export-html');
  global.setTimeout = realSetTimeout;
  assert.strictEqual(created.length, 2);
  flushLater();
  assert.deepStrictEqual(revoked, created, 'every download URL is revoked');
  process.stdout.write('BROWSER_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        tauri = r"""
const STUB_TAURI = true;
__DOM_STUB__
__MODULES__
__COMMON__
const fail = new Set();
window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
  if (fail.has(cmd)) throw 'permission denied: ' + cmd;
  if (cmd === 'confirm_discard_unsaved') return true;
  if (cmd === 'pick_save_file') return { name: 'n.md', path: '/w/n.md' };
  if (cmd === 'pick_save_html') return { name: 'n.html', path: '/w/n.html' };
  return null;
};
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  setDocument({ name: 'a.md', path: '/w/a.md', text: '# A', dirty: true });
  for (const [cmd, id, re] of [
    ['write_text_file', 'file-save', /保存に失敗.*permission denied/],
    ['pick_save_file', 'file-save-as', /保存に失敗.*permission denied/],
    ['pick_save_html', 'file-export-html', /書き出しに失敗.*permission denied/],
    ['pick_open_file', 'file-open', /開けませんでした.*permission denied/],
    ['pick_open_folder', 'file-open-folder', /開けませんでした.*permission denied/],
  ]) {
    fail.clear(); fail.add(cmd);
    toastEl.textContent = '';
    await runCommand(id);
    assert.ok(re.test(toastEl.textContent), `${cmd} failing must be shown, got: ${JSON.stringify(toastEl.textContent)}`);
  }
  assert.strictEqual(appState.isDirty, true, 'a failed save leaves the document dirty');
  // The unsaved-changes question itself failing is reported, and nothing is replaced
  fail.clear(); fail.add('confirm_discard_unsaved');
  toastEl.textContent = '';
  assert.strictEqual(await newDocument(), false);
  assert.ok(/確認できませんでした/.test(toastEl.textContent), toastEl.textContent);
  // Any command that throws is reported by the command runner
  COMMAND_BY_ID.get('view-doctor').run = () => { throw new Error('boom'); };
  toastEl.textContent = '';
  await runCommand('view-doctor');
  assert.ok(/boom/.test(toastEl.textContent), toastEl.textContent);
  process.stdout.write('TAURI_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        for name, src, token in (("browser", browser, "BROWSER_OK"), ("tauri", tauri, "TAURI_OK")):
            script = (
                src.replace("__DOM_STUB__", STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE)
                .replace("__MODULES__", modules_src)
                .replace("__COMMON__", common)
            )
            with tempfile.TemporaryDirectory() as td:
                p = pathlib.Path(td) / f"test_failures_{name}.js"
                p.write_text(script, encoding="utf-8")
                r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
            self.assertEqual(r.returncode, 0, f"{name}: {r.stderr[-3000:]}")
            self.assertEqual(r.stdout, token)

    def test_studio_preview_links_to_workspace_markdown_open_in_studio(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        harness_opening_workspace_md_links_after_the_unsaved_changes_question_and_refusing_the_rest_issue_109 = r"""
const STUB_TAURI = true;
__DOM_STUB__
__MODULES__
const reads = [];
window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
  if (cmd === 'read_text_file') { reads.push(args.path); return '# ' + args.path; }
  if (cmd === 'confirm_discard_unsaved') return confirmAnswer;
  return null;
};
let confirmAnswer = true;
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  for (const sep of ['/', '\\']) {
    const root = sep === '/' ? '/work/docs' : 'C:\\work\\docs';
    const P = (...xs) => [root, ...xs].join(sep);
    appState.workspaceRoot = root;
    renderSidebar([
      { name: 'README.md', path: P('README.md') },
      { name: 'guide/intro.md', path: P('guide', 'intro.md') },
      { name: 'guide/setup.markdown', path: P('guide', 'setup.markdown') },
    ], 'docs');
    setDocument({ name: 'intro.md', path: P('guide', 'intro.md'), text: '# Intro' });
    reads.length = 0;
    toastEl.textContent = '';
    assert.strictEqual(await openPreviewLink('../README.md#install'), true, sep);
    assert.deepStrictEqual(reads, [P('README.md')]);
    assert.strictEqual(appState.currentPath, P('README.md'));
    assert.strictEqual(await openPreviewLink('guide/setup.markdown'), true, sep);
    assert.strictEqual(await openPreviewLink('./../guide/./intro.md'), true, sep);
    assert.strictEqual(appState.currentPath, P('guide', 'intro.md'));
    reads.length = 0;
    for (const bad of ['../../etc/passwd.md', '/work/docs/README.md', 'missing.md', 'notes.txt', 'file:///etc/x.md', 'C:/x.md', '%2e%2e/%2e%2e/x.md', '']) {
      assert.strictEqual(await openPreviewLink(bad), false, 'must refuse ' + bad);
    }
    assert.deepStrictEqual(reads, [], 'nothing outside the workspace list is read');
    // Unsaved changes: the question is asked, and "cancel" keeps the document
    ed.value = '# Changed'; markDirty(true);
    confirmAnswer = false;
    assert.strictEqual(await openPreviewLink('setup.markdown'), false);
    assert.strictEqual(appState.currentPath, P('guide', 'intro.md'));
    confirmAnswer = true;
    markDirty(false);
  }
  // No workspace (a file opened on its own): nothing to resolve against
  appState.workspaceFiles = [];
  assert.strictEqual(await openPreviewLink('README.md'), false);
  process.stdout.write('PREVIEW_LINKS_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        script = harness_opening_workspace_md_links_after_the_unsaved_changes_question_and_refusing_the_rest_issue_109.replace(
            "__DOM_STUB__", STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE
        ).replace("__MODULES__", modules_src)
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_preview_links.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr[-3000:])
        self.assertEqual(r.stdout, "PREVIEW_LINKS_OK")

    def test_studio_external_links_ask_before_a_new_tab_in_the_browser_host(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        harness_checking_like_the_desktop_then_showing_the_full_punycode_url_one_dialog_at_a_time_cancel_first_issue_109 = r"""
__DOM_STUB__
const opened = [];
window.open = (...args) => { opened.push(args); return null; };
__MODULES__
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  const modal = document.getElementById('link-modal');
  const shown = () => document.getElementById('link-url').textContent;
  const isOpen = () => modal.classList.contains('open');
  // Accepted, in the normalized ASCII form the browser will get
  for (const [raw, want] of [
    ['https://example.com', 'https://example.com/'],
    ['HTTP://Example.COM/a?b=1#c', 'http://example.com/a?b=1#c'],
    ['https://\u0430pple.com/x', 'https://xn--pple-43d.com/x'],
    ['https://例え.テスト/資料', 'https://xn--r8jz45g.xn--zckzah/%E8%B3%87%E6%96%99'],
    ['https://ex%61mple.com/', 'https://example.com/'],
  ]) assert.deepStrictEqual(checkExternalUrl(raw), { url: want }, raw);
  // Refused, with the same reasons the desktop app gives
  const refusals = {
    '': '空',
    'javascript:alert(1)': 'http',
    'file:///etc/passwd': 'http',
    'smb://server/share': 'http',
    'data:text/html,x': 'http',
    'https:example.com': 'http',
    'http:///example.com': '接続先',
    'https://': '接続先',
    'https://user:pass@example.com/': 'ユーザー名',
    'https://example.com@evil.example/': 'ユーザー名',
    'https://example.com/\r\nx': '見えない',
    'https://example.com/a b': '見えない',
    'https://example.com/\u202Egpj.exe': '見えない',
    'https://exa\u200Bmple.com/': '見えない',
    'https://example.com\\@evil.example/': '見えない',
    ['https://example.com/' + 'a'.repeat(2029)]: '長すぎ',
    ['https://example.com/' + '資'.repeat(600)]: '長すぎ',
  };
  for (const [raw, why] of Object.entries(refusals)) {
    const r = checkExternalUrl(raw);
    assert.ok(r.error && r.error.includes(why), JSON.stringify(raw.slice(0, 40)) + ' -> ' + JSON.stringify(r));
    toastEl.textContent = '';
    openExternalLink(raw);
    assert.ok(toastEl.textContent.includes('外部リンクを開けませんでした'), toastEl.textContent);
    assert.strictEqual(isOpen(), false, raw.slice(0, 40));
  }
  assert.strictEqual(checkExternalUrl('https://example.com/' + 'a'.repeat(2028)).url.length, 2048);
  // Cancel: nothing opens
  openExternalLink('https://\u0430pple.com/x');
  assert.strictEqual(isOpen(), true);
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  // One dialog at a time: a second link while it is open is refused and changes nothing
  toastEl.textContent = '';
  openExternalLink('https://other.example/');
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  assert.ok(toastEl.textContent.includes('確認'), toastEl.textContent);
  document.getElementById('link-cancel').dispatch('click', {});
  assert.strictEqual(isOpen(), false);
  // Escape cancels too
  openExternalLink('https://example.com/esc');
  document.dispatch('keydown', { key: 'Escape', isComposing: false, keyCode: 27, preventDefault() {} });
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(opened, []);
  // 開く: exactly the shown URL, in a new tab, without opener or referrer
  openExternalLink('https://example.com/a?b=1#c');
  document.getElementById('link-open').dispatch('click', {});
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(opened, [['https://example.com/a?b=1#c', '_blank', 'noopener,noreferrer']]);
  // 開く after the dialog closed does nothing more
  document.getElementById('link-open').dispatch('click', {});
  assert.strictEqual(opened.length, 1);
  process.stdout.write('EXTERNAL_LINKS_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        script = harness_checking_like_the_desktop_then_showing_the_full_punycode_url_one_dialog_at_a_time_cancel_first_issue_109.replace(
            "__DOM_STUB__", STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE
        ).replace("__MODULES__", modules_src)
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_external_links.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr[-3000:])
        self.assertEqual(r.stdout, "EXTERNAL_LINKS_OK")

    def test_studio_command_table_drives_shortcuts_native_menu_and_palette(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available for Studio command table test")
        harness = r"""
__DOM_STUB__
__MODULES__
function key(k, props = {}) {
  const ev = Object.assign({
    key: k, code: '', keyCode: 0, isComposing: false, metaKey: false, ctrlKey: true, shiftKey: false, altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  }, props);
  document.dispatch('keydown', ev);
  return ev.defaultPrevented;
}
const ids = new Set(COMMANDS.map(c => c.id));
assert.strictEqual(ids.size, COMMANDS.length, 'command ids must be unique');

// Shortcut matching and labels
assert.ok(keyMatches('mod+shift+s', { key: 'S', metaKey: true, shiftKey: true }));
assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, shiftKey: true }), 'Shift must not be ignored for letters');
assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, altKey: true }), 'Alt must not be ignored');
assert.ok(keyMatches('mod+alt+f', { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }), 'macOS Option changes e.key');
assert.ok(!keyMatches('mod+s', { key: 'o', code: 'KeyS', ctrlKey: true }), 'a layout letter wins over the physical key');
assert.ok(keyMatches('mod++', { key: '+', ctrlKey: true, shiftKey: true }));
assert.ok(keyMatches('mod+=', { key: '=', ctrlKey: true }));
assert.strictEqual(formatKeys('mod+shift+s'), IS_MAC ? '⇧⌘S' : 'Ctrl+Shift+S');
assert.strictEqual(formatKeys('mod++'), IS_MAC ? '⌘+' : 'Ctrl++');

// Browser host: menu shortcuts are handled in JS
if (!STUB_TAURI) {
  assert.strictEqual(key('2'), true);
  assert.strictEqual(splitEl.dataset.mode, 'edit');
  assert.strictEqual(key('m', { shiftKey: true }), true, 'Doctor shortcut works in the browser too');
  assert.strictEqual(docPop.classList.contains('open'), true);
  assert.strictEqual(docBtn.getAttribute('aria-expanded'), 'true');
  // Unavailable command: no folder support in the offline playground
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('file-open-folder')), false);
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('edit-find-project')), false);
  const labels = paletteCommands().map(c => c.label);
  assert.ok(!labels.some(l => l.includes('横断検索')), 'palette must hide project search outside the desktop app');
  assert.ok(labels.includes('単一 HTML として書き出す'));
  assert.strictEqual(paletteCommands().find(c => c.label === '単一 HTML として書き出す').kbd, formatKeys('mod+shift+e'));
  // Undo shortcut is left to the text field while the palette is open
  openCmd();
  assert.strictEqual(key('z'), false);
  closeCmd();
} else {
  // Desktop host: the native menu runs menu commands, JS must not run them a second time
  assert.strictEqual(key('2'), false);
  assert.strictEqual(key('z', { shiftKey: true }), false, 'Shift+Ctrl+Z is the native Redo accelerator');
  assert.strictEqual(key('y'), true, 'Ctrl+Y has no native accelerator, so JS runs Redo');
  assert.strictEqual(key('='), false, 'Ctrl+= is the native Zoom In accelerator');
  assert.strictEqual(key('+', { shiftKey: true }), true, 'Ctrl++ has no native accelerator, so JS zooms in');
  assert.strictEqual(splitEl.dataset.mode, undefined);
  window.__dkNative.action('view-mode-preview');
  assert.strictEqual(splitEl.dataset.mode, 'preview');
  window.__dkNative.action('no-such-command');
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('edit-find-project')), true);
}
// Editor-only shortcuts have no native menu item, so they run on every host
ed.value = 'word';
ed.selectionStart = 0; ed.selectionEnd = 4;
document.activeElement = ed;
assert.strictEqual(key('b'), true);
assert.strictEqual(ed.value, '**word**');
document.activeElement = null;
assert.strictEqual(key('b'), false, 'bold shortcut only applies in the editor');
process.stdout.write('COMMANDS_OK');
"""
        modules_src = studio_js_source_in_manifest_order(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES)
        for tauri in (False, True):
            stub_tauri_line = f"const STUB_TAURI = {'true' if tauri else 'false'};\n"
            script = harness.replace(
                "__DOM_STUB__", stub_tauri_line + STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE
            ).replace("__MODULES__", modules_src)
            with self.subTest(desktop=tauri):
                r = run_node_script(node_bin, script, "test_commands.js")
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(r.stdout, "COMMANDS_OK")

    def test_studio_doctor_reads_quoted_frontmatter_like_the_cli(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        body = "\n\n".join(["This paragraph explains one small idea in plain words so the page stays long enough."] * 14)
        docs = {
            "empty_quoted_lead": '---\nlead: ""\n---\n# Title\n\n' + body + "\n",
            "quoted_lead": "---\nlead: 'A real lead'\n---\n# Title\n\n" + body + "\n",
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst docs = "
            + json.dumps(docs)
            + ";\nprocess.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, diagnoseMd(v).score]))));\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "doctor.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        js_scores = json.loads(r.stdout)
        for name, md in docs.items():
            self.assertEqual(
                js_scores[name], doc_kit.doctor.diagnose_markdown(md)[0], f"Studio Doctor score differs from dockit check for {name}"
            )
        self.assertLess(js_scores["empty_quoted_lead"], js_scores["quoted_lead"], 'lead: "" is no lead')

    def test_frontmatter_parses_alike_in_both_compilers_drops_trailing_comments_closes_only_on_a_whole_dash_line_and_skips_prose_issue_63(
        self,
    ):
        cases = {
            "comments": (
                "---\ntoc: auto      # auto (>= 2 H2s) | true | false\ndepth: simple # simple | full\n"
                "title: \"Hash # inside\" # note\nurl: https://x.y/a#frag\nlead: 'one'   # c\n---\nBody\n",
                {"toc": "auto", "depth": "simple", "title": "Hash # inside", "url": "https://x.y/a#frag", "lead": "one"},
                "Body\n",
            ),
            "trailing_text_on_fence": ("---\ntitle: T\n--- trailing\nBody\n", {}, "---\ntitle: T\n--- trailing\nBody\n"),
            "closing_fence_with_spaces": ("---\ntitle: T\n---  \nBody\n", {"title": "T"}, "Body\n"),
            "empty": ("---\n---\nBody\n", {}, "Body\n"),
            "rules_around_prose": ("---\n\nIntro\n\n---\n\nBody\n", {}, "---\n\nIntro\n\n---\n\nBody\n"),
        }
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst C = "
            + json.dumps({k: v[0] for k, v in cases.items()})
            + ";\nconst out = {};\nfor (const [k, v] of Object.entries(C)) out[k] = _splitFrontmatter(v);\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "fm.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        js = json.loads(r.stdout)
        for name, (src, meta, body) in cases.items():
            with self.subTest(name):
                self.assertEqual(doc_kit.text.parse_frontmatter(src), (meta, body), "python")
                self.assertEqual((js[name]["meta"], js[name]["body"]), (meta, body), "studio")
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "fm.md"
            src.write_text(cases["comments"][0] + "\n## A\n\nx\n\n## B\n\n:::deep\nmore\n:::\n", encoding="utf-8")
            page = doc_kit.page.build_markdown_file(src, kit_css="")
        self.assertIn('class="dk-toc"', page, "toc: auto with a comment still shows the TOC")
        self.assertIn('data-depth="simple"', page, "depth: simple with a comment still opens simple")
        comp = doc_kit.markdown.MarkdownCompiler(REPO)
        comp.compile("---\ntoc: maybe\ndepth: deep\n---\nx\n")
        self.assertEqual(
            comp.warnings,
            ["frontmatter toc: 'maybe' is not auto, true or false", "frontmatter depth: 'deep' is not simple or full"],
        )

    def test_studio_doctor_gives_the_same_score_and_findings_as_dockit_check_on_a_markdown_file_issue_52(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        long_section = "\n".join(["This line keeps the section going without any list or table at all."] * 30)
        docs = {
            p.relative_to(REPO).as_posix(): p.read_bytes().decode("utf-8")
            for p in sorted(
                [
                    *REPO.glob("docs/*.md"),
                    *REPO.glob("showcase/*.md"),
                    *(REPO / "tests" / "spec").glob("*.md"),
                    REPO / "src" / "sample.md",
                    REPO / "README.md",
                    KITCHEN_SINK,
                ]
            )
        }
        docs.update(
            {
                "long_section": "---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n" + long_section + "\n\n## Next\n",
                "long_section_ja": "# 題名\n\n## 長い節\n\n"
                + "\n".join(["箇条書きも表もない長い説明の行がここで延々と続いていきます。"] * 40)
                + "\n",
                "acronyms_ranked": "# T\n\nAAA BBB BBB CCC CCC CCC DDD DDD DDD DDD EEE EEE EEE FFF FFF FFF GGG GGG GGG AAA AAA\n",
                "acronym_after_kanji": "# T\n\n日本XYZ と 日本XYZ と 日本XYZ を使う。\n",
                "glossary_without_desc": ":::glossary\n- QQQ:\n:::\n\nQQQ QQQ QQQ here.\n",
                "bold_line_starts_paragraph": "# T\n\n**Bold** start. One. Two. Three. Four. Five.\n",
                "closing_hashes": "# T ##\n\n### Skipped ###\n",
                "tilde_fence": "# T\n\n~~~\n### not a heading\n~~~\n",
            }
        )
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst docs = "
            + json.dumps(docs)
            + ";\nprocess.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(docs).map(([k, v]) => { const d = diagnoseMd(v); return [k, [d.score, d.findings]]; }))));\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "doctor.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        js = json.loads(r.stdout)
        for name, md in docs.items():
            with self.subTest(doc=name):
                score, findings = doc_kit.doctor.diagnose_markdown(md)
                self.assertEqual(js[name], [score, [msg for _cat, msg in findings]], f"Studio Doctor differs from dockit check for {name}")

    def test_confluence_export_keeps_images_nested_and_continued_lists_a_table_after_a_paragraph_strikethrough_link_labels_and_h5_issue_70(
        self,
    ):
        md = (REPO / "tests" / "spec" / "34-confluence-common-syntax.md").read_text(encoding="utf-8")
        cf = doc_kit.confluence.markdown_to_confluence(md)
        assert_strict_confluence_xhtml(cf)
        self.assertIn('<ac:image ac:alt="Diagram"><ri:url ri:value="https://example.com/d.png" /></ac:image>', cf)
        self.assertIn('<ac:image ac:alt="Local"><ri:attachment ri:filename="shot.png" /></ac:image>', cf)
        self.assertNotIn("javascript", cf)
        self.assertNotIn("!<a", cf)
        self.assertIn(
            "<ol><li>one<ul><li>sub a</li><li>sub b</li></ul></li><li>two continued line</li><li>three after a blank</li></ol>", cf
        )
        self.assertIn("<p>A paragraph right before a table.</p>\n<table>", cf)
        self.assertIn("<s>gone</s>", cf)
        self.assertIn('<a href="https://example.com"><strong>bold</strong> link</a>', cf)
        self.assertNotIn("\x0b", cf)
        self.assertIn("<h5>Five</h5>", cf)
        self.assertIn('<ac:parameter ac:name="title">Key takeaways</ac:parameter>', cf)
        ja = doc_kit.confluence.markdown_to_confluence(":::tldr\n- 要点です\n:::\n\n日本語の文書です。\n")
        self.assertIn('<ac:parameter ac:name="title">このページでわかること</ac:parameter>', ja)

    def test_confluence_import_keeps_ordered_and_nested_lists_h5_h6_nested_macros_images_links_tasks_and_table_cells_issue_71(self):
        md = doc_kit.confluence.confluence_to_markdown(CF_HTML_EXPORT_FIXTURE.read_text(encoding="utf-8"))
        self.assertIn("##### Five\n\n###### Six", md)
        self.assertIn("1. first\n2. second\n   - b\n   - c\n3. third", md)
        self.assertIn("- a\n  - b\n  - c\n- d", md)
        self.assertIn(":::warn\nCareful.\n\nSecond line.\n:::\n\nAfter the callout.", md)
        self.assertIn("![Shot](attachments/123/shot.png)", md)
        self.assertIn("- [x] done thing\n- [ ] open thing", md)
        self.assertIn("| l1 l2 | [link](https://example.com) and `x()` |", md)
        self.assertIn('```\necho "hi" && ls\n```', md)
        self.assertNotIn("Document generated by Confluence", md)
        self.assertNotIn("Space : Runbook", md, "the export chrome (title bar, breadcrumbs, metadata) is not content")
        md2 = doc_kit.confluence.confluence_to_markdown(CF_STORAGE_SAMPLE)
        self.assertIn("See the setup page and Other.", md2)
        self.assertIn("![Diagram](https://example.com/d.png)![](shot.png)", md2)
        self.assertIn("- [x] done thing\n- [ ] open thing", md2)
        self.assertIn(":::details More\n:::info\nInner\n:::\n\nOuter tail\n:::", md2)

    def test_studio_confluence_export_and_import_match_the_cli_byte_for_byte_issue_52(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        md_docs = {
            p.relative_to(REPO).as_posix(): p.read_bytes().decode("utf-8")
            for p in sorted(
                [
                    *REPO.glob("docs/*.md"),
                    *REPO.glob("showcase/*.md"),
                    *(REPO / "tests" / "spec").glob("*.md"),
                    REPO / "src" / "sample.md",
                    REPO / "README.md",
                    KITCHEN_SINK,
                ]
            )
        }
        html_docs = {f"export:{k}": doc_kit.confluence.markdown_to_confluence(v) for k, v in md_docs.items()}
        html_docs["escaped_text_same_as_test_py_CF_ESCAPED_TEXT_issue_64"] = (
            "<h2>a &lt;b&gt; c</h2>"
            '<p>&lt;div onclick="alert(1)"&gt;x&lt;/div&gt;</p>'
            '<p>&lt;span class="x"&gt;y&lt;/span&gt; and &amp;lt;b&amp;gt; and AT&amp;amp;T and R&amp;D</p>'
            '<ac:structured-macro ac:name="info"><ac:rich-text-body>'
            '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if (a &amp;&amp; b) { x <y> }]]></ac:plain-text-body></ac:structured-macro>'
            "<p>inside &lt;em&gt;</p></ac:rich-text-body></ac:structured-macro>"
            "<pre>&lt;tag&gt; &amp;amp;</pre><p>Use <code>&lt;x&gt; &amp;amp;</code> here.</p>"
        )
        html_docs["fixture:confluence_export.html"] = (REPO / "tests" / "fixtures" / "confluence_export.html").read_text(encoding="utf-8")
        html_docs["fixture:confluence_html_export.html"] = CF_HTML_EXPORT_FIXTURE.read_text(encoding="utf-8")
        html_docs["storage_sample"] = CF_STORAGE_SAMPLE
        html_docs["exported_page"] = (
            "<html><body><h1>Title &amp; more</h1><p>First paragraph.</p><p>Second &ldquo;quoted&rdquo; paragraph&nbsp;here.</p>"
            "<h4>Small <em>heading</em></h4><pre>line 1\n  &lt;tag&gt; line 2</pre>"
            "<blockquote><p>Quoted one.</p><p>Quoted two.</p></blockquote>"
            '<div class="confluence-information-macro confluence-information-macro-warning"><p>Careful.</p></div>'
            '<p>Status <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">DONE</ac:parameter></ac:structured-macro> and <code>a &amp;&amp; b</code>.</p>'
            "<table><tr><th>K</th><th>V</th></tr><tr><td>a &amp; b</td><td>x | y</td></tr></table>"
            "<ul><li>one <b>bold</b></li><li>two</li></ul><section><span>Loose span text</span></section></body></html>"
        )
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst MD = "
            + json.dumps(md_docs)
            + ";\nconst HT = "
            + json.dumps(html_docs)
            + ";\nconst out = { to: {}, from: {} };\n"
            + "for (const [k, v] of Object.entries(MD)) out.to[k] = toConfluence(v);\n"
            + "for (const [k, v] of Object.entries(HT)) out.from[k] = fromConfluence(v);\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "confluence.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        js = json.loads(r.stdout)
        for name, md in md_docs.items():
            with self.subTest(export=name):
                self.assertEqual(
                    js["to"][name], doc_kit.confluence.markdown_to_confluence(md), f"Studio Confluence export differs for {name}"
                )
        for name, cf in html_docs.items():
            with self.subTest(import_=name):
                self.assertEqual(
                    js["from"][name], doc_kit.confluence.confluence_to_markdown(cf), f"Studio Confluence import differs for {name}"
                )

    def _run_async_probe_body_in_headless_chrome_playground_returning_out(
        self, async_probe_body: str, head_js: str = "", observe_preview: bool = True
    ) -> dict:
        node_bin = shutil.which("node")
        browser = doc_kit.pdf._find_browser()
        require = browser_is_required()
        if not node_bin or not browser:
            if require:
                self.fail(f"DOCKIT_REQUIRE_BROWSER=1 but node={node_bin!r} browser={browser!r}")
            self.skipTest("Node.js or a Chromium-family browser is not available")
        with tempfile.TemporaryDirectory() as td:
            tdp = pathlib.Path(td)
            out_pg = tdp / "studio.html"
            r = run_cli("playground", "-o", str(out_pg))
            self.assertEqual(r.returncode, 0, r.stderr)
            page = out_pg.read_text(encoding="utf-8")
            if observe_preview:
                kit_open = page.index('<script id="kit-js" type="text/plain">')
                kit_close = page.index("</script>", kit_open)
                page = page[:kit_close] + PREVIEW_INJECTED_SCRIPT_WITH_PAGE_SCRIPT_PRIVILEGES_ANSWERING_PROBE_MESSAGES + page[kit_close:]
            head = (
                "<script>window.__dkErrors = []; addEventListener('error', e => window.__dkErrors.push(String(e.message)));"
                + ANIMATION_FRAMES_AS_SHORT_TIMERS_BECAUSE_HEADLESS_VIRTUAL_TIME_PAINTS_ONE_FRAME_JS
                + head_js
                + "</script>"
            )
            page = page.replace("<head>", "<head>" + head, 1)
            probe = (
                "<script>\n(async () => {\n"
                + STUDIO_PAGE_PROBE_HELPERS_OPENING_AN_ASYNC_FUNCTION_BODY
                + async_probe_body
                + "\n  out.errors = window.__dkErrors;\n  clearInterval(partial);\n  document.documentElement.dataset.probe = JSON.stringify(out);\n"
                + "})().catch(e => { clearInterval(window.__probePartial); document.documentElement.dataset.probe = JSON.stringify({ crash: String(e && e.stack || e) }); });\n</script>"
            )
            idx = page.rindex("</body>")
            page = page[:idx] + probe + page[idx:]
            (tdp / "probe.html").write_text(page, encoding="utf-8")
            cmd = [
                browser,
                "--headless=new",
                "--disable-gpu",
                f"--user-data-dir={tdp / 'profile'}",
                "--no-first-run",
                "--no-default-browser-check",
                "--virtual-time-budget=30000",
                "--window-size=1280,900",
                KEEP_SANDBOXED_PREVIEW_IN_PROCESS_SO_VIRTUAL_TIME_DELIVERS_ITS_MESSAGES_ORIGINS_STAY_APART,
                "--dump-dom",
                (tdp / "probe.html").as_uri(),
            ]
            if os.environ.get("CI"):
                cmd.insert(1, "--no-sandbox")
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            m = re.search(r'data-probe="([^"]*)"', r.stdout)
            if not m and not require and chromium_blocked_by_os_sandbox(r.stderr):
                self.skipTest("Headless Chromium blocked by OS sandbox")
            self.assertIsNotNone(m, f"no probe result in dumped DOM; stderr: {r.stderr[-2000:]}")
            res = json.loads(html.unescape(m.group(1)))
            self.assertNotIn("crash", res, res.get("crash"))
            self.assertNotIn("unfinished", res, f"probe ran out of time: {res}")
            self.assertEqual(res.get("errors"), [])
            return res

    def test_studio_preview_is_an_opaque_sandbox_that_still_syncs_in_headless_chrome(self):
        desktop_stand_in_with_a_tauri_bridge_and_app_data_in_local_storage_js = (
            "window.__dkInvoked = [];"
            "window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => { window.__dkInvoked.push([cmd, args]);"
            " return cmd === 'confirm_discard_unsaved' || cmd === 'open_external_url' ? true : null; } };"
            "try { localStorage.setItem('dk-app-secret', 'TOPSECRET'); } catch (_) {}"
        )
        body = r"""
  const doc = '# Sandbox probe\n\n## Tasks\n\n- [ ] first\n- [ ] second\n\n[ext](https://example.com) [rel](other.md) [frag](#tasks)\n\n'
    + Array.from({ length: 80 }, (_, i) => `Paragraph ${i} with enough words to wrap and fill the preview pane.`).join('\n\n') + '\n';
  type(doc);
  let st = await ask('state', null, r => r.h1 === 'Sandbox probe');
  out.rendered = Boolean(st);
  out.sandboxAttr = pv.getAttribute('sandbox');
  out.attack = await ask('attack');

  // Links: external and relative ones are stopped in the preview and reported to the app; an
  // external one goes to the desktop bridge as written (#109), and neither window navigates
  const appUrl = location.href;
  await ask('click', 'a[href="https://example.com"]');
  await wait(50);
  out.bridgeExternal = window.__dkInvoked.filter(([cmd]) => cmd === 'open_external_url');
  out.toastExternal = document.getElementById('toast').textContent;
  out.appStayed = location.href === appUrl;
  await ask('click', 'a[href="other.md"]');
  await wait(50);
  out.toastRelative = document.getElementById('toast').textContent;
  await ask('click', 'a[href="#tasks"]');
  // (headless virtual time paints no frames, so a smooth scroll is asked for but never animates)
  st = await ask('state', null, r => r.scrolledWith);
  out.fragmentScroll = st && st.scrolledWith;
  out.stayedOnPage = Boolean(st) && st.gen === out.attack.gen;

  // Scroll sync: the editor drives the preview by message
  ed.scrollTop = ed.scrollHeight;
  ed.dispatchEvent(new Event('scroll'));
  st = await ask('state', null, r => r.max > 0 && r.scrollY >= r.max * 0.9);
  out.scrolledToEnd = Boolean(st);
  ed.scrollTop = 0;
  ed.dispatchEvent(new Event('scroll'));
  st = await ask('state', null, r => r.scrollY === 0);
  out.scrolledToTop = Boolean(st);

  // Checklist: a tick survives a full preview reload, and is kept in memory, not in storage
  await ask('click', 'input[data-chk]');
  st = await ask('state', null, r => r.checks[0] === true);
  out.ticked = Boolean(st);
  const gen = st && st.gen;
  type(doc + '\n:::deep more\ndetail\n:::\n');
  st = await ask('state', null, r => r.gen !== gen);
  out.reloaded = Boolean(st);
  out.tickAfterReload = st && st.checks;
  out.countAfterReload = st && st.count;
  out.appStorageKeys = Object.keys(localStorage).sort();
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(
            body, head_js=desktop_stand_in_with_a_tauri_bridge_and_app_data_in_local_storage_js
        )
        self.assertTrue(res["rendered"], res)
        self.assertNotIn("allow-same-origin", res["sandboxAttr"])
        attack = res["attack"]
        for key in ("parentDoc", "parentTauri", "parentStorage"):
            self.assertTrue(attack[key].startswith("blocked:"), f"preview script reached the app: {key}={attack[key]!r}")
        self.assertNotEqual(attack["storage"], "TOPSECRET")
        self.assertEqual(attack["origin"], "null")
        self.assertTrue(attack["evalRan"].startswith("blocked:"), attack["evalRan"])
        self.assertEqual(attack["inlineHandlerRan"], "0")
        self.assertEqual(attack["scriptWithoutNonceRan"], "0")
        self.assertEqual(res["bridgeExternal"], [["open_external_url", {"url": "https://example.com"}]])
        self.assertTrue(res["appStayed"])
        self.assertIn("画面遷移", res["toastRelative"])
        self.assertEqual(json.loads(res["fragmentScroll"]), {"behavior": "smooth", "block": "start"}, "#109: TOC jumps scroll smoothly")
        self.assertTrue(res["stayedOnPage"])
        self.assertTrue(res["scrolledToEnd"])
        self.assertTrue(res["scrolledToTop"])
        self.assertTrue(res["ticked"])
        self.assertTrue(res["reloaded"])
        self.assertEqual(res["tickAfterReload"], [True, False])
        self.assertIn("1 / 2", res["countAfterReload"])
        self.assertEqual(res["appStorageKeys"], ["dk-app-secret"])

    def test_studio_external_link_asks_then_opens_a_new_tab_in_headless_chrome(self):
        window_open_recorder_js = "window.__dkOpened = []; window.open = (...a) => { window.__dkOpened.push(a); return null; };"
        probe_whole_url_in_studios_dialog_cancel_focused_only_open_opens_a_new_tab_nothing_navigates_issue_109 = r"""
  const doc = '# Links\n\n[ext](https://\u0430pple.com/a?b=1#c) [mail](mailto:a@example.com) [frag](#links)\n';
  type(doc);
  let st = await ask('state', null, r => r.h1 === 'Links');
  const gen = st && st.gen;
  const appUrl = location.href;
  const modal = document.getElementById('link-modal');
  await ask('click', 'a[href^="https://"]');
  await until(() => modal.classList.contains('open'), 40);
  out.dialogOpen = modal.classList.contains('open');
  out.shownUrl = document.getElementById('link-url').textContent;
  out.title = document.getElementById('link-title').textContent;
  out.focused = document.activeElement && document.activeElement.id;
  out.openedBeforeAnswer = window.__dkOpened.length;
  document.getElementById('link-cancel').click();
  out.closedByCancel = !modal.classList.contains('open');
  out.openedAfterCancel = window.__dkOpened.length;
  await ask('click', 'a[href^="https://"]');
  await until(() => modal.classList.contains('open'), 40);
  document.getElementById('link-open').click();
  out.opened = window.__dkOpened;
  out.closedByOpen = !modal.classList.contains('open');
  await ask('click', 'a[href^="mailto:"]');
  await wait(50);
  out.toastMail = document.getElementById('toast').textContent;
  out.dialogForMail = modal.classList.contains('open');
  st = await ask('state');
  out.previewStayed = Boolean(st) && st.gen === gen;
  out.appStayed = location.href === appUrl;
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(
            probe_whole_url_in_studios_dialog_cancel_focused_only_open_opens_a_new_tab_nothing_navigates_issue_109,
            head_js=window_open_recorder_js,
        )
        self.assertTrue(res["dialogOpen"], res)
        self.assertEqual(res["shownUrl"], "https://xn--pple-43d.com/a?b=1#c")
        self.assertEqual(res["title"], "外部リンクを開きますか？")
        self.assertEqual(res["focused"], "link-cancel")
        self.assertEqual(res["openedBeforeAnswer"], 0)
        self.assertTrue(res["closedByCancel"])
        self.assertEqual(res["openedAfterCancel"], 0)
        self.assertEqual(res["opened"], [["https://xn--pple-43d.com/a?b=1#c", "_blank", "noopener,noreferrer"]])
        self.assertTrue(res["closedByOpen"])
        self.assertIn("画面遷移", res["toastMail"], "a non-http(s) link is refused with a notice")
        self.assertFalse(res["dialogForMail"], "a non-http(s) link is refused without the dialog")
        self.assertTrue(res["previewStayed"])
        self.assertTrue(res["appStayed"])

    def test_studio_preview_patches_body_edits_in_place_and_reloads_on_other_changes_so_the_page_script_stays_current_issue_84(self):
        body = r"""
  const doc = (badge, title, tip, heading, para) => `---\nbadge: ${badge}\n---\n# ${title}\n\n## ${heading}\n\n- [ ] first\n- [ ] second\n\n${para} uses the API.\n\n## Notes\n\nMore text.\n\n:::glossary\n- API | interface: ${tip}\n:::\n`;
  type(doc('v1', 'Old title', 'OLD description', 'Tasks', 'Plain words'));
  let st = await ask('state', null, r => r.h1 === 'Old title');
  out.rendered = Boolean(st);
  await ask('click', 'input[data-chk]');
  st = await ask('state', null, r => r.checks[0] === true && r.count.startsWith('1 / 2'));
  const gen = st && st.gen;

  // Body edit: patched in place (same page), the checklist still counts and still listens
  type(doc('v1', 'Old title', 'OLD description', 'Tasks', 'Edited words'));
  st = await ask('state', null, r => r.text.includes('Edited words'));
  out.patchedInPlace = Boolean(st) && st.gen === gen;
  out.afterPatch = st && { checks: st.checks, count: st.count, pct: st.pct };
  await ask('click', 'input[data-chk]:not(:checked)');
  st = await ask('state', null, r => r.checks[1] === true);
  out.afterSecondTick = st && { checks: st.checks, count: st.count, pct: st.pct };

  // A badge is not a typing edit: the page is rebuilt, and the ticks come back from Studio's memory
  type(doc('v2', 'Old title', 'OLD description', 'Tasks', 'Edited words'));
  st = await ask('state', null, r => r.gen !== gen);
  out.badge = st && st.badge;
  out.ticksKept = st && st.checks;
  const gen2 = st && st.gen;

  // Title, glossary text and headings: what the page script shows follows them
  type(doc('v2', 'New title', 'NEW description', 'Chores', 'Edited words'));
  st = await ask('state', null, r => r.h1 === 'New title');
  out.title = st && st.title;
  out.titlePatchedInPlace = Boolean(st) && st.gen === gen2;
  await ask('click', 'main .dk-term');
  st = await ask('state', null, r => r.balloon.length > 0);
  out.balloon = st && st.balloon;
  st = await ask('search', 'chores');
  out.search = st && st.results;
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(body)
        self.assertTrue(res["rendered"], res)
        self.assertTrue(res["patchedInPlace"], res)
        self.assertEqual(res["afterPatch"], {"checks": [True, False], "count": "1 / 2 done", "pct": "50%"})
        self.assertEqual(res["afterSecondTick"], {"checks": [True, True], "count": "2 / 2 done", "pct": "100%"})
        self.assertEqual(res["title"], "New title")
        self.assertTrue(res["titlePatchedInPlace"], "typing in a heading must not reload the preview")
        self.assertIn("v2", res["badge"])
        self.assertEqual(res["ticksKept"], [True, True])
        self.assertIn("NEW description", res["balloon"])
        self.assertIn("Chores", res["search"])

    def test_studio_find_and_slash_menu_follow_wrapped_lines_not_line_numbers_in_headless_chrome_issue_85(self):
        body = r"""
  const para = i => `Paragraph ${i} ` + 'with many words that wrap over several visual lines in the editor pane '.repeat(6);
  const target = 40;
  const doc = '# Wrapping\n\n' + Array.from({ length: 60 }, (_, i) => i === target ? 'ZQXV target ' + para(i) : para(i)).join('\n\n') + '\n';
  type(doc);
  await wait(100);
  // Where the target line really is: the editor itself laid out with the text before it
  const lh = parseFloat(getComputedStyle(ed).lineHeight);
  const padBottom = parseFloat(getComputedStyle(ed).paddingBottom);
  const lineBottomAt = (text, pos) => { const keep = ed.value; ed.value = text.slice(0, pos) + '​'; const y = ed.scrollHeight - padBottom; ed.value = keep; return y; };
  const pos = doc.indexOf('ZQXV');
  const bottom = lineBottomAt(doc, pos);
  out.lineCountGuess = doc.slice(0, pos).split('\n').length * lh;
  out.realBottom = bottom;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
  const findIn = document.getElementById('find-in');
  findIn.value = 'ZQXV';
  findIn.dispatchEvent(new Event('input'));
  await wait(50);
  out.findVisible = ed.scrollTop <= bottom - lh && bottom <= ed.scrollTop + ed.clientHeight;
  out.findView = [ed.scrollTop, ed.clientHeight];
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

  // The slash menu opens just under the line the caret is on
  const slashDoc = doc.slice(0, pos) + '/\n\n' + doc.slice(pos);
  const slashBottom = lineBottomAt(slashDoc, pos + 1);
  ed.value = slashDoc;
  ed.selectionStart = ed.selectionEnd = pos + 1;
  ed.scrollTop = slashBottom - 300;
  ed.dispatchEvent(new Event('input'));
  await wait(50);
  const menu = document.getElementById('slash-menu');
  const caretBottom = slashBottom - ed.scrollTop;
  out.slashOpen = menu.classList.contains('open');
  out.slashTop = parseFloat(menu.style.top);
  out.caretBottom = caretBottom;
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(body, observe_preview=False)
        self.assertGreater(res["realBottom"], res["lineCountGuess"] * 2, f"the fixture must wrap: {res}")
        self.assertTrue(res["findVisible"], res)
        self.assertTrue(res["slashOpen"], res)
        self.assertLess(abs(res["slashTop"] - res["caretBottom"]), 12, res)

    def test_studio_ui_has_no_keyboard_trap_honest_aria_roles_and_keyboard_resizers_and_dialogs_in_headless_chrome_issue_89(self):
        head_js = "window.__TAURI_INTERNALS__ = { invoke: async cmd => (cmd === 'confirm_discard_unsaved' ? true : null) };"
        body = r"""
  const $ = id => document.getElementById(id);
  const key = (el, k, o = {}) => { const e = new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, o)); el.dispatchEvent(e); return e.defaultPrevented; };
  const active = () => document.activeElement;
  type('# A11y\n\nText\n');

  // 1. Tab indents in the editor, but Esc then Tab leaves it (WCAG 2.1.2)
  ed.focus();
  out.tabIndents = key(ed, 'Tab');
  key(ed, 'Escape');
  out.escTabLeaves = !key(ed, 'Tab');
  out.edDescribed = Boolean(ed.getAttribute('aria-describedby') && $(ed.getAttribute('aria-describedby')));

  // 2. Every text field has a name of its own, not just a placeholder
  out.unnamedFields = [...document.querySelectorAll('input:not([type=file]), textarea')].filter(el => el.getAttribute('aria-hidden') !== 'true' && !el.getAttribute('aria-label') && !el.labels?.length && !el.getAttribute('aria-labelledby')).map(el => el.id);

  // 3. The resizers are focusable separators with a value, moved by arrow keys
  const split = $('split-handle');
  out.splitFocusable = split.tabIndex === 0;
  const v0 = Number(split.getAttribute('aria-valuenow'));
  split.focus();
  key(split, 'ArrowLeft');
  const v1 = Number(split.getAttribute('aria-valuenow'));
  out.splitMoved = v1 < v0 && document.getElementById('st-split').style.getPropertyValue('--split-ratio') === v1 + '%';
  out.splitRange = [split.getAttribute('aria-valuemin'), split.getAttribute('aria-valuemax')];
  const side = $('side-handle');
  out.sideFocusable = side.tabIndex === 0 && side.hasAttribute('aria-valuenow');

  // 4. Menus: ArrowDown opens and focuses the first item, arrows move, Esc returns to the trigger
  const trig = $('btn-export-menu');
  trig.focus();
  key(trig, 'ArrowDown');
  const items = () => [...$('export-menu').querySelectorAll('[role=menuitem]')].filter(b => !b.hidden);
  out.menuOpen = $('export-menu').classList.contains('open') && trig.getAttribute('aria-expanded') === 'true';
  out.menuFirstFocused = active() === items()[0];
  key(active(), 'ArrowDown');
  out.menuSecondFocused = active() === items()[1];
  key(active(), 'ArrowUp'); key(active(), 'ArrowUp');
  out.menuWrapped = active() === items()[items().length - 1];
  key(active(), 'Escape');
  out.menuClosedToTrigger = !$('export-menu').classList.contains('open') && active() === trig;
  out.strayMenuChildren = [...document.querySelectorAll('[role=menu] > *')].filter(el => !['menuitem', 'presentation', 'separator', 'none'].includes(el.getAttribute('role'))).length;

  // 5. Side tabs: a tablist with a tabpanel, moved by arrow keys
  $('btn-side').click();
  const tabs = [$('tab-files'), $('tab-search')];
  out.tabpanel = $(tabs[0].getAttribute('aria-controls'))?.getAttribute('role') || '';
  tabs[0].focus();
  key(tabs[0], 'ArrowRight');
  out.tabMoved = active() === tabs[1] && tabs[1].getAttribute('aria-selected') === 'true' && tabs[1].tabIndex === 0 && tabs[0].tabIndex === -1;
  key(tabs[1], 'ArrowLeft');

  // 6. Dialogs keep focus inside and give it back when closed
  ed.focus();
  $('btn-cmd').click();
  const dlg = document.querySelector('#cmd-palette [role=dialog]');
  const inDlg = () => dlg.contains(active());
  const focusables = [...dlg.querySelectorAll('button, input')].filter(el => !el.hidden && el.offsetParent);
  focusables[focusables.length - 1].focus();
  key(active(), 'Tab');
  out.paletteWraps = active() === focusables[0];
  focusables[0].focus();
  key(active(), 'Tab', { shiftKey: true });
  out.paletteWrapsBack = active() === focusables[focusables.length - 1];
  key(active(), 'Escape');
  out.paletteRestored = !$('cmd-palette').classList.contains('open') && active() === ed;
  // Chosen from the export menu: the item is gone once the menu closes, so focus returns to the menu button
  trig.focus();
  key(trig, 'ArrowDown');
  const cfBtn = document.querySelector('[data-cmd="file-import-confluence"]');
  cfBtn.focus();
  cfBtn.click();
  out.cfFocused = active() === $('cf-in');
  $('cf-apply').focus();
  key(active(), 'Tab');
  out.cfTrapped = active() === $('cf-in');
  key(active(), 'Escape');
  out.cfRestored = !$('cf-modal').classList.contains('open') && active() === trig;

  // 7. Slash menu: options of a listbox, the active one named to assistive tech by the editor
  ed.focus();
  ed.value = '# A11y\n\n/';
  ed.selectionStart = ed.selectionEnd = ed.value.length;
  ed.dispatchEvent(new Event('input'));
  const opts = [...$('slash-menu').children];
  out.slashOptions = opts.length > 0 && opts.every(o => o.getAttribute('role') === 'option' && o.id);
  out.slashActive = ed.getAttribute('aria-activedescendant') === opts.find(o => o.getAttribute('aria-selected') === 'true')?.id;
  key(ed, 'Escape');
  out.slashCleared = !ed.hasAttribute('aria-activedescendant');

  // 8. A key hint on the highlighted menu row stays readable (WCAG AA 4.5:1)
  const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
  const over = (top, bottom) => { const a = top[3] ?? 1; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)); };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  trig.click();
  const row = items().find(b => b.querySelector('.st-kbd'));
  row.classList.add('active');
  const kbd = row.querySelector('.st-kbd');
  const menuBg = rgb(getComputedStyle($('export-menu')).backgroundColor);
  const bg = over(rgb(getComputedStyle(kbd).backgroundColor), over(rgb(getComputedStyle(row).backgroundColor), menuBg));
  out.kbdContrast = Math.round(ratio(rgb(getComputedStyle(kbd).color), bg) * 100) / 100;
  const sub = items().find(b => b.querySelector('.st-menu-sub'));
  sub.classList.add('active');
  out.subContrast = Math.round(ratio(rgb(getComputedStyle(sub.querySelector('.st-menu-sub')).color), over(rgb(getComputedStyle(sub).backgroundColor), menuBg)) * 100) / 100;
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(body, head_js=head_js, observe_preview=False)
        self.assertTrue(res["tabIndents"], res)
        self.assertTrue(res["escTabLeaves"], res)
        self.assertTrue(res["edDescribed"], res)
        self.assertEqual(res["unnamedFields"], [])
        self.assertTrue(res["splitFocusable"] and res["splitMoved"], res)
        self.assertEqual(res["splitRange"], ["22", "78"])
        self.assertTrue(res["sideFocusable"], res)
        for k in ("menuOpen", "menuFirstFocused", "menuSecondFocused", "menuWrapped", "menuClosedToTrigger"):
            self.assertTrue(res[k], (k, res))
        self.assertEqual(res["strayMenuChildren"], 0)
        self.assertEqual(res["tabpanel"], "tabpanel")
        self.assertTrue(res["tabMoved"], res)
        for k in ("paletteWraps", "paletteWrapsBack", "paletteRestored", "cfFocused", "cfTrapped", "cfRestored"):
            self.assertTrue(res[k], (k, res))
        for k in ("slashOptions", "slashActive", "slashCleared"):
            self.assertTrue(res[k], (k, res))
        self.assertGreaterEqual(res["kbdContrast"], 4.5)
        self.assertGreaterEqual(res["subContrast"], 4.5)

    def test_studio_refused_clipboard_and_folder_dropped_on_the_browser_build_both_fall_back_clearly_in_headless_chrome_issue_88(self):
        body = r"""
  const $ = id => document.getElementById(id);
  type('# Copy me\n\nBody text\n');
  await wait(100);
  ed.focus();
  window.__dkNative.action('file-copy-confluence');
  await until(() => $('copy-modal').classList.contains('open'), 40);
  const area = $('copy-out');
  out.copyDialog = $('copy-modal').classList.contains('open');
  out.copyText = area.value.slice(0, 40);
  out.copySelected = document.activeElement === area && area.selectionStart === 0 && area.selectionEnd === area.value.length;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  out.copyClosed = !$('copy-modal').classList.contains('open') && document.activeElement === ed;

  const drop = new Event('drop', { cancelable: true, bubbles: true });
  Object.defineProperty(drop, 'dataTransfer', { value: {
    items: [{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true, isFile: false, name: 'docs' }) }],
    files: [{ name: 'docs', text: () => Promise.reject(new Error('NotFoundError: A requested file or directory could not be found')) }],
  } });
  const before = ed.value;
  window.dispatchEvent(drop);
  await wait(50);
  out.folderToast = $('toast').textContent;
  out.docKept = ed.value === before;
"""
        webkit_refusing_clipboard_write_without_a_user_gesture_js = (
            "Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => "
            "Promise.reject(new DOMException('The request is not allowed by the user agent', 'NotAllowedError')) } });"
        )
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(
            body, head_js=webkit_refusing_clipboard_write_without_a_user_gesture_js, observe_preview=False
        )
        self.assertTrue(res["copyDialog"], res)
        self.assertTrue(res["copyText"].startswith("<h1>Copy me</h1>"), res)
        self.assertTrue(res["copySelected"], res)
        self.assertTrue(res["copyClosed"], res)
        self.assertIn("フォルダ", res["folderToast"])
        self.assertNotIn("NotFoundError", res["folderToast"])
        self.assertTrue(res["docKept"])

    def _chromium_browser_or_skip(self) -> str:
        browser = doc_kit.pdf._find_browser()
        if browser:
            return browser
        if browser_is_required():
            self.fail("DOCKIT_REQUIRE_BROWSER=1 but no Chromium-family browser was found")
        self.skipTest("a Chromium-family browser is not available")

    def _dump_probe_dataset_in_headless_chrome(self, browser: str, work_dir: pathlib.Path, page: str, os_prefers_light: bool) -> dict:
        (work_dir / "probe.html").write_text(page, encoding="utf-8")
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            f"--user-data-dir={work_dir / 'profile'}",
            "--no-first-run",
            "--no-default-browser-check",
            f"--blink-settings=preferredColorScheme={1 if os_prefers_light else 0}",
            "--virtual-time-budget=5000",
            "--dump-dom",
            (work_dir / "probe.html").as_uri(),
        ]
        if os.environ.get("CI"):
            cmd.insert(1, "--no-sandbox")
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        m = re.search(r'data-probe="([^"]*)"', out.stdout)
        if not m and not browser_is_required() and chromium_blocked_by_os_sandbox(out.stderr):
            self.skipTest("Headless Chromium blocked by OS sandbox")
        self.assertIsNotNone(m, out.stderr[-1500:])
        return json.loads(html.unescape(m.group(1)))

    def test_page_theme_follows_the_os_through_css_alone_until_the_reader_picks_one_in_headless_chrome_issue_92(self):
        browser = self._chromium_browser_or_skip()
        probe = (
            "<script>(() => { const R = document.documentElement, th = document.querySelector('[data-toggle-theme]');"
            "const now = () => ({ bg: getComputedStyle(R).getPropertyValue('--bg-canvas').trim(), scheme: getComputedStyle(R).colorScheme,"
            " attr: R.getAttribute('data-theme') || '', pressed: th ? th.getAttribute('aria-pressed') : null, label: th ? th.textContent : null });"
            "const o = { start: now() }; if (th && window.__click) { th.click(); o.after = now(); o.stored = localStorage.getItem('dk-theme'); }"
            "R.dataset.probe = JSON.stringify(o); })();</script>"
        )
        dark, light = "#111214", "#f7f8fa"
        with tempfile.TemporaryDirectory() as td:
            tdp = pathlib.Path(td)
            (tdp / "p.md").write_text("# Title\n\nHello world, in English.\n", encoding="utf-8")
            r = run_cli("html", str(tdp / "p.md"), "-o", str(tdp / "p.html"))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = (tdp / "p.html").read_text(encoding="utf-8")

            def run(os_light: bool, scripts: bool, stored: str = "", click: bool = False) -> dict:
                page = built if scripts else re.sub(r"<script\b[\s\S]*?</script>", "", built)
                head = "<script>" + (f"localStorage.setItem('dk-theme', '{stored}');" if stored else "localStorage.clear();")
                head += f"window.__click = {str(click).lower()};</script>"
                page = page.replace("<head>", "<head>" + head, 1) if scripts else page
                page = page.replace("</body>", probe + "</body>", 1)
                return self._dump_probe_dataset_in_headless_chrome(browser, tdp, page, os_prefers_light=os_light)

            without_script_the_os_decides_through_css_alone = "without script the OS decides, through CSS alone"
            self.assertEqual(run(os_light=True, scripts=False)["start"]["bg"], light, without_script_the_os_decides_through_css_alone)
            self.assertEqual(run(os_light=True, scripts=False)["start"]["scheme"], "light", without_script_the_os_decides_through_css_alone)
            self.assertEqual(run(os_light=False, scripts=False)["start"]["bg"], dark, without_script_the_os_decides_through_css_alone)
            button_starts_from_what_is_shown_and_a_click_picks_the_other = (
                "with script and no stored choice the button starts from what is shown; a click picks the other"
            )
            res = run(os_light=True, scripts=True, click=True)
            self.assertEqual(
                res["start"],
                {"bg": light, "scheme": "light", "attr": "", "pressed": "true", "label": "Dark"},
                button_starts_from_what_is_shown_and_a_click_picks_the_other,
            )
            self.assertEqual(
                res["after"],
                {"bg": dark, "scheme": "dark", "attr": "dark", "pressed": "false", "label": "Light"},
                button_starts_from_what_is_shown_and_a_click_picks_the_other,
            )
            self.assertEqual(res["stored"], "dark", button_starts_from_what_is_shown_and_a_click_picks_the_other)
            res = run(os_light=False, scripts=True, click=True)
            self.assertEqual(
                res["start"],
                {"bg": dark, "scheme": "dark", "attr": "", "pressed": "false", "label": "Light"},
                button_starts_from_what_is_shown_and_a_click_picks_the_other,
            )
            self.assertEqual(
                (res["after"]["bg"], res["after"]["attr"], res["stored"]),
                (light, "light", "light"),
                button_starts_from_what_is_shown_and_a_click_picks_the_other,
            )
            a_stored_choice_wins_over_the_os = "a stored choice wins over the OS, either way"
            self.assertEqual(run(os_light=True, scripts=True, stored="dark")["start"]["bg"], dark, a_stored_choice_wins_over_the_os)
            res = run(os_light=False, scripts=True, stored="light")["start"]
            self.assertEqual((res["bg"], res["pressed"], res["label"]), (light, "true", "Dark"), a_stored_choice_wins_over_the_os)

    def test_print_styles_show_closed_details_and_print_one_light_palette_in_headless_chrome_issue_91(self):
        browser = self._chromium_browser_or_skip()
        css = (REPO / "doc_kit" / "assets" / "kit.css").read_text(encoding="utf-8")
        print_at = css.index("@media print{")
        print_rules = css[print_at + len("@media print{") : css.rindex("}")]
        self.assertIn(".dk-main details::details-content{content-visibility:visible}", print_rules)
        probe = (
            "<script>(() => { const R = document.documentElement, body = document.querySelector('.dk-details-body');"
            "R.dataset.probe = JSON.stringify({ shown: body.checkVisibility(), scheme: getComputedStyle(R).colorScheme,"
            " bg: getComputedStyle(R).getPropertyValue('--bg-canvas').trim() }); })();</script>"
        )
        with tempfile.TemporaryDirectory() as td:
            tdp = pathlib.Path(td)
            (tdp / "p.md").write_text("# Title\n\nShown.\n\n:::details Answer\nHidden until opened.\n:::\n", encoding="utf-8")
            r = run_cli("html", str(tdp / "p.md"), "-o", str(tdp / "p.html"))
            self.assertEqual(r.returncode, 0, r.stderr)
            built = (tdp / "p.html").read_text(encoding="utf-8")

            def run(print_rules_applied_on_screen_to_measure: bool, theme: str) -> dict:
                page = re.sub(r"<script\b[\s\S]*?</script>", "", built)
                page = page.replace("<html ", f'<html data-theme="{theme}" ', 1) if theme else page
                print_style = "<style>" + print_rules + "</style></head>"
                page = page.replace("</head>", print_style, 1) if print_rules_applied_on_screen_to_measure else page
                page = page.replace("</body>", probe + "</body>", 1)
                return self._dump_probe_dataset_in_headless_chrome(browser, tdp, page, os_prefers_light=True)

            self.assertFalse(
                run(print_rules_applied_on_screen_to_measure=False, theme="")["shown"], "on screen a closed details stays closed"
            )
            for theme in ("", "light", "dark"):
                self.assertEqual(
                    run(print_rules_applied_on_screen_to_measure=True, theme=theme),
                    {"shown": True, "scheme": "light", "bg": "#ffffff"},
                    theme,
                )

    def _assert_bundle_without_a_const_declared_twice_and_index_html_preview_bridge_parse_as_javascript(self, node_bin: str):
        with tempfile.TemporaryDirectory() as td:
            tdp = pathlib.Path(td)
            r = run_cli("playground", "-o", str(tdp / "studio.html"))
            self.assertEqual(r.returncode, 0, r.stderr)
            page = (tdp / "studio.html").read_text(encoding="utf-8")
            concatenated_bundle = re.findall(r"<script>([\s\S]*?)</script>", page)[-1]
            preview_bridge_from_index_html = re.search(r'<script id="pv-bridge" type="text/plain">([\s\S]*?)</script>', page).group(1)
            for name, src in (("bundle.js", concatenated_bundle), ("bridge.js", preview_bridge_from_index_html)):
                (tdp / name).write_text(src, encoding="utf-8")
                chk = subprocess.run([node_bin, "--check", str(tdp / name)], capture_output=True, text=True, timeout=30)
                self.assertEqual(chk.returncode, 0, f"{name}: {chk.stderr}")

    def test_studio_bundle_parses_and_boots_in_headless_chrome(self):
        node_bin = shutil.which("node")
        if node_bin:
            self._assert_bundle_without_a_const_declared_twice_and_index_html_preview_bridge_parse_as_javascript(node_bin)

        probe_boot_then_command_table_drives_buttons_shortcuts_and_palette = r"""
  out.ready = document.documentElement.dataset.studioReady || '';
  const key = (k, o = {}) => document.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, ctrlKey: true, bubbles: true, cancelable: true }, o)));
  key('k');
  out.paletteOpen = document.getElementById('cmd-palette').classList.contains('open');
  const items = [...document.querySelectorAll('#cmd-list [data-cmd-i]')].map(b => b.textContent);
  out.paletteItems = items.length;
  out.paletteHasProjectSearch = items.some(t => t.includes('横断検索'));
  key('Escape', { ctrlKey: false });
  out.paletteClosed = !document.getElementById('cmd-palette').classList.contains('open');
  key('2');
  out.modeAfterKey = document.getElementById('st-split').dataset.mode;
  document.querySelector('[data-cmd="view-mode-split"]').click();
  out.modeAfterClick = document.getElementById('st-split').dataset.mode;
  // What the user sees: an author style such as .st-btn { display: inline-flex } would beat [hidden]
  const gone = el => el.hidden && getComputedStyle(el).display === 'none';
  out.folderButtonsHidden = [...document.querySelectorAll('[data-cmd="file-open-folder"]')].every(gone);
  out.searchTabHidden = gone(document.getElementById('tab-search'));
  key('m', { shiftKey: true });
  out.doctorOpen = document.getElementById('doc-pop').classList.contains('open');
  const st = await ask('state', null, r => r.h1 && r.text.length > 0);
  out.previewRendered = Boolean(st);
"""
        res = self._run_async_probe_body_in_headless_chrome_playground_returning_out(
            probe_boot_then_command_table_drives_buttons_shortcuts_and_palette
        )
        self.assertEqual(res["ready"], "1")
        self.assertTrue(res["paletteOpen"])
        self.assertGreaterEqual(res["paletteItems"], 10)
        self.assertFalse(res["paletteHasProjectSearch"])
        self.assertTrue(res["paletteClosed"])
        self.assertEqual(res["modeAfterKey"], "edit")
        self.assertEqual(res["modeAfterClick"], "split")
        self.assertTrue(res["folderButtonsHidden"])
        self.assertTrue(res["searchTabHidden"])
        self.assertTrue(res["doctorOpen"])
        self.assertTrue(res["previewRendered"])

    def test_studio_js_blocks_all_dangerous_uri_schemes(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        compiler_src = (REPO / "doc_kit" / "studio" / "js" / "compiler.js").read_text(encoding="utf-8")
        md = (
            "# URI Check\n\n"
            "[js](javascript:alert(1))\n"
            "[JS](  JaVaScRiPt:alert(1))\n"
            "[vb](vbscript:msgbox(1))\n"
            "[dt](data:text/html,<script>alert(1)</script>)\n"
            "[fl](file:///etc/passwd)\n"
            "![ijs](javascript:alert(2))\n"
            "![ivb](vbscript:msgbox(2))\n"
            "![idt](data:text/html,<svg onload=alert(1)>)\n"
            "![ifl](file:///etc/shadow)\n"
        )
        harness = (
            STUDIO_JS_PREAMBLE
            + compiler_src
            + "\nconst res = compileMd("
            + json.dumps(md)
            + ");\n"
            + "process.stdout.write(res.bodyHtml);\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_uri.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        out = r.stdout
        attrs = re.findall(r'(?:href|src)="([^"]*)"', out, flags=re.I)
        self.assertGreaterEqual(len(attrs), 9)
        for attr in attrs:
            low = attr.strip().lower()
            self.assertFalse(low.startswith(DANGEROUS_URI_SCHEMES), f"Studio JS leaked dangerous URI scheme: {attr!r}")

    def test_desktop_localstorage_never_stores_drafts_or_paths(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        compiler_src = (REPO / "doc_kit" / "studio" / "js" / "compiler.js").read_text(encoding="utf-8")
        preview_src = (REPO / "doc_kit" / "studio" / "js" / "preview.js").read_text(encoding="utf-8")
        app_src = (REPO / "doc_kit" / "studio" / "js" / "app.js").read_text(encoding="utf-8")
        boot_src = studio_boot_source(app_src)
        harness = (
            "const assert = require('assert');\n"
            + STUDIO_JS_PREAMBLE
            + r"""
const store = new Map([
  ['dk-studio-draft', 'LEGACY CONFIDENTIAL DRAFT'],
  ['dk-last-folder', '/secret/client/folder'],
]);
const setCalls = [];
global.localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { setCalls.push([k, v]); store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
};
global.window = { __TAURI_INTERNALS__: { invoke: async () => null }, addEventListener() {} };
global.location = { protocol: 'tauri:' };
global.performance = { now: () => 0 };
global.Blob = class { constructor(parts) { this.size = String(parts[0] || '').length; } };
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
const IS_TAURI = true;
const STUDIO_TOKEN = '';
const PRESETS = { ja: '# Default' };
const ed = { value: '# Secret M&A memo', selectionStart: 0, scrollHeight: 100, clientHeight: 100, scrollTop: 0, addEventListener() {} };
const pv = { contentWindow: null, srcdoc: '', clientHeight: 100 };
const stat = { textContent: '' };
const statPos = { textContent: '' };
const statCount = { textContent: '' };
const docBtn = { textContent: '', classList: { toggle() {} } };
const docTitle = { textContent: '' };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const envBadge = { textContent: '' };
const syncBtn = { setAttribute() {}, textContent: '', addEventListener() {} };
const secEl = { hidden: true };
global.document = { documentElement: { dataset: {} }, getElementById: (id) => (id === 'stat-sec' ? secEl : null) };
const appState = {
  lastHtml: '',
  syncScroll: false,
  scrollRaf: 0,
  pvLoaded: false,
  pvSig: '',
  currentName: 'secret.md',
  currentPath: '/secret/client/repo/memo.md',
  workspaceRoot: '/secret/client/repo',
};
function refreshFindMatches() {}
function showToast() {}
function setDocument(opts) { ed.value = opts.text; render(); }
async function tauriInvoke() { return null; }
async function applyOpenedFolder() {}
__COMPILER_SRC__
__PREVIEW_SRC__
__BOOT_SRC__
setTimeout(() => {
  assert.strictEqual(store.has('dk-studio-draft'), false, 'desktop startup must purge dk-studio-draft');
  assert.strictEqual(store.has('dk-last-folder'), false, 'desktop startup must purge dk-last-folder');
  ed.value = '# Top-Secret Confidential Board Memo';
  render();
  assert.strictEqual(store.has('dk-studio-draft'), false, 'desktop render must never write dk-studio-draft');
  for (const [k, v] of setCalls) {
    const sv = String(v);
    assert.notStrictEqual(k, 'dk-studio-draft', 'must not write dk-studio-draft');
    assert.notStrictEqual(k, 'dk-last-folder', 'must not write dk-last-folder');
    assert.strictEqual(sv.includes('Confidential'), false, 'draft content leaked into localStorage: ' + k);
    assert.strictEqual(sv.includes('/secret/client'), false, 'filesystem path leaked into localStorage: ' + k);
    assert.strictEqual(sv.includes('memo.md'), false, 'document path leaked into localStorage: ' + k);
  }
  process.stdout.write('DESKTOP_STORAGE_OK');
}, 20);
"""
        )
        script = harness.replace("__COMPILER_SRC__", compiler_src).replace("__PREVIEW_SRC__", preview_src).replace("__BOOT_SRC__", boot_src)
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_desktop_storage.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "DESKTOP_STORAGE_OK")

    def test_python_and_studio_js_shared_sanitization_parity(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")

        shared_md = (
            "# Parity Check\n\n"
            ":::glossary\n"
            "- ParityTerm: closes </script> safely, and <!-- <script> too\n"
            ":::\n\n"
            "Use ParityTerm and links: "
            "[a](javascript:alert(1)) "
            "[b](  JaVaScRiPt:alert(2)) "
            "[c](vbscript:msgbox(1)) "
            "[d](data:text/html,<script>1</script>) "
            "[e](file:///etc/passwd) "
            "[ok](https://example.com)\n\n"
            "Images: ![a](javascript:alert`1`) ![b]( JaVaScRiPt:x) ![c](vbscript:x) ![d](data:text/html,hi) "
            "![e](file:///etc/passwd) ![ok](data:image/png;base64,iVBORw0KGgo=)\n"
        )
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "parity.md"
            src.write_text(shared_md, encoding="utf-8")
            kit_css = (REPO / "doc_kit" / "assets" / "kit.css").read_text(encoding="utf-8").strip()
            py_html = doc_kit.page.build_markdown_file(src, kit_css=kit_css)

            compiler_src = STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            js_harness = STUDIO_JS_PREAMBLE + compiler_src + "\nprocess.stdout.write(compileMd(" + json.dumps(shared_md) + ").fullHtml);\n"
            js_path = pathlib.Path(td) / "parity.js"
            js_path.write_text(js_harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(js_path)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        js_html = r.stdout

        image_srcs = {}
        for label, html_out in (("python", py_html), ("studio_js", js_html)):
            hrefs = re.findall(r'<a[^>]*\bhref="([^"]*)"', html_out, flags=re.I)
            self.assertIn("https://example.com", hrefs, f"{label} dropped legitimate link")
            image_srcs[label] = re.findall(r'<img[^>]*\bsrc="([^"]*)"', html_out, flags=re.I)
            self.assertEqual(len(image_srcs[label]), 6, f"{label} lost an image")
            for href in hrefs + image_srcs[label][:-1]:
                low = re.sub(r"[\x00-\x20]+", "", href).lower()
                self.assertFalse(low.startswith(DANGEROUS_URI_SCHEMES), f"{label} leaked dangerous URI scheme: {href!r}")
            m = re.search(r'<script\s+id="dk-data"\s+type="application/json">([\s\S]*?)</script>', html_out)
            self.assertIsNotNone(m, f"{label} missing dk-data island")
            raw_island = m.group(1)
            self.assertNotIn("<", raw_island, f"{label} left a raw '<' in the dk-data island (#64)")
            try:
                parsed = json.loads(raw_island)
            except json.JSONDecodeError as exc:
                self.fail(f"{label} produced invalid dk-data JSON (unescaped </script>?): {exc}")
            self.assertIn(
                "closes </script> safely, and <!-- <script> too", json.dumps(parsed, ensure_ascii=False), f"{label} lost glossary text"
            )
        self.assertEqual(image_srcs["python"], image_srcs["studio_js"], "both compilers neutralize the same image sources")

    def test_studio_preview_messages_are_checked_and_narrow(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        compiler_src = STUDIO_COMPILER_JS.read_text(encoding="utf-8")
        preview_src = (REPO / "doc_kit" / "studio" / "js" / "preview.js").read_text(encoding="utf-8")
        links_src = (REPO / "doc_kit" / "studio" / "js" / "links.js").read_text(encoding="utf-8")
        harness_studio_hears_only_its_opaque_preview_frames_messages_of_a_known_shape = (
            "const assert = require('assert');\n"
            + STUDIO_JS_PREAMBLE
            + r"""
const toasts = [];
function showToast(msg) { toasts.push(msg); }
function refreshFindMatches() {}
const IS_TAURI = true;
const invoked = [];
let bridgeAnswer = () => true;
const tauriInvoke = async (cmd, args) => { invoked.push([cmd, args]); return bridgeAnswer(); };
const errorText = e => (e && typeof e === 'object' && e.message ? e.message : String(e));
global.performance = { now: () => 0 };
global.Blob = class { constructor(parts) { this.size = String(parts[0] || '').length; } };
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
const stored = [];
global.localStorage = { getItem: () => null, setItem: (k, v) => stored.push([k, v]), removeItem() {} };
let onMessage = null;
global.window = { addEventListener: (t, fn) => { if (t === 'message') onMessage = fn; } };
global.document = { getElementById: id => (id === 'pv-bridge' ? { textContent: '/*bridge*/' } : null) };
const ed = { value: '# Title\n\n## Features\n\nBody', selectionStart: 0, scrollHeight: 300, clientHeight: 100, scrollTop: 100, addEventListener() {} };
const stat = { textContent: '' };
const statPos = { textContent: '' };
const statCount = { textContent: '' };
const docBtn = { textContent: '', classList: { toggle() {} } };
const docTitle = { textContent: '' };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const syncBtn = { setAttribute() {}, textContent: '', addEventListener() {} };
const appState = { lastHtml: '', syncScroll: true, scrollRaf: 0, pvLoaded: false, pvSig: '', pvSession: '', pvScrollY: 0, currentName: 'README.md' };
const posted = [];
const frameWin = { postMessage: (m, o) => posted.push([m, o]) };
const pv = { contentWindow: frameWin, srcdoc: '', clientHeight: 100 };

__COMPILER_SRC__
__PREVIEW_SRC__
__LINKS_SRC__
const PV_BRIDGE_SOURCE = __PV_BRIDGE_SOURCE__;

(async () => {

assert.strictEqual(typeof onMessage, 'function', 'preview.js must listen for messages');
render();
const doc1 = pv.srcdoc;
const session1 = appState.pvSession;
assert.ok(/^[0-9a-f]{32}$/.test(session1), 'per-load session id');
const csp = doc1.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
assert.ok(csp, 'the preview carries its own CSP');
const scriptSrc = csp[1].split(';').map(x => x.trim()).find(x => x.startsWith('script-src'));
assert.ok(/^script-src 'nonce-[0-9a-f]{32}'$/.test(scriptSrc), 'scripts run by nonce only: ' + scriptSrc);
const nonce = scriptSrc.match(/nonce-([0-9a-f]+)/)[1];
const scripts = [...doc1.matchAll(/<script([^>]*)>/g)].map(m => m[1]).filter(a => !/type="application\/json"/.test(a));
assert.strictEqual(scripts.length, 2, 'bridge + page script: ' + scripts);
for (const a of scripts) assert.ok(a.includes(`nonce="${nonce}"`), 'every script has the nonce: ' + a);
assert.ok(doc1.includes(`data-session="${session1}"`) && doc1.includes('/*bridge*/'), 'bridge is injected with the session id');
assert.ok(doc1.indexOf('Content-Security-Policy') < doc1.indexOf('<style'), 'CSP comes before any content');

const from = (data, o = {}) => onMessage(Object.assign({ data, source: frameWin, origin: 'null' }, o));
const msg = (type, extra = {}) => Object.assign({ dk: 'pv', s: appState.pvSession, type }, extra);

// Ignored: another window, a non-opaque origin, a stale or missing session, an unknown shape
from(msg('ready'), { source: {} });
from(msg('ready'), { origin: 'http://127.0.0.1:8000' });
from(Object.assign(msg('ready'), { s: 'stale' }));
from({ type: 'ready' });
from('ready');
from(null);
from(msg('link', { href: 'https://example.com' }), { source: {} });
assert.strictEqual(appState.pvLoaded, false);
assert.deepStrictEqual(toasts, []);
assert.deepStrictEqual(posted, []);

// ready -> loaded, and the editor's scroll position is sent along
from(msg('ready'));
assert.strictEqual(appState.pvLoaded, true);
assert.deepStrictEqual(posted.map(([m, o]) => [m.type, m.s, o]), [['scroll', session1, '*']]);
assert.strictEqual(posted[0][0].ratio, 0.5);

// Same shape of page -> a patch message, not a reload
ed.value = '# Title\n\n## Features\n\nBody changed';
render();
assert.strictEqual(pv.srcdoc, doc1, 'no reload for a body edit');
assert.strictEqual(posted[1][0].type, 'patch');
assert.ok(posted[1][0].main.includes('Body changed'));

// Links are reported, never followed. An http(s) link goes to the desktop bridge as written (Rust
// checks it and asks); every other scheme stays refused here and never reaches the bridge (#109)
const tick = () => new Promise(r => setTimeout(r, 0));
from(msg('link', { href: 'https://example.com/a?b=1#c' }));
from(msg('link', { href: 'HTTP://Example.com' }));
from(msg('link', { href: 'other.md' }));
from(msg('link', { href: 'javascript:alert(1)' }));
from(msg('link', { href: 'file:///etc/passwd' }));
from(msg('link', { href: 'smb://server/share' }));
from(msg('link', { href: 42 }));
await tick();
assert.deepStrictEqual(invoked, [
  ['open_external_url', { url: 'https://example.com/a?b=1#c' }],
  ['open_external_url', { url: 'HTTP://Example.com' }],
]);
assert.strictEqual(toasts.length, 4, toasts.join(' | '));
for (const t of toasts) assert.ok(t.includes('画面遷移'), t);
// A refusal or failure from Rust is shown, with its reason
toasts.length = 0;
bridgeAnswer = () => { throw 'ユーザー名やパスワードを含む URL は開けません'; };
from(msg('link', { href: 'https://user:pw@example.com/' }));
await tick();
assert.strictEqual(toasts.length, 1);
assert.ok(toasts[0].includes('外部リンクを開けませんでした') && toasts[0].includes('ユーザー名'), toasts[0]);
// An over-long link arrives one character past the limit (the bridge never cuts it to a shorter,
// different URL) and is refused before the bridge
assert.ok(/href\.slice\(0, 2049\)/.test(PV_BRIDGE_SOURCE), 'the preview bridge keeps the overflow visible');
invoked.length = 0; toasts.length = 0;
from(msg('link', { href: 'https://example.com/' + 'a'.repeat(2029) }));
await tick();
assert.deepStrictEqual(invoked, []);
assert.ok(toasts[0].includes('長すぎます'), toasts[0]);

// The page script's settings live in memory: only its own keys, bounded, never in localStorage
from(msg('store', { key: 'dk-theme', value: 'light' }));
from(msg('store', { key: 'dk-chk:srcdoc:Title', value: '{"cl-1-0":true}' }));
from(msg('store', { key: 'dk-studio-draft', value: 'pwned' }));
from(msg('store', { key: 'dk-ed-size', value: '99' }));
from(msg('store', { key: 'dk-theme2', value: 'x' }));
from(msg('store', { key: 'dk-scale', value: 'x'.repeat(70000) }));
from(msg('store', { key: 'dk-depth', value: 7 }));
assert.deepStrictEqual(stored, [], 'nothing reaches localStorage');

// A new page (different shape) gets a new session; the old one is no longer heard
ed.value = '# Title\n\n## Features\n\nBody\n\n## More\n\nText';
render();
assert.notStrictEqual(pv.srcdoc, doc1);
assert.notStrictEqual(appState.pvSession, session1);
assert.strictEqual(appState.pvLoaded, false);
const store = JSON.parse(pv.srcdoc.match(/data-store="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.deepStrictEqual(store, { 'dk-theme': 'light', 'dk-chk:srcdoc:Title': '{"cl-1-0":true}' });
const nToasts = toasts.length;
from(Object.assign(msg('link', { href: 'other.md' }), { s: session1 }));
assert.strictEqual(toasts.length, nToasts, 'messages of the previous page are ignored');

// Print goes to the page as a message; before the page is ready nothing is sent
assert.strictEqual(postToPreview({ type: 'print' }), false);
from(msg('ready'));
assert.strictEqual(postToPreview({ type: 'print' }), true);
assert.strictEqual(posted[posted.length - 1][0].type, 'print');
process.stdout.write('PREVIEW_MESSAGES_OK');
})().catch(e => { console.error(e); process.exit(1); });
"""
        )
        page_src = (REPO / "doc_kit" / "studio" / "index.html").read_text(encoding="utf-8")
        bridge_src = page_src[
            page_src.index('<script id="pv-bridge"') : page_src.index("</script>", page_src.index('<script id="pv-bridge"'))
        ]
        script = (
            harness_studio_hears_only_its_opaque_preview_frames_messages_of_a_known_shape.replace("__COMPILER_SRC__", compiler_src)
            .replace("__PREVIEW_SRC__", preview_src)
            .replace("__LINKS_SRC__", links_src)
            .replace("__PV_BRIDGE_SOURCE__", json.dumps(bridge_src))
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_preview_messages.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "PREVIEW_MESSAGES_OK")

    def test_studio_js_compiler_terminates_and_matches_cli_on_stray_colons(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")

        compiler_src = STUDIO_COMPILER_JS.read_text(encoding="utf-8")
        presets_src = (REPO / "doc_kit" / "studio" / "js" / "presets.js").read_text(encoding="utf-8")
        palette_src = (REPO / "doc_kit" / "studio" / "js" / "palette.js").read_text(encoding="utf-8")
        sn_match = re.search(r"const SNIPPETS = \{[\s\S]*?\n\};", palette_src)
        self.assertIsNotNone(sn_match)

        harness_all_4_studio_functions_finish_within_250ms_on_stray_colons_and_every_preset_with_every_snippet_at_eof = (
            "const assert = require('assert');\n"
            "const vm = require('vm');\n"
            + STUDIO_JS_PREAMBLE
            + presets_src
            + "\n"
            + sn_match.group(0)
            + "\n"
            + r"""
const ctx = vm.createContext({ KIT_CSS, KIT_JS, esc, visW });
vm.runInContext(__COMPILER_SRC_JSON__, ctx, { timeout: 1000 });

const cases = [
  ['stray_colons', ':::'],
  ['colons_space', '::: '],
  ['four_colons', '::::'],
  ['colons_num', ':::123'],
  ['colons_jp', ':::日本語'],
  ['colons_code', ':::`code`'],
  ['colons_dash', ':::-'],
  ['colons_bang', ':::!'],
  ['colons_brace', ':::{'],
  ['colons_colon_name', ':::tldr:'],
  ['para_stray_para', 'para\n:::\npara'],
  ['jp_stray_block', ':::日本語\nx\n:::'],
  ['extra_close', ':::info\nhello\n:::\n:::'],
  ['fence_swallows_open', '```\n:::info\n```\n:::\n'],
];

// Also verify every preset ends with a newline and never hangs when any toolbar snippet is inserted at EOF or on :::
for (const [pk, md] of Object.entries(PRESETS)) {
  assert.ok(md.endsWith('\n'), `preset ${pk} must end with a trailing newline`);
  for (const [sk, sn] of Object.entries(SNIPPETS)) {
    const rep = sn[0] + sn[1] + sn[2];
    cases.push([`preset_${pk}_eof_${sk}`, md + rep]);
    cases.push([`preset_${pk}_on_close_${sk}`, md.trimEnd() + rep]);
  }
}

for (const [name, input] of cases) {
  ctx.__IN__ = input;
  for (const fn of ['diagnoseMd', 'compileMd', 'toConfluence', 'fromConfluence']) {
    try {
      vm.runInContext(`${fn}(__IN__)`, ctx, { timeout: 250 });
    } catch (err) {
      throw new Error(`Studio JS ${fn} failed/hung on case "${name}": ${err.message}`);
    }
  }
}

// Return rendered bodyHtml for CLI parity checks
ctx.__P1__ = 'para\n:::\npara';
ctx.__P2__ = ':::日本語\nx\n:::';
const parityOut = {
  p1: vm.runInContext('compileMd(__P1__).bodyHtml', ctx, { timeout: 250 }),
  p2: vm.runInContext('compileMd(__P2__).bodyHtml', ctx, { timeout: 250 }),
};
process.stdout.write(JSON.stringify(parityOut));
"""
        )
        script = harness_all_4_studio_functions_finish_within_250ms_on_stray_colons_and_every_preset_with_every_snippet_at_eof.replace(
            "__COMPILER_SRC_JSON__", json.dumps(compiler_src)
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "test_termination.js"
            p.write_text(script, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        studio_bodies_of_stray_colon_paragraphs = json.loads(r.stdout)

        for key, md in (("p1", "para\n:::\npara"), ("p2", ":::日本語\nx\n:::")):
            _, py_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(md)
            self.assertEqual(
                studio_bodies_of_stray_colon_paragraphs[key].strip(),
                py_body.strip(),
                f"Python CLI and Studio JS diverged on {md!r}",
            )

    def test_bom_crlf_and_cr_normalization_parity_without_mutating_source(self):
        base_md = (
            "---\ntitle: BOM Title\nlead: Summary line.\n---\n\n# Heading\n\nBody paragraph.\n\n:::warn Heads up\nCheck details.\n:::\n"
        )
        sample_md = (REPO / "src" / "sample.md").read_text(encoding="utf-8").replace("\r\n", "\n")
        base_cf = doc_kit.confluence.markdown_to_confluence("# T\n\npara one\nline two\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\n- x\n- y\n")

        def make_variants(txt: str) -> dict:
            return {
                "lf": txt,
                "crlf": txt.replace("\n", "\r\n"),
                "cr": txt.replace("\n", "\r"),
                "bom_lf": "\ufeff" + txt,
                "bom_crlf": "\ufeff" + txt.replace("\n", "\r\n"),
                "bom_cr": "\ufeff" + txt.replace("\n", "\r"),
            }

        variants = make_variants(base_md)
        diag_variants = make_variants(sample_md)
        cf_variants = make_variants(base_cf)
        edge_nul_bom = "\x00\ufeff---\ntitle: Edge\n---\n# H\n"
        edge_double_bom = "\ufeff\ufeff# H\n"

        self._assert_every_python_entrypoint_normalizes_bom_crlf_and_cr_alike(variants, diag_variants, cf_variants)
        self._assert_python_strips_a_nul_before_a_bom_and_repeated_leading_boms(edge_nul_bom, edge_double_bom)
        self._assert_dockit_html_leaves_the_bom_source_bytes_on_disk_untouched(variants["bom_crlf"])

        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS BOM/CR parity test")

        compiler_src = STUDIO_COMPILER_JS.read_text(encoding="utf-8")
        harness_every_studio_entrypoint_normalizes_bom_crlf_and_cr_alike = (
            "const assert = require('assert');\n"
            + STUDIO_JS_PREAMBLE
            + compiler_src
            + "\nconst VARIANTS = "
            + json.dumps(variants)
            + ";\nconst DIAG_VARIANTS = "
            + json.dumps(diag_variants)
            + ";\nconst CF_VARIANTS = "
            + json.dumps(cf_variants)
            + ";\nconst EDGE_NUL_BOM = "
            + json.dumps(edge_nul_bom)
            + ";\nconst EDGE_DOUBLE_BOM = "
            + json.dumps(edge_double_bom)
            + ";\n"
            + r"""
const refCompile = compileMd(VARIANTS.lf);
const refCf = toConfluence(VARIANTS.lf);
const refDiag = diagnoseMd(DIAG_VARIANTS.lf);
const refImp = fromConfluence(CF_VARIANTS.lf);

for (const [name, text] of Object.entries(VARIANTS)) {
  const before = text;
  const c = compileMd(text);
  assert.strictEqual(text, before, `compileMd must not alter input string (${name})`);
  assert.strictEqual(c.bodyHtml, refCompile.bodyHtml, `JS bodyHtml mismatch for ${name}`);
  assert.strictEqual(c.header, refCompile.header, `JS header mismatch for ${name}`);
  assert.ok(!c.bodyHtml.includes('\ufeff') && !c.bodyHtml.includes('\r'), `BOM/CR leaked in bodyHtml (${name})`);
  assert.ok(!c.bodyHtml.includes('title: BOM Title'), `frontmatter leaked in bodyHtml (${name})`);
  const cf = toConfluence(text);
  assert.strictEqual(cf, refCf, `JS toConfluence mismatch for ${name}`);
  assert.ok(!cf.includes('\ufeff') && !cf.includes('\r'), `BOM/CR leaked in Confluence (${name})`);
}
for (const [name, text] of Object.entries(DIAG_VARIANTS)) {
  assert.deepStrictEqual(diagnoseMd(text), refDiag, `JS diagnoseMd mismatch for ${name}`);
}
for (const [name, rawCf] of Object.entries(CF_VARIANTS)) {
  const imp = fromConfluence(rawCf);
  assert.strictEqual(imp, refImp, `JS fromConfluence mismatch for ${name}`);
  assert.ok(!imp.includes('\ufeff') && !imp.includes('\r'), `BOM/CR leaked in fromConfluence (${name})`);
}
const edgeC = compileMd(EDGE_NUL_BOM);
assert.ok(!edgeC.bodyHtml.includes('title: Edge'), 'NUL+BOM frontmatter must not leak in JS');
const dblC = compileMd(EDGE_DOUBLE_BOM);
assert.strictEqual(dblC.title, 'H', 'repeated BOM must be stripped before H1 in JS');
assert.ok(!dblC.header.includes('\ufeff') && !dblC.bodyHtml.includes('\ufeff'), 'repeated BOM must not leak in JS');
assert.ok(VARIANTS.bom_crlf.startsWith('\ufeff'), 'original BOM input must remain intact');
"""
        )
        r = run_node_script(node_bin, harness_every_studio_entrypoint_normalizes_bom_crlf_and_cr_alike, "test_bom_cr.js")
        self.assertEqual(r.returncode, 0, r.stderr)

    def _assert_every_python_entrypoint_normalizes_bom_crlf_and_cr_alike(self, variants, diag_variants, cf_variants):
        ref_meta, ref_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(variants["lf"])
        ref_cf = doc_kit.confluence.markdown_to_confluence(variants["lf"])
        ref_doc = doc_kit.doctor.diagnose_markdown(diag_variants["lf"])
        ref_imp = doc_kit.confluence.confluence_to_markdown(cf_variants["lf"])
        self.assertEqual(ref_meta.get("title"), "BOM Title")
        self.assertEqual(ref_meta.get("lead"), "Summary line.")

        for name, text in variants.items():
            meta, body = doc_kit.markdown.MarkdownCompiler(REPO).compile(text)
            self.assertEqual(meta, ref_meta, f"Python frontmatter mismatch for {name}")
            self.assertEqual(body, ref_body, f"Python HTML body mismatch for {name}")
            self.assertNotIn("\ufeff", body, f"BOM leaked into HTML for {name}")
            self.assertNotIn("\r", body, f"CR leaked into HTML for {name}")
            self.assertEqual(doc_kit.confluence.markdown_to_confluence(text), ref_cf, f"Python Confluence mismatch for {name}")
        for name, text in diag_variants.items():
            self.assertEqual(doc_kit.doctor.diagnose_markdown(text), ref_doc, f"Python doctor mismatch for {name}")
        for name, raw_cf in cf_variants.items():
            imp = doc_kit.confluence.confluence_to_markdown(raw_cf)
            self.assertEqual(imp, ref_imp, f"Python confluence_to_markdown mismatch for {name}")
            self.assertNotIn("\ufeff", imp)
            self.assertNotIn("\r", imp)

    def _assert_python_strips_a_nul_before_a_bom_and_repeated_leading_boms(self, edge_nul_bom: str, edge_double_bom: str):
        edge_meta, edge_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(edge_nul_bom)
        self.assertEqual(edge_meta.get("title"), "Edge")
        self.assertNotIn("title: Edge", edge_body)
        _, dbl_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(edge_double_bom)
        self.assertNotIn("\ufeff", dbl_body)
        self.assertIn("<h1", dbl_body)

    def _assert_dockit_html_leaves_the_bom_source_bytes_on_disk_untouched(self, bom_crlf_text: str):
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "bom.md"
            out = pathlib.Path(td) / "bom.html"
            raw_bytes = bom_crlf_text.encode("utf-8")
            self.assertTrue(raw_bytes.startswith(b"\xef\xbb\xbf"))
            src.write_bytes(raw_bytes)
            r_build = run_cli("html", str(src), "-o", str(out))
            self.assertEqual(r_build.returncode, 0, r_build.stderr)
            built = out.read_text(encoding="utf-8")
            self.assertIn("<title>BOM Title</title>", built)
            self.assertNotIn("\ufeff", built)
            self.assertEqual(src.read_bytes(), raw_bytes, "dockit html must not modify source BOM bytes on disk")

    def test_studio_js_divergence_from_python_only_shrinks(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS parity")
        import difflib

        baseline_path = REPO / "tests" / "fixtures" / "studio-parity-baseline.json"
        differing_studio_tags_per_document_baseline_issue_52 = json.loads(baseline_path.read_text(encoding="utf-8"))
        docs = sorted([*REPO.glob("docs/*.md"), *REPO.glob("showcase/*.md"), REPO / "src" / "sample.md", REPO / "README.md", KITCHEN_SINK])
        inputs = {p.relative_to(REPO).as_posix(): p.read_bytes().decode("utf-8") for p in docs}
        self.assertEqual(
            sorted(differing_studio_tags_per_document_baseline_issue_52),
            sorted(inputs),
            "the baseline covers exactly the repository's documents",
        )

        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) out[k] = compileMd(md).bodyHtml;\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "parity.js"
            p.write_text(harness, encoding="utf-8")
            r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        js = json.loads(r.stdout)

        def tags(fragment: str) -> list:
            return re.split(r"(?=<)", re.sub(r">\s+<", "><", fragment.strip()))

        measured = {}
        for rel, md in inputs.items():
            _meta, py_body = doc_kit.markdown.MarkdownCompiler((REPO / rel).parent).compile(md)
            ops = difflib.SequenceMatcher(None, tags(py_body), tags(js[rel]), autojunk=False).get_opcodes()
            measured[rel] = sum(max(i2 - i1, j2 - j1) for op, i1, i2, j1, j2 in ops if op != "equal")
        grew = {
            k: (differing_studio_tags_per_document_baseline_issue_52[k], v)
            for k, v in measured.items()
            if v > differing_studio_tags_per_document_baseline_issue_52[k]
        }
        self.assertEqual(grew, {}, "Studio JS drifted further from the Python compiler (baseline, now)")
        shrank = {
            k: (differing_studio_tags_per_document_baseline_issue_52[k], v)
            for k, v in measured.items()
            if v < differing_studio_tags_per_document_baseline_issue_52[k]
        }
        self.assertEqual(
            shrank,
            {},
            f"divergence went down: lower {baseline_path.name} to the new numbers in the same change, so a fixed divergence never comes back",
        )

    def test_long_repeated_brackets_without_a_closing_bracket_compile_in_linear_time_in_both_compilers_issue_110(self):
        n = 20000
        inputs = {
            "cdata": "<![CDATA[" * n,
            "kbd-two-lines": "[[" * n + "\n" + "[[" * n,
            "bracket": "[" * n + "\n" + "[" * n,
            "image": "![" * n + "\n" + "![" * n,
            "footnote": "[^" * n + "\n" + "[^" * n,
            "image-no-alt": "![](" * n + "\n" + "![](" * n,
            "list-of-brackets": "- [" * n,
            "import-anchor": '<a href="' * n,
        }
        bound_s_generous_for_slow_machines_yet_far_below_quadratic_time = 3.0
        py_entry = {
            "compile": lambda src: doc_kit.markdown.MarkdownCompiler(REPO).compile(src),
            "confluence": doc_kit.confluence.markdown_to_confluence,
            "doctor": doc_kit.doctor.diagnose_markdown,
            "import": doc_kit.confluence.confluence_to_markdown,
        }
        python_seconds = {
            f"python {entry} {name}": seconds_to_run(fn, src) for name, src in inputs.items() for entry, fn in py_entry.items()
        }
        slow = {
            k: round(took, 2)
            for k, took in python_seconds.items()
            if took > bound_s_generous_for_slow_machines_yet_far_below_quadratic_time
        }
        node_bin = shutil.which("node")
        if node_bin:
            harness = (
                STUDIO_JS_PREAMBLE
                + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
                + "\nconst INPUTS = "
                + json.dumps(inputs)
                + ";\nconst out = {};\nfor (const [k, src] of Object.entries(INPUTS)) {\n"
                + "  for (const [e, f] of [['compile', compileMd], ['confluence', toConfluence], ['doctor', diagnoseMd], ['import', fromConfluence]]) {\n"
                + "    const t0 = performance.now(); f(src); out[`studio ${e} ${k}`] = (performance.now() - t0) / 1000;\n  }\n}\n"
                + "process.stdout.write(JSON.stringify(out));\n"
            )
            with tempfile.TemporaryDirectory() as td:
                p = pathlib.Path(td) / "linear.js"
                p.write_text(harness, encoding="utf-8")
                r = subprocess.run([node_bin, str(p)], capture_output=True, text=True, timeout=600)
            self.assertEqual(r.returncode, 0, r.stderr)
            slow.update(
                {
                    k: round(v, 2)
                    for k, v in json.loads(r.stdout).items()
                    if v > bound_s_generous_for_slow_machines_yet_far_below_quadratic_time
                }
            )
        self.assertEqual(
            slow, {}, f"seconds per input over the {bound_s_generous_for_slow_machines_yet_far_below_quadratic_time}s bound (n={n})"
        )

    def _assert_every_spec_expectation_file_has_a_matching_markdown_case(self, spec_dir: pathlib.Path, md_files: list):
        valid_stems = {p.stem for p in md_files}
        for extra in sorted(spec_dir.iterdir()):
            if not extra.is_file() or extra.suffix == ".md":
                continue
            stem = spec_case_stem_of_expectation_file(extra.name)
            if stem is None:
                self.fail(f"unexpected file in tests/spec/: {extra.name}")
            self.assertIn(stem, valid_stems, f"orphan spec file without matching .md: {extra.name}")

    def _assert_bom_and_crlf_spec_fixture_keeps_its_raw_bytes(self, spec_dir: pathlib.Path):
        bom_fixture = spec_dir / "06-bom-and-crlf.md"
        bom_bytes = bom_fixture.read_bytes()
        self.assertTrue(bom_bytes.startswith(b"\xef\xbb\xbf"), "06-bom-and-crlf.md must keep leading UTF-8 BOM")
        self.assertIn(b"\r\n", bom_bytes, "06-bom-and-crlf.md must keep CRLF line endings")
        bom_decoded = bom_bytes.decode("utf-8")
        self.assertIn("\r\n", bom_decoded, "decoded 06-bom-and-crlf.md must retain CRLF for compiler input")

    def _assert_studio_body_matches_its_spec(self, spec_dir: pathlib.Path, stem: str, js_body: str, canonical_body: str):
        studio_override = spec_dir / f"{stem}.studio.html"
        if not studio_override.is_file():
            self.assertEqual(js_body, canonical_body, f"Studio JS output diverged from canonical tests/spec/{stem}.html")
            return
        self.assertNotEqual(
            js_body,
            canonical_body,
            f"stale override tests/spec/{studio_override.name}: Studio JS now matches canonical .html — delete the override",
        )
        self.assertEqual(
            js_body,
            collapse_whitespace_between_tags_only(studio_override.read_text(encoding="utf-8")),
            f"Studio JS output diverged from tests/spec/{studio_override.name}",
        )

    def _assert_titles_match_the_spec_meta(self, spec_dir: pathlib.Path, stem: str, py_title: str, js_title: str):
        meta_path = spec_dir / f"{stem}.meta.json"
        if not meta_path.is_file():
            return
        spec_meta = json.loads(meta_path.read_text(encoding="utf-8"))
        self.assertEqual(py_title, spec_meta["python_title"], f"Python title mismatch in {meta_path.name}")
        if "studio_title" not in spec_meta:
            self.assertEqual(js_title, spec_meta["python_title"], f"Studio JS title mismatch in {meta_path.name}")
            return
        self.assertNotEqual(
            spec_meta["studio_title"],
            spec_meta["python_title"],
            f"stale studio_title diff in {meta_path.name}",
        )
        self.assertNotEqual(
            js_title,
            spec_meta["python_title"],
            f"Studio JS title now matches Python in {meta_path.name} — remove studio_title override",
        )
        self.assertEqual(js_title, spec_meta["studio_title"], f"Studio JS title mismatch in {meta_path.name}")

    def test_shared_compiler_spec_corpus(self):
        spec_dir = REPO / "tests" / "spec"
        md_files = sorted(spec_dir.glob("*.md"))
        self.assertTrue(md_files, "tests/spec/ must contain at least one .md spec case")
        self._assert_every_spec_expectation_file_has_a_matching_markdown_case(spec_dir, md_files)
        self._assert_bom_and_crlf_spec_fixture_keeps_its_raw_bytes(spec_dir)

        inputs = {}
        py_titles = {}
        expected_py = {}
        for md_path in md_files:
            stem = md_path.stem
            exp_path = spec_dir / f"{stem}.html"
            self.assertTrue(exp_path.is_file(), f"missing canonical expected output: {exp_path.name}")
            md_text = md_path.read_bytes().decode("utf-8")
            inputs[stem] = md_text
            exp_html = collapse_whitespace_between_tags_only(exp_path.read_text(encoding="utf-8"))
            expected_py[stem] = exp_html

            comp = doc_kit.markdown.MarkdownCompiler(spec_dir)
            meta, py_body = comp.compile(md_text)
            py_titles[stem] = meta.get("title") or comp.h1_text or stem
            self.assertEqual(
                collapse_whitespace_between_tags_only(py_body),
                exp_html,
                f"Python MarkdownCompiler output diverged from tests/spec/{exp_path.name}",
            )

        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS spec corpus verification")

        compiler_src = STUDIO_COMPILER_JS.read_text(encoding="utf-8")
        harness = (
            STUDIO_JS_PREAMBLE
            + compiler_src
            + "\nconst SPEC_INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\n"
            + "for (const [k, md] of Object.entries(SPEC_INPUTS)) {\n"
            + "  const res = compileMd(md);\n"
            + "  out[k] = { body: res.bodyHtml, title: res.title };\n"
            + "}\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "run_spec_corpus.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        js_results = json.loads(r.stdout)

        for md_path in md_files:
            stem = md_path.stem
            js_body = collapse_whitespace_between_tags_only(js_results[stem]["body"])
            self._assert_studio_body_matches_its_spec(spec_dir, stem, js_body, expected_py[stem])
            self._assert_titles_match_the_spec_meta(spec_dir, stem, py_titles[stem], js_results[stem]["title"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
