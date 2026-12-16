import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'vitest';
import { REPO } from './run.ts';
import { withStudio } from './studio-dom.ts';

const TOGGLE = 'view-mode-toggle';
const TOGGLE_LABEL = '表示：プレビューと分割を切替';

function readingView(studio) {
  const { view: window, document, binding, byId, settle } = studio;
  const file = (name, text) => new window.File([text], name, { type: 'text/markdown' });
  const filesOf = (...files) => {
    const transfer = new window.DataTransfer();
    for (const each of files) transfer.items.add(each);
    return transfer;
  };
  return {
    appState: binding('appState'),
    mode: () => byId('st-split').dataset.mode,
    run: id => binding('runCommand')(id),
    setViewMode: view => binding('setViewMode')(view),
    file,
    async drop(name, text = `# ${name}\n\nFinished text.\n`) {
      const event = new window.Event('drop', { cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: filesOf(file(name, text)) });
      window.dispatchEvent(event);
      await settle();
    },
    async choose(name, text) {
      const input = byId('file-in');
      input.files = filesOf(file(name, text)).files;
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
      await settle();
    },
    sidebarRow: path => [...byId('side-list').querySelectorAll('button')].find(button => button.title === path),
    focused: () => document.activeElement,
  };
}

async function assertDroppedAndPickedFilesOpenInTheReadingView(studio) {
  const { document, view: window } = studio;
  const view = readingView(studio);
  const { appState, mode } = view;
  assert.equal(mode(), 'split', 'the welcome guide is a template to write in, so it opens in the editor');
  studio.byId('ed').focus();
  await view.drop('dropped.md');
  assert.equal(appState.currentName, 'dropped.md');
  assert.equal(mode(), 'preview', 'a dropped file opens in the reading view');
  assert.equal(view.focused(), document.body, 'keys typed while reading never reach the hidden editor');

  assert.equal(studio.key('e', { ctrlKey: true }), true, 'mod+e is handled in the browser');
  assert.equal(mode(), 'split');
  assert.equal(studio.key('e', { ctrlKey: true }), true);
  assert.equal(mode(), 'preview');
  assert.equal(studio.key('e', { ctrlKey: true }), true);
  assert.equal(mode(), 'split', 'the toggled view stays until the next file is opened');

  await view.run('file-open');
  await view.choose('picked.md', '# Picked\n');
  assert.equal(appState.currentName, 'picked.md');
  assert.equal(mode(), 'preview', 'a file chosen with mod+o (file input) opens in the reading view');

  view.setViewMode('split');
  window.showOpenFilePicker = async () => [{ getFile: async () => view.file('handle.md', '# Handle\n') }];
  await view.run('file-open');
  assert.equal(appState.currentName, 'handle.md');
  assert.equal(mode(), 'preview', 'a file chosen with mod+o (file picker) opens in the reading view');
  delete window.showOpenFilePicker;
}

async function assertNewAndEmptyDocumentsOpenInTheEditor(studio) {
  const view = readingView(studio);
  const { appState, mode } = view;
  await view.drop('empty.md', '\n  \n');
  assert.equal(appState.currentName, 'empty.md');
  assert.equal(mode(), 'split', 'an empty file opens in the editor');
  await view.drop('a.md');
  await view.run('file-new');
  assert.equal(mode(), 'split', 'a new document opens in the editor');
  for (const template of ['help-welcome', 'template-en', 'help-runbook']) {
    await view.drop('b.md');
    assert.equal(mode(), 'preview');
    await view.run(template);
    assert.equal(mode(), 'split', `${template} opens in the editor`);
  }
}

async function assertTheToggleFindAndLineJumpsShowTheEditor(studio) {
  const { binding } = studio;
  const view = readingView(studio);
  const { mode } = view;
  view.setViewMode('edit');
  await view.run(TOGGLE);
  assert.equal(mode(), 'preview', 'from the editor alone the toggle goes to the reading view');
  await view.drop('c.md');
  await view.run('edit-find');
  assert.equal(mode(), 'split', 'find shows the editor where its matches are selected');
  view.setViewMode('edit');
  await view.run('edit-find');
  assert.equal(mode(), 'edit', 'find leaves a view that already shows the editor');
  await view.drop('d.md');
  binding('jumpToLine')(1);
  assert.equal(mode(), 'split', 'jumping to a line shows the editor');
  const row = binding('paletteCommands')().find(c => c.label === TOGGLE_LABEL);
  assert.ok(row, 'the toggle is in the palette');
  assert.equal(row.kbd, binding('formatKeys')('mod+e'));
}

async function assertTheBrowserReadingView(studio) {
  await assertDroppedAndPickedFilesOpenInTheReadingView(studio);
  await assertNewAndEmptyDocumentsOpenInTheEditor(studio);
  await assertTheToggleFindAndLineJumpsShowTheEditor(studio);
}

test('browser studio opens dropped and picked files in the reading view and new ones in the editor issue 129', () => withStudio({ languages: ['ja-JP'] }, assertTheBrowserReadingView));

