import { showUiText, uiText } from './language.ts';
import { editor, markDirty, redoButton, showToast, statHist, undoButton } from './state.ts';

type HistoryStep = { v: string; s: number; e: number };

const HIST_MAX = 200;
const TYPING_STEP_JOIN_MS = 450;
let hist: HistoryStep[] = [];
let historyIndex = -1;
let lastTypeAt = 0;
let renderEditedText = (): void => {};

function renderEditedTextWith(renderer: () => void): void {
  renderEditedText = renderer;
}

function updateHistUI(): void {
  undoButton.disabled = historyIndex <= 0;
  redoButton.disabled = historyIndex < 0 || historyIndex >= hist.length - 1;
  showUiText(statHist, 'status.history', { step: historyIndex + 1, steps: hist.length });
}

function resetHistory(text: string): void {
  hist = [{ v: text, s: 0, e: 0 }];
  historyIndex = 0;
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
  if (historyIndex < hist.length - 1) hist = hist.slice(0, historyIndex + 1);
  hist.push(step);
  if (hist.length > HIST_MAX) hist.shift();
  historyIndex = hist.length - 1;
  lastTypeAt = now;
  updateHistUI();
}

function pushHistory(force = false): void {
  const step: HistoryStep = { v: editor.value, s: editor.selectionStart, e: editor.selectionEnd };
  const now = Date.now();
  const current = hist[historyIndex];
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

function applyEditorValue(newValue: string, label = ''): void {
  pushHistory(true);
  editor.value = newValue;
  editor.selectionStart = 0;
  editor.selectionEnd = 0;
  pushHistory(true);
  markDirty(true);
  renderEditedText();
  if (label) showToast(uiText('toast.undoable', { action: label }));
}

function showHistoryStep(): void {
  const step = hist[historyIndex];
  if (step === undefined) return;
  editor.value = step.v;
  editor.selectionStart = step.s;
  editor.selectionEnd = step.e;
  editor.focus();
  markDirty(true);
  updateHistUI();
  renderEditedText();
}

function doUndo(): void {
  if (historyIndex <= 0) return;
  historyIndex--;
  showHistoryStep();
  showToast(uiText('toast.undone'));
}

function doRedo(): void {
  if (historyIndex >= hist.length - 1) return;
  historyIndex++;
  showHistoryStep();
  showToast(uiText('toast.redone'));
}

undoButton.addEventListener('click', doUndo);
redoButton.addEventListener('click', doRedo);

export { HIST_MAX, TYPING_STEP_JOIN_MS, applyEditorValue, doRedo, doUndo, hist, historyIndex, lastTypeAt, pushHistory, renderEditedTextWith, resetHistory, textRemovedAndInsertedByEdit, updateHistUI };
