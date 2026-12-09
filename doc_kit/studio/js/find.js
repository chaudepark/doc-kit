// Zed / VS Code style in-file Find & Replace (⌘F / ⌥⌘F) and line jump
const findBar = document.getElementById('find-bar');
const findIn = document.getElementById('find-in');
const repIn = document.getElementById('rep-in');
const findCnt = document.getElementById('find-cnt');
const findCaseBtn = document.getElementById('find-case');
const findTogRep = document.getElementById('find-toggle-rep');

let findMatches = [];
let findCur = -1;
let findCase = false;

const editorLineHeight = () => appState.edFontSize * 1.8; // font: var(--ed-size)/1.8 in studio.css

// The top of the visual line a text offset is on, measured: long lines wrap, so a line number
// says little. A hidden copy of the editor (same class, width and scrollbar) holds the text before
// the offset; its height is where that line ends.
let edMeasure = null;
function editorLineTop(pos) {
  const lh = editorLineHeight();
  const guess = (ed.value.slice(0, pos).split('\n').length - 1) * lh;
  const host = ed.parentNode;
  if (!host || typeof getComputedStyle !== 'function') return guess;
  if (!edMeasure) {
    edMeasure = document.createElement('textarea');
    edMeasure.className = ed.className;
    edMeasure.tabIndex = -1;
    edMeasure.setAttribute('aria-hidden', 'true');
    Object.assign(edMeasure.style, { position: 'absolute', top: '0', left: '0', height: '0', visibility: 'hidden', pointerEvents: 'none' });
    host.appendChild(edMeasure);
  }
  edMeasure.style.width = ed.offsetWidth + 'px';
  edMeasure.style.overflowY = ed.scrollHeight > ed.clientHeight ? 'scroll' : 'hidden';
  edMeasure.value = ed.value.slice(0, pos) + '\u200b';
  const bottom = edMeasure.scrollHeight - (parseFloat(getComputedStyle(ed).paddingBottom) || 0);
  edMeasure.value = '';
  return Number.isFinite(bottom) && bottom > 0 ? bottom - lh : guess;
}

function scrollTextareaToOffset(pos) {
  ed.scrollTop = Math.max(0, editorLineTop(pos) - ed.clientHeight * 0.35);
}

function jumpToLine(lineNo) {
  const lines = ed.value.split('\n');
  const clamped = Math.max(1, Math.min(lineNo, lines.length));
  let offset = 0;
  for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
  ed.focus();
  ed.setSelectionRange(offset, offset + lines[clamped - 1].length);
  scrollTextareaToOffset(offset);
  updateCursorStats();
}

function refreshFindMatches(jump = true) {
  const q = findIn.value;
  findMatches = [];
  if (q) {
    const hay = findCase ? ed.value : ed.value.toLowerCase();
    const ndl = findCase ? q : q.toLowerCase();
    let idx = 0;
    while ((idx = hay.indexOf(ndl, idx)) !== -1) {
      findMatches.push([idx, idx + q.length]);
      idx += Math.max(1, q.length);
      if (findMatches.length >= 2000) break;
    }
  }
  if (!findMatches.length) {
    findCur = -1;
    findCnt.textContent = q ? '0/0' : '';
    return;
  }
  if (findCur < 0 || findCur >= findMatches.length) findCur = 0;
  findCnt.textContent = `${findCur + 1}/${findMatches.length}`;
  if (jump) selectFindMatch(findCur, false);
}

function selectFindMatch(i, focusEd = true) {
  if (!findMatches.length) return;
  findCur = (i + findMatches.length) % findMatches.length;
  const [s, e] = findMatches[findCur];
  findCnt.textContent = `${findCur + 1}/${findMatches.length}`;
  ed.setSelectionRange(s, e);
  scrollTextareaToOffset(s);
  updateCursorStats();
  if (focusEd) ed.focus();
}

function openFind(withReplace = false) {
  closeMenus();
  closeSlash();
  findBar.classList.add('open');
  findBar.classList.toggle('with-rep', withReplace);
  findTogRep.textContent = withReplace ? '▾' : '▸';
  const sel = ed.value.slice(ed.selectionStart, ed.selectionEnd);
  if (sel && !sel.includes('\n') && sel.length < 80) findIn.value = sel;
  findIn.focus();
  findIn.select();
  refreshFindMatches(true);
}

function closeFind() {
  findBar.classList.remove('open');
  ed.focus();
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
  ed.setRangeText(rep, s, e, 'select');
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
  applyEditorValue(ed.value.replace(re, () => rep), `${cnt} 件を置換しました`);
  refreshFindMatches(false);
});
