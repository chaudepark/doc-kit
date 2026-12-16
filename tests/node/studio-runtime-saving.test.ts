import assert from 'node:assert/strict';
import type { HTMLTextAreaElement } from 'happy-dom';
import { type Mock, test, vitest } from 'vitest';
import { type DesktopInvoke, type Studio, withStudio } from './studio-dom.ts';
import { editorOf, typeOver } from './studio-fields.ts';
import { type AnsweringDesktop, type FileHandle, appStateOf, desktopAnswering, fileHandle, propertyOf } from './studio-saving.ts';

type Fetch = Mock<(...request: unknown[]) => Promise<{ ok: boolean; text: () => Promise<string> }>>;

interface Saving {
  readonly studio: Studio;
  readonly editor: HTMLTextAreaElement;
  readonly appState: Record<string, unknown>;
  readonly run: (name: string, ...args: readonly unknown[]) => Promise<unknown>;
  readonly posts: () => number;
  readonly openWithThePicker: (handle: FileHandle) => Promise<void>;
  readonly pickToSave: (picker: unknown) => void;
}

function savingIn(studio: Studio, fetch: Fetch): Saving {
  return {
    studio,
    editor: editorOf(studio),
    appState: appStateOf(studio),
    run: async (name, ...args) => studio.call(name, ...args),
    posts: () => fetch.mock.calls.filter(([, options]) => propertyOf(options, 'method') === 'POST').length,
    async openWithThePicker(handle) {
      Object.assign(studio.view, { showOpenFilePicker: async () => [handle] });
      await studio.call('openFile');
    },
    pickToSave: picker => {
      Object.assign(studio.view, { showSaveFilePicker: picker });
    },
  };
}

type Expected = readonly (readonly [field: string, value: unknown, message?: string])[];

function assertTheState(appState: Record<string, unknown>, expected: Expected): void {
  for (const [field, value, message] of expected) assert.strictEqual(appState[field], value, message);
}

const refusing = (message: string) => async (): Promise<never> => {
  throw new Error(message);
};

async function assertADroppedFileLeavesThePickedHandle(saving: Saving): Promise<void> {
  const { appState, run } = saving;
  const handleA = fileHandle('a.md', '# File A');
  await saving.openWithThePicker(handleA);
  assert.strictEqual(appState['fileHandle'], handleA);
  await run('loadIncomingText', 'b.md', '# File B');
  assertTheState(appState, [['fileHandle', null], ['currentPath', null]]);
  saving.pickToSave(undefined);
  await run('saveFile');
  assert.deepStrictEqual(handleA.writes, [], 'dropped file must not overwrite previous picker handle');
}

async function assertPickedHandlesStayWithTheirDocument(saving: Saving): Promise<void> {
  const { studio, run } = saving;
  await assertADroppedFileLeavesThePickedHandle(saving);
  const handleEvent = fileHandle('evt.md', '# Evt');
  await saving.openWithThePicker(handleEvent);
  saving.pickToSave(refusing('must not open save picker'));
  await run('saveFile', new studio.view.MouseEvent('click'));
  assert.strictEqual(handleEvent.writes.length, 1, 'saveFile(MouseEvent) must save to existing handle');

  await assertCancellingSaveAsKeepsTheHandle(saving);
}

async function assertCancellingSaveAsKeepsTheHandle(saving: Saving): Promise<void> {
  const { appState, run } = saving;
  const handleKeep = fileHandle('keep.md', '# Keep');
  await saving.openWithThePicker(handleKeep);
  saving.pickToSave(refusing('AbortError'));
  await run('saveFileAs');
  assert.strictEqual(appState['fileHandle'], handleKeep, 'cancelling Save As must keep existing fileHandle');
}

async function assertAPresetLeavesTheServerPath(saving: Saving): Promise<void> {
  const { editor, appState, run } = saving;
  appState['isStudioServer'] = true;
  await run('openByPath', '/work/doc.md', 'doc.md');
  assert.strictEqual(appState['currentPath'], '/work/doc.md');
  typeOver(editor, '# Unsaved edit');
  await run('loadPreset', 'runbook', 'Runbook loaded');
  assertTheState(appState, [['currentPath', null], ['fileHandle', null], ['currentName', 'untitled.md'], ['isDirty', false]]);
}

