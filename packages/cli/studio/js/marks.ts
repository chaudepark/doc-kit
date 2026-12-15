import { ui } from './language.ts';
import { datasetOf, pageElement } from './schemas/page.ts';
import { saveEditorFontSize } from './schemas/settings.ts';
import { appState, docBody, docBtn, docPop, ed, esc, showToast } from './state.ts';

declare function jumpToLine(lineNo: number): void;

type EditorWarning = { readonly line: number; readonly message: string };
type EditorMark = { readonly line: number; readonly rects: readonly DOMRect[] };
type EditorPoint = { readonly x: number; readonly y: number };

const edMarks = pageElement('ed-marks');
const edMarksText = pageElement('ed-marks-text');
const edTip = pageElement('ed-tip');

const EDITOR_TEXT_LAYOUT_PROPERTIES = [
  'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontStretch', 'fontVariant', 'fontKerning', 'fontFeatureSettings', 'fontVariationSettings',
  'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform', 'textRendering', 'direction',
  'whiteSpace', 'overflowWrap', 'wordBreak', 'lineBreak', 'hyphens',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
] as const;
let editorWarningsByLine = new Map<number, string[]>();

function warningsByLine(warnings: Iterable<EditorWarning>): Map<number, string[]> {
  const byLine = new Map<number, string[]>();
  for (const { line, message } of warnings) {
    const messages = byLine.get(line) ?? [];
    messages.push(message);
    byLine.set(line, messages);
  }
  return byLine;
}

function markedEditorLine(text: string, line: number): string {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  if (end <= start) return `<span class="st-ed-warn" data-line="${line}">${esc(text)}</span>`;
  return `${esc(text.slice(0, start))}<span class="st-ed-warn" data-line="${line}">${esc(text.slice(start, end))}</span>${esc(text.slice(end))}`;
}

function editorMarksHtml(value: string, byLine: ReadonlyMap<number, readonly string[]>): string {
  const lines = value.split('\n');
  const last = Math.min(lines.length, Math.max(0, ...byLine.keys()));
  return lines.slice(0, last).map((text, index) => (byLine.has(index + 1) ? markedEditorLine(text, index + 1) : esc(text))).join('\n');
}

const cssPixels = (amount: number): string => `${amount}px`;
const editorMarksTransform = (box: HTMLElement): string => `translate(${cssPixels(-box.scrollLeft)}, ${cssPixels(-box.scrollTop)})`;

function editorMirrorLayout(style: CSSStyleDeclaration, box: HTMLElement): { frame: Record<string, string>; text: Record<string, string> } {
  const text = Object.fromEntries(EDITOR_TEXT_LAYOUT_PROPERTIES.map(name => [name, style[name]]));
  return {
    frame: { left: cssPixels(box.offsetLeft + box.clientLeft), top: cssPixels(box.offsetTop + box.clientTop), width: cssPixels(box.clientWidth), height: cssPixels(box.clientHeight) },
    text: Object.assign(text, { boxSizing: 'border-box', width: cssPixels(box.clientWidth), margin: '0', border: '0', transform: editorMarksTransform(box) }),
  };
}

function rectUnderPointer(rect: DOMRect, point: EditorPoint, lineHeight: number): boolean {
  const reach = Math.max(0, (lineHeight - rect.height) / 2);
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top - reach && point.y <= rect.bottom + reach;
}

function lineUnderPointer(marks: readonly EditorMark[], ...[pointerX, pointerY, lineHeight]: [pointerX: number, pointerY: number, lineHeight: number]): number {
  const point = { x: pointerX, y: pointerY };
  for (const { line, rects } of marks) {
    if (rects.some(rect => rectUnderPointer(rect, point, lineHeight))) return line;
  }
  return 0;
}

function markWarningsInEditor(warnings: Iterable<EditorWarning>): void {
  editorWarningsByLine = warningsByLine(warnings);
  hideEditorTip();
  edMarks.hidden = editorWarningsByLine.size === 0;
  edMarksText.innerHTML = editorMarksHtml(ed.value, editorWarningsByLine);
  layoutEditorMarks();
}

