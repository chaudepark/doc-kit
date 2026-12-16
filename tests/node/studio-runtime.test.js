import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { compileMd, diagnoseMd, splitFrontmatter, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { CORPUS, corpusMarkdown } from './harness.ts';
import { REPO, dockit, temporaryDirectory } from './run.ts';
import { shippedStudioCompiler, withStudio } from './studio-dom.ts';

const KITCHEN_SINK = `${REPO}/tests/fixtures/kitchen_sink.md`;
const DANGEROUS_URI_SCHEMES = ['javascript:', 'vbscript:', 'data:', 'file:'];

const startsWithADangerousScheme = text => DANGEROUS_URI_SCHEMES.some(scheme => text.startsWith(scheme));
const allMatches = (text, re) => [...text.matchAll(re)].map(match => match[1]);

const studioCompiler = shippedStudioCompiler();
const mapValues = (object, fn) => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, fn(v)]));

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
  const md = fs.readFileSync(KITCHEN_SINK, 'utf-8');
  const res = { html: studioCompiler.compileMd(md).fullHtml, doctor: studioCompiler.diagnoseMd(md) };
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
  const secRes = mapValues(secCases, md => {
    const c = studioCompiler.compileMd(md);
    return { body: c.bodyHtml, full: c.fullHtml };
  });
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

function assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62() {
  const listCases = {
    pure: '- [ ] first\n- [x] second\n',
    mixed: '- [ ] task one\n- plain item\n- [x] task two\n',
    ordered: '1. [ ] step one\n2. plain step\n3. [x] step three\n',
  };
  const jsLists = mapValues(listCases, md => studioCompiler.compileMd(md).bodyHtml);
  expect(mapValues(jsLists, html => html.trim())).toMatchSnapshot();
  expect(mapValues(listCases, md => compileMd(md).bodyHtml.trim())).toEqual(mapValues(jsLists, html => html.trim()));
}

test('studio js runtime html parity', () => {
  assertStudioKitchenSinkHtml();
  assertStudioResistsPlaceholderForgeryAndNestingIssue78();
  assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62();
});

function fileHandle(name, text) {
  const writes = [];
  return {
    name,
    writes,
    async getFile() { return { name, async text() { return text; } }; },
    async createWritable() { return { async write(chunk) { writes.push(chunk); }, async close() {} }; },
  };
}

const bindingsOf = (binding, names) => Object.fromEntries(names.map(name => [name, binding(name)]));
const SAVING = ['openFile', 'loadIncomingText', 'saveFile', 'saveFileAs', 'openByPath', 'loadPreset', 'doUndo', 'markDirty', 'newDocument', 'applyOpenedFolder', 'setDocument', 'appState'];

const typeOver = (editor, text) => {
  editor.focus();
  editor.select();
  editor.ownerDocument.execCommand('insertText', false, text);
};

function savingIn({ view: window, binding, byId }, fetch) {
  return {
    window,
    editor: byId('ed'),
    ...bindingsOf(binding, SAVING),
    posts: () => fetch.mock.calls.filter(([, options]) => options?.method === 'POST').length,
    async openWithThePicker(handle) {
      window.showOpenFilePicker = async () => [handle];
      await binding('openFile')();
    },
  };
}

async function assertPickedHandlesStayWithTheirDocument(saving) {
  const { window, appState, loadIncomingText, saveFile, saveFileAs } = saving;
  const handleA = fileHandle('a.md', '# File A');
  await saving.openWithThePicker(handleA);
  assert.strictEqual(appState.fileHandle, handleA);
  await loadIncomingText('b.md', '# File B');
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentPath, null);
  window.showSaveFilePicker = undefined;
  await saveFile();
  assert.deepStrictEqual(handleA.writes, [], 'dropped file must not overwrite previous picker handle');

  const handleEvt = fileHandle('evt.md', '# Evt');
  await saving.openWithThePicker(handleEvt);
  window.showSaveFilePicker = async () => { throw new Error('must not open save picker'); };
  await saveFile(new window.MouseEvent('click'));
  assert.strictEqual(handleEvt.writes.length, 1, 'saveFile(MouseEvent) must save to existing handle');

  const handleKeep = fileHandle('keep.md', '# Keep');
  await saving.openWithThePicker(handleKeep);
  window.showSaveFilePicker = async () => { throw new Error('AbortError'); };
  await saveFileAs();
  assert.strictEqual(appState.fileHandle, handleKeep, 'cancelling Save As must keep existing fileHandle');
}

async function assertServerSavesNeverPostToAnOldPath(saving, fetch) {
  const { window, editor, appState, openByPath, loadPreset, doUndo, saveFile, saveFileAs } = saving;
  appState.isStudioServer = true;
  await openByPath('/work/doc.md', 'doc.md');
  assert.strictEqual(appState.currentPath, '/work/doc.md');
  typeOver(editor, '# Unsaved edit');
  await loadPreset('runbook', 'Runbook loaded');
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.fileHandle, null);
  assert.strictEqual(appState.currentName, 'untitled.md');
  assert.strictEqual(appState.isDirty, false);
  doUndo();
  assert.strictEqual(editor.value, '# Unsaved edit', 'undo must restore pre-preset text');
  assert.strictEqual(appState.currentPath, null, 'undo must not restore old currentPath');
  fetch.mockClear();
  window.showSaveFilePicker = undefined;
  await saveFile();
  assert.strictEqual(saving.posts(), 0, 'save after preset+undo must not POST to old path');
  await openByPath('/work/doc.md', 'doc.md');
  fetch.mockClear();
  await saveFileAs();
  assert.strictEqual(saving.posts(), 0, 'Save As in studio server must not POST to existing path');
}

