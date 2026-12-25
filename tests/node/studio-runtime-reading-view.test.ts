import assert from 'node:assert/strict';
import { Element, HTMLButtonElement, HTMLInputElement } from 'happy-dom';
import { describe, test } from 'vitest';
import { callMethod, listOf, liveRecord, textOf } from './schemas/studio-values.ts';
import { TOGGLE, TOGGLE_LABEL } from './studio-commands.ts';
import { type DesktopInvoke, type Studio, withStudio } from './studio-dom.ts';

type StudioFile = InstanceType<Studio['view']['File']>;
type Transfer = InstanceType<Studio['view']['DataTransfer']>;

interface ReadingView {
  readonly appState: Readonly<Record<string, unknown>>;
  readonly mode: () => string | undefined;
  readonly run: (id: string) => Promise<unknown>;
  readonly setViewMode: (mode: string) => void;
  readonly file: (name: string, text: string) => StudioFile;
  readonly drop: (name: string, text?: string) => Promise<void>;
  readonly choose: (name: string, text: string) => Promise<void>;
  readonly sidebarRow: (path: string) => Element;
}

function filesOf(studio: Studio, files: readonly StudioFile[]): Transfer {
  const transfer = new studio.view.DataTransfer();
  for (const each of files) transfer.items.add(each);
  return transfer;
}

function fileInput(studio: Studio): HTMLInputElement {
  const input = studio.byId('file-in');
  assert.ok(input instanceof HTMLInputElement, '#file-in is an input');
  return input;
}

function sidebarRowOf(studio: Studio, path: string): Element {
  const row = [...studio.byId('side-list').querySelectorAll('button')].find(button => button instanceof HTMLButtonElement && button.title === path);
  assert.ok(row, `the sidebar lists ${path}`);
  return row;
}

function readingView(studio: Studio): ReadingView {
  const { view, byId, call, settle } = studio;
  const file = (name: string, text: string): StudioFile => new view.File([text], name, { type: 'text/markdown' });
  return {
    appState: liveRecord(studio.binding('appState'), 'appState'),
    mode: () => byId('st-split').dataset['mode'],
    run: async id => call('runCommand', id),
    setViewMode: mode => {
      call('setViewMode', mode);
    },
    file,
    async drop(name, text = `# ${name}\n\nFinished text.\n`) {
      const event = new view.Event('drop', { cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: filesOf(studio, [file(name, text)]) });
      view.dispatchEvent(event);
      await settle();
    },
    async choose(name, text) {
      const input = fileInput(studio);
      Reflect.set(input, 'files', filesOf(studio, [file(name, text)]).files);
      input.dispatchEvent(new view.Event('change', { bubbles: true }));
      await settle();
    },
    sidebarRow: path => sidebarRowOf(studio, path),
  };
}

function assertModEToggles(studio: Studio, reading: ReadingView): void {
  const { mode } = reading;
  assert.equal(studio.key('e', { ctrlKey: true }), true, 'mod+e is handled in the browser');
  assert.equal(mode(), 'split');
  assert.equal(studio.key('e', { ctrlKey: true }), true);
  assert.equal(mode(), 'preview');
  assert.equal(studio.key('e', { ctrlKey: true }), true);
  assert.equal(mode(), 'split', 'the toggled view stays until the next file is opened');
}

async function assertPickedFilesOpenInTheReadingView(studio: Studio, reading: ReadingView): Promise<void> {
  const { appState, mode } = reading;
  await reading.run('file-open');
  await reading.choose('picked.md', '# Picked\n');
  assert.equal(appState['currentName'], 'picked.md');
  assert.equal(mode(), 'preview', 'a file chosen with mod+o (file input) opens in the reading view');
  await assertTheFilePickerOpensInTheReadingView(studio, reading);
}

async function assertTheFilePickerOpensInTheReadingView(studio: Studio, reading: ReadingView): Promise<void> {
  const { appState, mode } = reading;
  reading.setViewMode('split');
  Object.assign(studio.view, { showOpenFilePicker: async () => [{ getFile: async () => reading.file('handle.md', '# Handle\n') }] });
  await reading.run('file-open');
  assert.equal(appState['currentName'], 'handle.md');
  assert.equal(mode(), 'preview', 'a file chosen with mod+o (file picker) opens in the reading view');
  Reflect.deleteProperty(studio.view, 'showOpenFilePicker');
}