const DOCS = { '/w/README.md': '# Readme\n\nText.\n', '/w/guide.md': '# Guide\n\nText.\n', '/w/empty.md': '' };
const FILES = [
  { name: 'README.md', path: '/w/README.md' },
  { name: 'guide.md', path: '/w/guide.md' },
  { name: 'empty.md', path: '/w/empty.md' },
];

function desktopAnswering(launch) {
  const answers = {
    get_initial_target: () => launch,
    read_text_file: args => DOCS[args.path],
    pick_open_file: () => ({ name: 'picked.md', path: '/x/picked.md', content: '# Picked\n' }),
    pick_open_folder: () => ({ name: 'w', root: '/w', files: FILES }),
  };
  return async (command, args) => (answers[command] ? answers[command](args) : null);
}

async function assertFinderTheMenuAndPickersOpenInTheReadingView(studio, bootMode) {
  const { view: window } = studio;
  const view = readingView(studio);
  const { appState, mode } = view;
  assert.equal(mode(), bootMode, 'view after launch');
  view.setViewMode('split');
  await window.__dkNative.openFile({ name: 'finder.md', path: '/x/finder.md', content: '# From Finder\n' });
  assert.equal(mode(), 'preview', 'a file from Finder, a file association or a drop opens in the reading view');
  window.__dkNative.action(TOGGLE);
  assert.equal(mode(), 'split', 'the native menu item toggles');
  assert.equal(studio.key('e', { ctrlKey: true }), false, 'the native menu owns mod+e on the desktop');
  assert.equal(mode(), 'split');
  window.__dkNative.action(TOGGLE);
  assert.equal(mode(), 'preview');
  view.setViewMode('split');
  await view.run('file-open');
  assert.equal(appState.currentName, 'picked.md');
  assert.equal(mode(), 'preview', 'mod+o opens in the reading view');
  view.setViewMode('split');
  await view.run('file-open-folder');
  assert.equal(appState.currentPath, '/w/README.md');
  assert.equal(mode(), 'preview', 'a folder opens its README in the reading view');
}

async function assertWorkspaceFilesOpenInTheReadingView(studio) {
  const { binding, click, settle } = studio;
  const view = readingView(studio);
  const { appState, mode } = view;
  view.setViewMode('split');
  click(view.sidebarRow('/w/guide.md'));
  await settle();
  assert.equal(appState.currentPath, '/w/guide.md');
  assert.equal(mode(), 'preview', 'a sidebar file opens in the reading view');
  click(view.sidebarRow('/w/empty.md'));
  await settle();
  assert.equal(appState.currentPath, '/w/empty.md');
  assert.equal(mode(), 'split', 'an empty workspace file opens in the editor');
  const item = binding('buildCmdItems')().find(i => i.label === 'ファイルを開く：README.md');
  assert.ok(item, 'the palette lists workspace files');
  await item.run();
  assert.equal(appState.currentPath, '/w/README.md');
  assert.equal(mode(), 'preview', 'a file opened from the palette opens in the reading view');
  view.setViewMode('split');
  assert.equal(await binding('openPreviewLink')('guide.md'), true);
  assert.equal(mode(), 'preview', 'a workspace link followed from the preview opens in the reading view');
  click(binding('projectSearchHitButton')({ name: 'README.md', path: '/w/README.md', line: 3, preview: 'Text.' }));
  await settle();
  assert.equal(appState.currentPath, '/w/README.md');
  assert.equal(mode(), 'split', 'a project search hit shows the matched line in the editor');
}

const theDesktopOpensExistingFilesInTheReadingView = bootMode => async studio => {
  await assertFinderTheMenuAndPickersOpenInTheReadingView(studio, bootMode);
  await assertWorkspaceFilesOpenInTheReadingView(studio);
};

const LAUNCH_FOLDER_FILES = [{ name: 'README.md', path: '/w/README.md' }, { name: 'guide.md', path: '/w/guide.md' }];

const LAUNCHES = [
  ['no launch target', null, 'split'],
  ['a file', { kind: 'file', name: 'report.md', path: '/x/report.md', content: '# Report\n\nDone.\n' }, 'preview'],
  ['an empty file', { kind: 'file', name: 'new.md', path: '/x/new.md', content: '' }, 'split'],
  ['a folder', { kind: 'folder', name: 'w', root: '/w', files: LAUNCH_FOLDER_FILES }, 'preview'],
  ['a folder without documents', { kind: 'folder', name: 'e', root: '/e', files: [] }, 'split'],
];

describe('desktop studio opens existing files in the reading view however they are opened issue 129', () => {
  for (const [name, launch, bootMode] of LAUNCHES) {
    test(`launched with ${name}`, () => withStudio({ languages: ['ja-JP'], desktop: desktopAnswering(launch) }, theDesktopOpensExistingFilesInTheReadingView(bootMode)));
  }
});

async function studioCommandTable() {
  return withStudio({ languages: ['ja-JP'] }, ({ binding }) => structuredClone(binding('COMMANDS').map(c => ({ id: c.id, label: binding('commandLabel')(c), keys: c.keys || [], menu: Boolean(c.menu) }))));
}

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

test('the native menu and the command table agree on every item and the reading toggle issue 129', async () => {
  const commands = await studioCommandTable();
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
