import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { compileMd, diagnoseMd, splitFrontmatter, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { assertGoldenJson } from './golden.js';
import { CORPUS, corpusMarkdown } from './harness.js';
import { REPO, dockit, temporaryDirectory } from './run.js';
import {
  STUDIO_COMPILER_JS,
  STUDIO_JS_DIR,
  STUDIO_JS_PREAMBLE,
  STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES,
  STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
  runNodeScript,
  runStudioCompilerThenOutput,
  studioBootSource,
  shippedStudioJsInManifestOrder,
  studioLanguageScriptAfterTheCompilerFollowing,
  studioScript,
  studioScripts,
} from './studio-dom.js';

const KITCHEN_SINK = `${REPO}/tests/fixtures/kitchen_sink.md`;
const DANGEROUS_URI_SCHEMES = ['javascript:', 'vbscript:', 'data:', 'file:'];
const GOLDEN = 'studio-runtime';

const startsWithADangerousScheme = text => DANGEROUS_URI_SCHEMES.some(scheme => text.startsWith(scheme));
const allMatches = (text, re) => [...text.matchAll(re)].map(match => match[1]);

function withPlaceholders(harness, sources) {
  return Object.entries(sources).reduce((script, [placeholder, source]) => script.replaceAll(placeholder, () => source), harness);
}

function domStubbedStudioScript(harness, extra = {}) {
  return withPlaceholders(harness, {
    __DOM_STUB__: STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
    __MODULES__: shippedStudioJsInManifestOrder(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES),
    ...extra,
  });
}

function assertPrinted(result, token, label = '') {
  assert.equal(result.code, 0, `${label}${result.stderr.slice(-3000)}`);
  assert.equal(result.stdout, token);
}

function compilerOutputJson(epilogueJs, resultVariable) {
  const r = runStudioCompilerThenOutput(epilogueJs, resultVariable);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function compilerScriptOutput(epilogueJs, fileName) {
  const r = runNodeScript(STUDIO_JS_PREAMBLE + studioScript(STUDIO_COMPILER_JS) + epilogueJs, fileName);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

const LOCATE_TAG_END = /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*)*>?/y;
const TAG_NAME = /([a-zA-Z][^\t\n\r\f />]*)(?:[\t\n\r\f ]|\/(?!>))*/y;
const ATTRIBUTE = /((?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*)([\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?(?:[\t\n\r\f ]|\/(?!>))*/y;
const RAW_TEXT_ELEMENTS = ['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext', 'textarea', 'title'];

function stickyMatch(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}

const tagEnd = (html, at) => at + stickyMatch(LOCATE_TAG_END, html, at)[0].length;
const closeAfter = (html, close, from) => (html.indexOf(close, from) < 0 ? -1 : html.indexOf(close, from) + close.length);
const isQuoted = value => value.length > 1 && (value[0] === "'" || value[0] === '"') && value.at(-1) === value[0];

function attributeValue(match) {
  if (!match[2]) return null;
  const value = isQuoted(match[3]) ? match[3].slice(1, -1) : match[3];
  return value ? unescapeHtml(value) : value;
}

function attributesFrom(html, at, end) {
  const attrs = [];
  let k = at;
  let match = k < end ? stickyMatch(ATTRIBUTE, html, k) : null;
  while (match) {
    attrs.push([match[1].toLowerCase(), attributeValue(match)]);
    k = ATTRIBUTE.lastIndex;
    match = k < end ? stickyMatch(ATTRIBUTE, html, k) : null;
  }
  return { attrs, rest: html.slice(k, end).trim() };
}

function parseStartTag(parser, i) {
  const { html } = parser;
  const end = tagEnd(html, i + 1);
  if (html[end - 1] !== '>') return -1;
  const name = stickyMatch(TAG_NAME, html, i + 1)[1].toLowerCase();
  const { attrs, rest } = attributesFrom(html, TAG_NAME.lastIndex, end);
  if (rest !== '>' && rest !== '/>') return end;
  parser.tags.push({ name, attrs });
  if (rest === '>' && RAW_TEXT_ELEMENTS.includes(name)) parser.rawText = name;
  return end;
}

function parseEndTag(parser, i) {
  const { html } = parser;
  if (html.indexOf('>', i + 2) < 0) return -1;
  if (!/[a-zA-Z]/.test(html[i + 2])) return html[i + 2] === '>' ? i + 3 : closeAfter(html, '>', i + 2);
  const end = tagEnd(html, i + 2);
  if (html[end - 1] !== '>') return -1;
  parser.rawText = null;
  return end;
}

function parseComment(parser, i) {
  if (stickyMatch(/-?>/y, parser.html, i + 4)) return parser.html.indexOf('>', i + 4) + 1;
  const close = /--!?>/g;
  close.lastIndex = i + 4;
  return close.exec(parser.html) ? close.lastIndex : -1;
}

function parseDeclaration(parser, i) {
  const { html } = parser;
  if (html.startsWith('<![CDATA[', i)) return closeAfter(html, ']]>', i + 9);
  if (html.slice(i, i + 9).toLowerCase() === '<!doctype') return closeAfter(html, '>', i + 9);
  return closeAfter(html, '>', i + 2);
}

const MARKUP = [
  [(html, i) => /^<[a-zA-Z]/.test(html.slice(i, i + 2)), parseStartTag],
  [(html, i) => html.startsWith('</', i), parseEndTag],
  [(html, i) => html.startsWith('<!--', i), parseComment],
  [(html, i) => html.startsWith('<?', i), (parser, i) => closeAfter(parser.html, '>', i + 2)],
  [(html, i) => html.startsWith('<!', i), parseDeclaration],
];

function endOfMarkupAt(parser, i) {
  const found = MARKUP.find(([startsHere]) => startsHere(parser.html, i));
  if (found) return found[1](parser, i);
  return i + 1 < parser.html.length ? i + 1 : -1;
}

function nextMarkupAt(parser, from) {
  if (!parser.rawText) return parser.html.indexOf('<', from);
  if (parser.rawText === 'plaintext') return -1;
  const close = new RegExp(`</${parser.rawText}(?=[\\t\\n\\r\\f />])`, 'gi');
  close.lastIndex = from;
  return close.exec(parser.html)?.index ?? -1;
}

function startTagsPythonsHtmlParserReads(html) {
  const parser = { html, rawText: null, tags: [] };
  let at = nextMarkupAt(parser, 0);
  while (at >= 0) {
    const end = endOfMarkupAt(parser, at);
    at = end < 0 ? -1 : nextMarkupAt(parser, end);
  }
  return parser.tags;
}

function eventAttributesAndHtmlInHrefs(html) {
  const tags = startTagsPythonsHtmlParserReads(html);
  const badEvents = tags.flatMap(({ name, attrs }) => attrs.filter(([k]) => k.startsWith('on')).map(([k, v]) => [name, k, v]));
  const badHrefs = tags.flatMap(({ name, attrs }) => attrs.filter(([k, v]) => k === 'href' && v && v.includes('<')).map(([, v]) => [name, v]));
  return { badEvents, badHrefs };
}

test('html full rendering and gates', () => {
  const outHtml = `${temporaryDirectory()}/kitchen_sink.html`;
  const r = dockit(['html', KITCHEN_SINK, '-o', outHtml]);
  assert.equal(r.code, 0, r.stderr);
  const page = fs.readFileSync(outHtml, 'utf-8');
  for (const everyMajorVisualOrSemanticConstruct of [
    '<section class="dk-tldr"',
    '<figure class="dk-flow"',
    '<svg ',
    '<aside class="dk-analogy"',
    'class="dk-callout dk-callout-info"',
    'class="dk-callout dk-callout-warn"',
    'class="dk-callout dk-callout-ok"',
    '<ol class="dk-steps">',
    'class="dk-check-wrap"',
    'class="dk-table-prose dk-table-code"',
    'class="dk-ba"',
    'class="dk-deep"',
    '<details>',
    '<dl class="dk-glossary">',
    '<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>',
    '<mark class="dk-mark">ハイライト</mark>',
    '<kbd class="dk-kbd">⌘</kbd>',
  ]) {
    assert.ok(page.includes(everyMajorVisualOrSemanticConstruct), `Missing expected HTML construct: ${everyMajorVisualOrSemanticConstruct}`);
  }
  assert.ok(!page.includes('javascript:'), 'XSS: javascript: URLs are neutralized');
  assert.equal(dockit(['check', outHtml]).code, 0, 'the page passes dockit check (self-contained)');
  const readabilityCoachOnKitchenSink = dockit(['check', KITCHEN_SINK]);
  assert.equal(readabilityCoachOnKitchenSink.code, 0, readabilityCoachOnKitchenSink.stderr);
  assert.match(readabilityCoachOnKitchenSink.stdout, /^dockit check: kitchen_sink\.md — no findings in [\d.]+ms$/m);
});

function assertStudioKitchenSinkHtml() {
  const mdJson = JSON.stringify(fs.readFileSync(KITCHEN_SINK, 'utf-8'));
  const epilogue = `\nconst _md = ${mdJson};\nconst _out = JSON.stringify({\n  html: compileMd(_md).fullHtml,\n  doctor: diagnoseMd(_md),\n});\n`;
  const res = compilerOutputJson(epilogue, '_out');
  const studioLiveHtml = res.html;
  for (const expected of ['class="dk-tldr"', 'class="dk-flow"', '<svg ', 'class="dk-callout dk-callout-ok"', 'class="dk-check-wrap"', 'class="dk-glossary"', '<ruby>漢字']) {
    assert.ok(studioLiveHtml.includes(expected), `Studio JS HTML missing: ${expected}`);
  }
  assert.ok(!studioLiveHtml.includes('javascript:'));
  assert.deepEqual(res.doctor, diagnoseMd(fs.readFileSync(KITCHEN_SINK, 'utf-8')), 'the Studio bundle and the CLI find the same');
}

function assertNoNulAndNoInjectedMarkup(name, field, txt) {
  assert.ok(!txt.includes('\x00'), `NUL leaked in Studio JS ${name}.${field}`);
  assert.ok(!txt.includes('\\u0000'), `escaped NUL leaked in Studio JS ${name}.${field}`);
  const { badEvents, badHrefs } = eventAttributesAndHtmlInHrefs(txt);
  assert.deepEqual(badEvents, [], `event attr in Studio JS ${name}.${field}: ${JSON.stringify(badEvents)}`);
  assert.deepEqual(badHrefs, [], `HTML in href in Studio JS ${name}.${field}: ${JSON.stringify(badHrefs)}`);
}

function assertStudioResistsPlaceholderForgeryAndNestingIssue78() {
  const secCases = {
    nulLink: '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00I0\x00)',
    nulOtherPrefix: '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00CF0\x00)',
    nulOob: 'oob \x00I999\x00 and \x00CF999\x00',
    nestedUrl: '[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))',
    glossaryI: ':::glossary\n- I: current\n:::\n\nUse `code` and [l](u) when I is big.',
    nest4: '[x [[{`c`|b}]] y](https://example.com)',
    tipKbd: '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
    okNested: '[`code`](https://example.com)',
  };
  const secEpilogue =
    `\nconst _cases = ${JSON.stringify(secCases)};\n` +
    'const _sec = {};\n' +
    'for (const [k, v] of Object.entries(_cases)) {\n' +
    '  const c = compileMd(v);\n' +
    '  _sec[k] = { body: c.bodyHtml, full: c.fullHtml };\n' +
    '}\n' +
    'const _secOut = JSON.stringify(_sec);\n';
  const secRes = compilerOutputJson(secEpilogue, '_secOut');
  for (const [name, outObj] of Object.entries(secRes)) {
    for (const field of ['body', 'full']) assertNoNulAndNoInjectedMarkup(name, field, outObj[field]);
  }
  assert.ok(!secRes.nulOob.body.includes('undefined'));
  assert.ok(secRes.glossaryI.body.includes('<code>code</code>'));
  assert.ok(secRes.glossaryI.body.includes('data-term="glossary-i"'));
  assert.ok(secRes.nest4.body.includes('<code>c</code>'));
  assert.ok(secRes.nest4.body.includes('<ruby>'));
  assert.ok(secRes.nest4.body.includes('<kbd class="dk-kbd">'));
  assert.ok(secRes.nestedUrl.body.includes('href="#"'));
  assert.ok(secRes.okNested.body.includes('<a href="https://example.com"><code>code</code></a>'));
  assert.ok(secRes.tipKbd.full.includes('"title":" a onmouseover=1"'));
  assert.ok(secRes.tipKbd.full.includes('"desc":"d k"'));
}

const mapValues = (object, fn) => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, fn(v)]));

function assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62() {
  const listCases = {
    pure: '- [ ] first\n- [x] second\n',
    mixed: '- [ ] task one\n- plain item\n- [x] task two\n',
    ordered: '1. [ ] step one\n2. plain step\n3. [x] step three\n',
  };
  const listEpilogue =
    `\nconst _lcases = ${JSON.stringify(listCases)};\n` +
    'const _lres = {};\n' +
    'for (const [k, v] of Object.entries(_lcases)) { _lres[k] = compileMd(v).bodyHtml; }\n' +
    'const _lout = JSON.stringify(_lres);\n';
  const jsLists = compilerOutputJson(listEpilogue, '_lout');
  assertGoldenJson(`${GOLDEN}/task-lists-cli-body.json`, mapValues(jsLists, html => html.trim()));
  assertGoldenJson(`${GOLDEN}/task-lists-cli-body.json`, mapValues(listCases, md => compileMd(md).bodyHtml.trim()));
}

test('studio js runtime html parity', () => {
  assertStudioKitchenSinkHtml();
  assertStudioResistsPlaceholderForgeryAndNestingIssue78();
  assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62();
});

const SAVE_TARGET_HARNESS = String.raw`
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
  getElementsByTagName: () => ({ namedItem: getEl }),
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

  const handleEvt = makeHandle('evt.md', '# Evt');
  window.showOpenFilePicker = async () => [handleEvt];
  await openFile();
  window.showSaveFilePicker = async () => { throw new Error('must not open save picker'); };
  await saveFile({ type: 'click' });
  assert.strictEqual(handleEvt.writes.length, 1, 'saveFile(MouseEvent) must save to existing handle');

  const handleKeep = makeHandle('keep.md', '# Keep');
  window.showOpenFilePicker = async () => [handleKeep];
  await openFile();
  window.showSaveFilePicker = async () => { throw new Error('AbortError'); };
  await saveFileAs();
  assert.strictEqual(appState.fileHandle, handleKeep, 'cancelling Save As must keep existing fileHandle');

  appState.isStudioServer = true;
  await openByPath('/work/doc.md', 'doc.md');
  assert.strictEqual(appState.currentPath, '/work/doc.md');
  editor.value = '# Unsaved edit';
  pushHistory(true);
  await loadPreset('runbook', 'Runbook loaded');
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentName, 'untitled.md');
  assert.strictEqual(appState.isDirty, false);
  doUndo();
  assert.strictEqual(editor.value, '# Unsaved edit', 'undo must restore pre-preset text');
  assert.strictEqual(appState.currentPath, null, 'undo must not restore old currentPath');
  fetchCalls.length = 0;
  window.showSaveFilePicker = undefined;
  await saveFile();
  assert.strictEqual(fetchCalls.filter(c => c.opts && c.opts.method === 'POST').length, 0, 'save after preset+undo must not POST to old path');

  await openByPath('/work/doc.md', 'doc.md');
  fetchCalls.length = 0;
  await saveFileAs();
  assert.strictEqual(fetchCalls.filter(c => c.opts && c.opts.method === 'POST').length, 0, 'Save As in studio server must not POST to existing path');

  await openByPath('/work/doc.md', 'doc.md');
  editor.value = '# Dirty content';
  markDirty(true);
  let confirmCalls = 0;
  window.confirm = () => { confirmCalls++; return false; };
  assert.strictEqual(await openByPath('/work/other.md', 'other.md'), false);
  assert.strictEqual(await loadIncomingText('drop.md', '# Dropped'), false);
  assert.strictEqual(await newDocument(), false);
  assert.strictEqual(await loadPreset('guide', 'Welcome'), false);
  const prevRoot = appState.workspaceRoot;
  assert.strictEqual(await applyOpenedFolder({ root: '/other', name: 'other', files: [{ name: 'a.md', path: '/other/a.md' }] }), false);
  assert.strictEqual(appState.workspaceRoot, prevRoot, 'cancelled applyOpenedFolder must not update workspaceRoot');
  assert.strictEqual(editor.value, '# Dirty content');
  assert.strictEqual(appState.currentPath, '/work/doc.md');
  assert.strictEqual(appState.isDirty, true);
  assert.strictEqual(confirmCalls, 5);

  window.confirm = () => true;
  assert.strictEqual(await newDocument(), true);
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.isDirty, false);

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

  setDocument({ name: 'same.md', path: null, handle: null, text: '# V1', dirty: true });
  let resolvePicker2;
  const hSame = makeHandle('same-saved.md', '');
  window.showSaveFilePicker = () => new Promise(res => { resolvePicker2 = res; });
  const savePromise2 = saveFileAs();
  editor.value = '# V2 typed during save';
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

  await openByPath('/work/orig.md', 'orig.md');
  assert.strictEqual(appState.currentPath, '/work/orig.md');
  editor.value = '# Important edit';
  pushHistory(true);
  await loadPreset('guide', 'Welcome');
  assert.strictEqual(appState.currentPath, null);
  doUndo();
  assert.strictEqual(editor.value, '# Important edit');
  assert.strictEqual(appState.currentPath, null);
  tauriCalls.length = 0;
  await saveFile();
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'write_text_file'), false, 'must not overwrite orig.md');
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'pick_save_file'), true, 'must prompt pick_save_file');

  await openByPath('/work/orig.md', 'orig.md');
  tauriCalls.length = 0;
  await saveFile({ type: 'click' });
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'write_text_file'), true, 'Tauri saveFile(MouseEvent) must write_text_file');
  assert.strictEqual(tauriCalls.some(c => c.cmd === 'pick_save_file'), false, 'Tauri saveFile(MouseEvent) must not pick_save_file');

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
`;

test('studio js save target isolation', () => {
  const modulesSrc = studioScripts(['state.js', 'compiler.js', 'language.js', 'markup.js', 'presets.js', 'history.js', 'workspace.js'].map(name => `${STUDIO_JS_DIR}/${name}`));
  const script = withPlaceholders(SAVE_TARGET_HARNESS, { __MODULES__: modulesSrc });
  assertPrinted(runNodeScript(script, 'test_save_targets.cjs'), 'SAVE_TARGET_OK');
});

const IME_HARNESS = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
__MODULES__

function makeKeyEvent(props) {
  return Object.assign({
    key: '', keyCode: 0, isComposing: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  }, props);
}

editor.value = '- item';
editor.selectionStart = editor.selectionEnd = editor.value.length;
for (const props of [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Process', keyCode: 229 },
  { key: 'Tab', isComposing: true },
  { key: 'Tab', keyCode: 229 },
]) {
  const ev = makeKeyEvent(props);
  editor.dispatch('keydown', ev);
  assert.strictEqual(ev.defaultPrevented, false, 'IME event must not be prevented in editor: ' + JSON.stringify(props));
  assert.strictEqual(editor.value, '- item', 'IME event must not mutate editor text');
}

const enterOk = makeKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false });
editor.dispatch('keydown', enterOk);
assert.strictEqual(enterOk.defaultPrevented, true);
assert.strictEqual(editor.value, '- item\n- ');

