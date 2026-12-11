#!/usr/bin/env python3
import contextlib
import html.entities
import html.parser
import io
import itertools
import json
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

REPO = pathlib.Path(__file__).resolve().parent.parent
os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")
DOCKIT_BIN = REPO / "skills" / "doc-kit" / "scripts" / "dockit"
STUDIO_COMPILER_JS = REPO / "doc_kit" / "studio" / "js" / "compiler.js"
STUDIO_JS_PREAMBLE = (
    "const KIT_CSS = ''; const KIT_JS = '';\n"
    "const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');\n"
    r"const visW = s => [...s.replace(/<[^>]+>|[`*~\[\]]/g, '')].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);"
    "\n"
)
KITCHEN_SINK = REPO / "tests" / "fixtures" / "kitchen_sink.md"
IMPORTER_PARITY_BASELINE = REPO / "tests" / "fixtures" / "importer-parity-baseline.json"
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


def reader_scale_font_factors_of_kit_css() -> dict:
    css = (REPO / "src" / "kit.css").read_text(encoding="utf-8")
    scaled = re.findall(r':root\[data-scale="(lg|xl)"\]\s*\{[^}]*font-size:\s*([0-9.]+)%', css)
    return {"md": 1, **{name: float(percent) / 100 for name, percent in scaled}}


PAGE_SCRIPTS_IN_A_FAKE_WINDOW_WITH_ZOOM_AND_DEVICE_PIXEL_SNAPPING_JS = r"""
const vm = require('vm');
function fakeWindow({ contentCssPx, windowHeight, zoom, screenDpr, scale, fontFactors }) {
  const attrs = {}, props = new Map(), listeners = {}, frames = [];
  const on = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  const fire = (type, ev) => (listeners[type] || []).slice().forEach(fn => fn(ev));
  const dpr = zoom * screenDpr;
  const contentHeight = () => contentCssPx * fontFactors[attrs['data-scale'] || 'md'];
  const viewportHeight = () => windowHeight / zoom;
  const bottom = () => Math.max(0, contentHeight() - viewportHeight());
  const snapDownToADevicePixel = v => Math.floor(Math.max(0, Math.min(bottom(), v)) * dpr) / dpr;
  let y = 0;
  const inert = () => ({ dataset: {}, style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} });
  const root = Object.defineProperties(inert(), Object.getOwnPropertyDescriptors({
    lang: 'en',
    get scrollHeight() { return Math.ceil(contentHeight()); },
    get clientHeight() { return Math.floor(viewportHeight()); },
    get scrollTop() { return y; },
    set scrollTop(v) { y = snapDownToADevicePixel(v); fire('scroll', {}); },
    style: { setProperty(k, v) { props.set(k, v); }, getPropertyValue: k => props.get(k) || '' },
    getAttribute: k => (k in attrs ? attrs[k] : null),
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute: k => k in attrs,
  }));
  const stored = { 'dk-scale': scale };
  const win = {
    document: { documentElement: root, body: inert(), title: 'Page', currentScript: null, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: inert, addEventListener() {} },
    get scrollY() { return y; },
    get innerHeight() { return Math.floor(viewportHeight()); },
    devicePixelRatio: dpr,
    addEventListener: on,
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    localStorage: { getItem: k => (k in stored ? stored[k] : null), setItem(k, v) { stored[k] = String(v); }, removeItem(k) { delete stored[k]; } },
    location: { hash: '', pathname: '/page.html' },
    history: { replaceState() {} },
    parent: { postMessage() {} },
    performance, setTimeout, clearTimeout, console,
  };
  win.window = win;
  win.self = win;
  vm.createContext(win);
  return {
    run(js, currentScript) { win.document.currentScript = currentScript || null; vm.runInContext(js, win); win.document.currentScript = null; },
    scrollTo(v) { root.scrollTop = v; },
    message(data) { fire('message', { source: win.parent, origin: 'null', data }); },
    paint() { while (frames.length) frames.shift()(performance.now()); },
    progress: () => props.get('--dk-progress'),
    gapToBottom: () => bottom() - y,
    get scrollY() { return y; },
    get max() { return root.scrollHeight - win.innerHeight; },
  };
}
"""


sys.path.insert(0, str(REPO))

import doc_kit.blocks
import doc_kit.confluence
import doc_kit.doctor
import doc_kit.markdown
import doc_kit.page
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


MONOSPACE_ADVANCE_PER_FONT_SIZE = 0.6
LINES_OF_A_LONG_DOCUMENT = (120, 0, 33, 250, 7, 81)


