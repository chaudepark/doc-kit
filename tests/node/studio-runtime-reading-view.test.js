import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { REPO } from './run.js';
import {
  STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES,
  STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
  runNodeScript,
  shippedStudioJsInManifestOrder,
} from './studio-dom.js';

const TOGGLE = 'view-mode-toggle';
const TOGGLE_LABEL = '表示：プレビューと分割を切替';

function studioScriptWith(harness, sources) {
  const all = {
    __DOM_STUB__: STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
    __MODULES__: shippedStudioJsInManifestOrder(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES),
    ...sources,
  };
  return Object.entries(all).reduce((script, [placeholder, source]) => script.replaceAll(placeholder, () => source), harness);
}

function assertPrinted(result, token, label = '') {
  assert.equal(result.code, 0, `${label}${result.stderr.slice(-3000)}`);
  assert.equal(result.stdout, token);
}

const SHARED_HELPERS = String.raw`
const mode = () => splitEl.dataset.mode;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const studioReady = async () => { while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1)); };
editor.setSelectionRange = (s, e) => { editor.selectionStart = s; editor.selectionEnd = e; };
function key(k, props = {}) {
  const ev = Object.assign({
    key: k, code: '', keyCode: 0, isComposing: false, metaKey: false, ctrlKey: true, shiftKey: false, altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  }, props);
  document.dispatch('keydown', ev);
  return ev.defaultPrevented;
}
`;