async function assertUnsavedChangesAreKeptUnlessConfirmed(saving) {
  const { window, editor, appState, openByPath, markDirty, loadIncomingText, newDocument, loadPreset, applyOpenedFolder } = saving;
  await openByPath('/work/doc.md', 'doc.md');
  editor.value = '# Dirty content';
  markDirty(true);
  window.confirm = vi.fn(() => false);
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
  assert.strictEqual(window.confirm.mock.calls.length, 5);
  window.confirm = () => true;
  assert.strictEqual(await newDocument(), true);
  assert.strictEqual(appState.currentPath, null);
  assert.strictEqual(appState.isDirty, false);
}

const resolvedLater = () => {
  const later = {};
  later.promise = new Promise(resolve => { later.resolve = resolve; });
  return later;
};

async function assertAnInFlightSaveAsKeepsToItsDocument(saving) {
  const { window, editor, appState, setDocument, saveFileAs } = saving;
  setDocument({ name: 'init.md', path: null, handle: fileHandle('init.md', '# Init'), text: '# Init', dirty: true });
  const picked = resolvedLater();
  window.showSaveFilePicker = () => picked.promise;
  const savePromise = saveFileAs();
  setDocument({ name: 'other.md', path: '/work/other.md', handle: null, text: '# Other', dirty: true });
  picked.resolve(fileHandle('new.md', ''));
  await savePromise;
  assert.strictEqual(appState.currentPath, '/work/other.md', 'in-flight Save As must not overwrite switched document path');
  assert.strictEqual(appState.fileHandle, null, 'in-flight Save As must not attach old save handle to switched document');
  assert.strictEqual(appState.isDirty, true, 'in-flight Save As must not clear dirty on switched document');

  setDocument({ name: 'same.md', path: null, handle: null, text: '# V1', dirty: true });
  const pickedAgain = resolvedLater();
  const hSame = fileHandle('same-saved.md', '');
  window.showSaveFilePicker = () => pickedAgain.promise;
  const savePromise2 = saveFileAs();
  editor.value = '# V2 typed during save';
  pickedAgain.resolve(hSame);
  await savePromise2;
  assert.strictEqual(appState.fileHandle, hSame, 'same-doc Save As updates handle');
  assert.strictEqual(appState.isDirty, true, 'typing during save must keep dirty=true');
}

const browserSavesKeepToTheirDocument = fetch => async studio => {
  const saving = savingIn(studio, fetch);
  await assertPickedHandlesStayWithTheirDocument(saving);
  await assertServerSavesNeverPostToAnOldPath(saving, fetch);
  await assertUnsavedChangesAreKeptUnlessConfirmed(saving);
  await assertAnInFlightSaveAsKeepsToItsDocument(saving);
};

const desktopSavesKeepToTheirDocument = desktop => async ({ view: window, binding, byId }) => {
  const { openByPath, loadPreset, doUndo, saveFile, markDirty, appState } = bindingsOf(binding, SAVING);
  const editor = byId('ed');
  const asked = command => desktop.mock.calls.some(([called]) => called === command);
  await openByPath('/work/orig.md', 'orig.md');
  assert.strictEqual(appState.currentPath, '/work/orig.md');
  typeOver(editor, '# Important edit');
  await loadPreset('guide', 'Welcome');
  assert.strictEqual(appState.currentPath, null);
  doUndo();
  assert.strictEqual(editor.value, '# Important edit');
  assert.strictEqual(appState.currentPath, null);
  desktop.mockClear();
  await saveFile();
  assert.strictEqual(asked('write_text_file'), false, 'must not overwrite orig.md');
  assert.strictEqual(asked('pick_save_file'), true, 'must prompt pick_save_file');

  await openByPath('/work/orig.md', 'orig.md');
  desktop.mockClear();
  await saveFile(new window.MouseEvent('click'));
  assert.strictEqual(asked('write_text_file'), true, 'Tauri saveFile(MouseEvent) must write_text_file');
  assert.strictEqual(asked('pick_save_file'), false, 'Tauri saveFile(MouseEvent) must not pick_save_file');

  desktop.mockClear();
  markDirty(true);
  assert.ok(desktop.mock.calls.some(([command, args]) => command === 'set_dirty_state' && args.dirty === true));
  desktop.answers.confirm_discard_unsaved = () => false;
  assert.strictEqual(await openByPath('/work/other.md', 'other.md'), false);
  assert.ok(desktop.mock.calls.some(([command, args]) => command === 'confirm_discard_unsaved' && args.kind === 'discard'));
  assert.strictEqual(appState.isDirty, true);
};

function desktopAnswering(answers) {
  const invoke = vi.fn(async (command, args) => (answers[command] ? answers[command](args) : null));
  invoke.answers = answers;
  return invoke;
}

test('studio js save target isolation', async () => {
  const fetch = vi.fn(async () => ({ ok: true, async text() { return '# Server'; } }));
  await withStudio({ host: { fetch } }, browserSavesKeepToTheirDocument(fetch));
  const desktop = desktopAnswering({
    read_text_file: () => '# Desktop file',
    confirm_discard_unsaved: () => true,
    pick_save_file: () => ({ name: 'saved.md', path: '/work/saved.md' }),
  });
  await withStudio({ desktop }, desktopSavesKeepToTheirDocument(desktop));
});

const keydown = (window, init) => new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

