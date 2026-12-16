import { createReplaceAPI, editHistory, editorFromPlaceholder, insertText, numLines as countLinesUpTo } from '../../vendor/prism-code-editor/index.js';
import { taggedPageElement } from './schemas/page.ts';

type TextRange = readonly [start: number, end: number];

const EDITOR_HISTORY_LIMIT = 200;
const editorPlaceholder = taggedPageElement('textarea', 'ed');
const editorHistory = editHistory(EDITOR_HISTORY_LIMIT);
const editorView = editorFromPlaceholder(editorPlaceholder, { language: 'markdown', value: '', wordWrap: true, lineNumbers: false, class: 'st-editor' }, editorHistory);
const editor = editorView.textarea;
const editorSearch = createReplaceAPI(editorView);

for (const attribute of [...editorPlaceholder.attributes]) {
  if (attribute.name !== 'class') editor.setAttribute(attribute.name, attribute.value);
}
editorView.keyCommandMap['Escape'] = null;
editorSearch.container.classList.add('st-find-hits');

const editorLineOf = (position: number): number => countLinesUpTo(editor.value, 0, position);
const editorLineBox = (line: number): DOMRect | undefined => editorView.lines[line]?.getBoundingClientRect();

function editText(text: string, range: TextRange, selection: TextRange): void {
  insertText(editorView, text, range[0], range[1], selection[0], selection[1]);
}

function setEditorText(text: string): void {
  editorView.setOptions({ value: text });
  editorHistory.clear();
}

function scrollEditorToLine(line: number, share: number): void {
  const box = editorLineBox(line);
  if (box === undefined) return;
  const view = editorView.container;
  view.scrollTop = Math.max(0, view.scrollTop + box.top - view.getBoundingClientRect().top - view.clientHeight * share);
}

export { EDITOR_HISTORY_LIMIT, editText, editor, editorHistory, editorLineBox, editorLineOf, editorSearch, editorView, scrollEditorToLine, setEditorText };
