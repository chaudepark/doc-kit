import { showUiText, ui } from './language.ts';
import { ed, markDirty, redoBtn, showToast, statHist, undoBtn } from './state.ts';

declare function render(): void;

type HistoryStep = { v: string; s: number; e: number };

const HIST_MAX = 200;
const TYPING_STEP_JOIN_MS = 450;
let hist: HistoryStep[] = [];
let histIdx = -1;
let lastTypeAt = 0;

function updateHistUI(): void {
  undoBtn.disabled = histIdx <= 0;
  redoBtn.disabled = histIdx < 0 || histIdx >= hist.length - 1;
  showUiText(statHist, 'status.history', { step: histIdx + 1, steps: hist.length });
}

function resetHistory(text: string): void {
  hist = [{ v: text, s: 0, e: 0 }];
  histIdx = 0;
  lastTypeAt = 0;
  updateHistUI();
}

function textRemovedAndInsertedByEdit(before: string, after: string): [string, string] {
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return [before.slice(head, before.length - tail), after.slice(head, after.length - tail)];
}

function joinsCurrentTypingStep(current: HistoryStep, text: string, now: number): boolean {
  if (now - lastTypeAt >= TYPING_STEP_JOIN_MS) return false;
  const [removed, inserted] = textRemovedAndInsertedByEdit(current.v, text);
  return removed.length + inserted.length <= 2 && !removed.includes('\n') && !inserted.includes('\n');
}

function keepSelection(current: HistoryStep, step: HistoryStep): void {
  current.s = step.s;
  current.e = step.e;
}

function joinTypingStep(current: HistoryStep, step: HistoryStep, now: number): void {
  Object.assign(current, step);
  lastTypeAt = now;
}

function addHistoryStep(step: HistoryStep, now: number): void {
  if (histIdx < hist.length - 1) hist = hist.slice(0, histIdx + 1);
  hist.push(step);
  if (hist.length > HIST_MAX) hist.shift();
  histIdx = hist.length - 1;
  lastTypeAt = now;
  updateHistUI();
}

function pushHistory(force = false): void {
  const step: HistoryStep = { v: ed.value, s: ed.selectionStart, e: ed.selectionEnd };
  const now = Date.now();
  const current = hist[histIdx];
  if (current && current.v === step.v) {
    keepSelection(current, step);
    return;
  }
  if (!force && current && joinsCurrentTypingStep(current, step.v, now)) {
    joinTypingStep(current, step, now);
    return;
  }
  addHistoryStep(step, now);
}

function applyEditorValue(newVal: string, label = ''): void {
  pushHistory(true);
  ed.value = newVal;
  ed.selectionStart = 0;
  ed.selectionEnd = 0;
  pushHistory(true);
  markDirty(true);
  render();
  if (label) showToast(ui('toast.undoable', { action: label }));
}

function showHistoryStep(): void {
  const step = hist[histIdx];
  if (step === undefined) return;
  ed.value = step.v;
  ed.selectionStart = step.s;
  ed.selectionEnd = step.e;
  ed.focus();
  markDirty(true);
  updateHistUI();
  render();
}

function doUndo(): void {
  if (histIdx <= 0) return;
  histIdx--;
  showHistoryStep();
  showToast(ui('toast.undone'));
}

function doRedo(): void {
  if (histIdx >= hist.length - 1) return;
  histIdx++;
  showHistoryStep();
  showToast(ui('toast.redone'));
}

undoBtn.addEventListener('click', doUndo);
redoBtn.addEventListener('click', doRedo);

export { HIST_MAX, TYPING_STEP_JOIN_MS, applyEditorValue, doRedo, doUndo, hist, histIdx, lastTypeAt, pushHistory, resetHistory, textRemovedAndInsertedByEdit, updateHistUI };