const IME_KEYS_IN_THE_EDITOR = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Process', keyCode: 229 },
  { key: 'Tab', isComposing: true },
  { key: 'Tab', keyCode: 229 },
];
const IME_KEYS_IN_A_FIELD = [{ key: 'Enter', isComposing: true }, { key: 'Enter', keyCode: 229 }, { key: 'Escape', isComposing: true }];

function assertTheEditorLetsTheImeCompose({ view: window, byId }) {
  const editor = byId('ed');
  editor.value = '- item';
  editor.setSelectionRange(editor.value.length, editor.value.length);
  for (const init of IME_KEYS_IN_THE_EDITOR) {
    const event = keydown(window, init);
    editor.dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not be prevented in editor: ${JSON.stringify(init)}`);
    assert.strictEqual(editor.value, '- item', 'IME event must not mutate editor text');
  }
  const enterOk = keydown(window, { key: 'Enter', keyCode: 13 });
  editor.dispatchEvent(enterOk);
  assert.strictEqual(enterOk.defaultPrevented, true);
  assert.strictEqual(editor.value, '- item\n- ');
}

function assertThePaletteLetsTheImeCompose({ view: window, binding, byId }) {
  const editor = byId('ed');
  editor.value = '# Keep my document';
  binding('openCmd')();
  byId('cmd-in').value = '白紙';
  binding('renderCmdList')();
  for (const init of IME_KEYS_IN_A_FIELD) {
    const event = keydown(window, init);
    byId('cmd-in').dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not trigger palette: ${JSON.stringify(init)}`);
    assert.strictEqual(byId('cmd-palette').classList.contains('open'), true, 'palette must stay open during IME');
    assert.strictEqual(editor.value, '# Keep my document', 'IME Enter in palette must not run command');
  }
}