editor.value = '# Keep my document';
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
  assert.strictEqual(editor.value, '# Keep my document', 'IME Enter in palette must not run command');
}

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
`;

test('studio js ime composition guards', () => {
  assertPrinted(runNodeScript(domStubbedStudioScript(IME_HARNESS), 'test_ime.cjs'), 'IME_GUARD_OK');
});

const UNDO_HARNESS = String.raw`
__DOM_STUB__
__MODULES__
let now = 1000;
Date.now = () => now;
const typeAt = (pos, text) => {
  for (const ch of text) {
    editor.value = editor.value.slice(0, pos) + ch + editor.value.slice(pos);
    pos += ch.length;
    editor.selectionStart = editor.selectionEnd = pos;
    now += 100;
    editor.dispatch('input', {});
  }
};
const steps = start => {
  setDocument({ text: start });
  return () => hist.length;
};

for (const [start, at] of [['abc', 3], ['abc\n', 3], ['abc\n', 4], ['x\n\n', 1]]) {
  const n = steps(start);
  typeAt(at, 'hello');
  assert.strictEqual(n(), 2, 'typing a word in ' + JSON.stringify(start) + ' at ' + at + ' must be one undo step, got ' + (n() - 1));
}

for (const start of ['', 'end\n']) {
  steps(start);
  typeAt(0, 'a\nb\nc');
  const seen = [];
  while (historyIndex > 0) { doUndo(); seen.push(editor.value); }
  assert.deepStrictEqual(seen, ['a\nb' + start, 'a' + start, start], 'undo after typing lines into ' + JSON.stringify(start));
}

