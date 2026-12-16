import assert from 'node:assert/strict';
import type { HTMLTextAreaElement, IKeyboardEventInit, KeyboardEvent, Window } from 'happy-dom';
import { test } from 'vitest';
import { callMethod } from './schemas/studio-values.ts';
import { type Studio, withStudio } from './studio-dom.ts';
import { editorOf, inputById } from './studio-fields.ts';
import { appStateOf } from './studio-saving.ts';

interface Typing {
  readonly typeAt: (position: number, text: string) => void;
  readonly steps: (start: string) => () => number;
  readonly undoAll: () => string[];
}

interface FoundAndReplaced {
  readonly all: readonly unknown[];
  readonly wrapsBack: readonly unknown[];
  readonly matchCase: readonly unknown[];
  readonly replacedOne: readonly unknown[];
  readonly replacedAll: readonly unknown[];
  readonly undoneAtOnce: string;
  readonly closed: number;
  readonly replacedToast: unknown;
}

const keydown = (view: Window, init: IKeyboardEventInit): KeyboardEvent => new view.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

test('studio renders a document it sets right away and leaves no render pending behind it', async () => withStudio({}, async studio => {
  studio.call('setDocument', { name: 'kept.md', text: '# Kept', keepHistory: true });
  const appState = appStateOf(studio);
  assert.match(String(appState['lastHtml']), /Kept/, 'the preview shows the new document at once');
  appState['lastHtml'] = 'not rendered again';
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(appState['lastHtml'], 'not rendered again', 'the edit that put the text in the editor asked for a render that the render already did');
}));

function countedSteps(history: unknown): number {
  let steps = 1;
  while (callMethod(history, 'has', [-steps]) === true) steps++;
  return steps;
}

function typingIn(studio: Studio): Typing {
  const editor = editorOf(studio);
  const history = studio.binding('editorHistory');
  return {
    typeAt(position, text) {
      editor.focus();
      editor.setSelectionRange(position, position);
      studio.type(text);
    },
    steps(start) {
      studio.call('setDocument', { text: start });
      return () => countedSteps(history);
    },
    undoAll() {
      const seen: string[] = [];
      while (callMethod(history, 'has', [-1]) === true) {
        studio.call('doUndo');
        seen.push(editor.value);
      }
      return seen;
    },
  };
}

const WORDS_TYPED_IN: readonly (readonly [string, number])[] = [['abc', 3], ['abc\n', 3], ['abc\n', 4], ['x\n\n', 1]];

function assertTypedLinesUndoOneByOne(typing: Typing, start: string): void {
  typing.steps(start);
  typing.typeAt(0, 'a\nb\nc');
  assert.deepStrictEqual(typing.undoAll(), [`a\nb\n${start}`, `a\nb${start}`, `a\n${start}`, `a${start}`, start], `undo after typing lines into ${JSON.stringify(start)}`);
}

function assertUndoGroupsTypingByWhatWasTyped(studio: Studio): void {
  const typing = typingIn(studio);
  for (const [start, position] of WORDS_TYPED_IN) {
    const count = typing.steps(start);
    typing.typeAt(position, 'hello');
    assert.strictEqual(count(), 2, `typing a word in ${JSON.stringify(start)} at ${position} must be one undo step, got ${count() - 1}`);
  }
  for (const start of ['', 'end\n']) assertTypedLinesUndoOneByOne(typing, start);
  const count = typing.steps('');
  typing.typeAt(0, 'ab cd');
  assert.strictEqual(count(), 3, 'a space starts the next undo step, so each typed word undoes on its own');
}

function highlightsOf(editor: HTMLTextAreaElement): number {
  return editor.closest('.st-editor')?.querySelectorAll('.st-find-hits span').length ?? 0;
}

