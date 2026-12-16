const findBar = document.getElementById('find-bar');
const findIn = document.getElementById('find-in');
const repIn = document.getElementById('rep-in');
const findCnt = document.getElementById('find-cnt');
const findCaseBtn = document.getElementById('find-case');
const findTogRep = document.getElementById('find-toggle-rep');

let findCur = -1;
let findCase = false;
const JUMPED_LINE_SHARE_OF_THE_VIEW_ABOVE_IT = 0.35;

function jumpToLine(lineNo) {
  const lines = editor.value.split('\n');
  const clamped = Math.max(1, Math.min(lineNo, lines.length));
  let offset = 0;
  for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
  showEditorIfReading();
  editor.focus();
  editor.setSelectionRange(offset, offset + lines[clamped - 1].length);
  scrollEditorToLine(clamped, JUMPED_LINE_SHARE_OF_THE_VIEW_ABOVE_IT);
  updateCursorStats();
}

function refreshFindMatches(jump = true) {
  const q = findIn.value;
  editorSearch.search(q, findCase);
  const count = editorSearch.matches.length;
  if (!count) {
    findCur = -1;
    findCnt.textContent = q ? '0/0' : '';
    return;
  }
  if (findCur < 0 || findCur >= count) findCur = editorSearch.closest();
  findCnt.textContent = `${findCur + 1}/${count}`;
  if (jump) selectFindMatch(findCur, false);
}

function selectFindMatch(i, focusEd = true) {
  const count = editorSearch.matches.length;
  if (!count) return;
  findCur = (i + count) % count;
  findCnt.textContent = `${findCur + 1}/${count}`;
  editorSearch.selectMatch(findCur);
  updateCursorStats();
  if (focusEd) editor.focus();
}

function openFind(withReplace = false) {
  closeMenus();
  closeSlash();
  showEditorIfReading();
  findBar.classList.add('open');
  findBar.classList.toggle('with-rep', withReplace);
  findTogRep.textContent = withReplace ? '▾' : '▸';
  const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (sel && !sel.includes('\n') && sel.length < 80) findIn.value = sel;
  findIn.focus();
  findIn.select();
  findCur = -1;
  refreshFindMatches(true);
}

function closeFind() {
  findBar.classList.remove('open');
  editorSearch.stopSearch();
  editor.focus();
}

function replaceKeepingFocus(replace) {
  const focused = document.activeElement;
  replace();
  if (focused && focused !== editor && typeof focused.focus === 'function') focused.focus();
}

function replaceCurrentMatch() {
  if (findCur < 0 || !editorSearch.matches.length) return;
  replaceKeepingFocus(() => {
    editorSearch.selectMatch(findCur);
    editorSearch.replace(repIn.value);
  });
  refreshFindMatches(true);
}

function replaceEveryMatch() {
  const cnt = editorSearch.matches.length;
  if (!findIn.value || !cnt) return;
  replaceKeepingFocus(() => editorSearch.replaceAll(repIn.value));
  showToast(uiText('toast.undoable', { action: uiCount('toast.replaced', cnt) }));
  refreshFindMatches(false);
}

findTogRep.addEventListener('click', () => {
  const w = findBar.classList.toggle('with-rep');
  findTogRep.textContent = w ? '▾' : '▸';
  if (w) repIn.focus();
});
findCaseBtn.addEventListener('click', () => {
  findCase = !findCase;
  findCaseBtn.setAttribute('aria-pressed', findCase ? 'true' : 'false');
  findCaseBtn.classList.toggle('st-tool-accent', findCase);
  refreshFindMatches(true);
});
findIn.addEventListener('input', () => { findCur = -1; refreshFindMatches(true); });
findIn.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); selectFindMatch(e.shiftKey ? findCur - 1 : findCur + 1, false); }
  else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
repIn.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
document.getElementById('find-prev').addEventListener('click', () => selectFindMatch(findCur - 1, false));
document.getElementById('find-next').addEventListener('click', () => selectFindMatch(findCur + 1, false));
document.getElementById('find-close').addEventListener('click', closeFind);
document.getElementById('rep-one').addEventListener('click', replaceCurrentMatch);
document.getElementById('rep-all').addEventListener('click', replaceEveryMatch);