steps('');
typeAt(0, 'ab');
now += 2000;
typeAt(2, 'cd');
assert.strictEqual(hist.length, 3);
process.stdout.write('UNDO_GROUPING_OK');
`;

test('studio undo groups typing by what was typed not by how the document ends issue 82', () => {
  assertPrinted(runNodeScript(domStubbedStudioScript(UNDO_HARNESS), 'test_undo.cjs'), 'UNDO_GROUPING_OK');
});

const FAILURE_NOTICE_COMMON = String.raw`
const created = [], revoked = [];
URL.createObjectURL = () => { const u = 'blob:' + created.length; created.push(u); return u; };
URL.revokeObjectURL = u => revoked.push(u);
const later = [];
const realSetTimeout = setTimeout;
const flushLater = () => { while (later.length) later.shift()(); };
`;

const FAILURE_NOTICE_BROWSER = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
__MODULES__
__COMMON__
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  setDocument({ name: 'a.md', text: '# A', handle: { name: 'a.md', createWritable: async () => { throw new Error('NotAllowedError: denied'); } } });
  toastEl.textContent = '';
  await runCommand('file-save');
  assert.ok(/保存に失敗/.test(toastEl.textContent), 'refused save: ' + toastEl.textContent);

  setDocument({ name: 'b.md', text: '# B' });
  window.showSaveFilePicker = async () => { const e = new Error('The user aborted a request.'); e.name = 'AbortError'; throw e; };
  toastEl.textContent = '';
  await runCommand('file-save-as');
  assert.strictEqual(toastEl.textContent, '', 'a cancelled picker says nothing');
  window.showSaveFilePicker = async () => ({ name: 'b.md', createWritable: async () => { throw new Error('disk full'); } });
  await runCommand('file-save-as');
  assert.ok(/保存に失敗.*disk full/.test(toastEl.textContent), 'failed Save As: ' + toastEl.textContent);
  window.showSaveFilePicker = undefined;

  window.showOpenFilePicker = async () => [{ getFile: async () => { throw new Error('NotReadableError'); } }];
  toastEl.textContent = '';
  await runCommand('file-open');
  assert.ok(/開けませんでした.*NotReadableError/.test(toastEl.textContent), 'unreadable file: ' + toastEl.textContent);
  window.showOpenFilePicker = undefined;

  global.setTimeout = (fn, ms) => (ms >= 1000 ? later.push(fn) : realSetTimeout(fn, ms));
  await runCommand('file-save');
  await runCommand('file-export-html');
  global.setTimeout = realSetTimeout;
  assert.strictEqual(created.length, 2);
  flushLater();
  assert.deepStrictEqual(revoked, created, 'every download URL is revoked');
  process.stdout.write('BROWSER_OK');
})().catch(e => { console.error(e); process.exit(1); });
`;