async function assertDroppedAndPickedFilesOpenInTheReadingView(studio: Studio): Promise<void> {
  const reading = readingView(studio);
  const { appState, mode } = reading;
  assert.equal(mode(), 'split', 'the welcome guide is a template to write in, so it opens in the editor');
  studio.byId('ed').focus();
  await reading.drop('dropped.md');
  assert.equal(appState['currentName'], 'dropped.md');
  assert.equal(mode(), 'preview', 'a dropped file opens in the reading view');
  assert.equal(studio.document.activeElement, studio.document.body, 'keys typed while reading never reach the hidden editor');
  assertModEToggles(studio, reading);
  await assertPickedFilesOpenInTheReadingView(studio, reading);
}

async function assertNewAndEmptyDocumentsOpenInTheEditor(studio: Studio): Promise<void> {
  const reading = readingView(studio);
  const { appState, mode } = reading;
  await reading.drop('empty.md', '\n  \n');
  assert.equal(appState['currentName'], 'empty.md');
  assert.equal(mode(), 'split', 'an empty file opens in the editor');
  await reading.drop('a.md');
  await reading.run('file-new');
  assert.equal(mode(), 'split', 'a new document opens in the editor');
  await assertTemplatesOpenInTheEditor(reading);
}

async function assertTemplatesOpenInTheEditor(reading: ReadingView): Promise<void> {
  const { mode } = reading;
  for (const template of ['help-welcome', 'template-en', 'help-runbook', 'template-notice', 'template-howto']) {
    await reading.drop('b.md');
    assert.equal(mode(), 'preview');
    await reading.run(template);
    assert.equal(mode(), 'split', `${template} opens in the editor`);
  }
}

function assertTheToggleIsInThePalette(studio: Studio): void {
  const row = listOf(studio.call('paletteCommands'), 'the palette commands').map(command => liveRecord(command, 'a palette command')).find(command => command['label'] === TOGGLE_LABEL);
  assert.ok(row, 'the toggle is in the palette');
  assert.equal(row['kbd'], studio.call('formatKeys', 'mod+e'));
}

async function assertTheToggleAndFindShowTheEditor(reading: ReadingView): Promise<void> {
  const { mode } = reading;
  reading.setViewMode('edit');
  await reading.run(TOGGLE);
  assert.equal(mode(), 'preview', 'from the editor alone the toggle goes to the reading view');
  await reading.drop('c.md');
  await reading.run('edit-find');
  assert.equal(mode(), 'split', 'find shows the editor where its matches are selected');
  reading.setViewMode('edit');
  await reading.run('edit-find');
  assert.equal(mode(), 'edit', 'find leaves a view that already shows the editor');
}

async function assertTheToggleFindAndLineJumpsShowTheEditor(studio: Studio): Promise<void> {
  const reading = readingView(studio);
  await assertTheToggleAndFindShowTheEditor(reading);
  const { mode } = reading;
  await reading.drop('d.md');
  studio.call('jumpToLine', 1);
  assert.equal(mode(), 'split', 'jumping to a line shows the editor');
  assertTheToggleIsInThePalette(studio);
}

async function assertTheBrowserReadingView(studio: Studio): Promise<void> {
  await assertDroppedAndPickedFilesOpenInTheReadingView(studio);
  await assertNewAndEmptyDocumentsOpenInTheEditor(studio);
  await assertTheToggleFindAndLineJumpsShowTheEditor(studio);
}

test('browser studio opens dropped and picked files in the reading view and new ones in the editor issue 129', () => withStudio({ languages: ['ja-JP'] }, assertTheBrowserReadingView));

const DOCS = new Map([['/w/README.md', '# Readme\n\nText.\n'], ['/w/guide.md', '# Guide\n\nText.\n'], ['/w/empty.md', '']]);
const FILES = [
  { name: 'README.md', path: '/w/README.md' },
  { name: 'guide.md', path: '/w/guide.md' },
  { name: 'empty.md', path: '/w/empty.md' },
];

function desktopAnswering(launch: unknown): DesktopInvoke {
  const answers = new Map<string, (args: unknown) => unknown>([
    ['get_initial_target', () => launch],
    ['read_text_file', args => DOCS.get(textOf(liveRecord(args, 'read_text_file arguments')['path'], 'the path to read'))],
    ['pick_open_file', () => ({ name: 'picked.md', path: '/x/picked.md', content: '# Picked\n' })],
    ['pick_open_folder', () => ({ name: 'w', root: '/w', files: FILES })],
  ]);
  return async (command, args) => {
    const answer = answers.get(command);
    return answer ? answer(args) : null;
  };
}

const native = (studio: Studio, method: string, args: readonly unknown[]): unknown => callMethod(studio.binding('__dkNative'), method, args);

