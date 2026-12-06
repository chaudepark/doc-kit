// Custom 200-step Undo / Redo history engine (survives toolbar, slash, preset, and Confluence actions)
const HIST_MAX = 200;
let hist = [];
let histIdx = -1;
let lastTypeAt = 0;

function updateHistUI() {
  undoBtn.disabled = histIdx <= 0;
  redoBtn.disabled = histIdx < 0 || histIdx >= hist.length - 1;
  statHist.textContent = `履歴 ${histIdx + 1}/${hist.length}`;
}

function resetHistory(val) {
  hist = [{ v: val, s: 0, e: 0 }];
  histIdx = 0;
  lastTypeAt = 0;
  updateHistUI();
}

function pushHistory(force = false) {
  const v = ed.value, s = ed.selectionStart, e = ed.selectionEnd, now = Date.now();
  const cur = hist[histIdx];
  if (cur && cur.v === v) { cur.s = s; cur.e = e; return; }
  if (!force && cur && (now - lastTypeAt) < 450 && Math.abs(v.length - cur.v.length) <= 2 && !v.endsWith('\n')) {
    cur.v = v; cur.s = s; cur.e = e; lastTypeAt = now; return;
  }
  if (histIdx < hist.length - 1) hist = hist.slice(0, histIdx + 1);
  hist.push({ v, s, e });
  if (hist.length > HIST_MAX) hist.shift();
  histIdx = hist.length - 1;
  lastTypeAt = now;
  updateHistUI();
}

function applyEditorValue(newVal, label = '', selStart = null, selEnd = null) {
  pushHistory(true);
  ed.value = newVal;
  const s = selStart == null ? 0 : selStart;
  const e = selEnd == null ? s : selEnd;
  ed.selectionStart = s;
  ed.selectionEnd = e;
  pushHistory(true);
  markDirty(true);
  render();
  if (label) showToast(label + '（⌘Z で元に戻せます）');
}

function doUndo() {
  if (histIdx <= 0) return;
  histIdx--;
  const st = hist[histIdx];
  ed.value = st.v;
  ed.selectionStart = st.s;
  ed.selectionEnd = st.e;
  ed.focus();
  markDirty(true);
  updateHistUI();
  render();
  showToast('元に戻しました ↶');
}

function doRedo() {
  if (histIdx >= hist.length - 1) return;
  histIdx++;
  const st = hist[histIdx];
  ed.value = st.v;
  ed.selectionStart = st.s;
  ed.selectionEnd = st.e;
  ed.focus();
  markDirty(true);
  updateHistUI();
  render();
  showToast('やり直しました ↷');
}

undoBtn.addEventListener('click', doUndo);
redoBtn.addEventListener('click', doRedo);