function assertTheFindBarLetsTheImeCompose({ view: window, binding, byId }) {
  binding('openFind')(true);
  byId('find-in').value = 'Keep';
  const fieldsAndKeys = [byId('find-in'), byId('rep-in')].flatMap(field => IME_KEYS_IN_A_FIELD.map(init => [field, init]));
  for (const [field, init] of fieldsAndKeys) {
    const event = keydown(window, init);
    field.dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not trigger find bar: ${JSON.stringify(init)}`);
    assert.strictEqual(byId('find-bar').classList.contains('open'), true, 'find bar must stay open during IME');
  }
}

function assertTheImeComposesEverywhere(studio) {
  assertTheEditorLetsTheImeCompose(studio);
  assertThePaletteLetsTheImeCompose(studio);
  assertTheFindBarLetsTheImeCompose(studio);
}

test('studio js ime composition guards', () => withStudio({ languages: ['ja-JP'] }, assertTheImeComposesEverywhere));

function commitTheCompositionWithEnter(window, field) {
  field.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true, data: '' }));
  field.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
  const enter = keydown(window, { key: 'Enter', keyCode: 13, isComposing: false });
  field.dispatchEvent(enter);
  field.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, bubbles: true }));
  return enter;
}

function assertAnEnterRightAfterCompositionEndCommitsOnly({ view: window, binding, byId }) {
  const editor = byId('ed');
  binding('setDocument')({ text: '- 日本と日本' });
  editor.focus();
  editor.setSelectionRange(editor.value.length, editor.value.length);
  const commit = commitTheCompositionWithEnter(window, editor);
  assert.strictEqual(commit.defaultPrevented, false, 'the Enter that commits the conversion is left to the IME');
  assert.strictEqual(editor.value, '- 日本と日本', 'the Enter that commits the conversion does not continue the list');
  const next = keydown(window, { key: 'Enter', keyCode: 13 });
  editor.dispatchEvent(next);
  assert.strictEqual(next.defaultPrevented, true);
  assert.strictEqual(editor.value, '- 日本と日本\n- ', 'the next Enter, after the commit key came up, continues the list');
  binding('openFind')(false);
  byId('find-in').value = '日本';
  byId('find-in').dispatchEvent(new window.InputEvent('input', { bubbles: true }));
  const found = byId('find-cnt').textContent;
  assert.strictEqual(commitTheCompositionWithEnter(window, byId('find-in')).defaultPrevented, false);
  assert.strictEqual(byId('find-cnt').textContent, found, 'the commit Enter in the find field does not jump to the next match');
  binding('closeFind')();
  binding('openCmd')();
  byId('cmd-in').value = '白紙';
  binding('renderCmdList')();
  commitTheCompositionWithEnter(window, byId('cmd-in'));
  assert.strictEqual(byId('cmd-palette').classList.contains('open'), true, 'the commit Enter in the palette does not run a command');
  assert.strictEqual(editor.value, '- 日本と日本\n- ');
}

test('studio js an enter that arrives just after compositionend commits the ime and runs nothing', () => withStudio({ languages: ['ja-JP'] }, assertAnEnterRightAfterCompositionEndCommitsOnly));

function typingIn({ binding, byId, type }) {
  const editor = byId('ed');
  const history = binding('editorHistory');
  return {
    editor,
    typeAt(at, text) {
      editor.focus();
      editor.setSelectionRange(at, at);
      type(text);
    },
    steps(start) {
      binding('setDocument')({ text: start });
      return () => {
        let steps = 1;
        while (history.has(-steps)) steps++;
        return steps;
      };
    },
    undoAll() {
      const seen = [];
      while (history.has(-1)) {
        binding('doUndo')();
        seen.push(editor.value);
      }
      return seen;
    },
  };
}

function assertUndoGroupsTypingByWhatWasTyped(studio) {
  const typing = typingIn(studio);
  for (const [start, at] of [['abc', 3], ['abc\n', 3], ['abc\n', 4], ['x\n\n', 1]]) {
    const n = typing.steps(start);
    typing.typeAt(at, 'hello');
    assert.strictEqual(n(), 2, `typing a word in ${JSON.stringify(start)} at ${at} must be one undo step, got ${n() - 1}`);
  }
  for (const start of ['', 'end\n']) {
    typing.steps(start);
    typing.typeAt(0, 'a\nb\nc');
    assert.deepStrictEqual(typing.undoAll(), [`a\nb\n${start}`, `a\nb${start}`, `a\n${start}`, `a${start}`, start], `undo after typing lines into ${JSON.stringify(start)}`);
  }
  const n = typing.steps('');
  typing.typeAt(0, 'ab cd');
  assert.strictEqual(n(), 3, 'a space starts the next undo step, so each typed word undoes on its own');
}

function findAndReplaceIn({ view: window, document, binding, byId, click }) {
  const editor = byId('ed');
  const count = () => byId('find-cnt').textContent;
  const selected = () => editor.value.slice(editor.selectionStart, editor.selectionEnd);
  const hits = () => editor.closest('.st-editor').querySelectorAll('.st-find-hits span').length;
  binding('setDocument')({ text: 'Foo foo\nfood FOO' });
  editor.setSelectionRange(0, 0);
  binding('openFind')(true);
  byId('find-in').value = 'foo';
  byId('find-in').dispatchEvent(new window.InputEvent('input', { bubbles: true }));
  const out = { all: [count(), selected(), hits()] };
  byId('find-in').dispatchEvent(keydown(window, { key: 'Enter' }));
  byId('find-in').dispatchEvent(keydown(window, { key: 'Enter', shiftKey: true }));
  byId('find-in').dispatchEvent(keydown(window, { key: 'Enter', shiftKey: true }));
  out.wrapsBack = [count(), editor.selectionStart];
  click(byId('find-case'));
  out.matchCase = [count(), editor.selectionStart];
  click(byId('find-case'));
  byId('rep-in').value = 'bar';
  byId('rep-in').focus();
  click(byId('rep-one'));
  out.replacedOne = [editor.value, count(), document.activeElement === byId('rep-in')];
  click(byId('rep-all'));
  out.replacedAll = [editor.value, count(), byId('toast').textContent];
  binding('doUndo')();
  out.undoneAtOnce = editor.value;
  binding('closeFind')();
  out.closed = hits();
  out.replacedToast = binding('uiText')('toast.undoable', { action: binding('uiCount')('toast.replaced', 3) });
  return out;
}

function assertFindAndReplaceRunOnTheEditorSearch(studio) {
  const out = findAndReplaceIn(studio);
  assert.deepStrictEqual(out.all, ['1/4', 'Foo', 4], 'every match counts and is highlighted, and the one nearest the caret is selected');
  assert.deepStrictEqual(out.wrapsBack, ['4/4', 13], 'Enter goes to the next match, Shift+Enter back, wrapping around');
  assert.deepStrictEqual(out.matchCase, ['1/2', 4], 'Aa keeps only the matches of the same case');
  assert.deepStrictEqual(out.replacedOne, ['bar foo\nfood FOO', '1/3', true], 'Replace changes the current match and keeps the focus in the find bar');
  assert.deepStrictEqual(out.replacedAll, ['bar bar\nbard bar', '0/0', out.replacedToast]);
  assert.equal(out.undoneAtOnce, 'bar foo\nfood FOO', 'Replace All is one undo step');
  assert.equal(out.closed, 0, 'closing the find bar clears the highlights');
}

test('studio renders a document it sets right away and leaves no render pending behind it', () => withStudio({}, async ({ binding }) => {
  binding('setDocument')({ name: 'kept.md', text: '# Kept', keepHistory: true });
  const appState = binding('appState');
  assert.match(appState.lastHtml, /Kept/, 'the preview shows the new document at once');
  appState.lastHtml = 'not rendered again';
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(appState.lastHtml, 'not rendered again', 'the edit that put the text in the editor asked for a render that the render already did');
}));

test('studio find and replace count select and replace the matches of the editor search', () => withStudio({}, assertFindAndReplaceRunOnTheEditorSearch));

test('studio undo groups typing by what was typed not by how the document ends issue 82', () => withStudio({}, assertUndoGroupsTypingByWhatWasTyped));

function recordedObjectUrls(window) {
  const created = [];
  const revoked = [];
  const { createObjectURL, revokeObjectURL } = window.URL;
  vi.spyOn(window.URL, 'createObjectURL').mockImplementation(blob => { const url = createObjectURL(blob); created.push(url); return url; });
  vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(url => { revoked.push(url); revokeObjectURL(url); });
  return { created, revoked };
}

async function assertBrowserFailuresAreShown({ view: window, binding, byId }) {
  const toast = byId('toast');
  const runCommand = binding('runCommand');
  const setDocument = binding('setDocument');
  setDocument({ name: 'a.md', text: '# A', handle: { name: 'a.md', createWritable: async () => { throw new Error('NotAllowedError: denied'); } } });
  toast.textContent = '';
  await runCommand('file-save');
  assert.match(toast.textContent, /保存に失敗/, 'refused save');

  setDocument({ name: 'b.md', text: '# B' });
  window.showSaveFilePicker = async () => { throw Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }); };
  toast.textContent = '';
  await runCommand('file-save-as');
  assert.strictEqual(toast.textContent, '', 'a cancelled picker says nothing');
  window.showSaveFilePicker = async () => ({ name: 'b.md', createWritable: async () => { throw new Error('disk full'); } });
  await runCommand('file-save-as');
  assert.match(toast.textContent, /保存に失敗.*disk full/, 'failed Save As');
  window.showSaveFilePicker = undefined;

  window.showOpenFilePicker = async () => [{ getFile: async () => { throw new Error('NotReadableError'); } }];
  toast.textContent = '';
  await runCommand('file-open');
  assert.match(toast.textContent, /開けませんでした.*NotReadableError/, 'unreadable file');
  window.showOpenFilePicker = undefined;

  const { created, revoked } = recordedObjectUrls(window);
  window.happyDOM.settings.timer.maxTimeout = 0;
  await runCommand('file-save');
  await runCommand('file-export-html');
  assert.strictEqual(created.length, 2);
  await window.happyDOM.waitUntilComplete();
  assert.deepStrictEqual(revoked, created, 'every download URL is revoked');
}

async function assertDesktopFailuresAreShown({ binding, byId }, fail) {
  const toast = byId('toast');
  const runCommand = binding('runCommand');
  binding('setDocument')({ name: 'a.md', path: '/w/a.md', text: '# A', dirty: true });
  for (const [command, id, shown] of [
    ['write_text_file', 'file-save', /保存に失敗.*permission denied/],
    ['pick_save_file', 'file-save-as', /保存に失敗.*permission denied/],
    ['pick_save_html', 'file-export-html', /書き出しに失敗.*permission denied/],
    ['pick_open_file', 'file-open', /開けませんでした.*permission denied/],
    ['pick_open_folder', 'file-open-folder', /開けませんでした.*permission denied/],
  ]) {
    fail.clear();
    fail.add(command);
    toast.textContent = '';
    await runCommand(id);
    assert.match(toast.textContent, shown, `${command} failing must be shown`);
  }
  assert.strictEqual(binding('appState').isDirty, true, 'a failed save leaves the document dirty');
  fail.clear();
  fail.add('confirm_discard_unsaved');
  toast.textContent = '';
  assert.strictEqual(await binding('newDocument')(), false);
  assert.match(toast.textContent, /確認できませんでした/);
  binding('COMMAND_BY_ID').get('view-doctor').run = () => { throw new Error('boom'); };
  toast.textContent = '';
  await runCommand('view-doctor');
  assert.match(toast.textContent, /boom/);
}

test('studio tells the user with a notice when saving opening or exporting fails issue 87', async () => {
  await withStudio({ languages: ['ja-JP'] }, assertBrowserFailuresAreShown);
  const fail = new Set();
  const answers = {
    confirm_discard_unsaved: () => true,
    pick_save_file: () => ({ name: 'n.md', path: '/w/n.md' }),
    pick_save_html: () => ({ name: 'n.html', path: '/w/n.html' }),
  };
  const desktop = async (command, args) => {
    if (fail.has(command)) throw `permission denied: ${command}`;
    return answers[command] ? answers[command](args) : null;
  };
  await withStudio({ languages: ['ja-JP'], desktop }, studio => assertDesktopFailuresAreShown(studio, fail));
});

async function assertPreviewLinksOpenWorkspaceMarkdownOnly({ binding, byId }, reads, confirming) {
  const { appState, setDocument, markDirty } = bindingsOf(binding, ['appState', 'setDocument', 'markDirty']);
  const openPreviewLink = binding('openPreviewLink');
  for (const sep of ['/', '\\']) {
    const root = sep === '/' ? '/work/docs' : 'C:\\work\\docs';
    const P = (...parts) => [root, ...parts].join(sep);
    appState.workspaceRoot = root;
    binding('renderSidebar')([
      { name: 'README.md', path: P('README.md') },
      { name: 'guide/intro.md', path: P('guide', 'intro.md') },
      { name: 'guide/setup.markdown', path: P('guide', 'setup.markdown') },
    ], 'docs');
    setDocument({ name: 'intro.md', path: P('guide', 'intro.md'), text: '# Intro' });
    reads.length = 0;
    assert.strictEqual(await openPreviewLink('../README.md#install'), true, sep);
    assert.deepStrictEqual(reads, [P('README.md')]);
    assert.strictEqual(appState.currentPath, P('README.md'));
    assert.strictEqual(await openPreviewLink('guide/setup.markdown'), true, sep);
    assert.strictEqual(await openPreviewLink('./../guide/./intro.md'), true, sep);
    assert.strictEqual(appState.currentPath, P('guide', 'intro.md'));
    reads.length = 0;
    for (const bad of ['../../etc/passwd.md', '/work/docs/README.md', 'missing.md', 'notes.txt', 'file:///etc/x.md', 'C:/x.md', '%2e%2e/%2e%2e/x.md', '']) {
      assert.strictEqual(await openPreviewLink(bad), false, `must refuse ${bad}`);
    }
    assert.deepStrictEqual(reads, [], 'nothing outside the workspace list is read');
    byId('ed').value = '# Changed';
    markDirty(true);
    confirming.answer = false;
    assert.strictEqual(await openPreviewLink('setup.markdown'), false);
    assert.strictEqual(appState.currentPath, P('guide', 'intro.md'));
    confirming.answer = true;
    markDirty(false);
  }
  appState.workspaceFiles = [];
  assert.strictEqual(await openPreviewLink('README.md'), false);
}

test('studio preview links to workspace markdown open in studio', async () => {
  const reads = [];
  const confirming = { answer: true };
  const desktop = async (command, args) => {
    if (command === 'read_text_file') { reads.push(args.path); return `# ${args.path}`; }
    return command === 'confirm_discard_unsaved' ? confirming.answer : null;
  };
  await withStudio({ desktop }, studio => assertPreviewLinksOpenWorkspaceMarkdownOnly(studio, reads, confirming));
});