function searchFor(studio: Studio, editor: HTMLTextAreaElement): readonly unknown[] {
  const { view, byId } = studio;
  studio.call('setDocument', { text: 'Foo foo\nfood FOO' });
  editor.setSelectionRange(0, 0);
  studio.call('openFind', true);
  inputById(studio, 'find-in').value = 'foo';
  byId('find-in').dispatchEvent(new view.InputEvent('input', { bubbles: true }));
  return [byId('find-cnt').textContent, editor.value.slice(editor.selectionStart, editor.selectionEnd), highlightsOf(editor)];
}

function stepThroughTheMatches(studio: Studio, editor: HTMLTextAreaElement): readonly unknown[] {
  const field = studio.byId('find-in');
  field.dispatchEvent(keydown(studio.view, { key: 'Enter' }));
  field.dispatchEvent(keydown(studio.view, { key: 'Enter', shiftKey: true }));
  field.dispatchEvent(keydown(studio.view, { key: 'Enter', shiftKey: true }));
  return [studio.byId('find-cnt').textContent, editor.selectionStart];
}

function matchTheCase(studio: Studio, editor: HTMLTextAreaElement): readonly unknown[] {
  studio.click(studio.byId('find-case'));
  const matched = [studio.byId('find-cnt').textContent, editor.selectionStart];
  studio.click(studio.byId('find-case'));
  return matched;
}

function replaceOne(studio: Studio, editor: HTMLTextAreaElement): readonly unknown[] {
  const replacement = inputById(studio, 'rep-in');
  replacement.value = 'bar';
  replacement.focus();
  studio.click(studio.byId('rep-one'));
  return [editor.value, studio.byId('find-cnt').textContent, studio.document.activeElement === replacement];
}

function replaceAllAndUndo(studio: Studio, editor: HTMLTextAreaElement): Pick<FoundAndReplaced, 'replacedAll' | 'undoneAtOnce'> {
  studio.click(studio.byId('rep-all'));
  const replacedAll = [editor.value, studio.byId('find-cnt').textContent, studio.byId('toast').textContent];
  studio.call('doUndo');
  return { replacedAll, undoneAtOnce: editor.value };
}

function findAndReplaceIn(studio: Studio): FoundAndReplaced {
  const editor = editorOf(studio);
  const all = searchFor(studio, editor);
  const wrapsBack = stepThroughTheMatches(studio, editor);
  const matchCase = matchTheCase(studio, editor);
  const replacedOne = replaceOne(studio, editor);
  const replaced = replaceAllAndUndo(studio, editor);
  studio.call('closeFind');
  const closed = highlightsOf(editor);
  const replacedToast = studio.call('uiText', 'toast.undoable', { action: studio.call('uiCount', 'toast.replaced', 3) });
  return { all, wrapsBack, matchCase, replacedOne, ...replaced, closed, replacedToast };
}

function assertFindAndReplaceRunOnTheEditorSearch(studio: Studio): void {
  const out = findAndReplaceIn(studio);
  assert.deepStrictEqual(out.all, ['1/4', 'Foo', 4], 'every match counts and is highlighted, and the one nearest the caret is selected');
  assert.deepStrictEqual(out.wrapsBack, ['4/4', 13], 'Enter goes to the next match, Shift+Enter back, wrapping around');
  assert.deepStrictEqual(out.matchCase, ['1/2', 4], 'Aa keeps only the matches of the same case');
  assert.deepStrictEqual(out.replacedOne, ['bar foo\nfood FOO', '1/3', true], 'Replace changes the current match and keeps the focus in the find bar');
  assert.deepStrictEqual(out.replacedAll, ['bar bar\nbard bar', '0/0', out.replacedToast]);
  assert.equal(out.undoneAtOnce, 'bar foo\nfood FOO', 'Replace All is one undo step');
  assert.equal(out.closed, 0, 'closing the find bar clears the highlights');
}

test('studio find and replace count select and replace the matches of the editor search', async () => withStudio({}, assertFindAndReplaceRunOnTheEditorSearch));

test('studio undo groups typing by what was typed not by how the document ends issue 82', async () => withStudio({}, assertUndoGroupsTypingByWhatWasTyped));
