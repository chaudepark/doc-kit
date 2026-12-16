import { editText, editor } from './editor.ts';
import { renderSoon } from './preview.ts';
import { checkSlashTrigger, handledKeyInOpenSlashMenu } from './slash.ts';
import { markDirty, slashMenu } from './state.ts';
import { updateCursorStats } from './status.ts';

type ListEdit = { readonly text: string; readonly from: number };

const INDENT = '  ';
const EMPTY_LIST_ITEM = /^(\s*)(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s*$/;

let tabLeavesTheEditor = false;

function replaceSelectedLinesForTab(outdent: boolean, start: number, end: number): void {
  const lineStart = editor.value.lastIndexOf('\n', start - 1) + 1;
  const indentEachLine = outdent || (start !== end && editor.value.slice(start, end).includes('\n'));
  if (!indentEachLine) {
    editText(INDENT, [start, end], [start + INDENT.length, start + INDENT.length]);
    return;
  }
  const lines = editor.value.slice(lineStart, end);
  const changed = outdent ? lines.replace(/^ {2}/gm, '') : lines.replace(/^/gm, INDENT);
  editText(changed, [lineStart, end], [lineStart, lineStart + changed.length]);
}

function indentOrOutdentWithTabUnlessLeavingEditor(event: KeyboardEvent, tabLeavesEditorAfterEscape: boolean): void {
  if (tabLeavesEditorAfterEscape) return;
  event.preventDefault();
  replaceSelectedLinesForTab(event.shiftKey, editor.selectionStart, editor.selectionEnd);
}

const isPlainEnterWithCollapsedSelection = (event: KeyboardEvent): boolean => event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && editor.selectionStart === editor.selectionEnd;

function checkboxContinuation(line: string): string | undefined {
  const checkbox = /^(\s*[-*+]\s+)\[[ xX]\]\s+/.exec(line);
  return checkbox ? '\n' + (checkbox[1] ?? '') + '[ ] ' : undefined;
}

function bulletContinuation(line: string): string | undefined {
  const bullet = /^(\s*[-*+]\s+)/.exec(line);
  return bullet ? '\n' + (bullet[1] ?? '') : undefined;
}

function numberedContinuation(line: string): string | undefined {
  const numbered = /^(\s*)(\d+)([.)]\s+)/.exec(line);
  return numbered ? `\n${numbered[1] ?? ''}${Number(numbered[2]) + 1}${numbered[3] ?? ''}` : undefined;
}

function markdownListEditOnEnter(line: string, lineStart: number, caret: number): ListEdit | null {
  if (EMPTY_LIST_ITEM.test(line)) return { text: '', from: lineStart };
  const continuation = checkboxContinuation(line) ?? bulletContinuation(line) ?? numberedContinuation(line);
  return continuation === undefined ? null : { text: continuation, from: caret };
}

function continueOrEndMarkdownListOnEnter(event: KeyboardEvent): void {
  const caret = editor.selectionStart;
  const lineStart = editor.value.lastIndexOf('\n', caret - 1) + 1;
  const edit = markdownListEditOnEnter(editor.value.slice(lineStart, caret), lineStart, caret);
  if (!edit) return;
  event.preventDefault();
  const end = edit.from + edit.text.length;
  editText(edit.text, [edit.from, caret], [end, end]);
}

function editAfterAKey(event: KeyboardEvent): void {
  const tabLeavesEditorAfterEscape = tabLeavesTheEditor;
  tabLeavesTheEditor = false;
  if (slashMenu.classList.contains('open') && handledKeyInOpenSlashMenu(event)) return;
  if (event.key === 'Escape') {
    tabLeavesTheEditor = true;
    return;
  }
  if (event.key === 'Tab') {
    indentOrOutdentWithTabUnlessLeavingEditor(event, tabLeavesEditorAfterEscape);
    return;
  }
  if (isPlainEnterWithCollapsedSelection(event)) continueOrEndMarkdownListOnEnter(event);
}

function noteTheEdit(): void {
  markDirty(true);
  checkSlashTrigger();
  updateCursorStats();
  renderSoon();
}

function noteTheCaretMoved(): void {
  updateCursorStats();
  checkSlashTrigger();
}

editor.addEventListener('input', noteTheEdit);
editor.addEventListener('keyup', updateCursorStats);
editor.addEventListener('click', noteTheCaretMoved);
editor.addEventListener('keydown', editAfterAKey);

export { continueOrEndMarkdownListOnEnter, editAfterAKey, markdownListEditOnEnter, replaceSelectedLinesForTab };