const EXTERNAL_URLS_CHECKED_LIKE_THE_DESKTOP_DOES = [
  ['https://example.com', 'https://example.com/'],
  ['HTTP://Example.COM/a?b=1#c', 'http://example.com/a?b=1#c'],
  ['https://\u0430pple.com/x', 'https://xn--pple-43d.com/x'],
  ['https://例え.テスト/資料', 'https://xn--r8jz45g.xn--zckzah/%E8%B3%87%E6%96%99'],
  ['https://ex%61mple.com/', 'https://example.com/'],
];
const EXTERNAL_URLS_REFUSED_WITH_THEIR_REASON = {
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

function assertExternalLinksAskFirst(studio) {
  const { view: window, binding, byId, click } = studio;
  const checkExternalUrl = url => structuredClone(binding('checkExternalUrl')(url));
  const openExternalLink = binding('openExternalLink');
  const toast = byId('toast');
  const isOpen = () => byId('link-modal').classList.contains('open');
  const shown = () => byId('link-url').textContent;
  for (const [raw, want] of EXTERNAL_URLS_CHECKED_LIKE_THE_DESKTOP_DOES) assert.deepStrictEqual(checkExternalUrl(raw), { url: want }, raw);
  for (const [raw, why] of Object.entries(EXTERNAL_URLS_REFUSED_WITH_THEIR_REASON)) {
    const r = checkExternalUrl(raw);
    assert.ok(r.error && r.error.includes(why), `${JSON.stringify(raw.slice(0, 40))} -> ${JSON.stringify(r)}`);
    toast.textContent = '';
    openExternalLink(raw);
    assert.ok(toast.textContent.includes('外部リンクを開けませんでした'), toast.textContent);
    assert.strictEqual(isOpen(), false, raw.slice(0, 40));
  }
  assert.strictEqual(checkExternalUrl(`https://example.com/${'a'.repeat(2028)}`).url.length, 2048);
  openExternalLink('https://\u0430pple.com/x');
  assert.strictEqual(isOpen(), true);
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  toast.textContent = '';
  openExternalLink('https://other.example/');
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  assert.ok(toast.textContent.includes('確認'), toast.textContent);
  click(byId('link-cancel'));
  assert.strictEqual(isOpen(), false);
  openExternalLink('https://example.com/esc');
  studio.key('Escape', { keyCode: 27 });
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(window.open.mock.calls, []);
  openExternalLink('https://example.com/a?b=1#c');
  click(byId('link-open'));
  assert.strictEqual(isOpen(), false);
  assert.deepStrictEqual(window.open.mock.calls, [['https://example.com/a?b=1#c', '_blank', 'noopener,noreferrer']]);
  click(byId('link-open'));
  assert.strictEqual(window.open.mock.calls.length, 1);
}

test('studio external links ask before a new tab in the browser host', async () => {
  await withStudio({ languages: ['ja-JP'], host: { open: vi.fn(() => null) } }, assertExternalLinksAskFirst);
});

function assertKeysMatchTheCommandTable({ binding }) {
  const { COMMANDS, keyMatches, formatKeys, IS_MAC } = bindingsOf(binding, ['COMMANDS', 'keyMatches', 'formatKeys', 'IS_MAC']);
  assert.strictEqual(new Set(COMMANDS.map(c => c.id)).size, COMMANDS.length, 'command ids must be unique');
  assert.ok(keyMatches('mod+shift+s', { key: 'S', metaKey: true, shiftKey: true }));
  assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, shiftKey: true }), 'Shift must not be ignored for letters');
  assert.ok(!keyMatches('mod+s', { key: 's', metaKey: true, altKey: true }), 'Alt must not be ignored');
  assert.ok(keyMatches('mod+alt+f', { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }), 'macOS Option changes e.key');
  assert.ok(!keyMatches('mod+s', { key: 'o', code: 'KeyS', ctrlKey: true }), 'a layout letter wins over the physical key');
  assert.ok(keyMatches('mod++', { key: '+', ctrlKey: true, shiftKey: true }));
  assert.ok(keyMatches('mod+=', { key: '=', ctrlKey: true }));
  assert.strictEqual(formatKeys('mod+shift+s'), IS_MAC ? '⇧⌘S' : 'Ctrl+Shift+S');
  assert.strictEqual(formatKeys('mod++'), IS_MAC ? '⌘+' : 'Ctrl++');
}

