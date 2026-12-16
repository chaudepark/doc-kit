import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { ENHANCE_JS, PREVIEW_RELOAD_SCRIPT, localImageReader } from '../../packages/cli/cli/page.ts';
import { PY_SPACE, pyStrip } from '../../packages/cli/cli/text.ts';
import { compileMd, diagnoseMd, splitFrontmatter, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { GOLDEN_DIR, assertGoldenJson } from './golden.js';
import { CORPUS, corpusMarkdown } from './harness.js';
import { REPO, dockit, temporaryDirectory } from './run.js';
import { STUDIO_JS_PREAMBLE, studioScript as studioScriptOf, studioLanguageScriptAfterTheCompilerFollowing, studioModuleJs } from './studio-dom.js';


const STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE = `const __TAURI_INTERNALS__ = (typeof STUB_TAURI !== 'undefined' && STUB_TAURI) ? { invoke: async () => null } : undefined;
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
  getElementsByTagName: () => ({ namedItem: getEl }),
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
`;

const PAGE_SCRIPTS_IN_A_FAKE_WINDOW_WITH_ZOOM_AND_DEVICE_PIXEL_SNAPPING_JS = `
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
`;

const HARNESS_STUDIO_HEARS_ONLY_ITS_OPAQUE_PREVIEW_FRAMES_MESSAGES_OF_A_KNOWN_SHAPE = `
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
const editor = { value: '# Title\\n\\n## Features\\n\\nBody', selectionStart: 0, scrollHeight: 300, clientHeight: 100, scrollTop: 100, addEventListener() {} };
const stat = { textContent: '' };
const statPos = { textContent: '', dataset: {} };
const statCount = { textContent: '', dataset: {} };
const docButton = { textContent: '', dataset: {}, classList: { toggle() {} } };
const docTitle = { textContent: '', dataset: {} };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const syncButton = { setAttribute() {}, textContent: '', dataset: {}, addEventListener() {} };
const appState = { lastHtml: '', syncScroll: true, scrollRaf: 0, pvLoaded: false, pvSig: '', pvSession: '', pvScrollY: 0, currentName: 'README.md' };
const posted = [];
const frameWin = { postMessage: (m, o) => posted.push([m, o]) };
const previewFrame = { contentWindow: frameWin, srcdoc: '', clientHeight: 100 };

__COMPILER_SRC__
__LANGUAGE_SRC__
__PREVIEW_SRC__
__LINKS_SRC__
const PV_BRIDGE_SOURCE = __PV_BRIDGE_SOURCE__;

(async () => {

assert.strictEqual(typeof onMessage, 'function', 'preview.js must listen for messages');
render();
const doc1 = previewFrame.srcdoc;
const session1 = appState.pvSession;
assert.ok(/^[0-9a-f]{32}$/.test(session1), 'per-load session id');
const csp = doc1.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
assert.ok(csp, 'the preview carries its own CSP');
assert.strictEqual(doc1.split('http-equiv="Content-Security-Policy"').length - 1, 1, "the page's own hash policy gives way to the preview's nonce policy");
const scriptSrc = csp[1].split(';').map(x => x.trim()).find(x => x.startsWith('script-src'));
assert.ok(/^script-src 'nonce-[0-9a-f]{32}'$/.test(scriptSrc), 'scripts run by nonce only: ' + scriptSrc);
const nonce = scriptSrc.match(/nonce-([0-9a-f]+)/)[1];
const scripts = [...doc1.matchAll(/<script([^>]*)>/g)].map(m => m[1]).filter(a => !/type="application\\/json"/.test(a));
assert.strictEqual(scripts.length, 2, 'bridge + page script: ' + scripts);
for (const a of scripts) assert.ok(a.includes(\`nonce="\${nonce}"\`), 'every script has the nonce: ' + a);
assert.ok(doc1.includes(\`data-session="\${session1}"\`) && doc1.includes('/*bridge*/'), 'bridge is injected with the session id');
assert.ok(doc1.indexOf('Content-Security-Policy') < doc1.indexOf('<style'), 'CSP comes before any content');

const from = (data, o = {}) => onMessage(Object.assign({ data, source: frameWin, origin: 'null' }, o));
const msg = (type, extra = {}) => Object.assign({ dk: 'pv', s: appState.pvSession, type }, extra);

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

from(msg('ready'));
assert.strictEqual(appState.pvLoaded, true);
assert.deepStrictEqual(posted.map(([m, o]) => [m.type, m.s, o]), [['scroll', session1, '*']]);
assert.strictEqual(posted[0][0].ratio, 0.5);

editor.value = '# Title\\n\\n## Features\\n\\nBody changed';
render();
assert.strictEqual(previewFrame.srcdoc, doc1, 'no reload for a body edit');
assert.strictEqual(posted[1][0].type, 'patch');
assert.ok(posted[1][0].main.includes('Body changed'));
assert.ok(doc1.includes('<title>Title</title>') && doc1.includes('data-mins-full="1"'), 'the preview is the page the CLI writes');

editor.value = '# Title\\n\\n## Features\\n\\n' + 'word '.repeat(700);
render();
assert.strictEqual(previewFrame.srcdoc, doc1, 'no reload when only the reading time changes');
assert.strictEqual(posted[2][0].type, 'patch');
assert.strictEqual(posted[2][0].readtime, 'data-mins-full="4" data-mins-simple="4">~4 min read');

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
toasts.length = 0;
bridgeAnswer = () => { throw 'ユーザー名やパスワードを含む URL は開けません'; };
from(msg('link', { href: 'https://user:pw@example.com/' }));
await tick();
assert.strictEqual(toasts.length, 1);
assert.ok(toasts[0].includes('外部リンクを開けませんでした') && toasts[0].includes('ユーザー名'), toasts[0]);
assert.ok(/href\\.slice\\(0, 2049\\)/.test(PV_BRIDGE_SOURCE), 'the preview bridge keeps the overflow visible');
invoked.length = 0; toasts.length = 0;
from(msg('link', { href: 'https://example.com/' + 'a'.repeat(2029) }));
await tick();
assert.deepStrictEqual(invoked, []);
assert.ok(toasts[0].includes('長すぎます'), toasts[0]);

from(msg('store', { key: 'dk-theme', value: 'light' }));
from(msg('store', { key: 'dk-chk:srcdoc:Title', value: '{"cl-1-0":true}' }));
from(msg('store', { key: 'dk-studio-draft', value: 'pwned' }));
from(msg('store', { key: 'dk-ed-size', value: '99' }));
from(msg('store', { key: 'dk-theme2', value: 'x' }));
from(msg('store', { key: 'dk-scale', value: 'x'.repeat(70000) }));
from(msg('store', { key: 'dk-depth', value: 7 }));
assert.deepStrictEqual(stored, [], 'nothing reaches localStorage');

editor.value = '# Title\\n\\n## Features\\n\\nBody\\n\\n## More\\n\\nText';
render();
assert.notStrictEqual(previewFrame.srcdoc, doc1);
assert.notStrictEqual(appState.pvSession, session1);
assert.strictEqual(appState.pvLoaded, false);
const store = JSON.parse(previewFrame.srcdoc.match(/data-store="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.deepStrictEqual(store, { 'dk-theme': 'light', 'dk-chk:srcdoc:Title': '{"cl-1-0":true}' });
const nToasts = toasts.length;
from(Object.assign(msg('link', { href: 'other.md' }), { s: session1 }));
assert.strictEqual(toasts.length, nToasts, 'messages of the previous page are ignored');

assert.strictEqual(postToPreview({ type: 'print' }), false);
from(msg('ready'));
assert.strictEqual(postToPreview({ type: 'print' }), true);
assert.strictEqual(posted[posted.length - 1][0].type, 'print');
process.stdout.write('PREVIEW_MESSAGES_OK');
})().catch(e => { console.error(e); process.exit(1); });
`;

const HARNESS_THE_BRIDGE_PATCHES_THE_READING_TIME_FOR_THE_DEPTH_SHOWN = `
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
`;

const HARNESS_THE_STATUS_BAR_READING_TIME_OF_EACH_DOCUMENT_AND_DEPTH = `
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
const editor = { value: '', selectionStart: 0, scrollHeight: 100, clientHeight: 100, scrollTop: 0, addEventListener() {} };
const stat = { textContent: '' };
const statPos = { textContent: '', dataset: {} };
const statCount = { textContent: '', dataset: {} };
const docButton = { textContent: '', dataset: {}, classList: { toggle() {} } };
const docTitle = { textContent: '', dataset: {} };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const syncButton = { setAttribute() {}, textContent: '', dataset: {}, addEventListener() {} };
const appState = { lastHtml: '', syncScroll: false, scrollRaf: 0, pvLoaded: false, pvShell: '', pvSession: '', pvScrollY: 0, currentName: 'doc.md' };
const frameWin = { postMessage() {} };
const previewFrame = { contentWindow: frameWin, srcdoc: '', clientHeight: 100 };
__COMPILER_SRC__
__LANGUAGE_SRC__
__PREVIEW_SRC__
const DOCS = __DOCS__;
const header = () => appState.lastHtml.match(/<span class="dk-readtime" data-mins-full="(\\d+)" data-mins-simple="(\\d+)">([^<]*)<\\/span>/);
const shown = () => ({ status: statCount.textContent, header: header()[3], full: header()[1], simple: header()[2] });
const pickDepth = value => onMessage({ source: frameWin, origin: 'null', data: { dk: 'pv', s: appState.pvSession, type: 'store', key: 'dk-depth', value } });
const out = {};
for (const [name, md] of Object.entries(DOCS)) {
  editor.value = md;
  render();
  out[name] = shown();
}
pickDepth('full');
out.deepAfterPickingFull = shown();
pickDepth('simple');
out.deepAfterPickingSimple = shown();
process.stdout.write(JSON.stringify(out));
`;

const HARNESS_BOTH_STUDIO_FUNCTIONS_FINISH_WITHIN_250MS_ON_STRAY_COLONS_AND_EVERY_PRESET_WITH_EVERY_SNIPPET_AT_EOF = `
const ctx = vm.createContext({ KIT_CSS, KIT_JS, esc, visW });
vm.runInContext(__COMPILER_SRC_JSON__, ctx, { timeout: 1000 });

const cases = [
  ['stray_colons', ':::'],
  ['colons_space', '::: '],
  ['four_colons', '::::'],
  ['colons_num', ':::123'],
  ['colons_jp', ':::日本語'],
  ['colons_code', ':::\`code\`'],
  ['colons_dash', ':::-'],
  ['colons_bang', ':::!'],
  ['colons_brace', ':::{'],
  ['colons_colon_name', ':::tldr:'],
  ['para_stray_para', 'para\\n:::\\npara'],
  ['jp_stray_block', ':::日本語\\nx\\n:::'],
  ['extra_close', ':::info\\nhello\\n:::\\n:::'],
  ['fence_swallows_open', '\`\`\`\\n:::info\\n\`\`\`\\n:::\\n'],
];

for (const [pk, md] of Object.entries(PRESETS)) {
  assert.ok(md.endsWith('\\n'), \`preset \${pk} must end with a trailing newline\`);
  for (const [sk, sn] of Object.entries(SNIPPETS)) {
    const rep = sn[0] + sn[1] + sn[2];
    cases.push([\`preset_\${pk}_eof_\${sk}\`, md + rep]);
    cases.push([\`preset_\${pk}_on_close_\${sk}\`, md.trimEnd() + rep]);
  }
}

for (const [name, input] of cases) {
  ctx.__IN__ = input;
  for (const fn of ['diagnoseMd', 'compileMd']) {
    try {
      vm.runInContext(\`\${fn}(__IN__)\`, ctx, { timeout: 250 });
    } catch (err) {
      throw new Error(\`Studio JS \${fn} failed/hung on case "\${name}": \${err.message}\`);
    }
  }
}

ctx.__P1__ = 'para\\n:::\\npara';
ctx.__P2__ = ':::日本語\\nx\\n:::';
const parityOut = {
  p1: vm.runInContext('compileMd(__P1__).bodyHtml', ctx, { timeout: 250 }),
  p2: vm.runInContext('compileMd(__P2__).bodyHtml', ctx, { timeout: 250 }),
};
process.stdout.write(JSON.stringify(parityOut));
`;

const HARNESS_THE_EDITOR_MARKS_EACH_WARNED_LINE = `
const out = {};
const text = ['---', 'toc: maybe', '---', '  - item  <b>&amp;', '\\tTab\\t![x](/x.png)', '## 長い行です ![y](../y.png)', '', ':::nope', 'x', ':::', 'after'].join('\\n');
editor.value = text;
const warnings = compileMd(text).warnings;
out.warnings = warnings;
out.byLine = [...warningsByLine([{ line: 6, message: 'B' }, { line: 2, message: 'A' }, { line: 6, message: 'C' }])];
out.html = unwrapMarkup(editorMarksHtml(text, warningsByLine(warnings)));
out.htmlWithAStaleLine = unwrapMarkup(editorMarksHtml('one\\n  two  ', warningsByLine([{ line: 2, message: 'm' }, { line: 9, message: 'gone' }])));
out.htmlUpToTheLastWarnedLine = unwrapMarkup(editorMarksHtml('a\\nb\\nc\\nd', warningsByLine([{ line: 2, message: 'm' }])));

const fontSizes = [11, 12.9, 14.4, 15.9, 18, 20.25, 24];
const style = size => ({
  fontFamily: 'ui-monospace, Menlo', fontSize: \`\${size}px\`, fontStyle: 'normal', fontWeight: '400', fontStretch: '100%', fontVariant: 'normal',
  fontKerning: 'auto', fontFeatureSettings: 'normal', fontVariationSettings: 'normal', lineHeight: \`\${size * 1.8}px\`, letterSpacing: 'normal',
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
out.hits = [[50, 108], [50, 97], [50, 92], [301, 108], [100, 235], [130, 235], [10, 108]].map(([x, y]) => lineUnderPointer(marks, { x, y }, 26));

global.getComputedStyle = () => style(14.4);
global.window.innerWidth = 1200;
const marksLayer = document.getElementById('ed-marks'), marksText = document.getElementById('ed-marks-text'), tip = document.getElementById('ed-tip');
Object.assign(editor, box(0, 0));
markWarningsInEditor(warnings);
out.shown = { hidden: marksLayer.hidden, html: marksText.innerHTML, width: marksText.style.width, frameWidth: marksLayer.style.width, transform: marksText.style.transform };
marksText.querySelectorAll = sel => (sel === '.st-ed-warn' ? [{ dataset: { line: '6' }, getClientRects: () => [rect(40, 140, 300, 157)] }] : []);
editor.dispatch('mousemove', { clientX: 60, clientY: 150 });
out.tipOverAMark = { hidden: tip.hidden, text: tip.textContent };
editor.dispatch('mousemove', { clientX: 60, clientY: 400 });
out.tipAwayFromMarks = tip.hidden;
editor.dispatch('mousemove', { clientX: 60, clientY: 150 });
editor.scrollTop = 321;
editor.dispatch('scroll', {});
out.afterScroll = { tipHidden: tip.hidden, transform: marksText.style.transform };
tip.offsetWidth = 100;
editor.selectionStart = text.split('\\n').slice(0, 5).join('\\n').length + 3;
editor.dispatch('keyup', { key: 'ArrowDown' });
out.tipAtTheCaretLine = { hidden: tip.hidden, text: tip.textContent, left: tip.style.left, top: tip.style.top };
editor.dispatch('keydown', { key: 'x' });
editor.dispatch('keyup', { key: 'x' });
out.tipWhileTyping = tip.hidden;
editor.selectionStart = 0;
editor.dispatch('keyup', { key: 'ArrowUp' });
out.tipOffTheMarkedLines = tip.hidden;
markWarningsInEditor([]);
out.cleared = { hidden: marksLayer.hidden, html: marksText.innerHTML, tipHidden: tip.hidden };
process.stdout.write(JSON.stringify(out));
`;

const HARNESS_THE_READING_PROGRESS_REACHES_FULL_AT_THE_BOTTOM = `
const short = [];
for (const zoom of [1, 0.9, 1.1, 1.25, 1.5, 1.75])
for (const screenDpr of [1, 2])
for (const scale of ['md', 'lg', 'xl'])
for (const contentCssPx of [2400.3, 2999.7, 4321.55]) {
  const geometry = { contentCssPx, windowHeight: 777, zoom, screenDpr, scale, fontFactors: FONT_FACTORS };
  const label = \`zoom \${zoom}, dpr \${screenDpr}, scale \${scale}, content \${contentCssPx}px\`;
  const page = fakeWindow(geometry);
  page.run(PAGE_JS);
  page.paint();
  assert.strictEqual(page.progress(), '0.0000', \`top of the page: \${label}\`);
  page.scrollTo(page.max / 2);
  page.paint();
  assert.strictEqual(page.progress(), (page.scrollY / page.max).toFixed(4), \`middle of the page: \${label}\`);
  page.scrollTo(1e9);
  page.paint();
  if (page.progress() !== '1.0000') short.push(\`page, \${label}: \${page.progress()} with \${page.gapToBottom().toFixed(3)}px left\`);
  page.scrollTo(page.scrollY - 6);
  page.paint();
  assert.ok(Number(page.progress()) < 1, \`6px above the bottom is not the bottom: \${label}\`);

  const preview = fakeWindow(geometry);
  preview.run(BRIDGE_JS, { dataset: { session: 'S1', store: '{}' } });
  preview.run(PAGE_JS);
  preview.message({ dk: 'studio', s: 'S1', type: 'scroll', ratio: 1 });
  preview.paint();
  if (preview.progress() !== '1.0000') short.push(\`Studio preview synced to the editor's end, \${label}: \${preview.progress()}\`);
}
assert.deepStrictEqual(short, [], \`the reading-progress bar stops short of full at the bottom:\\n\${short.join('\\n')}\`);
const pageThatFitsTheWindow = fakeWindow({ contentCssPx: 500.5, windowHeight: 777, zoom: 1.1, screenDpr: 2, scale: 'md', fontFactors: FONT_FACTORS });
pageThatFitsTheWindow.run(PAGE_JS);
pageThatFitsTheWindow.paint();
assert.strictEqual(pageThatFitsTheWindow.progress(), '0.0000', 'a page with nothing to scroll keeps an empty bar');
process.stdout.write('PROGRESS_OK');
`;

const COMPILER_JS = 'packages/cli/studio/js/compiler.js';
const STUDIO_JS_DIR = 'packages/cli/studio/js';
const KITCHEN_SINK = 'tests/fixtures/kitchen_sink.md';
const SPEC_DIR = 'tests/spec';
const SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST = ['.studio.html', '.meta.json', '.html'];

const read = rel => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const studioScript = rel => studioScriptOf(`${REPO}/${rel}`);
const goldenInput = name => JSON.parse(fs.readFileSync(`${GOLDEN_DIR}/${name}`, 'utf-8'));
const NESTING_LIMITS_OF_THE_PYTHON_COMPILER = goldenInput('compiler-spec/nesting-limits.json');
const MAX_NESTING_DEPTH = NESTING_LIMITS_OF_THE_PYTHON_COMPILER.MAX_NESTING_DEPTH;
const NESTING_TOO_DEEP_WARNING = NESTING_LIMITS_OF_THE_PYTHON_COMPILER.NESTING_TOO_DEEP_WARNING;
const WHITESPACE_BETWEEN_TAGS = new RegExp(`>[${PY_SPACE}]+<`, 'g');
const collapseWhitespaceBetweenTagsOnly = html => pyStrip(html).replace(WHITESPACE_BETWEEN_TAGS, '><');
const digest = text => ({ sha256: crypto.createHash('sha256').update(text, 'utf-8').digest('hex'), bytes: Buffer.byteLength(text, 'utf-8') });
const fill = (template, values) => Object.entries(values).reduce((text, [key, value]) => text.replaceAll(key, () => value), template);
const countOf = (text, part) => text.split(part).length - 1;
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
const markdownFilesIn = dir => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.md')).map(name => `${dir}/${name}`);
const scratchDir = () => temporaryDirectory('dockit-compiler-spec-');
const readCorpus = rel => fs.readFileSync(`${CORPUS}/${rel}`, 'utf-8');
const withoutAssets = page => page.replaceAll(ENHANCE_JS, '<ENHANCE JS>');
const isMarkdownDirectlyIn = dir => rel => rel.startsWith(`${dir}/`) && !rel.slice(dir.length + 1).includes('/') && rel.endsWith('.md');
const corpusMarkdownIn = dir => corpusMarkdown().filter(isMarkdownDirectlyIn(dir));
const warningLineOf = warning => warning.line;
const messageOf = warning => warning.message;

function runNodeScript(script, fileName) {
  const file = `${scratchDir()}/${fileName}`;
  fs.writeFileSync(file, script);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf-8', timeout: 30000 });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function previewBridgeScriptTag() {
  const page = read('packages/cli/studio/index.html');
  const start = page.indexOf('<script id="pv-bridge"');
  assert.notEqual(start, -1, 'index.html has the preview bridge');
  const end = page.indexOf('</script>', start);
  assert.notEqual(end, -1, 'the preview bridge is closed');
  return page.slice(start, end);
}

test('studio preview messages are checked and narrow', () => {
  const script = "const assert = require('assert');\n" + STUDIO_JS_PREAMBLE + fill(HARNESS_STUDIO_HEARS_ONLY_ITS_OPAQUE_PREVIEW_FRAMES_MESSAGES_OF_A_KNOWN_SHAPE, {
    __COMPILER_SRC__: studioScript(COMPILER_JS),
    __LANGUAGE_SRC__: studioLanguageScriptAfterTheCompilerFollowing(['ja']),
    __PREVIEW_SRC__: read(`${STUDIO_JS_DIR}/preview.js`),
    __LINKS_SRC__: studioModuleJs('links.js'),
    __PV_BRIDGE_SOURCE__: JSON.stringify(previewBridgeScriptTag()),
  });
  const r = runNodeScript(script, 'test_preview_messages.js');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'PREVIEW_MESSAGES_OK');
});

