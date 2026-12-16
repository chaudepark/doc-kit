import { uiText } from './language.ts';
import { datasetOf, pageElement } from './schemas/page.ts';
import { saveEditorFontSize } from './schemas/settings.ts';
import { editor, editorLineBox, editorLineOf, editorView } from './editor.ts';
import { appState, docBody, docButton, docPop, showToast } from './state.ts';

type EditorWarning = { readonly line: number; readonly message: string };
type EditorPoint = { readonly x: number; readonly y: number };

const edTip = pageElement('ed-tip');
const WARNED_LINE_CLASS = 'st-ed-warn';

let editorWarningsByLine = new Map<number, string[]>();
let warnedLines: Element[] = [];
let jumpToLineOfFinding: (line: number) => void = () => {};

function jumpToLinesOfFindingsWith(jump: (line: number) => void): void {
  jumpToLineOfFinding = jump;
}

function warningsByLine(warnings: Iterable<EditorWarning>): Map<number, string[]> {
  const byLine = new Map<number, string[]>();
  for (const { line, message } of warnings) {
    const messages = byLine.get(line) ?? [];
    messages.push(message);
    byLine.set(line, messages);
  }
  return byLine;
}

function underlineWarnedLines(): void {
  warnedLines.forEach(line => line.classList.remove(WARNED_LINE_CLASS));
  warnedLines = [...editorWarningsByLine.keys()].flatMap(line => editorView.lines[line] ?? []);
  warnedLines.forEach(line => line.classList.add(WARNED_LINE_CLASS));
}

function markWarningsInEditor(warnings: Iterable<EditorWarning>): void {
  editorWarningsByLine = warningsByLine(warnings);
  hideEditorTip();
  underlineWarnedLines();
}

const cssPixels = (amount: number): string => `${amount}px`;
const boxHolds = (box: DOMRect, point: EditorPoint): boolean => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;

function warnedLineUnder(point: EditorPoint): number {
  for (const line of editorWarningsByLine.keys()) {
    const box = editorLineBox(line);
    if (box !== undefined && boxHolds(box, point)) return line;
  }
  return 0;
}

function setEditorZoom(delta: number): void {
  appState.edFontSize = delta === 0 ? 14.4 : Math.max(11, Math.min(24, Math.round((appState.edFontSize + delta) * 10) / 10));
  document.documentElement.style.setProperty('--ed-size', appState.edFontSize + 'px');
  saveEditorFontSize(String(appState.edFontSize));
  showToast(uiText('toast.editorSize', { size: Math.round(appState.edFontSize) }));
}

function placeEditorTip(line: number, left: number, top: number): void {
  edTip.textContent = (editorWarningsByLine.get(line) ?? []).join('\n');
  edTip.hidden = false;
  edTip.style.left = cssPixels(Math.max(8, Math.min(left + 12, window.innerWidth - edTip.offsetWidth - 8)));
  edTip.style.top = cssPixels(top + 18);
}

function showEditorTipAt(event: MouseEvent): void {
  const line = warnedLineUnder({ x: event.clientX, y: event.clientY });
  if (!line) {
    hideEditorTip();
    return;
  }
  placeEditorTip(line, event.clientX, event.clientY);
}

const KEYS_THAT_MOVE_THE_CARET = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const caretLine = (): number => editorLineOf(editor.selectionStart);

function showEditorTipAtCaretLine(): void {
  const line = caretLine();
  const box = editorWarningsByLine.has(line) ? editorLineBox(line) : undefined;
  if (box === undefined) {
    hideEditorTip();
    return;
  }
  placeEditorTip(line, box.left, box.bottom);
}

function showEditorTipAfterCaretKey(event: KeyboardEvent): void {
  if (KEYS_THAT_MOVE_THE_CARET.has(event.key)) showEditorTipAtCaretLine();
}

function jumpToFindingLine(event: Event): void {
  const line = Number(datasetOf(event.target)?.['line']);
  if (!line) return;
  docPop.classList.remove('open');
  docButton.setAttribute('aria-expanded', 'false');
  jumpToLineOfFinding(line);
  showEditorTipAtCaretLine();
}

function hideEditorTip(): void {
  edTip.hidden = true;
}

editorView.on('update', underlineWarnedLines);
editorView.container.addEventListener('scroll', hideEditorTip);
editorView.container.addEventListener('mousemove', showEditorTipAt);
editorView.container.addEventListener('mouseleave', hideEditorTip);
editor.addEventListener('keydown', hideEditorTip);
editor.addEventListener('keyup', showEditorTipAfterCaretKey);
docBody.addEventListener('click', jumpToFindingLine);

export { KEYS_THAT_MOVE_THE_CARET, WARNED_LINE_CLASS, caretLine, cssPixels, edTip, editorWarningsByLine, hideEditorTip, jumpToFindingLine, jumpToLinesOfFindingsWith, markWarningsInEditor, placeEditorTip, setEditorZoom, showEditorTipAfterCaretKey, showEditorTipAt, showEditorTipAtCaretLine, warnedLineUnder, warningsByLine };