function assertTheBrowserRunsEveryShortcut({ binding, byId, key }) {
  const { COMMAND_BY_ID, commandAvailable, paletteCommands, formatKeys } = bindingsOf(binding, ['COMMAND_BY_ID', 'commandAvailable', 'paletteCommands', 'formatKeys']);
  assert.strictEqual(key('2', { ctrlKey: true }), true);
  assert.strictEqual(byId('st-split').dataset.mode, 'edit');
  assert.strictEqual(key('m', { ctrlKey: true, shiftKey: true }), true, 'Doctor shortcut works in the browser too');
  assert.strictEqual(byId('doc-pop').classList.contains('open'), true);
  assert.strictEqual(byId('btn-doctor').getAttribute('aria-expanded'), 'true');
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('file-open-folder')), false);
  assert.strictEqual(commandAvailable(COMMAND_BY_ID.get('edit-find-project')), false);
  const labels = paletteCommands().map(c => c.label);
  assert.ok(!labels.some(l => l.includes('横断検索')), 'palette must hide project search outside the desktop app');
  assert.ok(labels.includes('単一 HTML として書き出す'));
  assert.strictEqual(paletteCommands().find(c => c.label === '単一 HTML として書き出す').kbd, formatKeys('mod+shift+e'));
  binding('openCmd')();
  assert.strictEqual(key('z', { ctrlKey: true }), false);
  binding('closeCmd')();
}