async function assertFinderAndTheMenuOpenInTheReadingView(studio: Studio, reading: ReadingView): Promise<void> {
  const { mode } = reading;
  reading.setViewMode('split');
  await native(studio, 'openFile', [{ name: 'finder.md', path: '/x/finder.md', content: '# From Finder\n' }]);
  assert.equal(mode(), 'preview', 'a file from Finder, a file association or a drop opens in the reading view');
  native(studio, 'action', [TOGGLE]);
  assert.equal(mode(), 'split', 'the native menu item toggles');
  assert.equal(studio.key('e', { ctrlKey: true }), false, 'the native menu owns mod+e on the desktop');
  assert.equal(mode(), 'split');
  native(studio, 'action', [TOGGLE]);
  assert.equal(mode(), 'preview');
}

async function assertFinderTheMenuAndPickersOpenInTheReadingView(studio: Studio, bootMode: string): Promise<void> {
  const reading = readingView(studio);
  const { mode } = reading;
  assert.equal(mode(), bootMode, 'view after launch');
  await assertFinderAndTheMenuOpenInTheReadingView(studio, reading);
  await assertThePickersOpenInTheReadingView(reading);
}

async function assertThePickersOpenInTheReadingView(reading: ReadingView): Promise<void> {
  const { appState, mode } = reading;
  reading.setViewMode('split');
  await reading.run('file-open');
  assert.equal(appState['currentName'], 'picked.md');
  assert.equal(mode(), 'preview', 'mod+o opens in the reading view');
  reading.setViewMode('split');
  await reading.run('file-open-folder');
  assert.equal(appState['currentPath'], '/w/README.md');
  assert.equal(mode(), 'preview', 'a folder opens its README in the reading view');
}

async function assertTheSidebarOpensInTheReadingView(studio: Studio, reading: ReadingView): Promise<void> {
  const { appState, mode } = reading;
  reading.setViewMode('split');
  studio.click(reading.sidebarRow('/w/guide.md'));
  await studio.settle();
  assert.equal(appState['currentPath'], '/w/guide.md');
  assert.equal(mode(), 'preview', 'a sidebar file opens in the reading view');
  studio.click(reading.sidebarRow('/w/empty.md'));
  await studio.settle();
  assert.equal(appState['currentPath'], '/w/empty.md');
  assert.equal(mode(), 'split', 'an empty workspace file opens in the editor');
}

async function assertThePaletteOpensInTheReadingView(studio: Studio, reading: ReadingView): Promise<void> {
  const item = listOf(studio.call('buildCmdItems'), 'the palette items').map(each => liveRecord(each, 'a palette item')).find(each => each['label'] === 'ファイルを開く：README.md');
  assert.ok(item, 'the palette lists workspace files');
  await callMethod(item, 'run');
  assert.equal(reading.appState['currentPath'], '/w/README.md');
  assert.equal(reading.mode(), 'preview', 'a file opened from the palette opens in the reading view');
}

function searchHitButton(studio: Studio): Element {
  const button = studio.call('projectSearchHitButton', { name: 'README.md', path: '/w/README.md', line: 3, preview: 'Text.' });
  assert.ok(button instanceof Element, 'a project search hit is an element');
  return button;
}

async function assertWorkspaceFilesOpenInTheReadingView(studio: Studio): Promise<void> {
  const reading = readingView(studio);
  await assertTheSidebarOpensInTheReadingView(studio, reading);
  await assertThePaletteOpensInTheReadingView(studio, reading);
  await assertLinksAndSearchHitsOpenWhereTheyShould(studio, reading);
}

async function assertLinksAndSearchHitsOpenWhereTheyShould(studio: Studio, reading: ReadingView): Promise<void> {
  const { appState, mode } = reading;
  reading.setViewMode('split');
  assert.equal(await studio.call('openPreviewLink', 'guide.md'), true);
  assert.equal(mode(), 'preview', 'a workspace link followed from the preview opens in the reading view');
  studio.click(searchHitButton(studio));
  await studio.settle();
  assert.equal(appState['currentPath'], '/w/README.md');
  assert.equal(mode(), 'split', 'a project search hit shows the matched line in the editor');
}

const theDesktopOpensExistingFilesInTheReadingView = (bootMode: string) => async (studio: Studio): Promise<void> => {
  await assertFinderTheMenuAndPickersOpenInTheReadingView(studio, bootMode);
  await assertWorkspaceFilesOpenInTheReadingView(studio);
};

const LAUNCH_FOLDER_FILES = [{ name: 'README.md', path: '/w/README.md' }, { name: 'guide.md', path: '/w/guide.md' }];

const LAUNCHES: readonly (readonly [string, unknown, string])[] = [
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