async function assertServerSavesNeverPostToAnOldPath(saving: Saving, fetch: Fetch): Promise<void> {
  const { editor, appState, run } = saving;
  await assertAPresetLeavesTheServerPath(saving);
  saving.studio.call('doUndo');
  assert.strictEqual(editor.value, '# Unsaved edit', 'undo must restore pre-preset text');
  assertTheState(appState, [['currentPath', null, 'undo must not restore old currentPath']]);
  fetch.mockClear();
  saving.pickToSave(undefined);
  await run('saveFile');
  assert.strictEqual(saving.posts(), 0, 'save after preset+undo must not POST to old path');
  await assertSaveAsNeverPostsToTheOpenPath(saving, fetch);
}

async function assertSaveAsNeverPostsToTheOpenPath(saving: Saving, fetch: Fetch): Promise<void> {
  const { run } = saving;
  await run('openByPath', '/work/doc.md', 'doc.md');
  fetch.mockClear();
  await run('saveFileAs');
  assert.strictEqual(saving.posts(), 0, 'Save As in studio server must not POST to existing path');
}

async function assertEveryReplacementIsRefused({ run }: Saving): Promise<void> {
  assert.strictEqual(await run('openByPath', '/work/other.md', 'other.md'), false);
  assert.strictEqual(await run('loadIncomingText', 'drop.md', '# Dropped'), false);
  assert.strictEqual(await run('newDocument'), false);
  assert.strictEqual(await run('loadPreset', 'guide', 'Welcome'), false);
}

async function assertARefusedFolderKeepsTheWorkspace({ appState, run }: Saving): Promise<void> {
  const prevRoot = appState['workspaceRoot'];
  assert.strictEqual(await run('applyOpenedFolder', { root: '/other', name: 'other', files: [{ name: 'a.md', path: '/other/a.md' }] }), false);
  assert.strictEqual(appState['workspaceRoot'], prevRoot, 'cancelled applyOpenedFolder must not update workspaceRoot');
}

async function openADirtyDocument({ studio, editor, run }: Saving): Promise<void> {
  await run('openByPath', '/work/doc.md', 'doc.md');
  editor.value = '# Dirty content';
  studio.call('markDirty', true);
}

async function assertUnsavedChangesAreKeptUnlessConfirmed(saving: Saving): Promise<void> {
  const { studio, editor, appState, run } = saving;
  await openADirtyDocument(saving);
  const refuse = vitest.fn(() => false);
  Object.assign(studio.view, { confirm: refuse });
  await assertEveryReplacementIsRefused(saving);
  await assertARefusedFolderKeepsTheWorkspace(saving);
  assert.deepStrictEqual([editor.value, appState['currentPath'], appState['isDirty'], refuse.mock.calls.length], ['# Dirty content', '/work/doc.md', true, 5]);
  Object.assign(studio.view, { confirm: () => true });
  assert.strictEqual(await run('newDocument'), true);
  assert.deepStrictEqual([appState['currentPath'], appState['isDirty']], [null, false]);
}

async function assertASwitchDuringSaveAsKeepsTheNewDocument(saving: Saving): Promise<void> {
  const { appState, run } = saving;
  saving.studio.call('setDocument', { name: 'init.md', path: null, handle: fileHandle('init.md', '# Init'), text: '# Init', dirty: true });
  const picked = Promise.withResolvers<FileHandle>();
  saving.pickToSave(() => picked.promise);
  const savePromise = run('saveFileAs');
  saving.studio.call('setDocument', { name: 'other.md', path: '/work/other.md', handle: null, text: '# Other', dirty: true });
  picked.resolve(fileHandle('new.md', ''));
  await savePromise;
  assertTheState(appState, [
    ['currentPath', '/work/other.md', 'in-flight Save As must not overwrite switched document path'],
    ['fileHandle', null, 'in-flight Save As must not attach old save handle to switched document'],
    ['isDirty', true, 'in-flight Save As must not clear dirty on switched document'],
  ]);
}

async function assertTypingDuringSaveAsKeepsItDirty(saving: Saving): Promise<void> {
  const { editor, appState } = saving;
  saving.studio.call('setDocument', { name: 'same.md', path: null, handle: null, text: '# V1', dirty: true });
  const pickedAgain = Promise.withResolvers<FileHandle>();
  const sameHandle = fileHandle('same-saved.md', '');
  saving.pickToSave(() => pickedAgain.promise);
  const savePromise = saving.run('saveFileAs');
  editor.value = '# V2 typed during save';
  pickedAgain.resolve(sameHandle);
  await savePromise;
  assertTheState(appState, [
    ['fileHandle', sameHandle, 'same-doc Save As updates handle'],
    ['isDirty', true, 'typing during save must keep dirty=true'],
  ]);
}