const FAILURE_NOTICE_TAURI = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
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
    assert.ok(re.test(toastEl.textContent), cmd + ' failing must be shown, got: ' + JSON.stringify(toastEl.textContent));
  }
  assert.strictEqual(appState.isDirty, true, 'a failed save leaves the document dirty');
  fail.clear(); fail.add('confirm_discard_unsaved');
  toastEl.textContent = '';
  assert.strictEqual(await newDocument(), false);
  assert.ok(/確認できませんでした/.test(toastEl.textContent), toastEl.textContent);
  COMMAND_BY_ID.get('view-doctor').run = () => { throw new Error('boom'); };
  toastEl.textContent = '';
  await runCommand('view-doctor');
  assert.ok(/boom/.test(toastEl.textContent), toastEl.textContent);
  process.stdout.write('TAURI_OK');
})().catch(e => { console.error(e); process.exit(1); });
`;

test('studio tells the user with a notice when saving opening or exporting fails issue 87', () => {
  for (const [name, src, token] of [
    ['browser', FAILURE_NOTICE_BROWSER, 'BROWSER_OK'],
    ['tauri', FAILURE_NOTICE_TAURI, 'TAURI_OK'],
  ]) {
    const script = domStubbedStudioScript(src, { __COMMON__: FAILURE_NOTICE_COMMON });
    assertPrinted(runNodeScript(script, `test_failures_${name}.cjs`), token, `${name}: `);
  }
});

const PREVIEW_LINKS_HARNESS_OPENING_WORKSPACE_MD_LINKS_AFTER_THE_UNSAVED_CHANGES_QUESTION_AND_REFUSING_THE_REST_ISSUE_109 = String.raw`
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
    editor.value = '# Changed'; markDirty(true);
    confirmAnswer = false;
    assert.strictEqual(await openPreviewLink('setup.markdown'), false);
    assert.strictEqual(appState.currentPath, P('guide', 'intro.md'));
    confirmAnswer = true;
    markDirty(false);
  }
  appState.workspaceFiles = [];
  assert.strictEqual(await openPreviewLink('README.md'), false);
  process.stdout.write('PREVIEW_LINKS_OK');
})().catch(e => { console.error(e); process.exit(1); });
`;

test('studio preview links to workspace markdown open in studio', () => {
  const script = domStubbedStudioScript(PREVIEW_LINKS_HARNESS_OPENING_WORKSPACE_MD_LINKS_AFTER_THE_UNSAVED_CHANGES_QUESTION_AND_REFUSING_THE_REST_ISSUE_109);
  assertPrinted(runNodeScript(script, 'test_preview_links.cjs'), 'PREVIEW_LINKS_OK');
});

const EXTERNAL_LINKS_HARNESS_CHECKING_LIKE_THE_DESKTOP_THEN_SHOWING_THE_FULL_PUNYCODE_URL_ONE_DIALOG_AT_A_TIME_CANCEL_FIRST_ISSUE_109 = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
const opened = [];
window.open = (...args) => { opened.push(args); return null; };
__MODULES__
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  const modal = document.getElementById('link-modal');
  const shown = () => document.getElementById('link-url').textContent;
  const isOpen = () => modal.classList.contains('open');
  for (const [raw, want] of [
    ['https://example.com', 'https://example.com/'],
    ['HTTP://Example.COM/a?b=1#c', 'http://example.com/a?b=1#c'],
    ['https://\u0430pple.com/x', 'https://xn--pple-43d.com/x'],
    ['https://例え.テスト/資料', 'https://xn--r8jz45g.xn--zckzah/%E8%B3%87%E6%96%99'],
    ['https://ex%61mple.com/', 'https://example.com/'],
  ]) assert.deepStrictEqual(checkExternalUrl(raw), { url: want }, raw);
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
  openExternalLink('https://\u0430pple.com/x');
  assert.strictEqual(isOpen(), true);
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  toastEl.textContent = '';
  openExternalLink('https://other.example/');
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  assert.ok(toastEl.textContent.includes('確認'), toastEl.textContent);
  document.getElementById('link-cancel').dispatch('click', {});
  assert.strictEqual(isOpen(), false);
  openExternalLink('https://example.com/esc');
  document.dispatch('keydown', { key: 'Escape', isComposing: false, keyCode: 27, preventDefault() {} });
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(opened, []);
  openExternalLink('https://example.com/a?b=1#c');
  document.getElementById('link-open').dispatch('click', {});
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(opened, [['https://example.com/a?b=1#c', '_blank', 'noopener,noreferrer']]);
  document.getElementById('link-open').dispatch('click', {});
  assert.strictEqual(opened.length, 1);
  process.stdout.write('EXTERNAL_LINKS_OK');
})().catch(e => { console.error(e); process.exit(1); });
`;