function assertTheNativeMenuOwnsItsShortcuts({ view: window, binding, byId, key }) {
  const modeAtLaunch = byId('st-split').dataset.mode;
  assert.equal(modeAtLaunch, 'split');
  assert.strictEqual(key('2', { ctrlKey: true }), false);
  assert.strictEqual(key('z', { ctrlKey: true, shiftKey: true }), false, 'Shift+Ctrl+Z is the native Redo accelerator');
  assert.strictEqual(key('y', { ctrlKey: true }), true, 'Ctrl+Y has no native accelerator, so JS runs Redo');
  assert.strictEqual(key('=', { ctrlKey: true }), false, 'Ctrl+= is the native Zoom In accelerator');
  assert.strictEqual(key('+', { ctrlKey: true, shiftKey: true }), true, 'Ctrl++ has no native accelerator, so JS zooms in');
  assert.strictEqual(byId('st-split').dataset.mode, modeAtLaunch, 'the native menu, not JS, switches the view on mod+2');
  window.__dkNative.action('view-mode-preview');
  assert.strictEqual(byId('st-split').dataset.mode, 'preview');
  window.__dkNative.action('no-such-command');
  assert.strictEqual(binding('commandAvailable')(binding('COMMAND_BY_ID').get('edit-find-project')), true);
}

function assertBoldAppliesInTheEditorOnly({ byId, key }) {
  const editor = byId('ed');
  editor.value = 'word';
  editor.focus();
  editor.setSelectionRange(0, 4);
  assert.strictEqual(key('b', { ctrlKey: true }), true);
  assert.strictEqual(editor.value, '**word**');
  editor.blur();
  assert.strictEqual(key('b', { ctrlKey: true }), false, 'bold shortcut only applies in the editor');
}

const shortcutsFollowTheCommandTable = assertTheHostRunsItsShortcuts => studio => {
  assertKeysMatchTheCommandTable(studio);
  assertTheHostRunsItsShortcuts(studio);
  assertBoldAppliesInTheEditorOnly(studio);
};
const SHORTCUT_HOSTS = [[false, null, assertTheBrowserRunsEveryShortcut], [true, async () => null, assertTheNativeMenuOwnsItsShortcuts]];

describe('studio command table drives shortcuts native menu and palette', () => {
  for (const [tauri, desktop, assertTheHostRunsItsShortcuts] of SHORTCUT_HOSTS) {
    test(`desktop=${tauri}`, () => withStudio({ languages: ['ja-JP'], desktop }, shortcutsFollowTheCommandTable(assertTheHostRunsItsShortcuts)));
  }
});

const findingsOf = md => diagnoseMd(md).findings;
const codeOf = finding => finding.code;
const findingCodes = md => findingsOf(md).map(codeOf);
const linesOf = findings => findings.map(finding => finding.line);