async function assertAnInFlightSaveAsKeepsToItsDocument(saving: Saving): Promise<void> {
  await assertASwitchDuringSaveAsKeepsTheNewDocument(saving);
  await assertTypingDuringSaveAsKeepsItDirty(saving);
}

const browserSavesKeepToTheirDocument = (fetch: Fetch) => async (studio: Studio): Promise<void> => {
  const saving = savingIn(studio, fetch);
  await assertPickedHandlesStayWithTheirDocument(saving);
  await assertServerSavesNeverPostToAnOldPath(saving, fetch);
  await assertUnsavedChangesAreKeptUnlessConfirmed(saving);
  await assertAnInFlightSaveAsKeepsToItsDocument(saving);
};

const askedFor = (desktop: AnsweringDesktop, command: string, field?: readonly [string, unknown]): boolean =>
  desktop.invoke.mock.calls.some(([called, args]) => called === command && (field === undefined || propertyOf(args, field[0]) === field[1]));

async function assertAPresetThenUndoAsksWhereToSave(studio: Studio, desktop: AnsweringDesktop): Promise<void> {
  const editor = editorOf(studio);
  const appState = appStateOf(studio);
  await studio.call('openByPath', '/work/orig.md', 'orig.md');
  assert.strictEqual(appState['currentPath'], '/work/orig.md');
  typeOver(editor, '# Important edit');
  await studio.call('loadPreset', 'guide', 'Welcome');
  assert.strictEqual(appState['currentPath'], null);
  studio.call('doUndo');
  assert.deepStrictEqual([editor.value, appState['currentPath']], ['# Important edit', null]);
  await assertSavingAsksWhereToSave(studio, desktop);
}

async function assertSavingAsksWhereToSave(studio: Studio, desktop: AnsweringDesktop): Promise<void> {
  desktop.invoke.mockClear();
  await studio.call('saveFile');
  assert.strictEqual(askedFor(desktop, 'write_text_file'), false, 'must not overwrite orig.md');
  assert.strictEqual(askedFor(desktop, 'pick_save_file'), true, 'must prompt pick_save_file');
}

async function assertAClickSavesToTheOpenPath(studio: Studio, desktop: AnsweringDesktop): Promise<void> {
  await studio.call('openByPath', '/work/orig.md', 'orig.md');
  desktop.invoke.mockClear();
  await studio.call('saveFile', new studio.view.MouseEvent('click'));
  assert.strictEqual(askedFor(desktop, 'write_text_file'), true, 'Tauri saveFile(MouseEvent) must write_text_file');
  assert.strictEqual(askedFor(desktop, 'pick_save_file'), false, 'Tauri saveFile(MouseEvent) must not pick_save_file');
}

const desktopSavesKeepToTheirDocument = (desktop: AnsweringDesktop) => async (studio: Studio): Promise<void> => {
  await assertAPresetThenUndoAsksWhereToSave(studio, desktop);
  await assertAClickSavesToTheOpenPath(studio, desktop);
  desktop.invoke.mockClear();
  studio.call('markDirty', true);
  assert.ok(askedFor(desktop, 'set_dirty_state', ['dirty', true]));
  desktop.answers.set('confirm_discard_unsaved', () => false);
  assert.strictEqual(await studio.call('openByPath', '/work/other.md', 'other.md'), false);
  assert.ok(askedFor(desktop, 'confirm_discard_unsaved', ['kind', 'discard']));
  assert.strictEqual(appStateOf(studio)['isDirty'], true);
};

test('studio js save target isolation', async () => {
  const fetch: Fetch = vitest.fn(async () => ({ ok: true, text: async () => '# Server' }));
  await withStudio({ host: { fetch } }, browserSavesKeepToTheirDocument(fetch));
  const desktop = desktopAnswering([
    ['read_text_file', () => '# Desktop file'],
    ['confirm_discard_unsaved', () => true],
    ['pick_save_file', () => ({ name: 'saved.md', path: '/work/saved.md' })],
  ]);
  const invoke: DesktopInvoke = desktop.invoke;
  await withStudio({ desktop: invoke }, desktopSavesKeepToTheirDocument(desktop));
});