test('studio external links ask before a new tab in the browser host', () => {
  const script = domStubbedStudioScript(EXTERNAL_LINKS_HARNESS_CHECKING_LIKE_THE_DESKTOP_THEN_SHOWING_THE_FULL_PUNYCODE_URL_ONE_DIALOG_AT_A_TIME_CANCEL_FIRST_ISSUE_109);
  assertPrinted(runNodeScript(script, 'test_external_links.cjs'), 'EXTERNAL_LINKS_OK');
});

const COMMAND_TABLE_HARNESS = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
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

assert.ok(keyMatches('mod+shift+s', { key: 'S', metaKey: true, shiftKey: true }));
assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, shiftKey: true }), 'Shift must not be ignored for letters');
assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, altKey: true }), 'Alt must not be ignored');
assert.ok(keyMatches('mod+alt+f', { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }), 'macOS Option changes e.key');
assert.ok(!keyMatches('mod+s', { key: 'o', code: 'KeyS', ctrlKey: true }), 'a layout letter wins over the physical key');
assert.ok(keyMatches('mod++', { key: '+', ctrlKey: true, shiftKey: true }));
assert.ok(keyMatches('mod+=', { key: '=', ctrlKey: true }));
assert.strictEqual(formatKeys('mod+shift+s'), IS_MAC ? '⇧⌘S' : 'Ctrl+Shift+S');
assert.strictEqual(formatKeys('mod++'), IS_MAC ? '⌘+' : 'Ctrl++');