test('studio doctor reads quoted frontmatter like the cli', () => {
  const body = Array(14).fill('This paragraph explains one small idea in plain words so the page stays long enough.').join('\n\n');
  const docs = {
    empty_quoted_lead: '---\nlead: ""\n---\n# Title\n\n' + body + '\n',
    quoted_lead: "---\nlead: 'A real lead'\n---\n# Title\n\n" + body + '\n',
  };
  const jsCodes = mapValues(docs, md => studioCompiler.diagnoseMd(md).findings.map(codeOf));
  expect(jsCodes).toMatchSnapshot();
  expect(mapValues(docs, findingCodes)).toEqual(jsCodes);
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
  return mapValues(FRONTMATTER_CASES, ([src]) => studioCompiler.splitFrontmatter(src));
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
      { line: 2, message: 'frontmatter toc: "maybe" is not auto, true or false' },
      { line: 3, message: 'frontmatter depth: "deep" is not simple or full' },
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
  return mapValues(docs, md => studioCompiler.diagnoseMd(md).findings);
}

describe('studio doctor gives the same findings as dockit check, each on its line issue 52 issue 134', () => {
  const docs = doctorDocs();
  const js = {}, cli = {};
  beforeAll(() => {
    Object.assign(js, studioDoctorFindings(docs));
    Object.assign(cli, dockitCheckFindingLines(docs));
  });
  test('the findings are the recorded ones', () => expect(mapValues(docs, findingsOf)).toMatchSnapshot());
  for (const name of Object.keys(docs)) {
    test(name, () => {
      assert.deepEqual(js[name], diagnoseMd(docs[name]).findings, `the Studio bundle and the CLI module differ for ${name}`);
      assert.deepEqual(cli[name], linesOf(js[name]), `dockit check prints other lines than Studio Doctor for ${name}`);
    });
  }
});

const lineButtonOf = button => [button.type, button.dataset.line, button.textContent];

function assertTheDoctorShowsFindingsByLine({ binding, byId }) {
  const updateDoctor = markdown => structuredClone(binding('updateDoctor')(markdown));
  const [docButton, docTitle, docBody] = ['btn-doctor', 'doc-pop-title', 'doc-pop-body'].map(byId);
  const marks = updateDoctor('# Title\n\n#### Skipped\n\n![](a.png)\n');
  assert.deepEqual(marks.map(m => m.line), [3, 5], 'each finding underlines its line');
  assert.equal(marks[0].message, '見出し階層が飛んでいます（h1 → h4: Skipped）。\n→ ここは h2 にします。', 'the reason, then what to do');
  assert.equal(docButton.textContent, 'Doctor · 2 件');
  assert.ok(docButton.classList.contains('warn'));
  assert.equal(docTitle.textContent, 'doc-kit Doctor — 指摘 2 件');
  assert.ok(!/\/100|Score|· [A-D]\b/.test(docButton.textContent + docTitle.textContent + docBody.innerHTML), 'no score and no grade');
  assert.deepEqual([...docBody.querySelectorAll('button.st-pop-line')].map(lineButtonOf), [['button', '3', '3 行目'], ['button', '5', '5 行目']], 'each line is a button that moves the caret there');
  assert.ok(docBody.textContent.includes('見出し階層が飛んでいます（h1 → h4: Skipped）'), docBody.textContent);
  assert.ok(docBody.textContent.includes('alt'), docBody.textContent);
  updateDoctor('# 題名\n\n短いメモです。\n');
  assert.equal(docButton.textContent, 'Doctor ✓');
  assert.ok(!docButton.classList.contains('warn'));
  assert.ok(docBody.querySelector('.st-pop-ok'));
}

test('studio doctor shows findings by line in japanese with no score issue 134', () => withStudio({ languages: ['ja-JP'] }, assertTheDoctorShowsFindingsByLine));

const EVERY_RULE_MD = [
  '# Document Title', '', '#### Skipped', '', '![](a.png)', '',
  'One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.', '',
  `- ${'x'.repeat(601)}`, '', 'XYZQ and XYZQ.', '', 'IAP (Identity-Aware Proxy), then IAP (In-App Purchase).', '', '## Long', '',
  ...Array.from({ length: 60 }, (_, i) => `Line ${i} of plain prose keeps this last section going on and on.`), '',
].join('\n');
const EVERY_CODE = ['summary', 'heading', 'section', 'paragraph', 'alt', 'glossary', 'two-meanings', 'depth', 'template', 'long-item'];

test('every finding code reads in japanese in studio and in english in the cli issue 134', async () => {
  assert.deepEqual([...new Set(findingCodes(EVERY_RULE_MD))].sort(), [...EVERY_CODE].sort());
  const studio = await withStudio({ languages: ['ja-JP'] }, ({ binding }) => structuredClone(binding('updateDoctor')(EVERY_RULE_MD)));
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
  const out = studioCompiler.compileMd(md).bodyHtml;
  const attrs = allMatches(out, /(?:href|src)="([^"]*)"/gi);
  assert.ok(attrs.length >= 9, `only ${attrs.length} href/src attributes`);
  for (const attr of attrs) assert.ok(!startsWithADangerousScheme(attr.trim().toLowerCase()), `Studio JS leaked dangerous URI scheme: ${JSON.stringify(attr)}`);
});

const DESKTOP_STORAGE_KEYS = ['dk-ed-size', 'dk-side-w', 'dk-split-ratio', 'dk-studio-lang'];
const SECRET_MEMO = { kind: 'file', name: 'memo.md', path: '/secret/client/repo/memo.md', content: '# Secret M&A memo' };

function assertNothingSecretWasWritten(written) {
  assert.deepEqual(written.map(([key]) => key).filter(key => !DESKTOP_STORAGE_KEYS.includes(key)), [], 'desktop storage holds panel sizes, the editor text size and the language choice only');
  for (const [key, value] of written) {
    assert.notEqual(key, 'dk-studio-draft', 'must not write dk-studio-draft');
    assert.notEqual(key, 'dk-last-folder', 'must not write dk-last-folder');
    assert.ok(!String(value).includes('Confidential'), `draft content leaked into localStorage: ${key}`);
    assert.ok(!String(value).includes('/secret/client'), `filesystem path leaked into localStorage: ${key}`);
    assert.ok(!String(value).includes('memo.md'), `document path leaked into localStorage: ${key}`);
  }
}

const desktopStorageHoldsNoDraftOrPath = writes => ({ view: window, binding, byId }) => {
  const store = window.localStorage;
  assert.equal(store.getItem('dk-studio-draft'), null, 'desktop startup must purge dk-studio-draft');
  assert.equal(store.getItem('dk-last-folder'), null, 'desktop startup must purge dk-last-folder');
  assert.equal(binding('appState').currentPath, SECRET_MEMO.path);
  byId('ed').value = '# Top-Secret Confidential Board Memo';
  binding('render')();
  assert.equal(store.getItem('dk-studio-draft'), null, 'desktop render must never write dk-studio-draft');
  binding('chooseStudioLanguage')('ja');
  assert.equal(store.getItem('dk-studio-lang'), 'ja', 'the language choice is a language tag');
  assertNothingSecretWasWritten(writes.setItem.mock.calls);
};

test('desktop localstorage never stores drafts or paths', async () => {
  const writes = {};
  await withStudio({
    storage: { 'dk-studio-draft': 'LEGACY CONFIDENTIAL DRAFT', 'dk-last-folder': '/secret/client/folder' },
    desktop: async command => (command === 'get_initial_target' ? SECRET_MEMO : null),
    beforeBoot: window => { writes.setItem = vi.spyOn(window.localStorage, 'setItem'); },
  }, desktopStorageHoldsNoDraftOrPath(writes));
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
  const jsHtml = studioCompiler.compileMd(SHARED_SANITIZATION_MD).fullHtml;
  const cli = sanitizedPageParts('cli', cliHtml);
  const studio = sanitizedPageParts('studio_js', jsHtml);
  expect(cli).toMatchSnapshot();
  assert.deepEqual(cli.imageSrcs, studio.imageSrcs, 'both compilers neutralize the same image sources');
});