function layoutEditorMarks(): void {
  if (edMarks.hidden || typeof getComputedStyle !== 'function') return;
  const layout = editorMirrorLayout(getComputedStyle(ed), ed);
  Object.assign(edMarks.style, layout.frame);
  Object.assign(edMarksText.style, layout.text);
}

function setEditorZoom(delta: number): void {
  appState.edFontSize = delta === 0 ? 14.4 : Math.max(11, Math.min(24, Math.round((appState.edFontSize + delta) * 10) / 10));
  document.documentElement.style.setProperty('--ed-size', appState.edFontSize + 'px');
  layoutEditorMarks();
  saveEditorFontSize(String(appState.edFontSize));
  showToast(ui('toast.editorSize', { size: Math.round(appState.edFontSize) }));
}

function followEditorScrollWithMarks(): void {
  hideEditorTip();
  if (!edMarks.hidden) edMarksText.style.transform = editorMarksTransform(ed);
}

function marksInEditor(): EditorMark[] {
  return [...edMarksText.querySelectorAll<HTMLElement>('.st-ed-warn')].map(span => ({ line: Number(span.dataset['line']), rects: [...span.getClientRects()] }));
}

function placeEditorTip(line: number, left: number, top: number): void {
  edTip.textContent = (editorWarningsByLine.get(line) ?? []).join('\n');
  edTip.hidden = false;
  edTip.style.left = cssPixels(Math.max(8, Math.min(left + 12, window.innerWidth - edTip.offsetWidth - 8)));
  edTip.style.top = cssPixels(top + 18);
}

function showEditorTipAt(event: MouseEvent): void {
  if (edMarks.hidden || typeof getComputedStyle !== 'function') return;
  const line = lineUnderPointer(marksInEditor(), event.clientX, event.clientY, parseFloat(getComputedStyle(ed).lineHeight) || 0);
  if (!line) {
    hideEditorTip();
    return;
  }
  placeEditorTip(line, event.clientX, event.clientY);
}

const KEYS_THAT_MOVE_THE_CARET = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const caretLine = (): number => ed.value.slice(0, ed.selectionStart).split('\n').length;

function showEditorTipAtCaretLine(): void {
  if (edMarks.hidden) return;
  const line = caretLine();
  const rect = marksInEditor().find(mark => mark.line === line)?.rects[0];
  if (!rect) {
    hideEditorTip();
    return;
  }
  placeEditorTip(line, rect.left, rect.bottom);
}

function showEditorTipAfterCaretKey(event: KeyboardEvent): void {
  if (KEYS_THAT_MOVE_THE_CARET.has(event.key)) showEditorTipAtCaretLine();
}

function jumpToFindingLine(event: Event): void {
  const line = Number(datasetOf(event.target)?.['line']);
  if (!line) return;
  docPop.classList.remove('open');
  docBtn.setAttribute('aria-expanded', 'false');
  jumpToLine(line);
  showEditorTipAtCaretLine();
}

function hideEditorTip(): void {
  edTip.hidden = true;
}

ed.addEventListener('scroll', followEditorScrollWithMarks);
ed.addEventListener('mousemove', showEditorTipAt);
ed.addEventListener('mouseleave', hideEditorTip);
ed.addEventListener('keydown', hideEditorTip);
ed.addEventListener('keyup', showEditorTipAfterCaretKey);
docBody.addEventListener('click', jumpToFindingLine);
if (typeof ResizeObserver === 'function') new ResizeObserver(layoutEditorMarks).observe(ed);

export { EDITOR_TEXT_LAYOUT_PROPERTIES, KEYS_THAT_MOVE_THE_CARET, caretLine, cssPixels, edMarks, edMarksText, edTip, editorMarksHtml, editorMarksTransform, editorMirrorLayout, editorWarningsByLine, followEditorScrollWithMarks, hideEditorTip, jumpToFindingLine, layoutEditorMarks, lineUnderPointer, markWarningsInEditor, markedEditorLine, marksInEditor, placeEditorTip, setEditorZoom, showEditorTipAfterCaretKey, showEditorTipAt, showEditorTipAtCaretLine, warningsByLine };
