const HIST_MAX = 200;
const TYPING_STEP_JOIN_MS = 450;
let hist = [];
let histIdx = -1;
let lastTypeAt = 0;

function updateHistUI() {
  undoBtn.disabled = histIdx <= 0;
  redoBtn.disabled = histIdx < 0 || histIdx >= hist.length - 1;
  showUiText(statHist, 'status.history', { step: histIdx + 1, steps: hist.length });
}

function resetHistory(val) {
  hist = [{ v: val, s: 0, e: 0 }];
  histIdx = 0;
  lastTypeAt = 0;
  updateHistUI();
}

function textRemovedAndInsertedByEdit(before, after) {
  const n = Math.min(before.length, after.length);
  let p = 0;
  while (p < n && before[p] === after[p]) p++;
  let q = 0;
  while (q < n - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  return [before.slice(p, before.length - q), after.slice(p, after.length - q)];
}

function pushHistory(force = false) {
  const v = ed.value, s = ed.selectionStart, e = ed.selectionEnd, now = Date.now();
  const cur = hist[histIdx];
  if (cur && cur.v === v) { cur.s = s; cur.e = e; return; }
  if (joinsCurrentTypingStep(force, cur, v, now)) { cur.v = v; cur.s = s; cur.e = e; lastTypeAt = now; return; }
  if (histIdx < hist.length - 1) hist = hist.slice(0, histIdx + 1);
  hist.push({ v, s, e });
  if (hist.length > HIST_MAX) hist.shift();
  histIdx = hist.length - 1;
  lastTypeAt = now;
  updateHistUI();
}

function joinsCurrentTypingStep(force, cur, v, now) {
  if (force || !cur) return false;
  if (now - lastTypeAt >= TYPING_STEP_JOIN_MS) return false;
  const [removed, inserted] = textRemovedAndInsertedByEdit(cur.v, v);
  return removed.length + inserted.length <= 2 && !removed.includes('\n') && !inserted.includes('\n');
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
  if (label) showToast(ui('toast.undoable', { action: label }));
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
  showToast(ui('toast.undone'));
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
  showToast(ui('toast.redone'));
}

undoBtn.addEventListener('click', doUndo);
redoBtn.addEventListener('click', doRedo);