test('the preview bridge patches the reading time for the depth shown issue 52', () => {
  const bridge = read('packages/cli/studio/index.html').match(/<script id="pv-bridge" type="text\/plain">([\s\S]*?)<\/script>/)[1];
  const script = "const assert = require('assert');\nconst vm = require('vm');\n" + `const BRIDGE = ${JSON.stringify(bridge)};\n` + HARNESS_THE_BRIDGE_PATCHES_THE_READING_TIME_FOR_THE_DEPTH_SHOWN;
  const r = runNodeScript(script, 'bridge_readtime.js');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'READTIME_PATCH_OK');
});

const STATUS_BAR_DOCS = {
  english: '# Plan\n\n' + range(0, 10).map(() => Array(30).fill('alpha').join(' ')).join('\n\n') + '\n',
  japanese: '# 計画\n\n' + range(0, 10).map(() => '読みやすい文章です。'.repeat(8)).join('\n\n') + '\n',
  deep: '---\ndepth: simple\n---\n# Deep\n\nShort intro.\n\n:::deep More\n' + Array(440).fill('beta').join(' ') + '\n:::\n',
};

const minutesInTheStudioStatusBar = shown => Number(shown.status.match(/· 約 (\d+) 分$/)[1]);

function readingTimeDockitHtmlPutsInThePageHeader(md) {
  const dir = scratchDir();
  fs.writeFileSync(`${dir}/doc.md`, md);
  const cli = dockit(['html', `${dir}/doc.md`, '-o', `${dir}/doc.html`]);
  assert.equal(cli.code, 0, cli.stderr);
  return fs.readFileSync(`${dir}/doc.html`, 'utf-8').match(/<span class="dk-readtime"[^>]*>([^<]*)<\/span>/)[1];
}