def monospace_rows(chars: int, content_width: float, font_size: float) -> int:
    per_row = max(1, int(content_width // (font_size * MONOSPACE_ADVANCE_PER_FONT_SIZE)))
    return max(1, -(-chars // per_row))


def row_tops(content_width: float, padding_top: float, line_height: float, scroll_top: float, font_size: float) -> list:
    tops, rows = [], 0
    for chars in LINES_OF_A_LONG_DOCUMENT:
        tops.append(round(padding_top + rows * line_height - scroll_top, 6))
        rows += monospace_rows(chars, content_width, font_size)
    return tops


def rows_and_tops_of_a_monospace_layout(text_style: dict, font_size: float) -> list:
    pixels = {k: float(str(v).removesuffix("px")) for k, v in text_style.items() if str(v).endswith("px")}
    translate_y = float(re.search(r"translate\([^,]+, (-?[\d.]+)px\)", text_style["transform"]).group(1))
    content_width = pixels["width"] - pixels["paddingLeft"] - pixels["paddingRight"]
    return row_tops(content_width, pixels["paddingTop"], pixels["lineHeight"], -translate_y, font_size)


def rows_and_tops_of_a_monospace_textarea(style: dict, box: dict, font_size: float) -> list:
    content_width = box["clientWidth"] - float(style["paddingLeft"][:-2]) - float(style["paddingRight"][:-2])
    return row_tops(content_width, float(style["paddingTop"][:-2]), float(style["lineHeight"][:-2]), box["scrollTop"], font_size)


def warnings_as_json(warnings: list) -> list:
    return [{"line": warning.line, "message": warning.message} for warning in warnings]


def minutes_in_the_studio_status_bar(shown: dict) -> int:
    return int(re.search(r"· 約 (\d+) 分$", shown["status"]).group(1))


def reading_time_dockit_html_puts_in_the_page_header(md: str) -> str:
    with tempfile.TemporaryDirectory() as td:
        src = pathlib.Path(td) / "doc.md"
        out = pathlib.Path(td) / "doc.html"
        src.write_text(md, encoding="utf-8")
        cli = run_cli("html", str(src), "-o", str(out))
        assert cli.returncode == 0, cli.stderr
        return re.search(r'<span class="dk-readtime"[^>]*>([^<]*)</span>', out.read_text(encoding="utf-8")).group(1)


def run_node_script(node_bin: str, script: str, file_name: str) -> subprocess.CompletedProcess:
    with tempfile.TemporaryDirectory() as td:
        script_path = pathlib.Path(td) / file_name
        script_path.write_text(script, encoding="utf-8")
        return subprocess.run([node_bin, str(script_path)], capture_output=True, text=True, timeout=30)


def studio_imports(node_bin: str, inputs: list) -> list:
    harness = (
        STUDIO_JS_PREAMBLE
        + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
        + "\nconst INPUTS = "
        + json.dumps(inputs)
        + ";\nprocess.stdout.write(JSON.stringify(INPUTS.map(fromConfluence)));\n"
    )
    r = run_node_script(node_bin, harness, "imports.js")
    assert r.returncode == 0, r.stderr[-2000:]
    return json.loads(r.stdout)


IMPORT_CORPUS_TOKENS = (
    (
        '<div class="confluence-information-macro">',
        '<div class="confluence-information-macro-tip confluence-information-macro">',
        '<DIV CLASS="x confluence-information-macro warning">',
        "<div>",
        "</div>",
        '<div id="main-content">',
        "<p>",
        "</p>",
        "<blockquote>",
        "</blockquote>",
        '<BlockQuote cite="c">',
        '<ac:structured-macro ac:name="info">',
        '<ac:structured-macro ac:name="warning">',
        '<ac:structured-macro ac:name="toc">',
        '<ac:structured-macro ac:name="code">',
        '<ac:structured-macro ac:name="status">',
        "</ac:structured-macro>",
        "<ac:rich-text-body>",
        "</ac:rich-text-body>",
        '<ac:parameter ac:name="title">',
        '<ac:parameter ac:name="language">',
        "</ac:parameter>",
        "<ac:plain-text-body>",
        "</ac:plain-text-body>",
        "<![CDATA[",
        "]]>",
        "<ac:link>",
        "</ac:link>",
        "<ac:link-body>",
        "</ac:link-body>",
        '<ri:page ri:content-title="T"/>',
        '<ac:image ac:alt="a">',
        "</ac:image>",
        '<ri:attachment ri:filename="f.png"/>',
        '<img src="i.png" alt="i">',
        "<ac:task-list>",
        "</ac:task-list>",
        "<ac:task>",
        "</ac:task>",
        "<ac:task-status>complete</ac:task-status>",
        "<ac:task-body>",
        "</ac:task-body>",
        "<h1>",
        "</h1>",
        '<h2 id="a">',
        "</h2>",
        "<pre>",
        "</pre>",
        '<a href="u">',
        "</a>",
        "<strong>",
        "</strong>",
        "<b>",
        "</B>",
        "<em>",
        "</em>",
        "<i>",
        "</i>",
        "<code>",
        "</code>",
        "<table>",
        "</table>",
        "<tr>",
        "</tr>",
        "<td>",
        "</td>",
        "<th>",
        "</th>",
        "<ul>",
        "</ul>",
        "<ol>",
        "</ol>",
        "<li>",
        "</li>",
        '<li class="checked">',
        '<ul class="inline-task-list">',
        "<script>",
        "</script>",
        "<style>",
        "</style>",
        "<nav>",
        "</nav>",
        "<body>",
        "</body>",
        "<hr>",
        "<br/>",
        "<span>",
        "</span>",
    ),
    (
        "<div",
        "<p",
        "<br",
        "<hr",
        "<li",
        "<ul",
        "<ol",
        "<img",
        "<pre",
        "<h1",
        "<a",
        "<b",
        "<em",
        "<td",
        "<tr",
        "<table",
        "<blockquote",
        "<ac:structured-macro",
        "<ac:task",
        "<ac:task-list",
        "<ac:link",
        "<ac:image",
        "<ac:parameter",
        "<script",
        "<body",
        ' class="',
        ' id="main-content"',
        ' ac:name="info"',
        ' ac:name="title"',
        ' href="u"',
        ' alt="a"',
        ' src="s"',
        ' ri:value="v"',
        '"',
        "<",
        ">",
        "/",
    ),
    (
        "x",
        " ",
        "\n",
        "\t",
        "|",
        "*",
        "`",
        "#",
        "-",
        "1.",
        ":::",
        "complete",
        "tip",
        "warning",
        "&amp;",
        "&lt;",
        "&gt;",
        "&quot;",
        "&#60;",
        "&nbsp;",
        "&#133;",
        "&#xfeff;",
        "&notit;",
        "&AMP",
        "&#0;",
        "é",
        "\u216b",
        "\u0663",
        "_",
        "\xad",
        "\U0001d504",
        "\x1c",
        "\x1f",
        "\x85",
        "\xa0",
        "\ufeff",
        "\u2028",
        "\u3000",
        "\u2007",
        "\u180e",
        "\v",
        "\f",
    ),
)
IMPORT_CORPUS_TAG_NAMES = (
    "script",
    "strong",
    "ac:structured-macro",
    "ac:task",
    "ac:task-list",
    "ac:link",
    "blockquote",
    "div",
    "li",
    "ul",
    "img",
    "i",
    "b",
    "pre",
)
IMPORT_CORPUS_LOOKALIKES = {"s": "\u017f", "k": "\u212a", "i": "\u0130\u0131"}


def tag_name_with_lookalikes(rng: random.Random, name: str) -> str:
    return "".join(rng.choice(IMPORT_CORPUS_LOOKALIKES.get(c, c)) if rng.random() < 0.5 else c for c in name)


def import_token(rng: random.Random) -> str:
    if rng.random() < 0.03:
        return "<" + rng.choice(("", "/")) + tag_name_with_lookalikes(rng, rng.choice(IMPORT_CORPUS_TAG_NAMES)) + rng.choice(("", ">"))
    return rng.choice(rng.choice(IMPORT_CORPUS_TOKENS))


def flat_import_input(rng: random.Random) -> str:
    return "".join(import_token(rng) for _ in range(rng.randint(0, 30)))


def nested_import_input(rng: random.Random, depth: int) -> str:
    opener, closer = rng.choice(IMPORT_CORPUS_NESTING)
    inner = "" if depth == 0 else nested_import_input(rng, depth - 1)
    sibling = nested_import_input(rng, rng.randint(0, 3)) if depth > 0 and rng.random() < 0.1 else ""
    return opener + flat_import_input_short(rng) + inner + flat_import_input_short(rng) + rng.choice((closer, closer, closer, "")) + sibling


def flat_import_input_short(rng: random.Random) -> str:
    return "".join(import_token(rng) for _ in range(rng.randint(0, 3)))


IMPORT_CORPUS_NESTING = (
    (
        '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">T</ac:parameter><ac:rich-text-body>',
        "</ac:rich-text-body></ac:structured-macro>",
    ),
    ('<ac:structured-macro ac:name="expand"><ac:rich-text-body>', "</ac:rich-text-body></ac:structured-macro>"),
    ("<ac:structured-macro>", "</ac:structured-macro>"),
    ("<ul><li>a", "</li></ul>"),
    ('<ol class="inline-task-list"><li class="checked">', "</li></ol>"),
    ('<div class="confluence-information-macro confluence-information-macro-warning">', "</div>"),
    ("<div>", "</div>"),
    ("<ac:task-list><ac:task><ac:task-status>complete</ac:task-status><ac:task-body>", "</ac:task-body></ac:task></ac:task-list>"),
    ("<table><tr><td>", "</td></tr></table>"),
    ("<blockquote>", "</blockquote>"),
    ("<p>", "</p>"),
)


def confluence_import_corpus(seed: int, flat: int, nested: int) -> list:
    rng = random.Random(seed)
    return [flat_import_input(rng) for _ in range(flat)] + [nested_import_input(rng, rng.choice((3, 10, 52, 120))) for _ in range(nested)]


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
            [
                doc_kit.markdown.CompileWarning(2, "frontmatter toc: 'maybe' is not auto, true or false"),
                doc_kit.markdown.CompileWarning(3, "frontmatter depth: 'deep' is not simple or full"),
            ],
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
function markWarningsInEditor() {}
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
function markWarningsInEditor() {}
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
assert.ok(doc1.includes('<title>Title</title>') && doc1.includes('data-mins-full="1"'), 'the preview is the page the CLI writes');

// A longer body changes the reading time in the header: still a patch, which carries the new minutes
ed.value = '# Title\n\n## Features\n\n' + 'word '.repeat(700);
render();
assert.strictEqual(pv.srcdoc, doc1, 'no reload when only the reading time changes');
assert.strictEqual(posted[2][0].type, 'patch');
assert.strictEqual(posted[2][0].readtime, 'data-mins-full="4" data-mins-simple="4">~4 min read');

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

    def test_the_preview_bridge_patches_the_reading_time_for_the_depth_shown_issue_52(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        page_src = (REPO / "doc_kit" / "studio" / "index.html").read_text(encoding="utf-8")
        bridge = re.search(r'<script id="pv-bridge" type="text/plain">([\s\S]*?)</script>', page_src).group(1)
        harness = (
            "const assert = require('assert');\nconst vm = require('vm');\n"
            + f"const BRIDGE = {json.dumps(bridge)};\n"
            + r"""
const shown = depth => {
  const listeners = {};
  const parent = {};
  const readTime = { dataset: { minsFull: '9', minsSimple: '3' }, textContent: '約 9 分で読めます' };
  const main = { innerHTML: '', querySelectorAll: () => [] };
  const found = { 'main.dk-main': main, '.dk-readtime': readTime };
  const sandbox = {
    parent,
    location: { pathname: 'srcdoc' },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    document: {
      currentScript: { dataset: { session: 'S', store: '{}' } },
      documentElement: { lang: 'ja', getAttribute: name => (name === 'data-depth' ? depth : null) },
      querySelector: selector => found[selector] || null,
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener() {},
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(BRIDGE, sandbox);
  listeners.message({ source: parent, data: { dk: 'studio', s: 'S', type: 'patch', main: '<p>x</p>', readtime: 'data-mins-full="4" data-mins-simple="2">約 4 分で読めます' } });
  return readTime;
};
assert.deepStrictEqual(JSON.parse(JSON.stringify(shown(null))), { dataset: { minsFull: '4', minsSimple: '2' }, textContent: '約 4 分で読めます' });
assert.deepStrictEqual(JSON.parse(JSON.stringify(shown('simple'))), { dataset: { minsFull: '4', minsSimple: '2' }, textContent: '約 2 分で読めます' });
process.stdout.write('READTIME_PATCH_OK');
"""
        )
        r = run_node_script(node_bin, harness, "bridge_readtime.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "READTIME_PATCH_OK")

    def test_the_status_bar_shows_the_reading_time_the_page_header_shows_issue_128(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        docs = {
            "english": "# Plan\n\n" + "\n\n".join(" ".join(["alpha"] * 30) for _ in range(10)) + "\n",
            "japanese": "# 計画\n\n" + "\n\n".join("読みやすい文章です。" * 8 for _ in range(10)) + "\n",
            "deep": "---\ndepth: simple\n---\n# Deep\n\nShort intro.\n\n:::deep More\n" + " ".join(["beta"] * 440) + "\n:::\n",
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + r"""
function showToast() {}
function refreshFindMatches() {}
function markWarningsInEditor() {}
const IS_TAURI = true;
global.performance = { now: () => 0 };
global.Blob = class { constructor(parts) { this.size = String(parts[0] || '').length; } };
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let onMessage = null;
global.window = { addEventListener: (t, fn) => { if (t === 'message') onMessage = fn; } };
global.document = { getElementById: () => null };
const ed = { value: '', selectionStart: 0, scrollHeight: 100, clientHeight: 100, scrollTop: 0, addEventListener() {} };
const stat = { textContent: '' };
const statPos = { textContent: '' };
const statCount = { textContent: '' };
const docBtn = { textContent: '', classList: { toggle() {} } };
const docTitle = { textContent: '' };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const syncBtn = { setAttribute() {}, textContent: '', addEventListener() {} };
const appState = { lastHtml: '', syncScroll: false, scrollRaf: 0, pvLoaded: false, pvShell: '', pvSession: '', pvScrollY: 0, currentName: 'doc.md' };
const frameWin = { postMessage() {} };
const pv = { contentWindow: frameWin, srcdoc: '', clientHeight: 100 };
__COMPILER_SRC__
__PREVIEW_SRC__
const DOCS = __DOCS__;
const header = () => appState.lastHtml.match(/<span class="dk-readtime" data-mins-full="(\d+)" data-mins-simple="(\d+)">([^<]*)<\/span>/);
const shown = () => ({ status: statCount.textContent, header: header()[3], full: header()[1], simple: header()[2] });
const pickDepth = value => onMessage({ source: frameWin, origin: 'null', data: { dk: 'pv', s: appState.pvSession, type: 'store', key: 'dk-depth', value } });
const out = {};
for (const [name, md] of Object.entries(DOCS)) {
  ed.value = md;
  render();
  out[name] = shown();
}
pickDepth('full');
out.deepAfterPickingFull = shown();
pickDepth('simple');
out.deepAfterPickingSimple = shown();
process.stdout.write(JSON.stringify(out));
"""
        )
        script = (
            harness.replace("__COMPILER_SRC__", STUDIO_COMPILER_JS.read_text(encoding="utf-8"))
            .replace("__PREVIEW_SRC__", (STUDIO_JS_DIR / "preview.js").read_text(encoding="utf-8"))
            .replace("__DOCS__", json.dumps(docs))
        )
        r = run_node_script(node_bin, script, "status_bar_reading_time.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        studio = json.loads(r.stdout)
        status_minutes = minutes_in_the_studio_status_bar
        for name, md in docs.items():
            with self.subTest(name):
                self.assertEqual(studio[name]["header"], reading_time_dockit_html_puts_in_the_page_header(md))
                self.assertEqual(status_minutes(studio[name]), int(re.search(r"\d+", studio[name]["header"]).group(0)), studio[name])
        self.assertEqual((status_minutes(studio["english"]), status_minutes(studio["japanese"])), (2, 2))
        self.assertEqual(studio["deep"]["header"], f"~{studio['deep']['simple']} min read")
        self.assertLess(int(studio["deep"]["simple"]), int(studio["deep"]["full"]))
        self.assertEqual(status_minutes(studio["deepAfterPickingFull"]), int(studio["deep"]["full"]))
        self.assertEqual(status_minutes(studio["deepAfterPickingSimple"]), int(studio["deep"]["simple"]))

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

    def test_studio_js_decodes_every_character_reference_as_python_html_unescape_does_issue_52(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS parity")
        names = sorted(html.entities.html5)
        legacy = [n for n in names if not n.endswith(";")]
        code_points = [
            *range(0x00, 0x200),
            *range(0xD7FE, 0xE001),
            *range(0xFDCE, 0xFDF1),
            *range(0xFFFC, 0x10002),
            *(plane + low for plane in range(0x10000, 0x110000, 0x10000) for low in (0xFFFD, 0xFFFE, 0xFFFF)),
            0x10FFFF,
            0x110000,
            10**30,
        ]
        samples = [
            *(f"a&{n}b" for n in names),
            *(f"&{n.rstrip(';')}" for n in names),
            *(f"&{n}xyz;" for n in legacy),
            *(f"&{n}9=1" for n in legacy),
            *(f"&#{cp};" for cp in code_points),
            *(f"&#{cp}" for cp in code_points),
            *(f"&#x{cp:x};" for cp in code_points),
            *(f"&#X{cp:X}z" for cp in code_points),
            "&#;",
            "&#x;",
            "&;",
            "& amp;",
            "&amp;amp;",
            "&&lt;;",
            "&" + "a" * 33 + ";",
            "&notin; &notit; &notin &ampx &AMPx; &copy2",
            "&\U0001d504;",
            "&" + "\U0001d504" * 32 + ";",
        ]
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nprocess.stdout.write(JSON.stringify("
            + json.dumps(samples)
            + ".map(_unescapeHtml)));\n"
        )
        r = run_node_script(node_bin, harness, "unescape.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        studio = json.loads(r.stdout)
        python = [html.unescape(s) for s in samples]
        differing = {s: (p, j) for s, p, j in zip(samples, python, studio) if p != j}
        self.assertEqual(
            dict(list(differing.items())[:20]), {}, f"{len(differing)} of {len(samples)} references decode differently (python, studio)"
        )

    def test_a_search_snippet_decodes_only_the_references_the_page_text_keeps_in_both_compilers_issue_52(self):
        md = "## Query\n\nOpen ?w=1&deg=90&copy=2 and Caf&eacute; &copy 2026 &amp; co.\n\n## Next\n\nx\n"
        shown_as = "Open ?w=1&deg=90&copy=2 and Café &copy 2026 & co."
        compiler = doc_kit.markdown.MarkdownCompiler(REPO)
        compiler.compile(md)
        self.assertEqual(compiler.search_items[0]["sub"], shown_as)
        self.assertEqual(compiler.search_items[0]["q"], "query " + shown_as.lower())
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS parity")
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + f"\nprocess.stdout.write(compileMd({json.dumps(md)}).fullHtml);\n"
        )
        r = run_node_script(node_bin, harness, "snippet.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        island = re.search(r'<script id="dk-data" type="application/json">([\s\S]*?)</script>', r.stdout).group(1)
        self.assertEqual(json.loads(island)["search"], compiler.search_items)

    def test_studio_writes_the_page_the_cli_writes_around_the_body_issue_52(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS parity")
        ja_prose = "この文書は日本語で書かれています。読みやすさを確かめるための段落です。"
        documents = {
            "no-heading.md": "no heading at all, so the file name is the title\n",
            "a.b.md": "Only the last suffix leaves the file name.\n",
            "quoted.md": "---\ntitle: \"It's <b> & 'q'\"\nlead: 'one' & \"two\" <i>\nbadge: B&<\n---\n\n## One\n\na\n\n## Two\n\nb\n",
            "toc-forced.md": "---\ntoc: TRUE\n---\n# Head\n\n## Only one section\n\nx\n",
            "toc-off.md": "---\ntoc: no\n---\n## a\n\nx\n\n## b\n\ny\n",
            "toc-empty.md": "---\ntoc:\n---\n## a\n\nx\n\n## b\n\ny\n",
            "lang-and-depth.md": "---\nlang: ja\ndepth: Simple\n---\n\n# Deep\n\n## One\n\nx\n\n:::deep\n"
            + "word " * 700
            + "\n:::\n\n## Two\n\ny\n",
            "depth-without-deep.md": "---\ndepth: simple\n---\n\n## One\n\nx\n\n## Two\n\ny\n",
            "lang-fr.md": "---\nlang: fr\n---\n\n# Bonjour\n\n## Un\n\nx\n\n## Deux\n\ny\n",
            "views.md": ":::home\nwelcome\n:::\n\n:::view Getting Started\n## Start here &amp; <go>\n\nx\n:::\n\n:::view b\ntext\n:::\n\n## Other\n\n## Other2\n",
            "glossary-ja.md": "# 用語\n\n:::glossary\n- API: 部品同士をつなぐ約束ごと\n- 差分|diff: 変更の前後の違い\n:::\n\n## 使い方\n\nAPI と差分の説明。"
            + ja_prose * 40
            + '\n\n## 注意\n\n[言葉]{tip="説明 & <b>"}\n',
            "tip-only.md": '# Tip\n\nA [word]{tip="its meaning"} here.\n',
            "references.md": '# T &amp; &eacute;\n\n## Caf&eacute; it\'s "q" <x>\n\nOpen ?w=1&deg=90&copy=2 and &copy 2026.\n\n## B\n\n### Sub &lt;3\n\ntext\n',
            "code-and-comments.md": "# Code\n\n<!-- a comment with many words that are not read -->\n\n```python\n"
            + "x = 1\n" * 400
            + "```\n\nInline `code words here` and prose.\n",
        }
        python_pages = {}
        with tempfile.TemporaryDirectory() as td, contextlib.redirect_stderr(io.StringIO()):
            for name, md in documents.items():
                src = pathlib.Path(td) / name
                src.write_text(md, encoding="utf-8")
                python_pages[name] = doc_kit.page.build_markdown_file(src, kit_css="/* kit */")
        harness = (
            STUDIO_JS_PREAMBLE.replace("const KIT_CSS = '';", "const KIT_CSS = '/* kit */';").replace(
                "const KIT_JS = '';", f"const KIT_JS = {json.dumps(doc_kit.page._ENHANCE_JS)};"
            )
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + f"\nconst DOCS = {json.dumps(documents)};\n"
            + "process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(DOCS).map(([n, md]) => [n, compileMd(md, n).fullHtml]))));\n"
        )
        r = run_node_script(node_bin, harness, "pages.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        studio_pages = json.loads(r.stdout)
        import difflib

        for name, python_page in python_pages.items():
            with self.subTest(name):
                cli_lines = python_page.replace(doc_kit.page._ENHANCE_JS, "/* enhance.js */").splitlines(keepends=True)
                studio_lines = studio_pages[name].replace(doc_kit.page._ENHANCE_JS, "/* enhance.js */").splitlines(keepends=True)
                self.assertEqual(
                    studio_pages[name],
                    python_page,
                    "".join(difflib.unified_diff(cli_lines, studio_lines, "dockit html", "Studio", n=0))[:4000],
                )

    def test_studio_js_divergence_from_python_only_shrinks(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required for Studio JS parity")
        import difflib

        baseline_path = REPO / "tests" / "fixtures" / "studio-parity-baseline.json"
        differing_studio_parts_per_document_baseline_issue_52 = json.loads(baseline_path.read_text(encoding="utf-8"))
        docs = sorted(
            [
                *REPO.glob("docs/*.md"),
                *REPO.glob("showcase/*.md"),
                REPO / "src" / "sample.md",
                REPO / "README.md",
                KITCHEN_SINK,
                *REPO.glob("tests/spec/*.md"),
            ]
        )
        inputs = {p.relative_to(REPO).as_posix(): p.read_bytes().decode("utf-8") for p in docs}
        baseline = differing_studio_parts_per_document_baseline_issue_52
        self.assertEqual(
            sorted(doc for doc in baseline if not doc.startswith("tests/spec/")),
            sorted(doc for doc in inputs if not doc.startswith("tests/spec/")),
            "the baseline covers exactly the repository's documents",
        )
        self.assertEqual([doc for doc in baseline if doc not in inputs], [], "the baseline names only documents that exist")
        a_spec_case_without_a_row_differs_nowhere = {"body": 0, "page": 0}
        allowed = {doc: baseline.get(doc, a_spec_case_without_a_row_differs_nowhere) for doc in inputs}

        harness = (
            STUDIO_JS_PREAMBLE.replace("const KIT_JS = '';", f"const KIT_JS = {json.dumps(doc_kit.page._ENHANCE_JS)};")
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) {\n"
            + "  const c = compileMd(md, k.split('/').pop());\n  out[k] = { body: c.bodyHtml, page: c.fullHtml };\n}\n"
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

        def outside_the_main_element_cut_at_every_tag_and_data_entry(page: str) -> list:
            main_open = '<main class="dk-main" id="all">'
            start = page.index(main_open) + len(main_open)
            return re.split(r'(?=<)|(?=\{")', page[:start] + page[page.rindex("</main>") :])

        def differing(python_parts: list, studio_parts: list) -> int:
            ops = difflib.SequenceMatcher(None, python_parts, studio_parts, autojunk=False).get_opcodes()
            return sum(max(i2 - i1, j2 - j1) for op, i1, i2, j1, j2 in ops if op != "equal")

        measured = {}
        for rel, md in inputs.items():
            _meta, py_body = doc_kit.markdown.MarkdownCompiler((REPO / rel).parent).compile(md)
            with contextlib.redirect_stderr(io.StringIO()):
                py_page = doc_kit.page.build_markdown_file(REPO / rel, kit_css="")
            measured[rel] = {
                "body": differing(tags(py_body), tags(js[rel]["body"])),
                "page": differing(
                    outside_the_main_element_cut_at_every_tag_and_data_entry(py_page),
                    outside_the_main_element_cut_at_every_tag_and_data_entry(js[rel]["page"]),
                ),
            }
        grew = {
            f"{doc} {part}": (allowed[doc][part], n)
            for doc, parts in measured.items()
            for part, n in parts.items()
            if n > allowed[doc][part]
        }
        self.assertEqual(grew, {}, "Studio JS drifted further from the Python CLI (baseline, now)")
        shrank = {
            f"{doc} {part}": (allowed[doc][part], n)
            for doc, parts in measured.items()
            for part, n in parts.items()
            if n < allowed[doc][part]
        }
        self.assertEqual(
            shrank,
            {},
            f"divergence went down: lower {baseline_path.name} to the new numbers in the same change, so a fixed divergence never comes back",
        )

    def test_unclosed_repeats_and_deep_nesting_compile_in_linear_time_in_both_compilers_issues_110_113(self):
        n = 20000
        long_enough_that_studio_quadratic_time_misses_the_bound = 4 * n
        inputs = {
            "cdata": "<![CDATA[" * n,
            "kbd-two-lines": "[[" * n + "\n" + "[[" * n,
            "bracket": "[" * n + "\n" + "[" * n,
            "image": "![" * n + "\n" + "![" * n,
            "footnote": "[^" * n + "\n" + "[^" * n,
            "image-no-alt": "![](" * n + "\n" + "![](" * n,
            "list-of-brackets": "- [" * n,
            "import-anchor": '<a href="' * n,
            "nested-blockquote-one-line": "> " * n + "x",
            "nested-blockquote-one-level-per-line": "\n".join(">" * depth + " x" for depth in range(1, n // 20)),
            "nested-details": ":::details t\n" * n + "x\n" + ":::\n" * n,
            "nested-details-never-closed": ":::details t\n" * n + "x",
            "nested-blockquote-in-details": ":::details t\n> " * n + "x",
            "nested-list-one-level-per-line": "\n".join(" " * depth + "- x" for depth in range(n // 20)),
            "nested-list-through-blank-lines": "\n\n".join("  " * depth + "1. x" for depth in range(n // 20)),
        }
        for tag in ("span", "kbd", "ruby", "table", "li", "ac:link"):
            unclosed = f"<{tag}>" * long_enough_that_studio_quadratic_time_misses_the_bound
            inputs[f"unclosed-{tag}"] = unclosed
            inputs[f"unclosed-{tag}-around-one-closer"] = unclosed + f"</{tag}>" + unclosed
        callout_div = '<div class="confluence-information-macro"'
        repeated_in_imports = {
            "ac:image": "<ac:image>",
            "blockquote": "<blockquote>",
            "a-href": '<a href="u">',
            "strong": "<strong>",
            "b": "<b>",
            "em": "<em>",
            "i": "<i>",
            "code": "<code>",
            "script": "<script>",
            "style": "<style>",
            "nav": "<nav>",
            "footer": "<footer>",
            "ac:task-list": "<ac:task-list>",
            "ac:task": "<ac:task>",
            "ac:structured-macro": "<ac:structured-macro>",
            "body": "<body>",
            "h1": "<h1>",
            "h6": "<h6>",
            "pre": "<pre>",
            "sibling-callout-divs": callout_div + ">x</div>",
            "unclosed-callout-divs": callout_div + ">",
            "ac:structured-macro-without-a-tag-end": "<ac:structured-macro ",
            "toc-macro-without-a-tag-end": '<ac:structured-macro ac:name="toc" ',
            "code-macro-without-a-tag-end": '<ac:structured-macro ac:name="code" ',
            "img-without-a-tag-end": "<img ",
            "task-list-without-a-tag-end": "<ac:task-list ",
            "div-without-a-tag-end": "<div ",
            "callout-div-without-a-tag-end": callout_div + " ",
            "p-without-a-tag-end": "<p ",
            "a-without-a-tag-end": '<a href="u" ',
        }
        for name, repeated in repeated_in_imports.items():
            inputs[f"import-{name}"] = repeated * long_enough_that_studio_quadratic_time_misses_the_bound
        for name in ("blockquote", "strong", "script", "ac:task", "ac:structured-macro"):
            closer = "</" + repeated_in_imports[name][1:]
            inputs[f"import-{name}-around-one-closer"] = inputs[f"import-{name}"] + closer + inputs[f"import-{name}"]
        for name in ("toc-macro", "callout-div"):
            inputs[f"import-{name}-with-one-tag-end"] = inputs[f"import-{name}-without-a-tag-end"] + ">"
        for name, (start, repeated, end) in {
            "li-in-a-list": ("<ul>", "<li>", "</ul>"),
            "tr-in-a-table": ("<table>", "<tr>", "</table>"),
            "td-in-a-table-row": ("<table><tr>", "<td>", "</tr></table>"),
            "rich-text-body-in-a-macro": ("<ac:structured-macro>", "<ac:rich-text-body>", "</ac:structured-macro>"),
            "parameter-in-a-macro": ("<ac:structured-macro>", "<ac:parameter>", "</ac:structured-macro>"),
            "parameter-without-a-tag-end-in-a-macro": ("<ac:structured-macro>", "<ac:parameter ", "</ac:structured-macro>"),
            "link-body-in-a-page-link": ("<ac:link>", "<ac:link-body>", "</ac:link>"),
            "task-body-in-a-task": ("<ac:task>", "<ac:task-body>", "</ac:task>"),
            "tag-starts-in-a-heading": ("<h1>", "<x ", "</h1>"),
            "language-parameters-in-a-code-macro": ('<ac:structured-macro ac:name="code">', 'ac:name="language"', "</ac:structured-macro>"),
            "cdata-starts-in-a-code-macro": ('<ac:structured-macro ac:name="code">', "<![CDATA[", "</ac:structured-macro>"),
        }.items():
            inputs[f"import-{name}"] = start + repeated * long_enough_that_studio_quadratic_time_misses_the_bound + end
        for name, (opener, closer) in {
            "ac:structured-macro": ("<ac:structured-macro>", "</ac:structured-macro>"),
            "info-macros": ('<ac:structured-macro ac:name="info"><ac:rich-text-body>', "</ac:rich-text-body></ac:structured-macro>"),
            "ul-li": ("<ul><li>", "</li></ul>"),
            "ol-li-with-text": ("<ol><li>x", "</li></ol>"),
            "task-lists": ("<ac:task-list><ac:task><ac:task-body>", "</ac:task-body></ac:task></ac:task-list>"),
            "callout-divs": (callout_div + ">", "</div>"),
        }.items():
            depth = long_enough_that_studio_quadratic_time_misses_the_bound
            inputs[f"import-nested-{name}"] = opener * depth + closer * depth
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

    def test_deep_nesting_is_capped_with_a_warning_and_both_compilers_give_the_same_output_issues_113_123(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        cap = doc_kit.markdown.MAX_NESTING_DEPTH
        too_deep = [doc_kit.markdown.NESTING_TOO_DEEP_WARNING]
        n = 3000
        list_levels = 1000

        def nested_list(marker: str, indent_step: int, levels: int, between: str = "\n") -> str:
            return between.join(" " * (indent_step * k) + f"{marker} item {k}" for k in range(levels))

        inputs = {
            "blockquote": ("> " * n + "x <b>&", too_deep),
            "blockquote-at-the-cap": ("> " * cap + "x", []),
            "details": (":::details t\n" * n + "x\n" + ":::\n" * n, too_deep),
            "details-at-the-cap": (":::details t\n" * cap + "x\n" + ":::\n" * cap, []),
            "note": (":::note\n" * n + "x\n" + ":::\n" * n, too_deep),
            "blockquote-in-details": (
                "\n".join(
                    ["> " * k + ":::details t" for k in range(cap)] + ["> " * cap + "x"] + ["> " * k + ":::" for k in reversed(range(cap))]
                ),
                too_deep,
            ),
            "bullet-list": (nested_list("-", 1, list_levels) + "\n\nafter the list", too_deep),
            "bullet-list-at-the-cap": (nested_list("-", 2, cap), []),
            "ordered-list": (nested_list("1.", 3, list_levels), too_deep),
            "list-nested-through-blank-lines": (nested_list("-", 2, list_levels, "\n\n"), too_deep),
            "list-with-continuation-lines": (
                "\n".join(" " * (2 * k) + f"- item {k}\n" + " " * (2 * k + 2) + f"more {k}" for k in range(list_levels)),
                too_deep,
            ),
            "list-in-blockquotes": ("> " * (cap - 1) + "- x\n" + "> " * (cap - 1) + "  - y\n" + "> " * (cap - 1) + "    - z", too_deep),
            "list-in-blockquotes-at-the-cap": ("> " * (cap - 1) + "- x", []),
            "list-in-steps": (":::steps\n" + nested_list("1.", 3, cap + 5) + "\n:::", too_deep),
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps({name: md for name, (md, _) in inputs.items()})
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) {\n"
            + "  const c = compileMd(md), w = [];\n"
            + "  out[k] = { body: c.bodyHtml, warnings: c.warnings, confluence: toConfluence(md, w), confluenceWarnings: w };\n}\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "nesting.js")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        studio = json.loads(r.stdout)
        for name, (md, expected_warnings) in inputs.items():
            with self.subTest(name):
                compiler = doc_kit.markdown.MarkdownCompiler(REPO)
                _meta, body = compiler.compile(md)
                confluence_warnings = []
                confluence = doc_kit.confluence.markdown_to_confluence(md, confluence_warnings)
                python = {
                    "body": body,
                    "warnings": warnings_as_json(compiler.warnings),
                    "confluence": confluence,
                    "confluenceWarnings": warnings_as_json(confluence_warnings),
                }
                self.assertEqual(python, studio[name])
                self.assertEqual([warning.message for warning in compiler.warnings], expected_warnings)
                self.assertEqual([warning.message for warning in confluence_warnings], expected_warnings)
        blockquote_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(inputs["blockquote"][0])[1]
        self.assertEqual(blockquote_body.count("<blockquote>"), cap)
        self.assertTrue(blockquote_body.endswith("&gt; x &lt;b&gt;&amp;</p>" + "</blockquote>" * cap), blockquote_body[-300:])
        details_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(inputs["details"][0])[1]
        self.assertEqual(details_body.count("<details"), cap)
        self.assertIn("<p>:::details t\n:::details t\n", details_body)
        for name in ("bullet-list", "list-nested-through-blank-lines", "list-with-continuation-lines"):
            list_body = doc_kit.markdown.MarkdownCompiler(REPO).compile(inputs[name][0])[1]
            self.assertEqual(list_body.count("<ul>"), cap, name)
            self.assertIn(f"<p>- item {cap}\n", list_body, name)
        self.assertTrue(
            doc_kit.markdown.MarkdownCompiler(REPO).compile(inputs["bullet-list"][0])[1].endswith("</ul>\n<p>after the list</p>")
        )
        self.assertEqual(doc_kit.markdown.MarkdownCompiler(REPO).compile(inputs["ordered-list"][0])[1].count("<ol>"), cap)

    def test_the_editor_underlines_the_line_of_each_warning_in_a_layer_that_wraps_and_scrolls_with_it_issue_128(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        preview_src = (STUDIO_JS_DIR / "preview.js").read_text(encoding="utf-8")
        self.assertRegex(preview_src, r"const c = compileMd\(ed\.value[^\n]*\n(?:.*\n)*?  markWarningsInEditor\(c\.warnings\);")
        self.assertNotIn(
            "markWarningsInEditor", (STUDIO_JS_DIR / "app.js").read_text(encoding="utf-8"), "marks follow a compile, not a keystroke"
        )
        css = (REPO / "doc_kit" / "studio" / "styles" / "studio.css").read_text(encoding="utf-8")
        self.assertRegex(css, r"\.st-ed-marks \{[^}]*position: absolute;[^}]*pointer-events: none;")
        self.assertRegex(css, r"\.st-ed-marks-text \{[^}]*color: transparent;")
        self.assertRegex(css, r"\.st-ed-warn \{[^}]*text-decoration: underline wavy var\(--warn\)")
        page = (REPO / "doc_kit" / "studio" / "index.html").read_text(encoding="utf-8")
        self.assertRegex(
            page,
            r'id="ed-marks" aria-hidden="true" hidden><div class="st-ed-marks-text" id="ed-marks-text"></div></div>\s*<textarea id="ed"',
        )
        harness = (
            STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE
            + "".join((STUDIO_JS_DIR / name).read_text(encoding="utf-8") for name in ("state.js", "compiler.js", "marks.js"))
            + r"""
const out = {};
const text = ['---', 'toc: maybe', '---', '  - item  <b>&amp;', '\tTab\t![x](/x.png)', '## 長い行です ![y](../y.png)', '', ':::nope', 'x', ':::', 'after'].join('\n');
ed.value = text;
const warnings = compileMd(text).warnings;
out.warnings = warnings;
out.byLine = [...warningsByLine([{ line: 6, message: 'B' }, { line: 2, message: 'A' }, { line: 6, message: 'C' }])];
out.html = editorMarksHtml(text, warningsByLine(warnings));
out.htmlWithAStaleLine = editorMarksHtml('one\n  two  ', warningsByLine([{ line: 2, message: 'm' }, { line: 9, message: 'gone' }]));
out.htmlUpToTheLastWarnedLine = editorMarksHtml('a\nb\nc\nd', warningsByLine([{ line: 2, message: 'm' }]));

const fontSizes = [11, 12.9, 14.4, 15.9, 18, 20.25, 24];
const style = size => ({
  fontFamily: 'ui-monospace, Menlo', fontSize: `${size}px`, fontStyle: 'normal', fontWeight: '400', fontStretch: '100%', fontVariant: 'normal',
  fontKerning: 'auto', fontFeatureSettings: 'normal', fontVariationSettings: 'normal', lineHeight: `${size * 1.8}px`, letterSpacing: 'normal',
  wordSpacing: '0px', tabSize: '2', textIndent: '0px', textTransform: 'none', textRendering: 'auto', direction: 'ltr', whiteSpace: 'pre-wrap',
  overflowWrap: 'break-word', wordBreak: 'normal', lineBreak: 'auto', hyphens: 'manual',
  paddingTop: '20px', paddingRight: '36px', paddingBottom: '64px', paddingLeft: '36px',
});
const box = (scrollTop, scrollbar) => ({ offsetLeft: 3, offsetTop: 5, clientLeft: 1, clientTop: 2, offsetWidth: 602, clientWidth: 600 - scrollbar, clientHeight: 400, scrollTop, scrollLeft: 0 });
out.layouts = [];
for (const size of fontSizes) {
  for (const [scrollTop, scrollbar] of [[0, 0], [987.5, 15]]) {
    const s = style(size), b = box(scrollTop, scrollbar);
    out.layouts.push({ size, scrollTop, scrollbar, style: s, box: b, layout: editorMirrorLayout(s, b) });
  }
}
out.properties = EDITOR_TEXT_LAYOUT_PROPERTIES;

const rect = (left, top, right, bottom) => ({ left, top, right, bottom, height: bottom - top });
const marks = [{ line: 4, rects: [rect(40, 100, 300, 117)] }, { line: 9, rects: [rect(40, 200, 560, 217), rect(40, 226, 120, 243)] }];
out.hits = [[50, 108], [50, 97], [50, 92], [301, 108], [100, 235], [130, 235], [10, 108]].map(([x, y]) => lineUnderPointer(marks, x, y, 26));

global.getComputedStyle = () => style(14.4);
global.window.innerWidth = 1200;
const marksLayer = document.getElementById('ed-marks'), marksText = document.getElementById('ed-marks-text'), tip = document.getElementById('ed-tip');
Object.assign(ed, box(0, 0));
markWarningsInEditor(warnings);
out.shown = { hidden: marksLayer.hidden, html: marksText.innerHTML, width: marksText.style.width, frameWidth: marksLayer.style.width, transform: marksText.style.transform };
marksText.querySelectorAll = sel => (sel === '.st-ed-warn' ? [{ dataset: { line: '6' }, getClientRects: () => [rect(40, 140, 300, 157)] }] : []);
ed.dispatch('mousemove', { clientX: 60, clientY: 150 });
out.tipOverAMark = { hidden: tip.hidden, text: tip.textContent };
ed.dispatch('mousemove', { clientX: 60, clientY: 400 });
out.tipAwayFromMarks = tip.hidden;
ed.dispatch('mousemove', { clientX: 60, clientY: 150 });
ed.scrollTop = 321;
ed.dispatch('scroll', {});
out.afterScroll = { tipHidden: tip.hidden, transform: marksText.style.transform };
markWarningsInEditor([]);
out.cleared = { hidden: marksLayer.hidden, html: marksText.innerHTML, tipHidden: tip.hidden };
process.stdout.write(JSON.stringify(out));
"""
        )
        r = run_node_script(node_bin, harness, "editor_marks.js")
        self.assertEqual(r.returncode, 0, r.stderr[-3000:])
        out = json.loads(r.stdout)
        text_lines = [
            "---",
            "toc: maybe",
            "---",
            "  - item  <b>&amp;",
            "\tTab\t![x](/x.png)",
            "## 長い行です ![y](../y.png)",
            "",
            ":::nope",
            "x",
            ":::",
            "after",
        ]
        self.assertEqual([w["line"] for w in out["warnings"]], [2, 5, 6, 8])
        self.assertEqual(out["byLine"], [[6, ["B", "C"]], [2, ["A"]]])
        marked = re.findall(r'<span class="st-ed-warn" data-line="(\d+)">(.*?)</span>', out["html"])
        self.assertEqual(marked, [("2", "toc: maybe"), ("5", "Tab\t![x](/x.png)"), ("6", "## 長い行です ![y](../y.png)"), ("8", ":::nope")])
        self.assertIn("\t<span", out["html"], "leading whitespace stays outside the underline")
        self.assertIn("&lt;b&gt;&amp;amp;", out["html"], "the text is escaped once")
        self.assertEqual(
            html.unescape(re.sub(r"<[^>]+>", "", out["html"])),
            "\n".join(text_lines[:8]),
            "the layer holds the editor's text up to the last marked line",
        )
        self.assertEqual(out["htmlWithAStaleLine"], 'one\n  <span class="st-ed-warn" data-line="2">two</span>  ')
        self.assertEqual(out["htmlUpToTheLastWarnedLine"], 'a\n<span class="st-ed-warn" data-line="2">b</span>')
        for case in out["layouts"]:
            with self.subTest(size=case["size"], scroll=case["scrollTop"], scrollbar=case["scrollbar"]):
                self.assertEqual(
                    {k: case["layout"]["text"][k] for k in out["properties"]}, {k: case["style"][k] for k in out["properties"]}
                )
                self.assertEqual(
                    rows_and_tops_of_a_monospace_layout(case["layout"]["text"], case["size"]),
                    rows_and_tops_of_a_monospace_textarea(case["style"], case["box"], case["size"]),
                )
                self.assertEqual(
                    case["layout"]["frame"], {"left": "4px", "top": "7px", "width": f"{case['box']['clientWidth']}px", "height": "400px"}
                )
        self.assertTrue(
            {
                "fontFamily",
                "fontSize",
                "fontWeight",
                "lineHeight",
                "letterSpacing",
                "wordSpacing",
                "tabSize",
                "whiteSpace",
                "overflowWrap",
                "wordBreak",
            }
            | {f"padding{side}" for side in ("Top", "Right", "Bottom", "Left")}
            <= set(out["properties"])
        )
        self.assertEqual(out["hits"], [4, 4, 0, 0, 9, 0, 0])
        self.assertFalse(out["shown"]["hidden"])
        self.assertEqual(re.findall(r'data-line="(\d+)"', out["shown"]["html"]), ["2", "5", "6", "8"])
        self.assertEqual(
            (out["shown"]["width"], out["shown"]["frameWidth"], out["shown"]["transform"]), ("600px", "600px", "translate(0px, 0px)")
        )
        self.assertEqual(
            out["tipOverAMark"],
            {"hidden": False, "text": "image '../y.png' not embedded: '..' leaves the document's folder; its alt text is shown instead"},
        )
        self.assertTrue(out["tipAwayFromMarks"])
        self.assertEqual(out["afterScroll"], {"tipHidden": True, "transform": "translate(0px, -321px)"})
        self.assertEqual(out["cleared"], {"hidden": True, "html": "", "tipHidden": True})

    def test_html_and_confluence_read_blocks_with_one_parser_and_differ_only_where_its_syntax_says_issue_52(self):
        blocks = doc_kit.blocks
        common = (
            "# Title\n\nSome *text*\non two lines\n\n> quoted\n> - item\n\n- [x] done\n  - nested\n\n    indented under it\n"
            "3. three\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\ncode\n```\n\n---\n\n:::info Title\nbody\n:::\n\n"
            ":::glossary\n- API: interface\n:::\n\n:::flow\nA -> B\n:::\n\n:::cardz\n### not a card\n:::\n\n:::details\n:::\n"
        ).split("\n")
        tree = blocks.parse_blocks(common, blocks.HTML_BLOCK_SYNTAX)
        self.assertEqual(tree, blocks.parse_blocks(common, blocks.CONFLUENCE_BLOCK_SYNTAX))
        self.assertEqual(
            [type(block).__name__ for block in tree],
            ["Heading", "Paragraph", "Quote", "ListBlock", "ListBlock", "Table", "CodeBlock", "Rule"] + ["Directive"] * 5,
        )
        self.assertEqual(tree[1], blocks.Paragraph(["Some *text*", "on two lines"], 3))
        done = tree[3].items[0]
        self.assertEqual((done.done, done.text, [type(b).__name__ for b in done.sublists]), (True, "done", ["ListBlock"]))
        self.assertEqual(done.sublists[0].items[0].blocks, [blocks.Paragraph(["indented under it"], 12)])
        self.assertEqual((tree[4].ordered, tree[4].start), (True, 3))
        self.assertEqual(tree[9].body, blocks.GlossaryEntries([("API", "interface")]))
        self.assertEqual(tree[12], blocks.Directive("details", "", True, [], len(common) - 2))
        read_the_same_since_issue_127 = {
            "a raw HTML block": "<div>\nx\n\n- y\n</div>",
            "an image on its own line": "a\n![i](https://e.x/i.png)\nb",
            **{f":::{kind}": f":::{kind} A|B\n### h\n- x\n---\ny\n:::" for kind in ("ba", "lead", "abstract", "how")},
        }
        for name, source in read_the_same_since_issue_127.items():
            with self.subTest(name):
                lines = source.split("\n")
                self.assertEqual(
                    blocks.parse_blocks(lines, blocks.HTML_BLOCK_SYNTAX), blocks.parse_blocks(lines, blocks.CONFLUENCE_BLOCK_SYNTAX)
                )
        for kind in ("steps", "picker", "cards"):
            with self.subTest(f":::{kind}"):
                lines = f":::{kind} A|B\n### h\n- x\n---\ny\n:::".split("\n")
                self.assertNotEqual(
                    blocks.parse_blocks(lines, blocks.HTML_BLOCK_SYNTAX), blocks.parse_blocks(lines, blocks.CONFLUENCE_BLOCK_SYNTAX)
                )
        self.assertEqual(
            set(blocks.HTML_BLOCK_SYNTAX.directive_layouts) - set(blocks.CONFLUENCE_BLOCK_SYNTAX.directive_layouts),
            {"steps", "picker", "cards"},
        )

    def test_confluence_gives_lead_raw_html_before_after_and_lone_images_what_they_mean_in_html_issue_127(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        image = '<ac:image ac:alt="Diagram"><ri:url ri:value="https://example.com/d.png" /></ac:image>'
        expected = {
            "lead, how and abstract are one paragraph": (
                ":::lead\n# Not a heading\n- not a list\n:::\n\n:::how\nStep *one*\nthen two\n:::\n\n:::abstract\nShort.\n:::\n",
                "<p># Not a heading - not a list</p>\n<p>Step <em>one</em> then two</p>\n<p>Short.</p>\n",
            ),
            "an empty lead is an empty paragraph, as in HTML": (":::lead\n:::\n", "<p></p>\n"),
            "raw HTML shows its content without the tags": (
                'Before.\n<div class="note">\nKept *content*\n</div>\n\n'
                '<figure role="img">\n  <svg viewBox="0 0 1 1"><rect/></svg>\n  <figcaption>Caption with <b>markup</b>.</figcaption>\n</figure>\n\n'
                '<details><summary>More</summary>\n\n<p>Inside.</p>\n</details>\n\n<div class="note">One line div.</div>\n',
                "<p>Before.</p>\n<p>Kept <em>content</em></p>\n<p>Caption with markup.</p>\n<p>More</p>\n<p>Inside.</p>\n<p>One line div.</p>\n",
            ),
            "an svg gives its aria-label, not the letters drawn in it": (
                '<svg viewBox="0 0 240 90" role="img" aria-label="merge graph:  branches joined at M &amp; *kept*">\n'
                '  <circle cx="34" cy="28" r="6"/>\n  <text x="194" y="16">M</text>\n</svg>\n\nSafe.\n',
                "<p>merge graph: branches joined at M &amp; *kept*</p>\n<p>Safe.</p>\n",
            ),
            "an svg without an aria-label gives its title": (
                '<svg viewBox="0 0 4 2" aria-label=" "><title>Wheel &lt;diagram&gt;</title><text>MENU</text></svg>\n',
                "<p>Wheel &lt;diagram&gt;</p>\n",
            ),
            "an unnamed svg gives nothing and a figure keeps its figcaption": (
                '<figure class="dk-fig" role="img" aria-label="Click wheel">\n<svg viewBox="0 0 420 220">\n'
                '  <text x="210" y="54">Now Playing</text>\n  <text x="210" y="114">MENU</text>\n</svg>\n'
                "<figcaption>The *front* layout.</figcaption>\n</figure>\n",
                "<p>The <em>front</em> layout.</p>\n",
            ),
            "a one-line svg of shapes gives its aria-label on its side of ba": (
                ":::ba Old | New\n"
                '<svg viewBox="0 0 220 76" role="img" aria-label="Old: purple accents"><rect width="220" height="76"/></svg>\n\n'
                "Crowded.\n---\n"
                '<svg viewBox="0 0 220 76" role="img" aria-label="New: grey blocks"><rect width="220" height="76"/></svg>\n\n'
                "Calm.\n:::\n",
                "<p><strong>Old</strong></p>\n<p>Old: purple accents</p>\n<p>Crowded.</p>\n"
                "<p><strong>New</strong></p>\n<p>New: grey blocks</p>\n<p>Calm.</p>\n",
            ),
            "an img gives its alt, in the line it stands in": (
                '<table><tr><td><img src="data:image/png;base64,iVBORw0KGgo=" alt="dot"></td></tr></table>\n\n'
                '<div>See <img src="chart.png" alt="the *chart*"> here<img src="x.png">.</div>\n',
                "<p>dot</p>\n<p>See the *chart* here.</p>\n",
            ),
            "a style block shows nothing, as in HTML": ("A\n\n<style>.x { color: red; }</style>\n\nB\n", "<p>A</p>\n\n<p>B</p>\n"),
            "raw HTML that could run script is shown as text, as in HTML": (
                '<section>\n<div onclick="alert(1)">Click</div>\n</section>\n',
                '<p>&lt;section&gt;\n&lt;div onclick="alert(1)"&gt;Click&lt;/div&gt;\n&lt;/section&gt;</p>\n',
            ),
            "ba labels its sides with the HTML words": (
                ":::ba\nOld *way*\n---\nNew way\n:::\n",
                "<p><strong>Before</strong></p>\n<p>Old <em>way</em></p>\n<p><strong>After</strong></p>\n<p>New way</p>\n",
            ),
            "ba takes its labels from its argument": (
                ":::ba Was & then | Is\nA\n---\n- B\n:::\n",
                "<p><strong>Was &amp; then</strong></p>\n<p>A</p>\n<p><strong>Is</strong></p>\n<ul><li>B</li></ul>\n",
            ),
            "ba without a rule has an empty after side, as in HTML": (
                ":::ba\nOnly before\n:::\n",
                "<p><strong>Before</strong></p>\n<p>Only before</p>\n<p><strong>After</strong></p>\n",
            ),
            "ba in a Japanese page uses the Japanese labels": (
                ":::ba\n手作業で毎日確認する\n---\n自動で通知される\n:::\n",
                "<p><strong>いま</strong></p>\n<p>手作業で毎日確認する</p>\n<p><strong>こうなる</strong></p>\n<p>自動で通知される</p>\n",
            ),
            "an image on its own line ends the paragraph": (
                "Text before\n![Diagram](https://example.com/d.png)\ntext after\n",
                f"<p>Text before</p>\n<p>{image}</p>\n<p>text after</p>\n",
            ),
            "a lone attachment image and an unsafe one keep their own form": (
                "a\n![Local](img/shot.png)\n![Alt](javascript:x)\nb\n",
                '<p>a</p>\n<p><ac:image ac:alt="Local"><ri:attachment ri:filename="shot.png" /></ac:image></p>\n<p>Alt</p>\n<p>b</p>\n',
            ),
            "an image inside the text stays inline": (
                "See ![Diagram](https://example.com/d.png) here\n",
                f"<p>See {image} here</p>\n",
            ),
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps({name: md for name, (md, _) in expected.items()})
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) out[k] = toConfluence(md);\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "confluence-meaning.js")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        studio = json.loads(r.stdout)
        for name, (md, confluence) in expected.items():
            with self.subTest(name):
                cf = doc_kit.confluence.markdown_to_confluence(md)
                assert_strict_confluence_xhtml(cf)
                self.assertEqual(cf, confluence, "Python")
                self.assertEqual(studio[name], confluence, "Studio")

    def test_warnings_come_in_the_order_of_the_document_though_the_tree_is_built_first_issue_52(self):
        too_deep = "> " * (doc_kit.markdown.MAX_NESTING_DEPTH + 1) + "deep"
        source = f"![a](/etc/hosts)\n\n:::never-heard-of\n{too_deep}\n:::\n\n![b](notes.txt)\n\n:::\nstray\n\n:::info\nopen"
        compiler = doc_kit.markdown.MarkdownCompiler(REPO)
        compiler.compile(source)
        in_document_order = [
            "image '/etc/hosts' not embedded",
            "unknown directive :::never-heard-of:",
            doc_kit.markdown.NESTING_TOO_DEEP_WARNING,
            "image 'notes.txt' not embedded",
            "a ':::' line closes no directive",
            ":::info is never closed",
        ]
        self.assertEqual(len(compiler.warnings), len(in_document_order), compiler.warnings)
        self.assertEqual([warning.message[: len(start)] for warning, start in zip(compiler.warnings, in_document_order)], in_document_order)
        self.assertEqual([warning.line for warning in compiler.warnings], [1, 3, 4, 7, 9, 12])
        confluence_warnings = []
        doc_kit.confluence.markdown_to_confluence(source, confluence_warnings)
        self.assertEqual(confluence_warnings, [doc_kit.markdown.CompileWarning(4, doc_kit.markdown.NESTING_TOO_DEEP_WARNING)])

    def test_every_warning_names_its_source_line_alike_in_both_compilers_and_the_cli_prints_it_issue_128(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        source = (
            "---\ntitle: T\ntoc: maybe\n---\n# Head ![h](/abs.png)\n\nFirst line of a paragraph\n"
            "and an image ![p](../up.png) on its second line\n:::\n\n![block](notes.txt)\n\n"
            "| a | b |\n| -- | -- |\n| x | ![t](/t.png) |\n\n- item\n  - nested ![l](C:/x.png)\n\n"
            ":::nope\n> quoted ![q](~/q.png)\n:::\n\n:::info ![c](/c.png)\nbody\n"
        )
        refused = "; its alt text is shown instead"
        absolute = "absolute paths are not read" + refused
        expected = [
            (3, "frontmatter toc: 'maybe' is not auto, true or false"),
            (5, "image '/abs.png' not embedded: " + absolute),
            (7, "image '../up.png' not embedded: '..' leaves the document's folder" + refused),
            (9, "a ':::' line closes no directive: it is shown as text"),
            (11, "image 'notes.txt' not embedded: only .png, .jpg, .jpeg, .gif, .webp, .avif, .svg files are embedded" + refused),
            (15, "image '/t.png' not embedded: " + absolute),
            (18, "image 'C:/x.png' not embedded: " + absolute),
            (20, "unknown directive :::nope: its title is dropped and its body is shown as plain blocks"),
            (21, "image '~/q.png' not embedded: " + absolute),
            (24, ":::info is never closed: it runs to the end of the document"),
            (24, "image '/c.png' not embedded: " + absolute),
        ]
        cap = doc_kit.markdown.MAX_NESTING_DEPTH
        image = "![x](/x.png)"
        inputs = {
            "every-kind": source,
            "python-repr-of-the-value": (
                "---\ntoc: \"it's\"\n---\n![x](/it's.png) ![x](/a\"b'.png) ![x](/n\u00a0b.png) ![x](/z\u200b.png)\n"
                "![x](/t&#9;ab.png) ![x](/back\\slash.png) ![x](/\U0001f600.png) ![x](/x\U000e0001.png) ![x](/bell&#x7;.png)\n"
            ),
            "crlf-and-bom": "\ufeff---\r\ndepth: deep\r\n---\r\n\r\n" + image + "\r\n",
            "nesting-in-a-directive": "intro\n\n:::info\n" + "> " * (cap + 3) + "deep\n:::\n\n" + "> " * (cap + 1) + "deeper\n",
            "nesting-in-a-list": "- a\n" + "\n".join("  " * k + "- item " + image for k in range(1, cap + 4)),
            "layouts": (
                f":::cards\nintro {image}\n### One {image}\nbody {image}\n### Two\n\n- {image}\n:::\n\n"
                f":::picker Pick {image}\nintro\n### A {image}\ntext {image}\n### B\n{image}\n:::\n\n"
                f":::steps\nbefore {image}\n1. one {image}\n2. two\n\n   indented {image}\nbetween {image}\n- x\n:::\n\n"
                f":::ba Old | New\nold {image}\n---\nnew {image}\n:::\n\n"
                f":::glossary\n- Term: means {image}\n:::\n\n:::lead\nlead\n{image}\n:::\n\n:::flow {image}\na -> b\n:::\n\n"
                f"> quote\n>\n> {image}\n> :::\n\n- [ ] task {image}\n  more\n\n  ```\n  ![x](/not-an-image-in-code.png)\n  ```\n"
            ),
            **{
                p.relative_to(REPO).as_posix(): p.read_bytes().decode("utf-8")
                for p in sorted([*REPO.glob("docs/*.md"), *REPO.glob("showcase/*.md"), REPO / "src" / "sample.md", KITCHEN_SINK])
            },
            **{f"spec/{p.name}": p.read_bytes().decode("utf-8") for p in sorted((REPO / "tests" / "spec").glob("*.md"))},
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) {\n"
            + "  const w = [];\n  toConfluence(md, w);\n  out[k] = { html: compileMd(md).warnings, confluence: w };\n}\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "warning_lines.js")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        studio = json.loads(r.stdout)
        python = {}
        with tempfile.TemporaryDirectory() as folder_without_images:
            for name, md in inputs.items():
                compiler = doc_kit.markdown.MarkdownCompiler(pathlib.Path(folder_without_images))
                compiler.compile(md)
                confluence_warnings = []
                doc_kit.confluence.markdown_to_confluence(md, confluence_warnings)
                python[name] = {"html": warnings_as_json(compiler.warnings), "confluence": warnings_as_json(confluence_warnings)}
        for name in inputs:
            with self.subTest(name):
                self.assertEqual(python[name], studio[name])
        self.assertEqual(python["every-kind"]["html"], [{"line": line, "message": message} for line, message in expected])
        self.assertEqual([w["line"] for w in python["crlf-and-bom"]["html"]], [2, 5])
        self.assertEqual(python["nesting-in-a-directive"]["html"], [{"line": 4, "message": doc_kit.markdown.NESTING_TOO_DEEP_WARNING}])
        self.assertEqual(python["nesting-in-a-directive"]["confluence"], python["nesting-in-a-directive"]["html"])
        self.assertEqual(python["nesting-in-a-list"]["html"][-1], {"line": cap + 1, "message": doc_kit.markdown.NESTING_TOO_DEEP_WARNING})
        layout_lines = [w["line"] for w in python["layouts"]["html"]]
        self.assertEqual(layout_lines, sorted(layout_lines), "warnings come in the order of their lines")
        code_line = inputs["layouts"].split("\n").index("  ![x](/not-an-image-in-code.png)") + 1
        self.assertNotIn(code_line, layout_lines, "an image in a code block is no image")
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "doc.md"
            src.write_text(source, encoding="utf-8")
            cli = run_cli("html", str(src), "-o", str(pathlib.Path(td) / "doc.html"))
            self.assertEqual(cli.returncode, 0, cli.stderr)
            printed = [line for line in cli.stderr.splitlines() if line.startswith("dockit: warning: ")]
            self.assertEqual(printed, [f"dockit: warning: doc.md:{line}: {message}" for line, message in expected])

    def test_repeated_and_nested_callout_divs_import_the_same_in_both_compilers_without_overflowing_the_stack_issue_123(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        cap = doc_kit.markdown.MAX_NESTING_DEPTH
        n = 3000
        callout = '<div class="confluence-information-macro confluence-information-macro-warning">'
        inputs = {
            "unclosed": callout * n + "<p>x</p>",
            "nested": callout * n + "<p>x</p>" + "</div>" * n,
            "nested-at-the-cap": callout * cap + "<p>x</p>" + "</div>" * cap,
            "siblings": (callout + "<p>x</p></div>") * n,
        }
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\nfor (const [k, s] of Object.entries(INPUTS)) out[k] = fromConfluence(s);\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "callouts.js")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        studio = json.loads(r.stdout)
        python = {name: doc_kit.confluence.confluence_to_markdown(s) for name, s in inputs.items()}
        self.assertEqual(python, studio)
        for name in ("unclosed", "nested", "nested-at-the-cap"):
            with self.subTest(name):
                self.assertEqual(python[name].count(":::warn\n"), cap)
                self.assertEqual(python[name].count(":::"), 2 * cap)
                self.assertIn("\nx\n", python[name])
        self.assertEqual(python["siblings"].count(":::warn\nx\n:::"), n)

    def test_the_importer_caps_nesting_at_the_markdown_depth_and_shows_the_deeper_levels_as_text_in_both_compilers_issue_124(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        cap = doc_kit.markdown.MAX_NESTING_DEPTH
        callout = '<div class="confluence-information-macro">'
        nested = {
            "macros": ('<ac:structured-macro ac:name="info"><ac:rich-text-body><p>m', "</p></ac:rich-text-body></ac:structured-macro>"),
            "lists": ("<ul><li>m", "</li></ul>"),
            "callouts": (callout + "<p>m", "</p></div>"),
        }
        inputs = {}
        for name, (opener, closer) in nested.items():
            for depth in (cap, cap + 1, 3 * cap):
                inputs[f"{name}-{depth}"] = opener * depth + "<p>deepest</p>" + closer * depth + "<p>after</p>"
        inputs["unclosed-macros-before-a-list"] = "<ac:structured-macro>" * (3 * cap) + "<ul><li>a<ul><li>b</li></ul></li></ul>"
        inputs["unclosed-lists-before-a-list"] = "<ul>" * (3 * cap) + "<ol><li>a</li></ol>"
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(inputs)
            + ";\nconst out = {};\nfor (const [k, s] of Object.entries(INPUTS)) out[k] = fromConfluence(s);\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "nesting.js")
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        studio = json.loads(r.stdout)
        python = {name: doc_kit.confluence.confluence_to_markdown(s) for name, s in inputs.items()}
        self.assertEqual(python, studio)
        levels = {
            "macros": lambda md: md.count(":::info"),
            "lists": lambda md: len(re.findall(r"(?m)^ *- m", md)),
            "callouts": lambda md: md.count(":::info"),
        }
        for (name, levels_of), depth in itertools.product(levels.items(), (cap, cap + 1, 3 * cap)):
            with self.subTest(name=name, depth=depth):
                md = python[f"{name}-{depth}"]
                self.assertEqual(levels_of(md), cap)
                self.assertEqual(len(re.findall(r"\bm\b", md)), depth, "the levels beyond the cap keep their text")
                self.assertIn("deepest", md)
                self.assertTrue(md.rstrip().endswith("after"), md[-200:])
        self.assertIn("- a\n  - b", python["unclosed-macros-before-a-list"], "unclosed elements do not count as nesting")
        self.assertIn("1. a", python["unclosed-lists-before-a-list"], "unclosed elements do not count as nesting")

    def test_the_confluence_importers_differ_on_no_more_of_a_random_corpus_than_the_baseline_issue_126(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        baseline = json.loads(IMPORTER_PARITY_BASELINE.read_text(encoding="utf-8"))
        corpus = baseline["corpus"]
        inputs = confluence_import_corpus(corpus["seed"], corpus["flat inputs"], corpus["nested inputs"])
        dotted_and_dotless_i_as_i = [s.replace("\u0130", "i").replace("\u0131", "i") for s in inputs]
        studio = studio_imports(node_bin, inputs + dotted_and_dotless_i_as_i)
        python = [doc_kit.confluence.confluence_to_markdown(s) for s in inputs + dotted_and_dotless_i_as_i]
        n = len(inputs)
        held_group = "Python alone reads dotted and dotless i as i"
        differing = {"unexplained": [], held_group: []}
        for k in (k for k in range(n) if python[k] != studio[k]):
            vanishes_with_plain_i = inputs[k] != dotted_and_dotless_i_as_i[k] and python[n + k] == studio[n + k]
            differing[held_group if vanishes_with_plain_i else "unexplained"].append(inputs[k])
        self.assertEqual(sorted(baseline["why"]), [held_group], "every held group says why it differs")
        measured = {group: len(found) for group, found in differing.items()}
        allowed = baseline["differing inputs"]
        grew = {
            counted: (allowed_count, count)
            for counted, allowed_count, count in (
                ("all groups", sum(allowed.values()), sum(measured.values())),
                ("unexplained", allowed["unexplained"], measured["unexplained"]),
            )
            if count > allowed_count
        }
        self.assertEqual(
            grew, {}, f"the importers differ on more inputs (baseline, now); first unexplained: {differing['unexplained'][:3]!r}"
        )
        self.assertEqual(
            measured,
            allowed,
            f"the importers differ on fewer inputs, or a held group took inputs from unexplained: "
            f"write the new numbers into {IMPORTER_PARITY_BASELINE.name} in the same change",
        )

    def test_an_empty_blockquote_imports_as_nothing_in_both_importers_issue_126(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        expected = {
            "<blockquote></blockquote>": "\n",
            "<blockquote><p> </p></blockquote><p>after</p>": "after\n",
            "<p>before</p><blockquote><ul></ul></blockquote>": "before\n",
            "<blockquote><blockquote></blockquote></blockquote>x": "x\n",
            "<blockquote><p>q</p></blockquote>": "> q\n",
        }
        self.assertEqual({s: doc_kit.confluence.confluence_to_markdown(s) for s in expected}, expected)
        self.assertEqual(dict(zip(expected, studio_imports(node_bin, list(expected)))), expected)

    def test_a_tag_name_ends_and_ignores_case_as_pythons_re_reads_it_in_both_importers_issue_126(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        a_letter_digit_or_underscore_continues_the_name = {
            "<bré</em>": "&lt;bré\n",
            "a<bré>b": "ab\n",
            "<preé>x</pre>": "x\n",
            "<h1é>T</h1>": "T\n",
            "<ulé><li>a</li></ul>": "- a\n",
            '<imgé src="i.png">': "\n",
            '<a_ href="u">x</a>': "x\n",
            "<td\u0663>x</td>": "x\n",
            '<img éalt="a" src="i.png">': "![](i.png)\n",
            '<ul class="inline-task-list"><li class="checkedé">x</li></ul>': "- [ ] x\n",
            '<div éclass="confluence-information-macro">x</div>': "x\n",
        }
        long_s_and_kelvin_sign_read_as_s_and_k = {
            "<\u017ftrong>x</\u017ftrong>": "**x**\n",
            "<\u017fcript>x</\u017fcript>y": "y\n",
            "<ac:tas\u212a-list><ac:task><ac:task-body>t</ac:task-body></ac:task></ac:tas\u212a-list>": "- [ ] t\n",
        }
        expected = {**a_letter_digit_or_underscore_continues_the_name, **long_s_and_kelvin_sign_read_as_s_and_k}
        self.assertEqual({s: doc_kit.confluence.confluence_to_markdown(s) for s in expected}, expected)
        self.assertEqual(dict(zip(expected, studio_imports(node_bin, list(expected)))), expected)

    def test_both_importers_strip_and_split_the_whitespace_pythons_str_methods_do_issue_126(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available")
        separators_and_next_line_are_whitespace_and_the_byte_order_mark_is_not = {
            "\x1f": "\n",
            "x\ufeff": "x\ufeff\n",
            "<p>\ufeffx\x1f</p>": "\ufeffx\n",
            "<h1>\x85T\x1f</h1>": "# T\n",
            "<table><tr><td>a\x1fb</td><td>\ufeffc</td></tr></table>": "| a b | \ufeffc |\n| --- | --- |\n",
            "<ul><li>a\x1fb</li></ul>": "- a b\n",
            "<ac:task-list><ac:task><ac:task-status>complete\x1f</ac:task-status><ac:task-body>t</ac:task-body></ac:task></ac:task-list>": "- [x] t\n",
            '<div class="x\x1fconfluence-information-macro">y</div>': ":::info\ny\n:::\n",
            '<div class="x\ufeffconfluence-information-macro">y</div>': "y\n",
            "<ac:link><ac:plain-text-link-body>\x1f<![CDATA[a<b]]></ac:plain-text-link-body></ac:link>": "a&lt;b\n",
            '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">\x1fT\ufeff</ac:parameter>'
            "<ac:rich-text-body>b</ac:rich-text-body></ac:structured-macro>": ":::info T\ufeff\nb\n:::\n",
            '<a href="u">\x1fx</a>': "[x](u)\n",
            '<img src="\x1fi.png" alt="\ufeffa">': "![\ufeffa](i.png)\n",
            "<pre>\x1fcode\x1f</pre>": "```\ncode\n```\n",
            '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">\x1fpy</ac:parameter>'
            "<ac:plain-text-body><![CDATA[\x1fx]]></ac:plain-text-body></ac:structured-macro>": "```py\nx\n```\n",
            "<blockquote>\x1fq\ufeff</blockquote>": "> q\ufeff\n",
        }
        expected = separators_and_next_line_are_whitespace_and_the_byte_order_mark_is_not
        self.assertEqual({s: doc_kit.confluence.confluence_to_markdown(s) for s in expected}, expected)
        self.assertEqual(dict(zip(expected, studio_imports(node_bin, list(expected)))), expected)

    def test_the_confluence_command_prints_the_nesting_warning_issue_113(self):
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "deep.md"
            src.write_text("> " * 3000 + "x\n", encoding="utf-8")
            out = pathlib.Path(td) / "deep.confluence.xml"
            r = run_cli("confluence", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn(f"dockit: warning: deep.md:1: {doc_kit.markdown.NESTING_TOO_DEEP_WARNING}", r.stderr)
            self.assertTrue(out.is_file())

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

    def test_reading_progress_reaches_full_at_the_bottom_at_any_zoom_and_reader_scale_on_a_page_and_in_the_studio_preview_issue_121(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required to run the page script in a fake window")
        with tempfile.TemporaryDirectory() as td:
            src = pathlib.Path(td) / "long.md"
            out = pathlib.Path(td) / "long.html"
            src.write_text("# Long\n\n" + "\n\n".join(f"Paragraph {i} of a long page." for i in range(60)) + "\n", encoding="utf-8")
            r = run_cli("html", str(src), "-o", str(out))
            self.assertEqual(r.returncode, 0, r.stderr)
            page_script = re.findall(r"<script>([\s\S]*?)</script>", out.read_text(encoding="utf-8"))[-1]
            bundle_path = pathlib.Path(td) / "studio.html"
            r = run_cli("playground", "-o", str(bundle_path))
            self.assertEqual(r.returncode, 0, r.stderr)
            bundle = bundle_path.read_text(encoding="utf-8")

        def studio_text_script(element_id: str) -> str:
            found = re.search(rf'<script id="{element_id}" type="text/plain">([\s\S]*?)</script>', bundle)
            self.assertIsNotNone(found, element_id)
            return found.group(1).replace("<\\/script", "</script")

        preview_kit_js = studio_text_script("kit-js")
        self.assertEqual(preview_kit_js, page_script, "the Studio preview runs the page's own script")
        harness = (
            "const assert = require('assert');\n"
            + PAGE_SCRIPTS_IN_A_FAKE_WINDOW_WITH_ZOOM_AND_DEVICE_PIXEL_SNAPPING_JS
            + "const PAGE_JS = "
            + json.dumps(page_script)
            + ";\nconst BRIDGE_JS = "
            + json.dumps(studio_text_script("pv-bridge"))
            + ";\nconst FONT_FACTORS = "
            + json.dumps(reader_scale_font_factors_of_kit_css())
            + ";\n"
            + r"""
const short = [];
for (const zoom of [1, 0.9, 1.1, 1.25, 1.5, 1.75])
for (const screenDpr of [1, 2])
for (const scale of ['md', 'lg', 'xl'])
for (const contentCssPx of [2400.3, 2999.7, 4321.55]) {
  const geometry = { contentCssPx, windowHeight: 777, zoom, screenDpr, scale, fontFactors: FONT_FACTORS };
  const label = `zoom ${zoom}, dpr ${screenDpr}, scale ${scale}, content ${contentCssPx}px`;
  const page = fakeWindow(geometry);
  page.run(PAGE_JS);
  page.paint();
  assert.strictEqual(page.progress(), '0.0000', `top of the page: ${label}`);
  page.scrollTo(page.max / 2);
  page.paint();
  assert.strictEqual(page.progress(), (page.scrollY / page.max).toFixed(4), `middle of the page: ${label}`);
  page.scrollTo(1e9);
  page.paint();
  if (page.progress() !== '1.0000') short.push(`page, ${label}: ${page.progress()} with ${page.gapToBottom().toFixed(3)}px left`);
  page.scrollTo(page.scrollY - 6);
  page.paint();
  assert.ok(Number(page.progress()) < 1, `6px above the bottom is not the bottom: ${label}`);

  const preview = fakeWindow(geometry);
  preview.run(BRIDGE_JS, { dataset: { session: 'S1', store: '{}' } });
  preview.run(PAGE_JS);
  preview.message({ dk: 'studio', s: 'S1', type: 'scroll', ratio: 1 });
  preview.paint();
  if (preview.progress() !== '1.0000') short.push(`Studio preview synced to the editor's end, ${label}: ${preview.progress()}`);
}
assert.deepStrictEqual(short, [], `the reading-progress bar stops short of full at the bottom:\n${short.join('\n')}`);
const pageThatFitsTheWindow = fakeWindow({ contentCssPx: 500.5, windowHeight: 777, zoom: 1.1, screenDpr: 2, scale: 'md', fontFactors: FONT_FACTORS });
pageThatFitsTheWindow.run(PAGE_JS);
pageThatFitsTheWindow.paint();
assert.strictEqual(pageThatFitsTheWindow.progress(), '0.0000', 'a page with nothing to scroll keeps an empty bar');
process.stdout.write('PROGRESS_OK');
"""
        )
        r = run_node_script(node_bin, harness, "reading_progress.js")
        self.assertEqual(r.returncode, 0, r.stderr[-4000:])
        self.assertEqual(r.stdout, "PROGRESS_OK")

    def test_the_syntax_guides_show_every_flow_feature_and_their_example_draws_alike_in_both_compilers_issue_122(self):
        flow_features = {
            "edge label -[label]->": 'class="dk-flow-edge-lbl"',
            "highlighted *Node*": 'class="dk-flow-box-hi"',
            "subtitle Node (sub)": 'class="dk-flow-sub"',
        }
        examples = {}
        for doc in ("docs/syntax.en.md", "docs/syntax.md"):
            section = re.search(r"^### [^\n]*`:::flow`[^\n]*\n([\s\S]*?)(?=^#{2,3} )", (REPO / doc).read_text(encoding="utf-8"), re.M)
            self.assertIsNotNone(section, f"{doc} has a :::flow section")
            text = section.group(1)
            spellings = {"-[label]->": r"`-\[[^\]`]+\]->`", "→": r"`→`", "*Node*": r"`\*[^`*]+\*`", "Node (sub)": r"`[^`(]+ \([^`)]+\)`"}
            undocumented = [name for name, pattern in spellings.items() if not re.search(pattern, text)]
            self.assertEqual(undocumented, [], f"{doc} does not show these :::flow spellings")
            found = re.search(r"^```markdown\n(:::flow [^\n]*\n[\s\S]*?^:::\n)", text, re.M)
            self.assertIsNotNone(found, f"{doc} has a :::flow example")
            examples[doc] = found.group(1)
        py_bodies = {}
        for doc, md in examples.items():
            _meta, body = doc_kit.markdown.MarkdownCompiler(REPO).compile(md)
            py_bodies[doc] = body
            missing = [feature for feature, mark in flow_features.items() if mark not in body]
            self.assertEqual(missing, [], f"the :::flow example of {doc} does not show these")
            rows = sorted(set(re.findall(r'<rect class="dk-flow-box(?:-hi)?" x="[0-9.]+" y="([0-9.]+)"', body)))
            self.assertGreaterEqual(len(rows), 2, f"the :::flow example of {doc} has a second row, joined with \u2192")
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("node binary required to draw the examples in the Studio compiler")
        harness = (
            STUDIO_JS_PREAMBLE
            + STUDIO_COMPILER_JS.read_text(encoding="utf-8")
            + "\nconst INPUTS = "
            + json.dumps(examples)
            + ";\nconst out = {};\nfor (const [k, md] of Object.entries(INPUTS)) out[k] = compileMd(md).bodyHtml;\n"
            + "process.stdout.write(JSON.stringify(out));\n"
        )
        r = run_node_script(node_bin, harness, "flow_examples.js")
        self.assertEqual(r.returncode, 0, r.stderr)
        studio_bodies = json.loads(r.stdout)
        for doc, body in py_bodies.items():
            self.assertEqual(collapse_whitespace_between_tags_only(studio_bodies[doc]), collapse_whitespace_between_tags_only(body), doc)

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
            + "  const res = compileMd(md, `${k}.md`);\n"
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