if (!STUB_TAURI) {
  assert.strictEqual(key('2'), true);
  assert.strictEqual(splitEl.dataset.mode, 'edit');
  assert.strictEqual(key('m', { shiftKey: true }), true, 'Doctor shortcut works in the browser too');
  assert.strictEqual(docPop.classList.contains('open'), true);
  assert.strictEqual(docButton.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('file-open-folder')), false);
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('edit-find-project')), false);
  const labels = paletteCommands().map(c => c.label);
  assert.ok(!labels.some(l => l.includes('横断検索')), 'palette must hide project search outside the desktop app');
  assert.ok(labels.includes('単一 HTML として書き出す'));
  assert.strictEqual(paletteCommands().find(c => c.label === '単一 HTML として書き出す').kbd, formatKeys('mod+shift+e'));
  openCmd();
  assert.strictEqual(key('z'), false);
  closeCmd();
} else {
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
editor.value = 'word';
editor.selectionStart = 0; editor.selectionEnd = 4;
document.activeElement = editor;
assert.strictEqual(key('b'), true);
assert.strictEqual(editor.value, '**word**');
document.activeElement = null;
assert.strictEqual(key('b'), false, 'bold shortcut only applies in the editor');
process.stdout.write('COMMANDS_OK');
`;

describe('studio command table drives shortcuts native menu and palette', () => {
  for (const tauri of [false, true]) {
    const stubTauriLine = `const STUB_TAURI = ${tauri ? 'true' : 'false'};\n`;
    const script = domStubbedStudioScript(COMMAND_TABLE_HARNESS, { __DOM_STUB__: stubTauriLine + STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE });
    test(`desktop=${tauri}`, () => assertPrinted(runNodeScript(script, 'test_commands.cjs'), 'COMMANDS_OK'));
  }
});

const findingsOf = md => diagnoseMd(md).findings;
const findingCodes = md => findingsOf(md).map(finding => finding.code);
const linesOf = findings => findings.map(finding => finding.line);

test('studio doctor reads quoted frontmatter like the cli', () => {
  const body = Array(14).fill('This paragraph explains one small idea in plain words so the page stays long enough.').join('\n\n');
  const docs = {
    empty_quoted_lead: '---\nlead: ""\n---\n# Title\n\n' + body + '\n',
    quoted_lead: "---\nlead: 'A real lead'\n---\n# Title\n\n" + body + '\n',
  };
  const epilogue =
    `\nconst docs = ${JSON.stringify(docs)};\n` +
    'process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, diagnoseMd(v).findings.map(f => f.code)]))));\n';
  const jsCodes = JSON.parse(compilerScriptOutput(epilogue, 'doctor.cjs'));
  assertGoldenJson(`${GOLDEN}/doctor-quoted-frontmatter-findings.json`, jsCodes);
  assertGoldenJson(`${GOLDEN}/doctor-quoted-frontmatter-findings.json`, mapValues(docs, findingCodes));
  assert.ok(jsCodes.empty_quoted_lead.includes('summary') && !jsCodes.quoted_lead.includes('summary'), 'lead: "" is no lead');
});

const FRONTMATTER_CASES = {
  comments: [
    '---\ntoc: auto      # auto (>= 2 H2s) | true | false\ndepth: simple # simple | full\n' +
      'title: "Hash # inside" # note\nurl: https://x.y/a#frag\nlead: \'one\'   # c\n---\nBody\n',
    { toc: 'auto', depth: 'simple', title: 'Hash # inside', url: 'https://x.y/a#frag', lead: 'one' },
    'Body\n',
  ],
  trailing_text_on_fence: ['---\ntitle: T\n--- trailing\nBody\n', {}, '---\ntitle: T\n--- trailing\nBody\n'],
  closing_fence_with_spaces: ['---\ntitle: T\n---  \nBody\n', { title: 'T' }, 'Body\n'],
  empty: ['---\n---\nBody\n', {}, 'Body\n'],
  rules_around_prose: ['---\n\nIntro\n\n---\n\nBody\n', {}, '---\n\nIntro\n\n---\n\nBody\n'],
};

function assertTheCliPageReadsFrontmatterWithComments() {
  const src = `${temporaryDirectory()}/fm.md`;
  fs.writeFileSync(src, FRONTMATTER_CASES.comments[0] + '\n## A\n\nx\n\n## B\n\n:::deep\nmore\n:::\n');
  const page = buildMarkdownFile(src, { kitCss: '' });
  assert.ok(page.includes('class="dk-toc"'), 'toc: auto with a comment still shows the TOC');
  assert.ok(page.includes('data-depth="simple"'), 'depth: simple with a comment still opens simple');
}

function studioFrontmatter() {
  const epilogue =
    `\nconst C = ${JSON.stringify(mapValues(FRONTMATTER_CASES, ([src]) => src))};\n` +
    'const out = {};\nfor (const [k, v] of Object.entries(C)) out[k] = _splitFrontmatter(v);\n' +
    'process.stdout.write(JSON.stringify(out));\n';
  return JSON.parse(compilerScriptOutput(epilogue, 'fm.cjs'));
}

describe('frontmatter parses alike in both compilers drops trailing comments closes only on a whole dash line and skips prose issue 63', () => {
  const js = {};
  beforeAll(() => Object.assign(js, studioFrontmatter()));
  for (const [name, [src, meta, body]] of Object.entries(FRONTMATTER_CASES)) {
    test(name, () => {
      const cli = splitFrontmatter(src);
      assert.deepEqual([cli.meta, cli.body], [meta, body], 'cli');
      assert.deepEqual([js[name].meta, js[name].body], [meta, body], 'studio');
    });
  }
  afterAll(() => {
    assertTheCliPageReadsFrontmatterWithComments();
    assert.deepEqual(compileMd('---\ntoc: maybe\ndepth: deep\n---\nx\n').warnings, [
      { line: 2, message: "frontmatter toc: 'maybe' is not auto, true or false" },
      { line: 3, message: "frontmatter depth: 'deep' is not simple or full" },
    ]);
  });
});

const DOCTOR_CORPUS_DOCS = /^(?:(?:docs|showcase|tests\/spec)\/[^/]+|src\/sample|README|tests\/fixtures\/kitchen_sink)\.md$/;

function doctorDocs() {
  const files = corpusMarkdown().filter(rel => DOCTOR_CORPUS_DOCS.test(rel));
  const longSection = Array(30).fill('This line keeps the section going without any list or table at all.').join('\n');
  return {
    ...Object.fromEntries(files.map(file => [file, fs.readFileSync(`${CORPUS}/${file}`, 'utf-8')])),
    long_section: '---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n' + longSection + '\n\n## Next\n',
    long_section_ja: '# 題名\n\n## 長い節\n\n' + Array(40).fill('箇条書きも表もない長い説明の行がここで延々と続いていきます。').join('\n') + '\n',
    acronyms_ranked: '# T\n\nAAA BBB BBB CCC CCC CCC DDD DDD DDD DDD EEE EEE EEE FFF FFF FFF GGG GGG GGG AAA AAA\n',
    acronym_after_kanji: '# T\n\n日本XYZ と 日本XYZ と 日本XYZ を使う。\n',
    glossary_without_desc: ':::glossary\n- QQQ:\n:::\n\nQQQ QQQ QQQ here.\n',
    bold_line_starts_paragraph: '# T\n\n**Bold** start. One. Two. Three. Four. Five.\n',
    closing_hashes: '# T ##\n\n### Skipped ###\n',
    tilde_fence: '# T\n\n~~~\n### not a heading\n~~~\n',
  };
}

const CHECK_SUMMARY = /^dockit check: .* — (?:no findings|\d+ findings?) in [\d.]+ms$/;
const CHECK_FINDING = /^\S.*:(\d+): \S/;

function addCheckLine(reports, line) {
  const finding = CHECK_FINDING.exec(line);
  if (finding) reports.pending.push(Number(finding[1]));
  if (!CHECK_SUMMARY.test(line)) return reports;
  reports.done.push(reports.pending);
  reports.pending = [];
  return reports;
}

function dockitCheckFindingLines(docs) {
  const dir = temporaryDirectory();
  const files = Object.entries(docs).map(([name, md], i) => {
    if (fs.existsSync(`${CORPUS}/${name}`)) return `${CORPUS}/${name}`;
    fs.writeFileSync(`${dir}/${i}.md`, md);
    return `${dir}/${i}.md`;
  });
  const r = dockit(['check', ...files]);
  const reports = r.stdout.split('\n').reduce(addCheckLine, { done: [], pending: [] }).done;
  assert.equal(r.code, reports.some(lines => lines.length) ? 1 : 0, r.stderr);
  assert.equal(reports.length, files.length, r.stdout);
  return Object.fromEntries(Object.keys(docs).map((name, i) => [name, reports[i]]));
}

function studioDoctorFindings(docs) {
  const epilogue =
    `\nconst docs = ${JSON.stringify(docs)};\n` +
    'process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, diagnoseMd(v).findings]))));\n';
  return JSON.parse(compilerScriptOutput(epilogue, 'doctor.cjs'));
}

describe('studio doctor gives the same findings as dockit check, each on its line issue 52 issue 134', () => {
  const docs = doctorDocs();
  const js = {}, cli = {};
  beforeAll(() => {
    Object.assign(js, studioDoctorFindings(docs));
    Object.assign(cli, dockitCheckFindingLines(docs));
    assertGoldenJson(`${GOLDEN}/doctor-findings.json`, mapValues(docs, findingsOf));
  });
  for (const name of Object.keys(docs)) {
    test(name, () => {
      assert.deepEqual(js[name], diagnoseMd(docs[name]).findings, `the Studio bundle and the CLI module differ for ${name}`);
      assert.deepEqual(cli[name], linesOf(js[name]), `dockit check prints other lines than Studio Doctor for ${name}`);
    });
  }
});

const DOCTOR_PANEL_HARNESS = String.raw`
const assert = require('assert');
const classes = new Set();
const docButton = { textContent: '', dataset: {}, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
const docTitle = { textContent: '', dataset: {} };
const docBody = { innerHTML: '' };
global.window = { addEventListener() {} };
global.document = { getElementById: () => null };
const editor = { value: '', addEventListener() {} };
const syncButton = { addEventListener() {} };
const IS_TAURI = false;
__COMPILER_SRC__
__LANGUAGE_SRC__
__PREVIEW_SRC__
const marks = updateDoctor('# Title\n\n#### Skipped\n\n![](a.png)\n');
assert.deepStrictEqual(marks.map(m => m.line), [3, 5], 'each finding underlines its line');
assert.strictEqual(marks[0].message, '見出し階層が飛んでいます（h1 → h4: Skipped）。\n→ ここは h2 にします。', 'the reason, then what to do');
assert.strictEqual(docButton.textContent, 'Doctor · 2 件');
assert.ok(classes.has('warn'));
assert.strictEqual(docTitle.textContent, 'doc-kit Doctor — 指摘 2 件');
assert.ok(!/\/100|Score|· [A-D]\b/.test(docButton.textContent + docTitle.textContent + docBody.innerHTML), 'no score and no grade');
assert.ok(docBody.innerHTML.includes('<button type="button" class="st-pop-line" data-line="3">3 行目</button>'), 'each line is a button that moves the caret there: ' + docBody.innerHTML);
assert.ok(docBody.innerHTML.includes('data-line="5">5 行目</button>'), docBody.innerHTML);
assert.ok(docBody.innerHTML.includes('見出し階層が飛んでいます（h1 → h4: Skipped）'), docBody.innerHTML);
assert.ok(docBody.innerHTML.includes('alt'), docBody.innerHTML);
updateDoctor('# 題名\n\n短いメモです。\n');
assert.strictEqual(docButton.textContent, 'Doctor ✓');
assert.ok(!classes.has('warn'));
assert.ok(docBody.innerHTML.includes('st-pop-ok'));
process.stdout.write('DOCTOR_PANEL_OK');
`;

test('studio doctor shows findings by line in japanese with no score issue 134', () => {
  const script = STUDIO_JS_PREAMBLE + withPlaceholders(DOCTOR_PANEL_HARNESS, {
    __COMPILER_SRC__: studioScript(STUDIO_COMPILER_JS),
    __LANGUAGE_SRC__: studioLanguageScriptAfterTheCompilerFollowing(['ja-JP']),
    __PREVIEW_SRC__: studioScript(`${STUDIO_JS_DIR}/preview.js`),
  });
  assertPrinted(runNodeScript(script, 'test_doctor_panel.cjs'), 'DOCTOR_PANEL_OK');
});

const EVERY_RULE_MD = [
  '# Document Title', '', '#### Skipped', '', '![](a.png)', '',
  'One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.', '',
  `- ${'x'.repeat(601)}`, '', 'XYZQ and XYZQ.', '', 'IAP (Identity-Aware Proxy), then IAP (In-App Purchase).', '', '## Long', '',
  ...Array.from({ length: 60 }, (_, i) => `Line ${i} of plain prose keeps this last section going on and on.`), '',
].join('\n');
const EVERY_CODE = ['summary', 'heading', 'section', 'paragraph', 'alt', 'glossary', 'two-meanings', 'depth', 'template', 'long-item'];

test('every finding code reads in japanese in studio and in english in the cli issue 134', () => {
  assert.deepEqual([...new Set(findingCodes(EVERY_RULE_MD))].sort(), [...EVERY_CODE].sort());
  const studio = JSON.parse(runNodeScript(STUDIO_JS_PREAMBLE + withPlaceholders(DOCTOR_PANEL_HARNESS.replace(/updateDoctor\([\s\S]*$/, '').replace("const assert = require('assert');\n", ''), {
    __COMPILER_SRC__: studioScript(STUDIO_COMPILER_JS),
    __LANGUAGE_SRC__: studioLanguageScriptAfterTheCompilerFollowing(['ja-JP']),
    __PREVIEW_SRC__: studioScript(`${STUDIO_JS_DIR}/preview.js`),
  }) + `process.stdout.write(JSON.stringify(updateDoctor(${JSON.stringify(EVERY_RULE_MD)})));`, 'every_code.cjs').stdout);
  assert.equal(studio.length, findingsOf(EVERY_RULE_MD).length);
  for (const mark of studio) assert.match(mark.message, /^[^\n]*[぀-ヿ一-鿿][^\n]*\n→ [^\n]*[぀-ヿ一-鿿]/, JSON.stringify(mark));
  const file = `${temporaryDirectory()}/every.md`;
  fs.writeFileSync(file, EVERY_RULE_MD);
  const cli = dockit(['check', file]);
  const lines = cli.stdout.split('\n').filter(line => /:\d+: /.test(line));
  assert.equal(lines.length, findingsOf(EVERY_RULE_MD).length, cli.stdout);
  for (const line of lines) assert.match(line, /^\S+:\d+: [\x20-\x7e]+$/, 'English only, whatever the document language');
});

test('studio js blocks all dangerous uri schemes', () => {
  const md =
    '# URI Check\n\n' +
    '[js](javascript:alert(1))\n' +
    '[JS](  JaVaScRiPt:alert(1))\n' +
    '[vb](vbscript:msgbox(1))\n' +
    '[dt](data:text/html,<script>alert(1)</script>)\n' +
    '[fl](file:///etc/passwd)\n' +
    '![ijs](javascript:alert(2))\n' +
    '![ivb](vbscript:msgbox(2))\n' +
    '![idt](data:text/html,<svg onload=alert(1)>)\n' +
    '![ifl](file:///etc/shadow)\n';
  const out = compilerScriptOutput(`\nconst res = compileMd(${JSON.stringify(md)});\nprocess.stdout.write(res.bodyHtml);\n`, 'test_uri.cjs');
  const attrs = allMatches(out, /(?:href|src)="([^"]*)"/gi);
  assert.ok(attrs.length >= 9, `only ${attrs.length} href/src attributes`);
  for (const attr of attrs) assert.ok(!startsWithADangerousScheme(attr.trim().toLowerCase()), `Studio JS leaked dangerous URI scheme: ${JSON.stringify(attr)}`);
});

const DESKTOP_STORAGE_HARNESS = String.raw`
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
const presetText = () => '# Default';
const editor = { value: '# Secret M&A memo', selectionStart: 0, scrollHeight: 100, clientHeight: 100, scrollTop: 0, addEventListener() {} };
const previewFrame = { contentWindow: null, srcdoc: '', clientHeight: 100 };
const stat = { textContent: '' };
const statPos = { textContent: '', dataset: {} };
const statCount = { textContent: '', dataset: {} };
const docButton = { textContent: '', dataset: {}, classList: { toggle() {} } };
const docTitle = { textContent: '', dataset: {} };
const docBody = { innerHTML: '' };
const findBar = { classList: { contains: () => false } };
const envBadge = { textContent: '', dataset: {} };
const syncButton = { setAttribute() {}, textContent: '', addEventListener() {} };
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
function setDocument(opts) { editor.value = opts.text; render(); }
async function tauriInvoke() { return null; }
async function applyOpenedFolder() {}
__COMPILER_SRC__
__LANGUAGE_SRC__
__PREVIEW_SRC__
__BOOT_SRC__
setTimeout(() => {
  assert.strictEqual(store.has('dk-studio-draft'), false, 'desktop startup must purge dk-studio-draft');
  assert.strictEqual(store.has('dk-last-folder'), false, 'desktop startup must purge dk-last-folder');
  editor.value = '# Top-Secret Confidential Board Memo';
  render();
  assert.strictEqual(store.has('dk-studio-draft'), false, 'desktop render must never write dk-studio-draft');
  chooseStudioLanguage('ja');
  assert.strictEqual(store.get('dk-studio-lang'), 'ja', 'the language choice is a language tag');
  assert.deepStrictEqual(setCalls.map(([k]) => k).filter(k => !['dk-ed-size', 'dk-side-w', 'dk-split-ratio', 'dk-studio-lang'].includes(k)), [], 'desktop storage holds panel sizes, the editor text size and the language choice only');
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
`;

test('desktop localstorage never stores drafts or paths', () => {
  const script = withPlaceholders("const assert = require('assert');\n" + STUDIO_JS_PREAMBLE + DESKTOP_STORAGE_HARNESS, {
    __COMPILER_SRC__: studioScript(STUDIO_COMPILER_JS),
    __LANGUAGE_SRC__: studioLanguageScriptAfterTheCompilerFollowing(['en-US']),
    __PREVIEW_SRC__: studioScript(`${STUDIO_JS_DIR}/preview.js`),
    __BOOT_SRC__: studioBootSource(fs.readFileSync(`${STUDIO_JS_DIR}/app.js`, 'utf-8')),
  });
  assertPrinted(runNodeScript(script, 'test_desktop_storage.cjs'), 'DESKTOP_STORAGE_OK');
});

const SHARED_SANITIZATION_MD =
  '# Parity Check\n\n' +
  ':::glossary\n' +
  '- ParityTerm: closes </script> safely, and <!-- <script> too\n' +
  ':::\n\n' +
  'Use ParityTerm and links: ' +
  '[a](javascript:alert(1)) ' +
  '[b](  JaVaScRiPt:alert(2)) ' +
  '[c](vbscript:msgbox(1)) ' +
  '[d](data:text/html,<script>1</script>) ' +
  '[e](file:///etc/passwd) ' +
  '[ok](https://example.com)\n\n' +
  'Images: ![a](javascript:alert`1`) ![b]( JaVaScRiPt:x) ![c](vbscript:x) ![d](data:text/html,hi) ' +
  '![e](file:///etc/passwd) ![ok](data:image/png;base64,iVBORw0KGgo=)\n';

const DK_DATA_ISLAND = /<script\s+id="dk-data"\s+type="application\/json">([\s\S]*?)<\/script>/;

function sanitizedPageParts(label, htmlOut) {
  const hrefs = allMatches(htmlOut, /<a[^>]*\bhref="([^"]*)"/gi);
  assert.ok(hrefs.includes('https://example.com'), `${label} dropped legitimate link`);
  const imageSrcs = allMatches(htmlOut, /<img[^>]*\bsrc="([^"]*)"/gi);
  assert.equal(imageSrcs.length, 6, `${label} lost an image`);
  for (const href of [...hrefs, ...imageSrcs.slice(0, -1)]) {
    const low = href.replace(/[\x00-\x20]+/g, '').toLowerCase();
    assert.ok(!startsWithADangerousScheme(low), `${label} leaked dangerous URI scheme: ${JSON.stringify(href)}`);
  }
  const m = DK_DATA_ISLAND.exec(htmlOut);
  assert.ok(m, `${label} missing dk-data island`);
  const rawIsland = m[1];
  assert.ok(!rawIsland.includes('<'), `${label} left a raw '<' in the dk-data island (#64)`);
  const parsed = JSON.parse(rawIsland);
  assert.ok(JSON.stringify(parsed).includes('closes </script> safely, and <!-- <script> too'), `${label} lost glossary text`);
  return { hrefs, imageSrcs, dkData: rawIsland };
}

test('studio js and the cli share one sanitization', () => {
  const src = `${temporaryDirectory()}/parity.md`;
  fs.writeFileSync(src, SHARED_SANITIZATION_MD);
  const kitCss = fs.readFileSync(`${REPO}/packages/cli/assets/kit.css`, 'utf-8').trim();
  const cliHtml = buildMarkdownFile(src, { kitCss });
  const jsHtml = compilerScriptOutput(`\nprocess.stdout.write(compileMd(${JSON.stringify(SHARED_SANITIZATION_MD)}).fullHtml);\n`, 'parity.cjs');
  const cli = sanitizedPageParts('cli', cliHtml);
  const studio = sanitizedPageParts('studio_js', jsHtml);
  assertGoldenJson(`${GOLDEN}/sanitization-cli-page.json`, cli);
  assert.deepEqual(cli.imageSrcs, studio.imageSrcs, 'both compilers neutralize the same image sources');
});