function studioStatusBars() {
  const script = STUDIO_JS_PREAMBLE + fill(HARNESS_THE_STATUS_BAR_READING_TIME_OF_EACH_DOCUMENT_AND_DEPTH, {
    __COMPILER_SRC__: studioScript(COMPILER_JS),
    __LANGUAGE_SRC__: studioLanguageScriptAfterTheCompilerFollowing(['ja']),
    __PREVIEW_SRC__: read(`${STUDIO_JS_DIR}/preview.js`),
    __DOCS__: JSON.stringify(STATUS_BAR_DOCS),
  });
  const r = runNodeScript(script, 'status_bar_reading_time.js');
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('the status bar shows the reading time the page header shows issue 128', () => {
  const studio = {};
  beforeAll(() => Object.assign(studio, studioStatusBars()));
  for (const [name, md] of Object.entries(STATUS_BAR_DOCS)) {
    test(name, () => {
      assert.equal(studio[name].header, readingTimeDockitHtmlPutsInThePageHeader(md));
      assert.equal(minutesInTheStudioStatusBar(studio[name]), Number(studio[name].header.match(/\d+/)[0]), JSON.stringify(studio[name]));
    });
  }
  afterAll(() => {
    assert.deepEqual([minutesInTheStudioStatusBar(studio.english), minutesInTheStudioStatusBar(studio.japanese)], [2, 2]);
    assert.equal(studio.deep.header, `~${studio.deep.simple} min read`);
    assert.ok(Number(studio.deep.simple) < Number(studio.deep.full));
    assert.equal(minutesInTheStudioStatusBar(studio.deepAfterPickingFull), Number(studio.deep.full));
    assert.equal(minutesInTheStudioStatusBar(studio.deepAfterPickingSimple), Number(studio.deep.simple));
  });
});

const STUDIO_TEMPLATE = /^template\.studio\.([^.]+)$/;
const STUDIO_SNIPPET = /^template\.snippet\.([^.]+)$/;

const snippetParts = (catalog, key) => [catalog[key].split('{text}')[0], catalog[`${key}.text`], catalog[key].split('{text}')[1]];

function studioTemplatesOf(lang, catalog) {
  const keys = Object.keys(catalog);
  return {
    presets: keys.filter(key => STUDIO_TEMPLATE.test(key)).map(key => [`${lang}_${STUDIO_TEMPLATE.exec(key)[1]}`, catalog[key]]),
    snippets: keys.filter(key => STUDIO_SNIPPET.test(key)).map(key => [`${lang}_${STUDIO_SNIPPET.exec(key)[1]}`, snippetParts(catalog, key)]),
  };
}

function studioTemplatesInEveryCatalog() {
  const catalogs = fs.readdirSync(`${REPO}/packages/cli/i18n`).filter(name => name.endsWith('.json'));
  const each = catalogs.map(file => studioTemplatesOf(file.slice(0, -'.json'.length), JSON.parse(read(`packages/cli/i18n/${file}`))));
  return { presets: Object.fromEntries(each.flatMap(of => of.presets)), snippets: Object.fromEntries(each.flatMap(of => of.snippets)) };
}

test('studio js compiler terminates and matches cli on stray colons', () => {
  const { presets, snippets } = studioTemplatesInEveryCatalog();
  assert.ok(Object.keys(presets).length >= 6 && Object.keys(snippets).length >= 32, 'every catalog holds the Studio templates and snippets');
  const harness = HARNESS_BOTH_STUDIO_FUNCTIONS_FINISH_WITHIN_250MS_ON_STRAY_COLONS_AND_EVERY_PRESET_WITH_EVERY_SNIPPET_AT_EOF;
  const script = "const assert = require('assert');\nconst vm = require('vm');\n" + STUDIO_JS_PREAMBLE + `const PRESETS = ${JSON.stringify(presets)};\nconst SNIPPETS = ${JSON.stringify(snippets)};\n`
    + fill(harness, { __COMPILER_SRC_JSON__: JSON.stringify(studioScript(COMPILER_JS)) });
  const r = runNodeScript(script, 'test_termination.js');
  assert.equal(r.code, 0, r.stderr);
  const studioBodiesOfStrayColonParagraphs = JSON.parse(r.stdout);
  assertGoldenJson('compiler-spec/stray-colons.json', { p1: pyStrip(studioBodiesOfStrayColonParagraphs.p1), p2: pyStrip(studioBodiesOfStrayColonParagraphs.p2) });
});

const BOM_BASE_MD = '---\ntitle: BOM Title\nlead: Summary line.\n---\n\n# Heading\n\nBody paragraph.\n\n:::warn Heads up\nCheck details.\n:::\n';
const EDGE_NUL_BOM = '\x00\ufeff---\ntitle: Edge\n---\n# H\n';
const EDGE_DOUBLE_BOM = '\ufeff\ufeff# H\n';

const lineEndingVariants = text => ({
  lf: text,
  crlf: text.replaceAll('\n', '\r\n'),
  cr: text.replaceAll('\n', '\r'),
  bom_lf: '\ufeff' + text,
  bom_crlf: '\ufeff' + text.replaceAll('\n', '\r\n'),
  bom_cr: '\ufeff' + text.replaceAll('\n', '\r'),
});

function assertCompilesLikeTheLfVariant(name, text, reference) {
  const c = compileMd(text);
  assert.deepEqual(splitFrontmatter(text).meta, reference.meta, `frontmatter mismatch for ${name}`);
  assert.equal(c.bodyHtml, reference.page.bodyHtml, `bodyHtml mismatch for ${name}`);
  assert.equal(c.header, reference.page.header, `header mismatch for ${name}`);
  assert.ok(!c.bodyHtml.includes('\ufeff'), `BOM leaked into bodyHtml for ${name}`);
  assert.ok(!c.bodyHtml.includes('\r'), `CR leaked into bodyHtml for ${name}`);
  assert.ok(!c.bodyHtml.includes('title: BOM Title'), `frontmatter leaked in bodyHtml (${name})`);
}

function assertEveryEntrypointNormalizesBomCrlfAndCrAlike(variants, diagVariants) {
  const reference = { meta: splitFrontmatter(variants.lf).meta, page: compileMd(variants.lf) };
  assert.equal(reference.meta.title, 'BOM Title');
  assert.equal(reference.meta.lead, 'Summary line.');
  for (const [name, text] of Object.entries(variants)) assertCompilesLikeTheLfVariant(name, text, reference);
  const referenceDiagnosis = diagnoseMd(diagVariants.lf);
  for (const [name, text] of Object.entries(diagVariants)) assert.deepEqual(diagnoseMd(text), referenceDiagnosis, `diagnoseMd mismatch for ${name}`);
}

function assertStripsANulBeforeABomAndRepeatedLeadingBoms() {
  assert.equal(splitFrontmatter(EDGE_NUL_BOM).meta.title, 'Edge');
  assert.ok(!compileMd(EDGE_NUL_BOM).bodyHtml.includes('title: Edge'), 'NUL+BOM frontmatter must not leak');
  const doubleBom = compileMd(EDGE_DOUBLE_BOM);
  assert.equal(doubleBom.title, 'H', 'repeated BOM must be stripped before H1');
  assert.ok(!doubleBom.header.includes('\ufeff') && !doubleBom.bodyHtml.includes('\ufeff'), 'repeated BOM must not leak');
  assert.ok(doubleBom.bodyHtml.includes('<h1'));
}

function assertDockitHtmlLeavesTheBomSourceBytesOnDiskUntouched(bomCrlfText) {
  const dir = scratchDir();
  const rawBytes = Buffer.from(bomCrlfText, 'utf-8');
  assert.ok(rawBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
  fs.writeFileSync(`${dir}/bom.md`, rawBytes);
  const build = dockit(['html', `${dir}/bom.md`, '-o', `${dir}/bom.html`]);
  assert.equal(build.code, 0, build.stderr);
  const built = fs.readFileSync(`${dir}/bom.html`, 'utf-8');
  assert.ok(built.includes('<title>BOM Title</title>'));
  assert.ok(!built.includes('\ufeff'));
  assert.ok(fs.readFileSync(`${dir}/bom.md`).equals(rawBytes), 'dockit html must not modify source BOM bytes on disk');
}

test('bom crlf and cr normalization parity without mutating source', () => {
  const variants = lineEndingVariants(BOM_BASE_MD);
  const diagVariants = lineEndingVariants(read('apps/web/sample.md').replaceAll('\r\n', '\n'));
  assertEveryEntrypointNormalizesBomCrlfAndCrAlike(variants, diagVariants);
  assertStripsANulBeforeABomAndRepeatedLeadingBoms();
  assertDockitHtmlLeavesTheBomSourceBytesOnDiskUntouched(variants.bom_crlf);
  assert.deepEqual(variants, lineEndingVariants(BOM_BASE_MD), 'compiling must not alter the input strings');
  assert.ok(variants.bom_crlf.startsWith('\ufeff'), 'original BOM input must remain intact');
});

function codePointsAroundEveryEdge() {
  const bigRange = (from, to) => range(from, to).map(BigInt);
  const planeEnds = range(1, 17).flatMap(plane => [0xfffdn, 0xfffen, 0xffffn].map(low => BigInt(plane) * 0x10000n + low));
  return [...bigRange(0x00, 0x200), ...bigRange(0xd7fe, 0xe001), ...bigRange(0xfdce, 0xfdf1), ...bigRange(0xfffc, 0x10002), ...planeEnds, 0x10ffffn, 0x110000n, 10n ** 30n];
}

function characterReferenceSamples() {
  const names = goldenInput('compiler-spec/html5-entity-names.json');
  const legacy = names.filter(name => !name.endsWith(';'));
  const codePoints = codePointsAroundEveryEdge();
  return {
    'a&NAMEb': names.map(name => `a&${name}b`),
    '&NAME without its semicolon': names.map(name => `&${name.replace(/;+$/, '')}`),
    '&LEGACYxyz;': legacy.map(name => `&${name}xyz;`),
    '&LEGACY9=1': legacy.map(name => `&${name}9=1`),
    '&#DECIMAL;': codePoints.map(cp => `&#${cp};`),
    '&#DECIMAL': codePoints.map(cp => `&#${cp}`),
    '&#xhex;': codePoints.map(cp => `&#x${cp.toString(16)};`),
    '&#XHEXz': codePoints.map(cp => `&#X${cp.toString(16).toUpperCase()}z`),
  };
}

const OTHER_CHARACTER_REFERENCES = ['&#;', '&#x;', '&;', '& amp;', '&amp;amp;', '&&lt;;', '&' + 'a'.repeat(33) + ';', '&notin; &notit; &notin &ampx &AMPx; &copy2', '&\u{1d504};', '&' + '\u{1d504}'.repeat(32) + ';'];

test('studio js decodes every character reference as html unescape does issue 52', () => {
  const groups = Object.entries(characterReferenceSamples()).map(([group, samples]) => [group, { samples: samples.length, ...digest(JSON.stringify(samples.map(unescapeHtml))) }]);
  assertGoldenJson('compiler-spec/character-references.json', {
    groups: Object.fromEntries(groups),
    others: OTHER_CHARACTER_REFERENCES.map(sample => [sample, unescapeHtml(sample)]),
  });
});

test('a search snippet decodes only the references the page text keeps in both compilers issue 52', () => {
  const md = '## Query\n\nOpen ?w=1&deg=90&copy=2 and Caf&eacute; &copy 2026 &amp; co.\n\n## Next\n\nx\n';
  const shownAs = 'Open ?w=1&deg=90&copy=2 and Café &copy 2026 & co.';
  const island = compileMd(md).fullHtml.match(/<script id="dk-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  const search = JSON.parse(island).search;
  assert.equal(search[0].sub, shownAs);
  assert.equal(search[0].q, 'query ' + shownAs.toLowerCase());
  assertGoldenJson('compiler-spec/search-snippet.json', search);
});

const JA_PROSE = 'この文書は日本語で書かれています。読みやすさを確かめるための段落です。';
const DOCUMENTS_AROUND_THE_BODY = {
  'no-heading.md': 'no heading at all, so the file name is the title\n',
  'a.b.md': 'Only the last suffix leaves the file name.\n',
  'quoted.md': '---\ntitle: "It\'s <b> & \'q\'"\nlead: \'one\' & "two" <i>\nbadge: B&<\n---\n\n## One\n\na\n\n## Two\n\nb\n',
  'toc-forced.md': '---\ntoc: TRUE\n---\n# Head\n\n## Only one section\n\nx\n',
  'toc-off.md': '---\ntoc: no\n---\n## a\n\nx\n\n## b\n\ny\n',
  'toc-empty.md': '---\ntoc:\n---\n## a\n\nx\n\n## b\n\ny\n',
  'lang-and-depth.md': '---\nlang: ja\ndepth: Simple\n---\n\n# Deep\n\n## One\n\nx\n\n:::deep\n' + 'word '.repeat(700) + '\n:::\n\n## Two\n\ny\n',
  'depth-without-deep.md': '---\ndepth: simple\n---\n\n## One\n\nx\n\n## Two\n\ny\n',
  'lang-fr.md': '---\nlang: fr\n---\n\n# Bonjour\n\n## Un\n\nx\n\n## Deux\n\ny\n',
  'views.md': ':::home\nwelcome\n:::\n\n:::view Getting Started\n## Start here &amp; <go>\n\nx\n:::\n\n:::view b\ntext\n:::\n\n## Other\n\n## Other2\n',
  'glossary-ja.md': '# 用語\n\n:::glossary\n- API: 部品同士をつなぐ約束ごと\n- 差分|diff: 変更の前後の違い\n:::\n\n## 使い方\n\nAPI と差分の説明。' + JA_PROSE.repeat(40) + '\n\n## 注意\n\n[言葉]{tip="説明 & <b>"}\n',
  'tip-only.md': '# Tip\n\nA [word]{tip="its meaning"} here.\n',
  'references.md': '# T &amp; &eacute;\n\n## Caf&eacute; it\'s "q" <x>\n\nOpen ?w=1&deg=90&copy=2 and &copy 2026.\n\n## B\n\n### Sub &lt;3\n\ntext\n',
  'code-and-comments.md': '# Code\n\n<!-- a comment with many words that are not read -->\n\n```python\n' + 'x = 1\n'.repeat(400) + '```\n\nInline `code words here` and prose.\n',
};

test('studio writes the page the cli writes around the body issue 52', () => {
  const pages = Object.entries(DOCUMENTS_AROUND_THE_BODY).map(([name, md]) => [name, digest(withoutAssets(compileMd(md, name, { kitCss: '/* kit */', kitJs: ENHANCE_JS }).fullHtml))]);
  assertGoldenJson('compiler-spec/studio-pages.json', Object.fromEntries(pages));
});

const repositoryDocumentsInTheCorpus = () => [...corpusMarkdownIn('docs'), ...corpusMarkdownIn('showcase'), 'src/sample.md', 'README.md', KITCHEN_SINK, ...corpusMarkdownIn(SPEC_DIR)].sort();

function bodyAndPageTheCliWrites(rel) {
  const page = compileMd(readCorpus(rel), path.basename(rel), { kitCss: '', kitJs: ENHANCE_JS, readLocalImage: localImageReader(path.dirname(`${CORPUS}/${rel}`)) });
  return { body: digest(page.bodyHtml), page: digest(withoutAssets(page.fullHtml)) };
}

test('studio js gives the frozen reference output on the repository documents', () => {
  const outputs = repositoryDocumentsInTheCorpus().map(rel => [rel, bodyAndPageTheCliWrites(rel)]);
  assertGoldenJson('compiler-spec/repository-documents.json', Object.fromEntries(outputs));
});

const LINEAR_N = 20000;
const LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND = 4 * LINEAR_N;
const BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME = 3.0;
const twoLinesOf = unit => unit.repeat(LINEAR_N) + '\n' + unit.repeat(LINEAR_N);
const REPEATED_TAGS = {
  blockquote: '<blockquote>',
  'a-href': '<a href="u">',
  strong: '<strong>',
  b: '<b>',
  em: '<em>',
  i: '<i>',
  code: '<code>',
  script: '<script>',
  style: '<style>',
  nav: '<nav>',
  footer: '<footer>',
  body: '<body>',
  h1: '<h1>',
  h6: '<h6>',
  pre: '<pre>',
  'img-without-a-tag-end': '<img ',
  'div-without-a-tag-end': '<div ',
  'p-without-a-tag-end': '<p ',
  'a-without-a-tag-end': '<a href="u" ',
};

function unclosedRepeatsAndDeepNesting() {
  const n = LINEAR_N;
  return {
    cdata: '<![CDATA['.repeat(n),
    'kbd-two-lines': twoLinesOf('[['),
    bracket: twoLinesOf('['),
    image: twoLinesOf('!['),
    footnote: twoLinesOf('[^'),
    'image-no-alt': twoLinesOf('![]('),
    'list-of-brackets': '- ['.repeat(n),
    anchor: '<a href="'.repeat(n),
    'nested-blockquote-one-line': '> '.repeat(n) + 'x',
    'nested-blockquote-one-level-per-line': range(1, Math.floor(n / 20)).map(depth => '>'.repeat(depth) + ' x').join('\n'),
    'nested-details': ':::details t\n'.repeat(n) + 'x\n' + ':::\n'.repeat(n),
    'nested-details-never-closed': ':::details t\n'.repeat(n) + 'x',
    'nested-blockquote-in-details': ':::details t\n> '.repeat(n) + 'x',
    'nested-list-one-level-per-line': range(0, Math.floor(n / 20)).map(depth => ' '.repeat(depth) + '- x').join('\n'),
    'nested-list-through-blank-lines': range(0, Math.floor(n / 20)).map(depth => '  '.repeat(depth) + '1. x').join('\n\n'),
  };
}

function unclosedAndRepeatedTags() {
  const long = LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND;
  const inputs = {};
  for (const tag of ['span', 'kbd', 'ruby', 'table', 'li']) {
    const unclosed = `<${tag}>`.repeat(long);
    inputs[`unclosed-${tag}`] = unclosed;
    inputs[`unclosed-${tag}-around-one-closer`] = unclosed + `</${tag}>` + unclosed;
  }
  for (const [name, repeated] of Object.entries(REPEATED_TAGS)) inputs[`tags-${name}`] = repeated.repeat(long);
  for (const name of ['blockquote', 'strong', 'script']) inputs[`tags-${name}-around-one-closer`] = inputs[`tags-${name}`] + '</' + REPEATED_TAGS[name].slice(1) + inputs[`tags-${name}`];
  return inputs;
}

function repeatedTagsInsideAContainer() {
  const long = LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND;
  const inputs = {};
  const containers = {
    'li-in-a-list': ['<ul>', '<li>', '</ul>'],
    'tr-in-a-table': ['<table>', '<tr>', '</table>'],
    'td-in-a-table-row': ['<table><tr>', '<td>', '</tr></table>'],
    'tag-starts-in-a-heading': ['<h1>', '<x ', '</h1>'],
  };
  for (const [name, [start, repeated, end]] of Object.entries(containers)) inputs[`tags-${name}`] = start + repeated.repeat(long) + end;
  const nested = { 'ul-li': ['<ul><li>', '</li></ul>'], 'ol-li-with-text': ['<ol><li>x', '</li></ol>'] };
  for (const [name, [opener, closer]] of Object.entries(nested)) inputs[`tags-nested-${name}`] = opener.repeat(long) + closer.repeat(long);
  return inputs;
}

function secondsToRun(fn, argument) {
  const t0 = performance.now();
  fn(argument);
  return (performance.now() - t0) / 1000;
}

test('unclosed repeats and deep nesting compile in linear time in both compilers issues 110 113', { tags: ['timing-budget'] }, () => {
  const inputs = { ...unclosedRepeatsAndDeepNesting(), ...unclosedAndRepeatedTags(), ...repeatedTagsInsideAContainer() };
  const seconds = Object.entries(inputs).flatMap(([name, src]) => [
    [`studio compile ${name}`, secondsToRun(compileMd, src)],
    [`studio doctor ${name}`, secondsToRun(diagnoseMd, src)],
  ]);
  const slow = seconds.filter(([, took]) => took > BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME).map(([key, took]) => [key, Math.round(took * 100) / 100]);
  assert.deepEqual(Object.fromEntries(slow), {}, `seconds per input over the ${BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME}s bound (n=${LINEAR_N})`);
});

const nestedList = (marker, indentStep, levels, between = '\n') => range(0, levels).map(k => ' '.repeat(indentStep * k) + `${marker} item ${k}`).join(between);

function deepNestingInputs() {
  const cap = MAX_NESTING_DEPTH;
  const tooDeep = [NESTING_TOO_DEEP_WARNING];
  const n = 3000;
  const listLevels = 1000;
  const blockquoteInDetails = [...range(0, cap).map(k => '> '.repeat(k) + ':::details t'), '> '.repeat(cap) + 'x', ...range(0, cap).reverse().map(k => '> '.repeat(k) + ':::')].join('\n');
  const continued = range(0, listLevels).map(k => ' '.repeat(2 * k) + `- item ${k}\n` + ' '.repeat(2 * k + 2) + `more ${k}`).join('\n');
  const inBlockquotes = '> '.repeat(cap - 1);
  return {
    blockquote: ['> '.repeat(n) + 'x <b>&', tooDeep],
    'blockquote-at-the-cap': ['> '.repeat(cap) + 'x', []],
    details: [':::details t\n'.repeat(n) + 'x\n' + ':::\n'.repeat(n), tooDeep],
    'details-at-the-cap': [':::details t\n'.repeat(cap) + 'x\n' + ':::\n'.repeat(cap), []],
    note: [':::note\n'.repeat(n) + 'x\n' + ':::\n'.repeat(n), tooDeep],
    'blockquote-in-details': [blockquoteInDetails, tooDeep],
    'bullet-list': [nestedList('-', 1, listLevels) + '\n\nafter the list', tooDeep],
    'bullet-list-at-the-cap': [nestedList('-', 2, cap), []],
    'ordered-list': [nestedList('1.', 3, listLevels), tooDeep],
    'list-nested-through-blank-lines': [nestedList('-', 2, listLevels, '\n\n'), tooDeep],
    'list-with-continuation-lines': [continued, tooDeep],
    'list-in-blockquotes': [inBlockquotes + '- x\n' + inBlockquotes + '  - y\n' + inBlockquotes + '    - z', tooDeep],
    'list-in-blockquotes-at-the-cap': [inBlockquotes + '- x', []],
    'list-in-steps': [':::steps\n' + nestedList('1.', 3, cap + 5) + '\n:::', tooDeep],
  };
}

function assertTheCappedBodies(bodies) {
  const cap = MAX_NESTING_DEPTH;
  assert.equal(countOf(bodies.blockquote, '<blockquote>'), cap);
  assert.ok(bodies.blockquote.endsWith('&gt; x &lt;b&gt;&amp;</p>' + '</blockquote>'.repeat(cap)), bodies.blockquote.slice(-300));
  assert.equal(countOf(bodies.details, '<details'), cap);
  assert.ok(bodies.details.includes('<p>:::details t\n:::details t\n'));
  for (const name of ['bullet-list', 'list-nested-through-blank-lines', 'list-with-continuation-lines']) {
    assert.equal(countOf(bodies[name], '<ul>'), cap, name);
    assert.ok(bodies[name].includes(`<p>- item ${cap}\n`), name);
  }
  assert.ok(bodies['bullet-list'].endsWith('</ul>\n<p>after the list</p>'));
  assert.equal(countOf(bodies['ordered-list'], '<ol>'), cap);
}

const compiledEach = inputs => Object.fromEntries(Object.entries(inputs).map(([name, [md]]) => [name, compileMd(md)]));

function assertTheDeepNestingGoldenAndCaps(studio) {
  const outputs = Object.entries(studio).map(([name, c]) => [name, { body: digest(c.bodyHtml), warnings: c.warnings }]);
  assertGoldenJson('compiler-spec/deep-nesting.json', Object.fromEntries(outputs));
  assertTheCappedBodies(Object.fromEntries(Object.entries(studio).map(([name, c]) => [name, c.bodyHtml])));
}

describe('deep nesting is capped with a warning and both compilers give the same output issues 113 123', () => {
  const inputs = deepNestingInputs();
  const studio = {};
  beforeAll(() => Object.assign(studio, compiledEach(inputs)));
  for (const [name, [, expectedWarnings]] of Object.entries(inputs)) {
    test(name, () => assert.deepEqual(studio[name].warnings.map(messageOf), expectedWarnings));
  }
  afterAll(() => assertTheDeepNestingGoldenAndCaps(studio));
});

const MONOSPACE_ADVANCE_PER_FONT_SIZE = 0.6;
const LINES_OF_A_LONG_DOCUMENT = [120, 0, 33, 250, 7, 81];
const px = value => Number(String(value).replace(/px$/, ''));

function monospaceRows(chars, contentWidth, fontSize) {
  const perRow = Math.max(1, Math.floor(contentWidth / (fontSize * MONOSPACE_ADVANCE_PER_FONT_SIZE)));
  return Math.max(1, Math.ceil(chars / perRow));
}

function rowTops(contentWidth, paddingTop, lineHeight, scrollTop, fontSize) {
  const tops = [];
  let rows = 0;
  for (const chars of LINES_OF_A_LONG_DOCUMENT) {
    tops.push(Math.round((paddingTop + rows * lineHeight - scrollTop) * 1e6) / 1e6);
    rows += monospaceRows(chars, contentWidth, fontSize);
  }
  return tops;
}

function rowsAndTopsOfAMonospaceLayout(textStyle, fontSize) {
  const translateY = Number(textStyle.transform.match(/translate\([^,]+, (-?[\d.]+)px\)/)[1]);
  const contentWidth = px(textStyle.width) - px(textStyle.paddingLeft) - px(textStyle.paddingRight);
  return rowTops(contentWidth, px(textStyle.paddingTop), px(textStyle.lineHeight), -translateY, fontSize);
}

function rowsAndTopsOfAMonospaceTextarea(style, box, fontSize) {
  const contentWidth = box.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
  return rowTops(contentWidth, px(style.paddingTop), px(style.lineHeight), box.scrollTop, fontSize);
}

const EDITOR_TEXT_LINES = ['---', 'toc: maybe', '---', '  - item  <b>&amp;', '\tTab\t![x](/x.png)', '## 長い行です ![y](../y.png)', '', ':::nope', 'x', ':::', 'after'];
const LAYOUT_PROPERTIES_THE_MIRROR_MUST_COPY = [
  'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
];

function assertTheEditorSourcesWireTheMarks() {
  assert.match(read(`${STUDIO_JS_DIR}/preview.js`), /const c = compileMd\(editor\.value[^\n]*\n(?:.*\n)*?  markWarningsInEditor\(\[\.\.\.c\.warnings, \.\.\.updateDoctor\(editor\.value\)\]\);/, 'Doctor findings are underlined like compile warnings');
  assert.match(read('packages/cli/studio/index.html'), /id="ed-tip" role="tooltip" aria-live="polite" hidden>/, 'a screen reader hears the reason when the caret reaches a marked line');
  assert.ok(!read(`${STUDIO_JS_DIR}/app.js`).includes('markWarningsInEditor'), 'marks follow a compile, not a keystroke');
  const css = read('packages/cli/studio/styles/studio.css');
  assert.match(css, /\.st-ed-marks \{[^}]*position: absolute;[^}]*pointer-events: none;/);
  assert.match(css, /\.st-ed-marks-text \{[^}]*color: transparent;/);
  assert.match(css, /\.st-ed-warn \{[^}]*text-decoration: underline wavy var\(--warn\)/);
  assert.match(read('packages/cli/studio/index.html'), /id="ed-marks" aria-hidden="true" hidden><div class="st-ed-marks-text" id="ed-marks-text"><\/div><\/div>\s*<textarea id="ed"/);
}

function assertTheMarksLayerHtml(out) {
  assert.deepEqual(out.warnings.map(warningLineOf), [2, 5, 6, 8]);
  assert.deepEqual(out.byLine, [[6, ['B', 'C']], [2, ['A']]]);
  const marked = [...out.html.matchAll(/<span class="st-ed-warn" data-line="(\d+)">(.*?)<\/span>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(marked, [['2', 'toc: maybe'], ['5', 'Tab\t![x](/x.png)'], ['6', '## 長い行です ![y](../y.png)'], ['8', ':::nope']]);
  assert.ok(out.html.includes('\t<span'), 'leading whitespace stays outside the underline');
  assert.ok(out.html.includes('&lt;b&gt;&amp;amp;'), 'the text is escaped once');
  assert.equal(unescapeHtml(out.html.replace(/<[^>]+>/g, '')), EDITOR_TEXT_LINES.slice(0, 8).join('\n'), "the layer holds the editor's text up to the last marked line");
  assert.equal(out.htmlWithAStaleLine, 'one\n  <span class="st-ed-warn" data-line="2">two</span>  ');
  assert.equal(out.htmlUpToTheLastWarnedLine, 'a\n<span class="st-ed-warn" data-line="2">b</span>');
}

function assertTheMirrorLaysOutLikeTheTextarea(c, properties) {
  assert.deepEqual(Object.fromEntries(properties.map(k => [k, c.layout.text[k]])), Object.fromEntries(properties.map(k => [k, c.style[k]])));
  assert.deepEqual(rowsAndTopsOfAMonospaceLayout(c.layout.text, c.size), rowsAndTopsOfAMonospaceTextarea(c.style, c.box, c.size));
  assert.deepEqual(c.layout.frame, { left: '4px', top: '7px', width: `${c.box.clientWidth}px`, height: '400px' });
}

function assertTheLayerShowsHidesAndScrolls(out) {
  assert.deepEqual(out.hits, [4, 4, 0, 0, 9, 0, 0]);
  assert.equal(out.shown.hidden, false);
  assert.deepEqual([...out.shown.html.matchAll(/data-line="(\d+)"/g)].map(m => m[1]), ['2', '5', '6', '8']);
  assert.deepEqual([out.shown.width, out.shown.frameWidth, out.shown.transform], ['600px', '600px', 'translate(0px, 0px)']);
  assert.deepEqual(out.tipOverAMark, { hidden: false, text: "image '../y.png' not embedded: '..' leaves the document's folder; its alt text is shown instead" });
  assert.equal(out.tipAwayFromMarks, true);
  assert.deepEqual(out.afterScroll, { tipHidden: true, transform: 'translate(0px, -321px)' });
  assert.deepEqual(out.tipAtTheCaretLine, { hidden: false, text: out.tipOverAMark.text, left: '52px', top: '175px' }, 'moving the caret onto a marked line shows its reason under the line, without a mouse');
  assert.equal(out.tipWhileTyping, true, 'typing does not pop the reason up');
  assert.equal(out.tipOffTheMarkedLines, true);
  assert.deepEqual(out.cleared, { hidden: true, html: '', tipHidden: true });
}

function editorMarks() {
  const modules = ['state.js', 'markup.js', 'compiler.js', 'marks.js'].map(name => studioScript(`${STUDIO_JS_DIR}/${name}`)).join('');
  const r = runNodeScript(STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE + modules + HARNESS_THE_EDITOR_MARKS_EACH_WARNED_LINE, 'editor_marks.js');
  assert.equal(r.code, 0, r.stderr.slice(-3000));
  return JSON.parse(r.stdout);
}

const assertTheMirrorCopiesEveryLayoutProperty = copied => assert.deepEqual(LAYOUT_PROPERTIES_THE_MIRROR_MUST_COPY.filter(property => !copied.includes(property)), []);

describe('the editor underlines the line of each warning in a layer that wraps and scrolls with it issue 128', () => {
  const out = editorMarks();
  beforeAll(() => {
    assertTheEditorSourcesWireTheMarks();
    assertTheMarksLayerHtml(out);
  });
  for (const c of out.layouts) {
    test(`size=${c.size} scroll=${c.scrollTop} scrollbar=${c.scrollbar}`, () => assertTheMirrorLaysOutLikeTheTextarea(c, out.properties));
  }
  afterAll(() => {
    assertTheMirrorCopiesEveryLayoutProperty(out.properties);
    assertTheLayerShowsHidesAndScrolls(out);
  });
});

const BLOCK_TREE_DOCUMENT = '# Title\n\nSome *text*\non two lines\n\n> quoted\n> - item\n\n- [x] done\n  - nested\n\n    indented under it\n'
  + '3. three\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\ncode\n```\n\n---\n\n:::info Title\nbody\n:::\n\n'
  + ':::glossary\n- API: interface\n:::\n\n:::flow\nA -> B\n:::\n\n:::cardz\n### not a card\n:::\n\n:::details\n:::\n';
const STARTS_A_TOP_LEVEL_BLOCK = /\n(?=<(?:h1|p|blockquote|div|ol|hr|dl|figure|h3|details)\b)/;
const TOP_LEVEL_BLOCK_OPENERS = [
  '<h1>', '<p>', '<blockquote>', '<div class="dk-check-wrap"', '<ol start="3">', '<div class="dk-table-wrap">', '<div class="dk-code">', '<hr>',
  '<div class="dk-callout dk-callout-info"', '<dl class="dk-glossary">', '<figure class="dk-flow"', '<h3 id="not-a-card">', '<details>',
];

test('the block parser reads the document into one tree issue 52', () => {
  const page = compileMd(BLOCK_TREE_DOCUMENT);
  assertGoldenJson('compiler-spec/block-tree.json', { body: page.bodyHtml, warnings: page.warnings });
  const blocks = page.bodyHtml.split(STARTS_A_TOP_LEVEL_BLOCK);
  assert.equal(blocks.length, TOP_LEVEL_BLOCK_OPENERS.length, page.bodyHtml);
  assert.deepEqual(blocks.map((block, k) => block.startsWith(TOP_LEVEL_BLOCK_OPENERS[k])), TOP_LEVEL_BLOCK_OPENERS.map(() => true), page.bodyHtml);
  assert.equal(blocks[1], '<p>Some <em>text</em> on two lines</p>');
  assert.equal(blocks[2], '<blockquote><p>quoted</p>\n<ul><li>item</li></ul></blockquote>');
  assert.ok(blocks[3].includes('<input type="checkbox" data-chk="cl-1-0" checked><span>done</span></label><ul><li>nested<p>indented under it</p></li></ul></li>'), blocks[3]);
  assert.ok(blocks[9].includes('<dt>API</dt><dd>interface</dd>'), blocks[9]);
  assert.equal(blocks[12], '<details><summary>Details</summary><div class="dk-details-body"></div></details>');
  assert.deepEqual(page.warnings.map(warningLineOf), [BLOCK_TREE_DOCUMENT.split('\n').indexOf(':::cardz') + 1]);
});

test('warnings come in the order of the document though the tree is built first issue 52', () => {
  const tooDeep = '> '.repeat(MAX_NESTING_DEPTH + 1) + 'deep';
  const source = `![a](/etc/hosts)\n\n:::never-heard-of\n${tooDeep}\n:::\n\n![b](notes.txt)\n\n:::\nstray\n\n:::info\nopen`;
  const warnings = compileMd(source).warnings;
  const inDocumentOrder = [
    "image '/etc/hosts' not embedded",
    'unknown directive :::never-heard-of:',
    NESTING_TOO_DEEP_WARNING,
    "image 'notes.txt' not embedded",
    "a ':::' line closes no directive",
    ':::info is never closed',
  ];
  assert.equal(warnings.length, inDocumentOrder.length, JSON.stringify(warnings));
  assert.deepEqual(warnings.map((warning, k) => warning.message.slice(0, inDocumentOrder[k].length)), inDocumentOrder);
  assert.deepEqual(warnings.map(warningLineOf), [1, 3, 4, 7, 9, 12]);
});

const EVERY_KIND_OF_WARNING_SOURCE = '---\ntitle: T\ntoc: maybe\n---\n# Head ![h](/abs.png)\n\nFirst line of a paragraph\n'
  + 'and an image ![p](../up.png) on its second line\n:::\n\n![block](notes.txt)\n\n'
  + '| a | b |\n| -- | -- |\n| x | ![t](/t.png) |\n\n- item\n  - nested ![l](C:/x.png)\n\n'
  + ':::nope\n> quoted ![q](~/q.png)\n:::\n\n:::info ![c](/c.png)\nbody\n';
const REFUSED = '; its alt text is shown instead';
const ABSOLUTE = 'absolute paths are not read' + REFUSED;
const EVERY_KIND_OF_WARNING = [
  [3, "frontmatter toc: 'maybe' is not auto, true or false"],
  [5, "image '/abs.png' not embedded: " + ABSOLUTE],
  [7, "image '../up.png' not embedded: '..' leaves the document's folder" + REFUSED],
  [9, "a ':::' line closes no directive: it is shown as text"],
  [11, "image 'notes.txt' not embedded: only .png, .jpg, .jpeg, .gif, .webp, .avif, .svg files are embedded" + REFUSED],
  [15, "image '/t.png' not embedded: " + ABSOLUTE],
  [18, "image 'C:/x.png' not embedded: " + ABSOLUTE],
  [20, 'unknown directive :::nope: its title is dropped and its body is shown as plain blocks'],
  [21, "image '~/q.png' not embedded: " + ABSOLUTE],
  [24, ':::info is never closed: it runs to the end of the document'],
  [24, "image '/c.png' not embedded: " + ABSOLUTE],
];
const IMAGE = '![x](/x.png)';
const LAYOUTS_WITH_IMAGES = `:::cards\nintro ${IMAGE}\n### One ${IMAGE}\nbody ${IMAGE}\n### Two\n\n- ${IMAGE}\n:::\n\n`
  + `:::picker Pick ${IMAGE}\nintro\n### A ${IMAGE}\ntext ${IMAGE}\n### B\n${IMAGE}\n:::\n\n`
  + `:::steps\nbefore ${IMAGE}\n1. one ${IMAGE}\n2. two\n\n   indented ${IMAGE}\nbetween ${IMAGE}\n- x\n:::\n\n`
  + `:::ba Old | New\nold ${IMAGE}\n---\nnew ${IMAGE}\n:::\n\n`
  + `:::glossary\n- Term: means ${IMAGE}\n:::\n\n:::lead\nlead\n${IMAGE}\n:::\n\n:::flow ${IMAGE}\na -> b\n:::\n\n`
  + `> quote\n>\n> ${IMAGE}\n> :::\n\n- [ ] task ${IMAGE}\n  more\n\n  \`\`\`\n  ![x](/not-an-image-in-code.png)\n  \`\`\`\n`;

function warningLineInputs() {
  const cap = MAX_NESTING_DEPTH;
  const documents = [...corpusMarkdownIn('docs'), ...corpusMarkdownIn('showcase'), 'src/sample.md', KITCHEN_SINK].sort();
  const specCases = corpusMarkdownIn(SPEC_DIR).sort();
  return {
    'every-kind': EVERY_KIND_OF_WARNING_SOURCE,
    'python-repr-of-the-value': '---\ntoc: "it\'s"\n---\n![x](/it\'s.png) ![x](/a"b\'.png) ![x](/n\u00a0b.png) ![x](/z\u200b.png)\n'
      + '![x](/t&#9;ab.png) ![x](/back\\slash.png) ![x](/\u{1f600}.png) ![x](/x\u{e0001}.png) ![x](/bell&#x7;.png)\n',
    'crlf-and-bom': '\ufeff---\r\ndepth: deep\r\n---\r\n\r\n' + IMAGE + '\r\n',
    'nesting-in-a-directive': 'intro\n\n:::info\n' + '> '.repeat(cap + 3) + 'deep\n:::\n\n' + '> '.repeat(cap + 1) + 'deeper\n',
    'nesting-in-a-list': '- a\n' + range(1, cap + 4).map(k => '  '.repeat(k) + '- item ' + IMAGE).join('\n'),
    layouts: LAYOUTS_WITH_IMAGES,
    ...Object.fromEntries(documents.map(rel => [rel, readCorpus(rel)])),
    ...Object.fromEntries(specCases.map(rel => [`spec/${path.basename(rel)}`, readCorpus(rel)])),
  };
}

function assertTheCliPrintsEveryWarningWithItsLine() {
  const dir = scratchDir();
  fs.writeFileSync(`${dir}/doc.md`, EVERY_KIND_OF_WARNING_SOURCE);
  const cli = dockit(['html', `${dir}/doc.md`, '-o', `${dir}/doc.html`]);
  assert.equal(cli.code, 0, cli.stderr);
  const printed = cli.stderr.split(/\r\n|\r|\n/).filter(line => line.startsWith('dockit: warning: '));
  assert.deepEqual(printed, EVERY_KIND_OF_WARNING.map(([line, message]) => `dockit: warning: doc.md:${line}: ${message}`));
}

test('every warning names its source line alike in both compilers and the cli prints it issue 128', () => {
  const inputs = warningLineInputs();
  const studio = Object.fromEntries(Object.entries(inputs).map(([name, md]) => [name, { html: compileMd(md).warnings }]));
  assertGoldenJson('compiler-spec/warning-lines.json', studio);
  assert.deepEqual(studio['every-kind'].html, EVERY_KIND_OF_WARNING.map(([line, message]) => ({ line, message })));
  assert.deepEqual(studio['crlf-and-bom'].html.map(warningLineOf), [2, 5]);
  assert.deepEqual(studio['nesting-in-a-directive'].html, [{ line: 4, message: NESTING_TOO_DEEP_WARNING }]);
  assert.deepEqual(studio['nesting-in-a-list'].html.at(-1), { line: MAX_NESTING_DEPTH + 1, message: NESTING_TOO_DEEP_WARNING });
  const layoutLines = studio.layouts.html.map(warningLineOf);
  assert.deepEqual(layoutLines, [...layoutLines].sort((a, b) => a - b), 'warnings come in the order of their lines');
  const codeLine = inputs.layouts.split('\n').indexOf('  ![x](/not-an-image-in-code.png)') + 1;
  assert.ok(!layoutLines.includes(codeLine), 'an image in a code block is no image');
  assertTheCliPrintsEveryWarningWithItsLine();
});

function readerScaleFontFactorsOfKitCss() {
  const css = read('packages/cli/src/kit.css');
  const scaled = [...css.matchAll(/:root\[data-scale="(lg|xl)"\]\s*\{[^}]*font-size:\s*([0-9.]+)%/g)].map(m => [m[1], Number(m[2]) / 100]);
  return { md: 1, ...Object.fromEntries(scaled) };
}

function studioTextScript(bundle, elementId) {
  const found = bundle.match(new RegExp(`<script id="${elementId}" type="text/plain">([\\s\\S]*?)</script>`));
  assert.ok(found, elementId);
  return found[1].replaceAll('<\\/script', '</script');
}

function pageScriptAndStudioBundle() {
  const dir = scratchDir();
  const paragraphs = range(0, 60).map(i => `Paragraph ${i} of a long page.`).join('\n\n');
  fs.writeFileSync(`${dir}/long.md`, '# Long\n\n' + paragraphs + '\n');
  const page = dockit(['html', `${dir}/long.md`, '-o', `${dir}/long.html`]);
  assert.equal(page.code, 0, page.stderr);
  const pageScript = [...fs.readFileSync(`${dir}/long.html`, 'utf-8').matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const studio = dockit(['playground', '-o', `${dir}/studio.html`]);
  assert.equal(studio.code, 0, studio.stderr);
  return { pageScript, bundle: fs.readFileSync(`${dir}/studio.html`, 'utf-8') };
}

test('reading progress reaches full at the bottom at any zoom and reader scale on a page and in the studio preview issue 121', () => {
  const { pageScript, bundle } = pageScriptAndStudioBundle();
  assert.equal(studioTextScript(bundle, 'kit-js'), pageScript, "the Studio preview runs the page's own script");
  const script = "const assert = require('assert');\n" + PAGE_SCRIPTS_IN_A_FAKE_WINDOW_WITH_ZOOM_AND_DEVICE_PIXEL_SNAPPING_JS
    + 'const PAGE_JS = ' + JSON.stringify(pageScript)
    + ';\nconst BRIDGE_JS = ' + JSON.stringify(studioTextScript(bundle, 'pv-bridge'))
    + ';\nconst FONT_FACTORS = ' + JSON.stringify(readerScaleFontFactorsOfKitCss())
    + ';\n' + HARNESS_THE_READING_PROGRESS_REACHES_FULL_AT_THE_BOTTOM;
  const r = runNodeScript(script, 'reading_progress.js');
  assert.equal(r.code, 0, r.stderr.slice(-4000));
  assert.equal(r.stdout, 'PROGRESS_OK');
});

const FLOW_FEATURES = {
  'edge label -[label]->': 'class="dk-flow-edge-lbl"',
  'highlighted *Node*': 'class="dk-flow-box-hi"',
  'subtitle Node (sub)': 'class="dk-flow-sub"',
};
const FLOW_SPELLINGS = { '-[label]->': /`-\[[^\]`]+\]->`/, '→': /`→`/, '*Node*': /`\*[^`*]+\*`/, 'Node (sub)': /`[^`(]+ \([^`)]+\)`/ };

function flowExampleOf(doc, text) {
  const section = text.match(/^### [^\n]*`:::flow`[^\n]*\n([\s\S]*?)(?=^#{2,3} )/m);
  assert.ok(section, `${doc} has a :::flow section`);
  const undocumented = Object.keys(FLOW_SPELLINGS).filter(name => !FLOW_SPELLINGS[name].test(section[1]));
  assert.deepEqual(undocumented, [], `${doc} does not show these :::flow spellings`);
  const found = section[1].match(/^```markdown\n(:::flow [^\n]*\n[\s\S]*?^:::\n)/m);
  assert.ok(found, `${doc} has a :::flow example`);
  return found[1];
}

function assertTheFlowExampleDrawsEveryFeature(doc, body) {
  const missing = Object.keys(FLOW_FEATURES).filter(feature => !body.includes(FLOW_FEATURES[feature]));
  assert.deepEqual(missing, [], `the :::flow example of ${doc} does not show these`);
  const rows = new Set([...body.matchAll(/<rect class="dk-flow-box(?:-hi)?" x="[0-9.]+" y="([0-9.]+)"/g)].map(m => m[1]));
  assert.ok(rows.size >= 2, `the :::flow example of ${doc} has a second row, joined with \u2192`);
}

test('the syntax guides show every flow feature and their example draws alike in both compilers issue 122', () => {
  const guides = ['docs/syntax.en.md', 'docs/syntax.md'];
  for (const doc of guides) assertTheFlowExampleDrawsEveryFeature(doc, compileMd(flowExampleOf(doc, read(doc))).bodyHtml);
  const collapsed = guides.map(doc => [doc, collapseWhitespaceBetweenTagsOnly(compileMd(flowExampleOf(doc, readCorpus(doc))).bodyHtml)]);
  assertGoldenJson('compiler-spec/flow-examples.json', Object.fromEntries(collapsed));
});

const HEADING_ANCHOR_EXAMPLE = /^\| `(#{2,6} [^`|]+)` \| `#([^`|]+)` \|$/gm;
const headingAnchorExamplesOf = doc => [...read(doc).matchAll(HEADING_ANCHOR_EXAMPLE)].map(m => ({ heading: m[1], anchor: m[2] }));
const idOfTheHeading = heading => compileMd(`# Page\n\n${heading}\n`).bodyHtml.match(/<h[2-6] id="([^"]*)"/)[1];

test('the syntax guides say how a heading becomes its anchor and the compiler gives those anchors issue 143', () => {
  for (const doc of ['docs/syntax.en.md', 'docs/syntax.md']) {
    const examples = headingAnchorExamplesOf(doc);
    assert.equal(examples.length, 3, `${doc} shows three heading → anchor examples`);
    assert.ok(examples.some(({ heading }) => /\(\d{4}-\d{2}-\d{2}\)/.test(heading)), `${doc} shows a heading with a date in parentheses`);
    assert.ok(examples.some(({ heading }) => /[぀-ヿ一-鿿]/.test(heading)), `${doc} shows a Japanese heading`);
    const untrue = examples.filter(({ heading, anchor }) => idOfTheHeading(heading) !== anchor).map(({ heading, anchor }) => `${heading} → #${anchor}, but the compiler gives #${idOfTheHeading(heading)}`);
    assert.deepEqual(untrue, [], `${doc} states anchors the compiler does not give`);
  }
});

const flowOf = lines => compileMd(`:::flow\n${lines}\n:::\n`).bodyHtml;
const flowLabelsOf = body => [...body.matchAll(/<text class="dk-flow-label"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);
const flowBoxesOf = body => [...body.matchAll(/<rect class="(dk-flow-box(?:-hi)?)" x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)"/g)]
  .map(([, cls, x, y, w]) => ({ cls, x: Number(x), y: Number(y), w: Number(w) }));
const flowBoxOf = (body, label) => flowBoxesOf(body)[flowLabelsOf(body).indexOf(label)];
const pointsOf = text => text.trim().split(/\s+/).map(p => p.split(',').map(Number));
const flowEdgeEndsOf = body => [...body.matchAll(/<polyline class="dk-flow-edge" points="([^"]+)"/g)].map(m => pointsOf(m[1]).at(-1));
const flowArrowTipsOf = body => [...body.matchAll(/<polygon class="dk-flow-arrow" points="([^"]+)"/g)].map(m => pointsOf(m[1])[1]);
const FLOW_SHARED_NODE_EXAMPLES = {
  'shared node': 'Web -> API -> DB\nBatch -> API',
  cycle: 'A -> B\nB -> A',
  'cycle with labels': 'A -[ask]-> B\nB -[answer]-> A',
  'cycle on one line': 'Plan -> Build -> Check -> Plan',
  'sub and accent': 'Web -> *API (v2)* -> DB\nBatch -> API',
  'edge to a node two columns on': 'A -> B -> C -> D\nA -> D',
  'self loop': 'Retry -[again]-> Retry -> Done',
  'repeated pair': 'A -[x]-> B\nA -[y]-> B\nA -> B',
};

test('flow boxes with the same label are one node and the arrows of every line meet there issue 141', () => {
  const body = flowOf(FLOW_SHARED_NODE_EXAMPLES['shared node']);
  assert.deepEqual(flowLabelsOf(body).toSorted(), ['API', 'Batch', 'DB', 'Web'], 'one API box');
  const api = flowBoxOf(body, 'API');
  const intoApi = flowEdgeEndsOf(body).filter(([x, y]) => x === api.x - 8 && y === api.y + 27);
  assert.equal(intoApi.length, 2, 'the arrows from Web and from Batch both end at the one API box');
  assert.equal(flowEdgeEndsOf(body).length, 3, 'Web -> API, API -> DB and Batch -> API');
  assert.ok(flowArrowTipsOf(body).some(([x, y]) => x === api.x && y === api.y + 27), 'an arrowhead touches the API box');
  assert.equal(flowOf(FLOW_SHARED_NODE_EXAMPLES['shared node']), body, 'the layout is deterministic');
});

test('a flow cycle draws both arrows between the same two boxes issue 141', () => {
  const body = flowOf(FLOW_SHARED_NODE_EXAMPLES.cycle);
  assert.deepEqual(flowLabelsOf(body), ['A', 'B']);
  const a = flowBoxOf(body, 'A');
  const b = flowBoxOf(body, 'B');
  const tips = flowArrowTipsOf(body);
  assert.equal(tips.length, 2);
  assert.ok(tips.some(([x]) => x === b.x), 'A -> B points into B from the left');
  assert.ok(tips.some(([x]) => x === a.x + a.w), 'B -> A points back into A from the right');
  assert.equal(new Set(tips.map(([, y]) => y)).size, 2, 'the two arrows do not overlap');
  const loop = flowOf(FLOW_SHARED_NODE_EXAMPLES['cycle on one line']);
  assert.deepEqual(flowLabelsOf(loop), ['Plan', 'Build', 'Check'], 'a label repeated on one line closes the loop');
  assert.equal(flowArrowTipsOf(loop).length, 3);
});

test('a shared flow node keeps its (sub) and *accent* from any line issue 141', () => {
  for (const lines of [FLOW_SHARED_NODE_EXAMPLES['sub and accent'], 'Batch -> API\nWeb -> *API (v2)* -> DB']) {
    const body = flowOf(lines);
    assert.deepEqual(flowLabelsOf(body).filter(label => label === 'API'), ['API'], lines);
    assert.equal(flowBoxOf(body, 'API').cls, 'dk-flow-box-hi', lines);
    assert.deepEqual([...body.matchAll(/<text class="dk-flow-sub"[^>]*>([^<]*)</g)].map(m => m[1]), ['v2'], lines);
  }
});

test('a flow whose labels never repeat keeps one row of boxes per line issue 141', () => {
  const body = flowOf('Web -> API\nBatch -> DB');
  assert.deepEqual(flowBoxesOf(body).map(({ x, y }) => [x, y]), [[16, 16], [180, 16], [16, 94], [180, 94]]);
  assert.doesNotMatch(body, /<polyline/);
});

test('shared flow nodes draw as their golden records issue 141', () => {
  const drawn = Object.fromEntries(Object.entries(FLOW_SHARED_NODE_EXAMPLES).map(([name, lines]) => [name, flowOf(lines)]));
  assertGoldenJson('compiler-spec/flow-shared-nodes.json', drawn);
});

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from(range(0, 40))]);
const PAGE_OPTION_IMAGES = {
  'pic.png': PNG,
  'safe.svg': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n')]),
  'unsafe.svg': Buffer.from('<svg onload="x()"><rect/></svg>'),
  'fake.png': Buffer.from('not an image at all'),
};
const BOOK_MD = '# Book\n\n## One\n\nSee [two](two.md#top), [three](three.md) and [away](../x.md).\n\n'
  + '![a pic](pic.png)\n\n![](safe.svg)\n\n![bad svg](unsafe.svg)\n\nInline ![i](pic.png) and ![f](fake.png) and ![m](missing.png).\n\n'
  + '### Cards\n\n:::cards\n### [Two](two.md)\ntext\n:::\n\n## Two\n\nend\n';
const BOOK_FILES = { 'two.md': 'two.html', 'one.md': 'index.html' };
const BOOK_NAV = '<nav class="dk-book" aria-label="Chapters"><span></span><a href="two.html">Two →</a></nav>';
const PAGE_OPTION_VARIANTS = {
  book: { bookFiles: BOOK_FILES, bookNav: BOOK_NAV },
  print: { enableToc: false },
  preview: { reloadScript: PREVIEW_RELOAD_SCRIPT },
};

function readPageOptionImage(target) {
  if (!Object.hasOwn(PAGE_OPTION_IMAGES, target)) return null;
  const bytes = Uint8Array.from(PAGE_OPTION_IMAGES[target]);
  return { bytes, text: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
}

function pageAndWarningsOf(options) {
  const page = compileMd(BOOK_MD, 'one.md', { ...options, readLocalImage: readPageOptionImage, kitCss: '/* kit */', kitJs: ENHANCE_JS });
  return { page: page.fullHtml, warnings: page.warnings.map(w => `dockit: warning: one.md:${w.line}: ${w.message}\n`).join('') };
}

test('node imports the compiler module and writes the cli page for every page option issue 132', () => {
  const pages = Object.fromEntries(Object.entries(PAGE_OPTION_VARIANTS).map(([variant, options]) => [variant, pageAndWarningsOf(options)]));
  assert.ok(pages.book.page.includes('data:image/png;base64,'), 'the fixture embeds a local image');
  assert.ok(pages.book.warnings.includes('fake.png'), 'the fixture refuses a file that is not an image');
  const digests = Object.entries(pages).map(([variant, { page, warnings }]) => [variant, { page: digest(withoutAssets(page)), warnings }]);
  assertGoldenJson('compiler-spec/page-options.json', Object.fromEntries(digests));
});

const specCaseStemOfExpectationFile = fileName => {
  const suffix = SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST.find(s => fileName.endsWith(s));
  return suffix === undefined ? null : fileName.slice(0, -suffix.length);
};

function assertEverySpecExpectationFileHasAMatchingMarkdownCase(mdFiles) {
  const validStems = new Set(mdFiles.map(rel => path.basename(rel, '.md')));
  const expectations = fs.readdirSync(`${REPO}/${SPEC_DIR}`).sort().filter(name => fs.statSync(`${REPO}/${SPEC_DIR}/${name}`).isFile() && !name.endsWith('.md'));
  for (const extra of expectations) {
    const stem = specCaseStemOfExpectationFile(extra);
    assert.notEqual(stem, null, `unexpected file in tests/spec/: ${extra}`);
    assert.ok(validStems.has(stem), `orphan spec file without matching .md: ${extra}`);
  }
}

function assertBomAndCrlfSpecFixtureKeepsItsRawBytes() {
  const bomBytes = fs.readFileSync(`${REPO}/${SPEC_DIR}/06-bom-and-crlf.md`);
  assert.ok(bomBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), '06-bom-and-crlf.md must keep leading UTF-8 BOM');
  assert.ok(bomBytes.includes(Buffer.from('\r\n')), '06-bom-and-crlf.md must keep CRLF line endings');
  assert.ok(bomBytes.toString('utf-8').includes('\r\n'), 'decoded 06-bom-and-crlf.md must retain CRLF for compiler input');
}

function assertStudioBodyMatchesItsSpec(stem, jsBody, canonicalBody) {
  const studioOverride = `${REPO}/${SPEC_DIR}/${stem}.studio.html`;
  if (!fs.existsSync(studioOverride)) {
    assert.equal(jsBody, canonicalBody, `Studio JS output diverged from canonical tests/spec/${stem}.html`);
    return;
  }
  assert.notEqual(jsBody, canonicalBody, `stale override tests/spec/${stem}.studio.html: Studio JS now matches canonical .html — delete the override`);
  assert.equal(jsBody, collapseWhitespaceBetweenTagsOnly(fs.readFileSync(studioOverride, 'utf-8')), `Studio JS output diverged from tests/spec/${stem}.studio.html`);
}

function assertTitleMatchesTheSpecMeta(stem, jsTitle) {
  const metaPath = `${REPO}/${SPEC_DIR}/${stem}.meta.json`;
  if (!fs.existsSync(metaPath)) return;
  const specMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  if (!('studio_title' in specMeta)) {
    assert.equal(jsTitle, specMeta.python_title, `Studio JS title mismatch in ${stem}.meta.json`);
    return;
  }
  assert.notEqual(specMeta.studio_title, specMeta.python_title, `stale studio_title diff in ${stem}.meta.json`);
  assert.notEqual(jsTitle, specMeta.python_title, `Studio JS title now matches Python in ${stem}.meta.json — remove studio_title override`);
  assert.equal(jsTitle, specMeta.studio_title, `Studio JS title mismatch in ${stem}.meta.json`);
}

describe('shared compiler spec corpus', () => {
  const mdFiles = markdownFilesIn(SPEC_DIR).sort();
  beforeAll(() => {
    assert.ok(mdFiles.length > 0, 'tests/spec/ must contain at least one .md spec case');
    assertEverySpecExpectationFileHasAMatchingMarkdownCase(mdFiles);
    assertBomAndCrlfSpecFixtureKeepsItsRawBytes();
  });
  for (const rel of mdFiles) {
    const stem = path.basename(rel, '.md');
    test(stem, () => {
      assert.ok(fs.existsSync(`${REPO}/${SPEC_DIR}/${stem}.html`), `missing canonical expected output: ${stem}.html`);
      const result = compileMd(read(rel), `${stem}.md`);
      assertStudioBodyMatchesItsSpec(stem, collapseWhitespaceBetweenTagsOnly(result.bodyHtml), collapseWhitespaceBetweenTagsOnly(read(`${SPEC_DIR}/${stem}.html`)));
      assertTitleMatchesTheSpecMeta(stem, result.title);
    });
  }
});
