import assert from 'node:assert/strict';
import type { HTMLElement, IKeyboardEventInit, KeyboardEvent, Window } from 'happy-dom';
import { test } from 'vitest';
import { type Studio, withStudio } from './studio-dom.ts';
import { editorOf, inputById } from './studio-fields.ts';

const keydown = (view: Window, init: IKeyboardEventInit): KeyboardEvent => new view.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

const IME_KEYS_IN_THE_EDITOR: readonly IKeyboardEventInit[] = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
  { key: 'Process', keyCode: 229 },
  { key: 'Tab', isComposing: true },
  { key: 'Tab', keyCode: 229 },
];
const IME_KEYS_IN_A_FIELD: readonly IKeyboardEventInit[] = [{ key: 'Enter', isComposing: true }, { key: 'Enter', keyCode: 229 }, { key: 'Escape', isComposing: true }];

function assertAnEnterContinuesTheList(studio: Studio, continued: string, message?: string): void {
  const editor = editorOf(studio);
  const enter = keydown(studio.view, { key: 'Enter', keyCode: 13 });
  editor.dispatchEvent(enter);
  assert.strictEqual(enter.defaultPrevented, true);
  assert.strictEqual(editor.value, continued, message);
}

function assertTheEditorLetsTheImeCompose(studio: Studio): void {
  const editor = editorOf(studio);
  editor.value = '- item';
  editor.setSelectionRange(editor.value.length, editor.value.length);
  for (const init of IME_KEYS_IN_THE_EDITOR) {
    const event = keydown(studio.view, init);
    editor.dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not be prevented in editor: ${JSON.stringify(init)}`);
    assert.strictEqual(editor.value, '- item', 'IME event must not mutate editor text');
  }
  assertAnEnterContinuesTheList(studio, '- item\n- ');
}

function openThePaletteOn(studio: Studio, query: string): void {
  studio.call('openCmd');
  inputById(studio, 'cmd-in').value = query;
  studio.call('renderCmdList');
}

function assertThePaletteLetsTheImeCompose(studio: Studio): void {
  const { byId } = studio;
  const editor = editorOf(studio);
  editor.value = '# Keep my document';
  openThePaletteOn(studio, '白紙');
  for (const init of IME_KEYS_IN_A_FIELD) {
    const event = keydown(studio.view, init);
    byId('cmd-in').dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not trigger palette: ${JSON.stringify(init)}`);
    assert.strictEqual(byId('cmd-palette').classList.contains('open'), true, 'palette must stay open during IME');
    assert.strictEqual(editor.value, '# Keep my document', 'IME Enter in palette must not run command');
  }
}

function assertTheFindBarLetsTheImeCompose(studio: Studio): void {
  const { byId } = studio;
  studio.call('openFind', true);
  inputById(studio, 'find-in').value = 'Keep';
  const fieldsAndKeys = [byId('find-in'), byId('rep-in')].flatMap(field => IME_KEYS_IN_A_FIELD.map(init => [field, init] as const));
  for (const [field, init] of fieldsAndKeys) {
    const event = keydown(studio.view, init);
    field.dispatchEvent(event);
    assert.strictEqual(event.defaultPrevented, false, `IME event must not trigger find bar: ${JSON.stringify(init)}`);
    assert.strictEqual(byId('find-bar').classList.contains('open'), true, 'find bar must stay open during IME');
  }
}

function assertTheImeComposesEverywhere(studio: Studio): void {
  assertTheEditorLetsTheImeCompose(studio);
  assertThePaletteLetsTheImeCompose(studio);
  assertTheFindBarLetsTheImeCompose(studio);
}

test('studio js ime composition guards', async () => withStudio({ languages: ['ja-JP'] }, assertTheImeComposesEverywhere));

function commitTheCompositionWithEnter(view: Window, field: HTMLElement): KeyboardEvent {
  const [started, ended] = [{ bubbles: true, 'data': '' }, { bubbles: true, 'data': '日本' }];
  field.dispatchEvent(new view.CompositionEvent('compositionstart', started));
  field.dispatchEvent(new view.CompositionEvent('compositionend', ended));
  const enter = keydown(view, { key: 'Enter', keyCode: 13, isComposing: false });
  field.dispatchEvent(enter);
  field.dispatchEvent(new view.KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, bubbles: true }));
  return enter;
}

function assertTheEditorCommitEnterOnlyCommits(studio: Studio): void {
  const editor = editorOf(studio);
  studio.call('setDocument', { text: '- 日本と日本' });
  editor.focus();
  editor.setSelectionRange(editor.value.length, editor.value.length);
  const commit = commitTheCompositionWithEnter(studio.view, editor);
  assert.strictEqual(commit.defaultPrevented, false, 'the Enter that commits the conversion is left to the IME');
  assert.strictEqual(editor.value, '- 日本と日本', 'the Enter that commits the conversion does not continue the list');
  assertAnEnterContinuesTheList(studio, '- 日本と日本\n- ', 'the next Enter, after the commit key came up, continues the list');
}

function assertTheFindCommitEnterJumpsNowhere(studio: Studio): void {
  const { view, byId } = studio;
  studio.call('openFind', false);
  inputById(studio, 'find-in').value = '日本';
  byId('find-in').dispatchEvent(new view.InputEvent('input', { bubbles: true }));
  const found = byId('find-cnt').textContent;
  assert.strictEqual(commitTheCompositionWithEnter(view, byId('find-in')).defaultPrevented, false);
  assert.strictEqual(byId('find-cnt').textContent, found, 'the commit Enter in the find field does not jump to the next match');
  studio.call('closeFind');
}

function assertAnEnterRightAfterCompositionEndCommitsOnly(studio: Studio): void {
  assertTheEditorCommitEnterOnlyCommits(studio);
  assertTheFindCommitEnterJumpsNowhere(studio);
  openThePaletteOn(studio, '白紙');
  commitTheCompositionWithEnter(studio.view, studio.byId('cmd-in'));
  assert.strictEqual(studio.byId('cmd-palette').classList.contains('open'), true, 'the commit Enter in the palette does not run a command');
  assert.strictEqual(editorOf(studio).value, '- 日本と日本\n- ');
}

test('studio js an enter that arrives just after compositionend commits the ime and runs nothing', async () => withStudio({ languages: ['ja-JP'] }, assertAnEnterRightAfterCompositionEndCommitsOnly));
