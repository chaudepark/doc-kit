import { uiCount, uiText } from './language.ts';
import { editor, editorSearch, scrollEditorToLine } from './editor.ts';
import { closeMenus } from './menus.ts';
import { pageElement, taggedPageElement } from './schemas/page.ts';
import { closeSlash } from './slash.ts';
import { showEditorIfReading, showToast } from './state.ts';
import { updateCursorStats } from './status.ts';

const findBar = pageElement('find-bar');
const findIn = taggedPageElement('input', 'find-in');
const repIn = taggedPageElement('input', 'rep-in');
const findCountEl = pageElement('find-cnt');
const findCaseButton = taggedPageElement('button', 'find-case');
const findToggleReplaceButton = taggedPageElement('button', 'find-toggle-rep');

let findCurrent = -1;
let findCase = false;
const JUMPED_LINE_SHARE_OF_THE_VIEW_ABOVE_IT = 0.35;
const FIND_SELECTION_MAX_LENGTH = 80;

function jumpToLine(lineNo: number): void {
  const lines = editor.value.split('\n');
  const clamped = Math.max(1, Math.min(lineNo, lines.length));
  const offset = lines.slice(0, clamped - 1).reduce((sum, line) => sum + line.length + 1, 0);
  showEditorIfReading();
  editor.focus();
  editor.setSelectionRange(offset, offset + (lines[clamped - 1] ?? '').length);
  scrollEditorToLine(clamped, JUMPED_LINE_SHARE_OF_THE_VIEW_ABOVE_IT);
  updateCursorStats();
}

const showFindPosition = (count: number): void => {
  findCountEl.textContent = `${findCurrent + 1}/${count}`;
};

function refreshFindMatches(jump = true): void {
  const query = findIn.value;
  editorSearch.search(query, findCase);
  const count = editorSearch.matches.length;
  if (!count) {
    findCurrent = -1;
    findCountEl.textContent = query ? '0/0' : '';
    return;
  }
  if (findCurrent < 0 || findCurrent >= count) findCurrent = editorSearch.closest();
  showFindPosition(count);
  if (jump) selectFindMatch(findCurrent, false);
}

function selectFindMatch(index: number, focusEditor = true): void {
  const count = editorSearch.matches.length;
  if (!count) return;
  findCurrent = (index + count) % count;
  showFindPosition(count);
  editorSearch.selectMatch(findCurrent);
  updateCursorStats();
  if (focusEditor) editor.focus();
}

function showReplaceRow(withReplace: boolean): void {
  findToggleReplaceButton.textContent = withReplace ? '▾' : '▸';
}

function showFindBar(withReplace: boolean): void {
  closeMenus();
  closeSlash();
  showEditorIfReading();
  findBar.classList.add('open');
  findBar.classList.toggle('with-rep', withReplace);
  showReplaceRow(withReplace);
}

function openFind(withReplace = false): void {
  showFindBar(withReplace);
  const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (selected && !selected.includes('\n') && selected.length < FIND_SELECTION_MAX_LENGTH) findIn.value = selected;
  findIn.focus();
  findIn.select();
  findCurrent = -1;
  refreshFindMatches(true);
}

function closeFind(): void {
  findBar.classList.remove('open');
  editorSearch.stopSearch();
  editor.focus();
}

function replaceKeepingFocus(replace: () => void): void {
  const focused = document.activeElement;
  replace();
  if (focused instanceof HTMLElement && focused !== editor) focused.focus();
}

function replaceCurrentMatch(): void {
  if (findCurrent < 0 || !editorSearch.matches.length) return;
  replaceKeepingFocus(() => {
    editorSearch.selectMatch(findCurrent);
    editorSearch.replace(repIn.value);
  });
  refreshFindMatches(true);
}

function replaceEveryMatch(): void {
  const count = editorSearch.matches.length;
  if (!findIn.value || !count) return;
  replaceKeepingFocus(() => editorSearch.replaceAll(repIn.value));
  showToast(uiText('toast.undoable', { action: uiCount('toast.replaced', count) }));
  refreshFindMatches(false);
}

function toggleReplaceRow(): void {
  const withReplace = findBar.classList.toggle('with-rep');
  showReplaceRow(withReplace);
  if (withReplace) repIn.focus();
}

function toggleMatchCase(): void {
  findCase = !findCase;
  findCaseButton.setAttribute('aria-pressed', findCase ? 'true' : 'false');
  findCaseButton.classList.toggle('st-tool-accent', findCase);
  refreshFindMatches(true);
}

function findAgainOnEdit(): void {
  findCurrent = -1;
  refreshFindMatches(true);
}

function stepOrCloseOnFindKey(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault();
    selectFindMatch(event.shiftKey ? findCurrent - 1 : findCurrent + 1, false);
    return;
  }
  closeFindOnEscape(event);
}

function closeFindOnEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closeFind();
}

findToggleReplaceButton.addEventListener('click', toggleReplaceRow);
findCaseButton.addEventListener('click', toggleMatchCase);
findIn.addEventListener('input', findAgainOnEdit);
findIn.addEventListener('keydown', stepOrCloseOnFindKey);
repIn.addEventListener('keydown', closeFindOnEscape);
taggedPageElement('button', 'find-prev').addEventListener('click', () => selectFindMatch(findCurrent - 1, false));
taggedPageElement('button', 'find-next').addEventListener('click', () => selectFindMatch(findCurrent + 1, false));
taggedPageElement('button', 'find-close').addEventListener('click', closeFind);
taggedPageElement('button', 'rep-one').addEventListener('click', replaceCurrentMatch);
taggedPageElement('button', 'rep-all').addEventListener('click', replaceEveryMatch);

export { closeFind, findBar, findIn, jumpToLine, openFind, refreshFindMatches, repIn, replaceCurrentMatch, replaceEveryMatch, selectFindMatch };
