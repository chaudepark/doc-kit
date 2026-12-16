import assert from 'node:assert/strict';
import type { Window } from 'happy-dom';
import { type Mock, test, vitest } from 'vitest';
import { type Studio, withStudio } from './studio-dom.ts';
import { editorOf } from './studio-fields.ts';
import { appStateOf } from './studio-saving.ts';

type SetItem = Mock<(key: string, value: string) => void>;

interface Writes {
  setItem: SetItem | null;
}

const DESKTOP_STORAGE_KEYS = ['dk-ed-size', 'dk-side-w', 'dk-split-ratio', 'dk-studio-lang'];
const SECRET_MEMO = { kind: 'file', name: 'memo.md', path: '/secret/client/repo/memo.md', content: '# Secret M&A memo' };

function assertNothingSecretWasWritten(written: readonly (readonly [string, string])[]): void {
  assert.deepEqual(written.map(([key]) => key).filter(key => !DESKTOP_STORAGE_KEYS.includes(key)), [], 'desktop storage holds panel sizes, the editor text size and the language choice only');
  for (const [key, value] of written) {
    assert.notEqual(key, 'dk-studio-draft', 'must not write dk-studio-draft');
    assert.notEqual(key, 'dk-last-folder', 'must not write dk-last-folder');
    assert.ok(!String(value).includes('Confidential'), `draft content leaked into localStorage: ${key}`);
    assert.ok(!String(value).includes('/secret/client'), `filesystem path leaked into localStorage: ${key}`);
    assert.ok(!String(value).includes('memo.md'), `document path leaked into localStorage: ${key}`);
  }
}

const desktopStorageHoldsNoDraftOrPath = (writes: Writes) => (studio: Studio): void => {
  const store = studio.view.localStorage;
  assert.equal(store.getItem('dk-studio-draft'), null, 'desktop startup must purge dk-studio-draft');
  assert.equal(store.getItem('dk-last-folder'), null, 'desktop startup must purge dk-last-folder');
  assert.equal(appStateOf(studio)['currentPath'], SECRET_MEMO.path);
  editorOf(studio).value = '# Top-Secret Confidential Board Memo';
  studio.call('render');
  assert.equal(store.getItem('dk-studio-draft'), null, 'desktop render must never write dk-studio-draft');
  studio.call('chooseStudioLanguage', 'ja');
  assert.equal(store.getItem('dk-studio-lang'), 'ja', 'the language choice is a language tag');
  assertNothingSecretWasWritten(writes.setItem?.mock.calls ?? []);
};

test('desktop localstorage never stores drafts or paths', async () => {
  const writes: Writes = { setItem: null };
  await withStudio({
    storage: { 'dk-studio-draft': 'LEGACY CONFIDENTIAL DRAFT', 'dk-last-folder': '/secret/client/folder' },
    desktop: async command => (command === 'get_initial_target' ? SECRET_MEMO : null),
    beforeBoot: (view: Window) => {
      writes.setItem = vitest.spyOn(view.localStorage, 'setItem');
    },
  }, desktopStorageHoldsNoDraftOrPath(writes));
});