const BROWSER_HARNESS = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
const windowListeners = new Map();
window.addEventListener = (ev, fn) => { if (!windowListeners.has(ev)) windowListeners.set(ev, []); windowListeners.get(ev).push(fn); };
const toWindow = async (ev, evt) => { for (const fn of windowListeners.get(ev) || []) await fn(evt); };
__MODULES__
__HELPERS__
const file = (name, text) => ({ name, text: async () => text });
const drop = name => toWindow('drop', { preventDefault() {}, dataTransfer: { items: [], files: [file(name, '# ' + name + '\n\nFinished text.\n')] } });
(async () => {
  await studioReady();
  assert.strictEqual(mode(), 'split', 'the welcome guide is a template to write in, so it opens in the editor');

  editor.blur = () => { document.activeElement = null; };
  document.activeElement = editor;
  await drop('dropped.md');
  assert.strictEqual(appState.currentName, 'dropped.md');
  assert.strictEqual(mode(), 'preview', 'a dropped file opens in the reading view');
  assert.strictEqual(document.activeElement, null, 'keys typed while reading never reach the hidden editor');

  assert.strictEqual(key('e'), true, 'mod+e is handled in the browser');
  assert.strictEqual(mode(), 'split');
  assert.strictEqual(key('e'), true);
  assert.strictEqual(mode(), 'preview');
  assert.strictEqual(key('e'), true);
  assert.strictEqual(mode(), 'split', 'the toggled view stays until the next file is opened');

  await runCommand('file-open');
  document.getElementById('file-in').dispatch('change', { target: { files: [file('picked.md', '# Picked\n')], value: 'picked.md' } });
  await settle();
  assert.strictEqual(appState.currentName, 'picked.md');
  assert.strictEqual(mode(), 'preview', 'a file chosen with mod+o (file input) opens in the reading view');

  setViewMode('split');
  window.showOpenFilePicker = async () => [{ getFile: async () => file('handle.md', '# Handle\n') }];
  await runCommand('file-open');
  assert.strictEqual(appState.currentName, 'handle.md');
  assert.strictEqual(mode(), 'preview', 'a file chosen with mod+o (file picker) opens in the reading view');
  delete window.showOpenFilePicker;

  await toWindow('drop', { preventDefault() {}, dataTransfer: { items: [], files: [file('empty.md', '\n  \n')] } });
  assert.strictEqual(appState.currentName, 'empty.md');
  assert.strictEqual(mode(), 'split', 'an empty file opens in the editor');

  await drop('a.md');
  await runCommand('file-new');
  assert.strictEqual(mode(), 'split', 'a new document opens in the editor');

  for (const template of ['help-welcome', 'template-en', 'help-runbook']) {
    await drop('b.md');
    assert.strictEqual(mode(), 'preview');
    await runCommand(template);
    assert.strictEqual(mode(), 'split', template + ' opens in the editor');
  }

  setViewMode('edit');
  await runCommand('${TOGGLE}');
  assert.strictEqual(mode(), 'preview', 'from the editor alone the toggle goes to the reading view');

  await drop('c.md');
  await runCommand('edit-find');
  assert.strictEqual(mode(), 'split', 'find shows the editor where its matches are selected');
  setViewMode('edit');
  await runCommand('edit-find');
  assert.strictEqual(mode(), 'edit', 'find leaves a view that already shows the editor');

  await drop('d.md');
  jumpToLine(1);
  assert.strictEqual(mode(), 'split', 'jumping to a line shows the editor');

  const row = paletteCommands().find(c => c.label === '${TOGGLE_LABEL}');
  assert.ok(row, 'the toggle is in the palette');
  assert.strictEqual(row.kbd, formatKeys('mod+e'));
  process.stdout.write('READING_VIEW_BROWSER_OK', () => process.exit(0));
})().catch(e => { console.error(e); process.exit(1); });
`;

test('browser studio opens dropped and picked files in the reading view and new ones in the editor issue 129', () => {
  const script = studioScriptWith(BROWSER_HARNESS, { __HELPERS__: SHARED_HELPERS });
  assertPrinted(runNodeScript(script, 'test_reading_view_browser.cjs'), 'READING_VIEW_BROWSER_OK');
});

const DESKTOP_HARNESS = String.raw`
const STUB_TAURI = true;
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
const DOCS = { '/w/README.md': '# Readme\n\nText.\n', '/w/guide.md': '# Guide\n\nText.\n', '/w/empty.md': '' };
const FILES = [
  { name: 'README.md', path: '/w/README.md' },
  { name: 'guide.md', path: '/w/guide.md' },
  { name: 'empty.md', path: '/w/empty.md' },
];
const LAUNCH = __LAUNCH__;
const ANSWERS = {
  get_initial_target: () => LAUNCH,
  read_text_file: a => DOCS[a.path],
  pick_open_file: () => ({ name: 'picked.md', path: '/x/picked.md', content: '# Picked\n' }),
  pick_open_folder: () => ({ name: 'w', root: '/w', files: FILES }),
};
window.__TAURI_INTERNALS__.invoke = async (cmd, args) => (ANSWERS[cmd] ? ANSWERS[cmd](args) : null);
__MODULES__
__HELPERS__
(async () => {
  await studioReady();
  assert.strictEqual(mode(), __BOOT_MODE__, 'view after launch');

  setViewMode('split');
  await window.__dkNative.openFile({ name: 'finder.md', path: '/x/finder.md', content: '# From Finder\n' });
  assert.strictEqual(mode(), 'preview', 'a file from Finder, a file association or a drop opens in the reading view');

  window.__dkNative.action('${TOGGLE}');
  assert.strictEqual(mode(), 'split', 'the native menu item toggles');
  assert.strictEqual(key('e'), false, 'the native menu owns mod+e on the desktop');
  assert.strictEqual(mode(), 'split');
  window.__dkNative.action('${TOGGLE}');
  assert.strictEqual(mode(), 'preview');

  setViewMode('split');
  await runCommand('file-open');
  assert.strictEqual(appState.currentName, 'picked.md');
  assert.strictEqual(mode(), 'preview', 'mod+o opens in the reading view');

  setViewMode('split');
  await runCommand('file-open-folder');
  assert.strictEqual(appState.currentPath, '/w/README.md');
  assert.strictEqual(mode(), 'preview', 'a folder opens its README in the reading view');

  setViewMode('split');
  sidebarFileButton(FILES[1], 0).dispatch('click', {});
  await settle();
  assert.strictEqual(appState.currentPath, '/w/guide.md');
  assert.strictEqual(mode(), 'preview', 'a sidebar file opens in the reading view');

  sidebarFileButton(FILES[2], 0).dispatch('click', {});
  await settle();
  assert.strictEqual(appState.currentPath, '/w/empty.md');
  assert.strictEqual(mode(), 'split', 'an empty workspace file opens in the editor');

  const item = buildCmdItems().find(i => i.label === 'ファイルを開く：README.md');
  assert.ok(item, 'the palette lists workspace files');
  await item.run();
  assert.strictEqual(appState.currentPath, '/w/README.md');
  assert.strictEqual(mode(), 'preview', 'a file opened from the palette opens in the reading view');

  setViewMode('split');
  assert.strictEqual(await openPreviewLink('guide.md'), true);
  assert.strictEqual(mode(), 'preview', 'a workspace link followed from the preview opens in the reading view');

  projectSearchHitButton({ name: 'README.md', path: '/w/README.md', line: 3, preview: 'Text.' }).dispatch('click', {});
  await settle();
  assert.strictEqual(appState.currentPath, '/w/README.md');
  assert.strictEqual(mode(), 'split', 'a project search hit shows the matched line in the editor');
  process.stdout.write('READING_VIEW_DESKTOP_OK', () => process.exit(0));
})().catch(e => { console.error(e); process.exit(1); });
`;

const LAUNCH_FOLDER_FILES = [{ name: 'README.md', path: '/w/README.md' }, { name: 'guide.md', path: '/w/guide.md' }];

const LAUNCHES = [
  ['no launch target', null, 'split'],
  ['a file', { kind: 'file', name: 'report.md', path: '/x/report.md', content: '# Report\n\nDone.\n' }, 'preview'],
  ['an empty file', { kind: 'file', name: 'new.md', path: '/x/new.md', content: '' }, 'split'],
  ['a folder', { kind: 'folder', name: 'w', root: '/w', files: LAUNCH_FOLDER_FILES }, 'preview'],
  ['a folder without documents', { kind: 'folder', name: 'e', root: '/e', files: [] }, 'split'],
];

test('desktop studio opens existing files in the reading view however they are opened issue 129', async t => {
  for (const [name, launch, bootMode] of LAUNCHES) {
    const script = studioScriptWith(DESKTOP_HARNESS, {
      __HELPERS__: SHARED_HELPERS,
      __LAUNCH__: JSON.stringify(launch),
      __BOOT_MODE__: JSON.stringify(bootMode),
    });
    await t.test(`launched with ${name}`, () => assertPrinted(runNodeScript(script, 'test_reading_view_desktop.cjs'), 'READING_VIEW_DESKTOP_OK', `${name}: `));
  }
});

const COMMAND_TABLE_JSON_HARNESS = String.raw`
const STUB_LANGUAGES = ['ja-JP'];
__DOM_STUB__
__MODULES__
process.stdout.write(JSON.stringify(COMMANDS.map(c => ({ id: c.id, label: commandLabel(c), keys: c.keys || [], menu: Boolean(c.menu) }))));
`;

const NATIVE_MODIFIERS = { CmdOrCtrl: 'mod', Shift: 'shift', Alt: 'alt' };

function shortcutOfAccelerator(accelerator) {
  if (!accelerator) return '';
  const parts = accelerator.replaceAll('\\\\', '\\').split('+');
  const key = parts.pop();
  return [...parts.map(m => NATIVE_MODIFIERS[m]), key.toLowerCase()].join('+');
}

function nativeMenuItems(menuSrc) {
  const ja = JSON.parse(fs.readFileSync(`${REPO}/packages/cli/i18n/ja.json`, 'utf-8'));
  const item = /\bitem\(\s*app\s*,\s*lang\s*,\s*"([^"]+)"\s*,\s*(?:None|Some\("((?:[^"\\]|\\.)*)"\))/g;
  return [...menuSrc.matchAll(item)].map(([, id, accelerator]) => ({ id, label: ja[`desktop.menu.${id}`], key: shortcutOfAccelerator(accelerator) }));
}

function viewMenuSource(menuSrc) {
  return menuSrc.slice(menuSrc.indexOf('fn build_view_menu'), menuSrc.indexOf('fn build_app_menu'));
}

test('the native menu and the command table agree on every item and the reading toggle issue 129', () => {
  const result = runNodeScript(studioScriptWith(COMMAND_TABLE_JSON_HARNESS, {}), 'test_command_table_json.cjs');
  assert.equal(result.code, 0, result.stderr);
  const commands = JSON.parse(result.stdout);
  const menuSrc = fs.readFileSync(`${REPO}/apps/desktop/src-tauri/src/menu.rs`, 'utf-8');
  const native = nativeMenuItems(menuSrc).filter(i => i.id !== 'app-quit');
  const table = commands.filter(c => c.menu).map(c => ({ id: c.id, label: c.label, key: c.keys[0] || '' }));
  const byId = list => [...list].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(native), byId(table), 'every menu: true command is a native menu item with the same label and first key');

  const toggle = commands.find(c => c.id === TOGGLE);
  assert.ok(toggle, `${TOGGLE} is in the command table`);
  assert.deepEqual(toggle.keys, ['mod+e']);
  assert.equal(toggle.label, TOGGLE_LABEL);
  assert.match(viewMenuSource(menuSrc), new RegExp(`"${TOGGLE}"`), 'the toggle sits in the native 表示 menu');

  const everyKey = commands.flatMap(c => c.keys);
  assert.deepEqual(everyKey.filter((k, i) => everyKey.indexOf(k) !== i), [], 'no shortcut is claimed by two commands');
  for (const mode of ['view-mode-edit', 'view-mode-split', 'view-mode-preview']) {
    assert.ok(commands.some(c => c.id === mode && c.menu), `${mode} keeps its toolbar button and menu item`);
  }
});

test('the studio page starts in the reading view so a launched file shows no editor first issue 129', () => {
  const page = fs.readFileSync(`${REPO}/packages/cli/studio/index.html`, 'utf-8');
  assert.match(page, /<div class="st-split" id="st-split" data-mode="preview">/);
  const pressed = [...page.matchAll(/<button type="button" data-view="(\w+)" data-cmd="[^"]+" aria-pressed="(true|false)">/g)];
  assert.deepEqual(pressed.map(([, view, on]) => [view, on]), [['edit', 'false'], ['split', 'false'], ['preview', 'true']]);
});
