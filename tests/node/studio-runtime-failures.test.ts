import assert from 'node:assert/strict';
import type { HTMLElement, Window } from 'happy-dom';
import { test, vitest } from 'vitest';
import { callMethod, liveRecord } from './schemas/studio-values.ts';
import { type DesktopInvoke, type Studio, withStudio } from './studio-dom.ts';
import { appStateOf } from './studio-saving.ts';

interface Notices {
  readonly toast: HTMLElement;
  readonly run: (id: string) => Promise<void>;
}

const DESKTOP_FAILURES: readonly (readonly [command: string, id: string, shown: RegExp])[] = [
  ['write_text_file', 'file-save', /保存に失敗.*permission denied/],
  ['pick_save_file', 'file-save-as', /保存に失敗.*permission denied/],
  ['pick_save_html', 'file-export-html', /書き出しに失敗.*permission denied/],
  ['pick_open_file', 'file-open', /開けませんでした.*permission denied/],
  ['pick_open_folder', 'file-open-folder', /開けませんでした.*permission denied/],
];

function noticesOf(studio: Studio): Notices {
  const toast = studio.byId('toast');
  return {
    toast,
    run: async id => {
      toast.textContent = '';
      await studio.call('runCommand', id);
    },
  };
}

function recordedObjectUrls(view: Window): { created: string[]; revoked: string[] } {
  const created: string[] = [];
  const revoked: string[] = [];
  const { createObjectURL, revokeObjectURL } = view.URL;
  vitest.spyOn(view.URL, 'createObjectURL').mockImplementation(blob => {
    const url = createObjectURL(blob);
    created.push(url);
    return url;
  });
  vitest.spyOn(view.URL, 'revokeObjectURL').mockImplementation(url => {
    revoked.push(url);
    revokeObjectURL(url);
  });
  return { created, revoked };
}

const throwing = (error: Error) => async (): Promise<never> => {
  throw error;
};

async function assertFailedSavesAreShown(studio: Studio, notices: Notices): Promise<void> {
  const { toast, run } = notices;
  studio.call('setDocument', { name: 'a.md', text: '# A', handle: { name: 'a.md', createWritable: throwing(new Error('NotAllowedError: denied')) } });
  await run('file-save');
  assert.match(toast.textContent, /保存に失敗/, 'refused save');
}

async function assertFailedSaveAsIsShown(studio: Studio, notices: Notices): Promise<void> {
  const { toast, run } = notices;
  studio.call('setDocument', { name: 'b.md', text: '# B' });
  Object.assign(studio.view, { showSaveFilePicker: throwing(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' })) });
  await run('file-save-as');
  assert.strictEqual(toast.textContent, '', 'a cancelled picker says nothing');
  Object.assign(studio.view, { showSaveFilePicker: async () => ({ name: 'b.md', createWritable: throwing(new Error('disk full')) }) });
  await studio.call('runCommand', 'file-save-as');
  assert.match(toast.textContent, /保存に失敗.*disk full/, 'failed Save As');
  Object.assign(studio.view, { showSaveFilePicker: undefined });
}

async function assertBrowserFailuresAreShown(studio: Studio): Promise<void> {
  const { view } = studio;
  const notices = noticesOf(studio);
  await assertFailedSavesAreShown(studio, notices);
  await assertFailedSaveAsIsShown(studio, notices);
  Object.assign(view, { showOpenFilePicker: async () => [{ getFile: throwing(new Error('NotReadableError')) }] });
  await notices.run('file-open');
  assert.match(notices.toast.textContent, /開けませんでした.*NotReadableError/, 'unreadable file');
  Object.assign(view, { showOpenFilePicker: undefined });
  await assertEveryDownloadUrlIsRevoked(studio);
}

async function assertEveryDownloadUrlIsRevoked(studio: Studio): Promise<void> {
  const { view } = studio;
  const { created, revoked } = recordedObjectUrls(view);
  view.happyDOM.settings.timer.maxTimeout = 0;
  await studio.call('runCommand', 'file-save');
  await studio.call('runCommand', 'file-export-html');
  assert.strictEqual(created.length, 2);
  await view.happyDOM.waitUntilComplete();
  assert.deepStrictEqual(revoked, created, 'every download URL is revoked');
}

async function assertEachFailingCommandIsShown(notices: Notices, fail: Set<string>): Promise<void> {
  for (const [command, id, shown] of DESKTOP_FAILURES) {
    fail.clear();
    fail.add(command);
    await notices.run(id);
    assert.match(notices.toast.textContent, shown, `${command} failing must be shown`);
  }
}

async function assertAFailedConfirmationIsShown(studio: Studio, { toast }: Notices, fail: Set<string>): Promise<void> {
  fail.clear();
  fail.add('confirm_discard_unsaved');
  toast.textContent = '';
  assert.strictEqual(await studio.call('newDocument'), false);
  assert.match(toast.textContent, /確認できませんでした/);
}

async function assertDesktopFailuresAreShown(studio: Studio, fail: Set<string>): Promise<void> {
  const notices = noticesOf(studio);
  const { toast } = notices;
  studio.call('setDocument', { name: 'a.md', path: '/w/a.md', text: '# A', dirty: true });
  await assertEachFailingCommandIsShown(notices, fail);
  assert.strictEqual(appStateOf(studio)['isDirty'], true, 'a failed save leaves the document dirty');
  await assertAFailedConfirmationIsShown(studio, notices, fail);
  liveRecord(callMethod(studio.binding('COMMAND_BY_ID'), 'get', ['view-doctor']), 'the view-doctor command')['run'] = (): never => {
    throw new Error('boom');
  };
  await notices.run('view-doctor');
  assert.match(toast.textContent, /boom/);
}

const DESKTOP_ANSWERS = new Map<string, () => unknown>([
  ['confirm_discard_unsaved', () => true],
  ['pick_save_file', () => ({ name: 'n.md', path: '/w/n.md' })],
  ['pick_save_html', () => ({ name: 'n.html', path: '/w/n.html' })],
]);

test('studio tells the user with a notice when saving opening or exporting fails issue 87', async () => {
  await withStudio({ languages: ['ja-JP'] }, assertBrowserFailuresAreShown);
  const fail = new Set<string>();
  const desktop: DesktopInvoke = async command => {
    if (fail.has(command)) throw `permission denied: ${command}`;
    return DESKTOP_ANSWERS.get(command)?.() ?? null;
  };
  await withStudio({ languages: ['ja-JP'], desktop }, async studio => assertDesktopFailuresAreShown(studio, fail));
});
