import { showUiText, uiText } from './language.ts';
import { editor, editorHistory } from './editor.ts';
import { markDirty, redoButton, showToast, statHist, undoButton } from './state.ts';

let renderEditedText = (): void => {};

function renderEditedTextWith(renderer: () => void): void {
  renderEditedText = renderer;
}

function historyStepsToward(direction: number): number {
  let steps = 0;
  while (editorHistory.has(direction * (steps + 1))) steps++;
  return steps;
}

function updateHistUI(): void {
  const undoable = historyStepsToward(-1);
  const redoable = historyStepsToward(1);
  undoButton.disabled = undoable === 0;
  redoButton.disabled = redoable === 0;
  showUiText(statHist, 'status.history', { step: undoable + 1, steps: undoable + redoable + 1 });
}

function showHistoryStep(offset: number, toastKey: string): void {
  if (!editorHistory.has(offset)) return;
  editorHistory.go(offset);
  editor.focus();
  markDirty(true);
  updateHistUI();
  renderEditedText();
  showToast(uiText(toastKey));
}

const doUndo = (): void => showHistoryStep(-1, 'toast.undone');
const doRedo = (): void => showHistoryStep(1, 'toast.redone');

editor.addEventListener('input', updateHistUI);
undoButton.addEventListener('click', doUndo);
redoButton.addEventListener('click', doRedo);

export { doRedo, doUndo, renderEditedTextWith, updateHistUI };
