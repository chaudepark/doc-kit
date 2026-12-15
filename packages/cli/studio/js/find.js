const findBar = document.getElementById('find-bar');
const findIn = document.getElementById('find-in');
const repIn = document.getElementById('rep-in');
const findCnt = document.getElementById('find-cnt');
const findCaseBtn = document.getElementById('find-case');
const findTogRep = document.getElementById('find-toggle-rep');

let findMatches = [];
let findCur = -1;
let findCase = false;
const FIND_MATCH_LIMIT = 2000;
const EDITOR_LINE_HEIGHT_PER_FONT_SIZE_IN_STUDIO_CSS = 1.8;

const editorLineHeight = () => appState.edFontSize * EDITOR_LINE_HEIGHT_PER_FONT_SIZE_IN_STUDIO_CSS;

let hiddenEditorCopyMeasuringWrappedLines = null;
function editorLineTop(pos) {
  const lh = editorLineHeight();
  const topCountingUnwrappedLines = (editor.value.slice(0, pos).split('\n').length - 1) * lh;
  const host = editor.parentNode;
  if (!host || typeof getComputedStyle !== 'function') return topCountingUnwrappedLines;
  const measure = hiddenEditorCopyIn(host);
  measure.style.width = editor.offsetWidth + 'px';
  measure.style.overflowY = editor.scrollHeight > editor.clientHeight ? 'scroll' : 'hidden';
  measure.value = editor.value.slice(0, pos) + '\u200b';
  const bottomOfLineAtPos = measure.scrollHeight - (parseFloat(getComputedStyle(editor).paddingBottom) || 0);
  measure.value = '';
  return Number.isFinite(bottomOfLineAtPos) && bottomOfLineAtPos > 0 ? bottomOfLineAtPos - lh : topCountingUnwrappedLines;
}

function hiddenEditorCopyIn(host) {
  if (hiddenEditorCopyMeasuringWrappedLines) return hiddenEditorCopyMeasuringWrappedLines;
  const copy = document.createElement('textarea');
  copy.className = editor.className;
  copy.tabIndex = -1;
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, { position: 'absolute', top: '0', left: '0', height: '0', visibility: 'hidden', pointerEvents: 'none' });
  host.appendChild(copy);
  hiddenEditorCopyMeasuringWrappedLines = copy;
  return copy;
}

function scrollTextareaToOffset(pos) {
  editor.scrollTop = Math.max(0, editorLineTop(pos) - editor.clientHeight * 0.35);
}

function jumpToLine(lineNo) {
  const lines = editor.value.split('\n');
  const clamped = Math.max(1, Math.min(lineNo, lines.length));
  let offset = 0;
  for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
  showEditorIfReading();
  editor.focus();
  editor.setSelectionRange(offset, offset + lines[clamped - 1].length);
  scrollTextareaToOffset(offset);
  updateCursorStats();
}

function refreshFindMatches(jump = true) {
  const q = findIn.value;
  findMatches = findMatchRanges(q);
  if (!findMatches.length) {
    findCur = -1;
    findCnt.textContent = q ? '0/0' : '';
    return;
  }
  if (findCur < 0 || findCur >= findMatches.length) findCur = 0;
  findCnt.textContent = `${findCur + 1}/${findMatches.length}`;
  if (jump) selectFindMatch(findCur, false);
}

function findMatchRanges(q) {
  const ranges = [];
  if (!q) return ranges;
  const hay = findCase ? editor.value : editor.value.toLowerCase();
  const ndl = findCase ? q : q.toLowerCase();
  let idx = hay.indexOf(ndl, 0);
  while (idx !== -1) {
    ranges.push([idx, idx + q.length]);
    if (ranges.length >= FIND_MATCH_LIMIT) break;
    idx = hay.indexOf(ndl, idx + Math.max(1, q.length));
  }
  return ranges;
}

function selectFindMatch(i, focusEd = true) {
  if (!findMatches.length) return;
  findCur = (i + findMatches.length) % findMatches.length;
  const [s, e] = findMatches[findCur];
  findCnt.textContent = `${findCur + 1}/${findMatches.length}`;
  editor.setSelectionRange(s, e);
  scrollTextareaToOffset(s);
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
  refreshFindMatches(true);
}

function closeFind() {
  findBar.classList.remove('open');
  editor.focus();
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
findIn.addEventListener('input', () => { findCur = 0; refreshFindMatches(true); });
findIn.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (e.key === 'Enter') { e.preventDefault(); selectFindMatch(e.shiftKey ? findCur - 1 : findCur + 1, false); }
  else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
repIn.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
document.getElementById('find-prev').addEventListener('click', () => selectFindMatch(findCur - 1, false));
document.getElementById('find-next').addEventListener('click', () => selectFindMatch(findCur + 1, false));
document.getElementById('find-close').addEventListener('click', closeFind);
document.getElementById('rep-one').addEventListener('click', () => {
  if (!findMatches.length || findCur < 0) return;
  const [s, e] = findMatches[findCur], rep = repIn.value;
  pushHistory(true);
  editor.setRangeText(rep, s, e, 'select');
  pushHistory(true);
  markDirty(true);
  render();
  refreshFindMatches(true);
});
document.getElementById('rep-all').addEventListener('click', () => {
  const q = findIn.value;
  if (!q || !findMatches.length) return;
  const rep = repIn.value, cnt = findMatches.length;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), findCase ? 'g' : 'gi');
  applyEditorValue(editor.value.replace(re, () => rep), uiCount('toast.replaced', cnt));
  refreshFindMatches(false);
});
