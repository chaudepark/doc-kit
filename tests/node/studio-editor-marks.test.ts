import assert from 'node:assert/strict';
import type { DOMRect, HTMLDivElement } from 'happy-dom';
import { beforeAll, describe, test, vitest } from 'vitest';
import { read } from './compiler-spec-support.ts';
import { fieldOfEach, liveRecord } from './schemas/studio-values.ts';
import { type Studio, withStudio } from './studio-dom.ts';
import { editorOf } from './studio-fields.ts';

type MarkedLine = readonly [line: number, text: string];

interface Tip {
  readonly hidden: boolean;
  readonly text: string;
  readonly left?: string;
  readonly top?: string;
}

interface EditorMarks {
  readonly warnings: unknown;
  readonly marked: MarkedLine[];
  readonly byLine: unknown;
  readonly afterALineAbove: MarkedLine[];
  readonly afterTheNextCompile: MarkedLine[];
}

interface TipFollowing {
  readonly tipOverAMark: Tip;
  readonly tipAwayFromMarks: boolean;
  readonly tipHiddenByAScroll: boolean;
  readonly tipAtTheCaretLine: Tip;
  readonly tipWhileTyping: boolean;
  readonly tipOffTheMarkedLines: boolean;
  readonly cleared: { readonly marked: MarkedLine[]; readonly tipHidden: boolean };
}

const STUDIO_JS_DIR = 'packages/cli/studio/js';
const EDITOR_TEXT_LINES = ['---', 'toc: maybe', '---', '  - item  <b>&amp;', '\tTab\t![x](/x.png)', '## 長い行です ![y](../y.png)', '', ':::nope', 'x', ':::', 'after'];
const WARNED_LINE_BOX = [40, 140, 260, 17] as const;

function assertTheEditorSourcesWireTheMarks(): void {
  assert.match(read(`${STUDIO_JS_DIR}/preview.ts`), /const compiled = compileMd\(editor\.value[^\n]*\n(?:.*\n)*?  markWarningsInEditor\(\[\.\.\.compiled\.warnings, \.\.\.updateDoctor\(editor\.value\)\]\);/, 'Doctor findings are underlined like compile warnings');
  assert.match(read('packages/cli/studio/index.html'), /id="ed-tip" role="tooltip" aria-live="polite" hidden>/, 'a screen reader hears the reason when the caret reaches a marked line');
  assert.ok(!read(`${STUDIO_JS_DIR}/editor-keys.ts`).includes('markWarningsInEditor'), 'marks follow a compile, not a keystroke');
  assert.match(read('packages/cli/studio/styles/studio.css'), /\.st-editor \.st-ed-warn \{[^}]*text-decoration: underline wavy var\(--warn\)/);
}

const warnedLinesIn = ({ document }: Studio): MarkedLine[] => [...document.querySelectorAll('.pce-line')]
  .map((line, index) => [index + 1, line] as const)
  .filter(([, line]) => line.classList.contains('st-ed-warn'))
  .map(([index, line]) => [index, line.textContent.replace(/\n$/, '')] as const);

const compiledWarnings = (studio: Studio, text: string): unknown => liveRecord(studio.call('compileMd', text), 'compileMd')['warnings'];

function marksAfterALineAbove(studio: Studio): Pick<EditorMarks, 'afterALineAbove' | 'afterTheNextCompile'> {
  const firstLine = EDITOR_TEXT_LINES[0]?.length ?? 0;
  editorOf(studio).setSelectionRange(firstLine, firstLine);
  studio.type('\n');
  const afterALineAbove = warnedLinesIn(studio);
  studio.call('markWarningsInEditor', compiledWarnings(studio, editorOf(studio).value));
  return { afterALineAbove, afterTheNextCompile: warnedLinesIn(studio) };
}

function editorMarksOfText(studio: Studio): EditorMarks {
  const text = EDITOR_TEXT_LINES.join('\n');
  studio.call('setDocument', { text });
  const warnings = compiledWarnings(studio, text);
  studio.call('markWarningsInEditor', warnings);
  const marked = { warnings: structuredClone(warnings), marked: warnedLinesIn(studio) };
  const byLine: unknown = structuredClone(studio.binding("[...warningsByLine([{ line: 6, message: 'B' }, { line: 2, message: 'A' }, { line: 6, message: 'C' }])]"));
  const moved = marksAfterALineAbove(studio);
  studio.call('setDocument', { text });
  studio.call('markWarningsInEditor', warnings);
  return { ...marked, byLine, ...moved };
}

function layEditorOut({ view, document, byId }: Studio): void {
  const warnedLine = document.querySelectorAll('.pce-line')[5];
  vitest.spyOn(view.HTMLDivElement.prototype, 'getBoundingClientRect').mockImplementation(function box(this: HTMLDivElement): DOMRect {
    return this === warnedLine ? new view.DOMRect(...WARNED_LINE_BOX) : new view.DOMRect(0, 0, 0, 0);
  });
  Object.defineProperty(byId('ed-tip'), 'offsetWidth', { value: 100 });
}

interface Pointer {
  readonly hover: (clientX: number, clientY: number) => void;
  readonly press: (type: string, key: string) => void;
  readonly tip: () => Tip;
}

function pointerOn(studio: Studio): Pointer {
  const editor = editorOf(studio);
  const tip = studio.byId('ed-tip');
  return {
    hover: (clientX, clientY) => {
      editor.dispatchEvent(new studio.view.MouseEvent('mousemove', { clientX, clientY, bubbles: true }));
    },
    press: (type, key) => {
      editor.dispatchEvent(new studio.view.KeyboardEvent(type, { key, bubbles: true }));
    },
    tip: () => ({ hidden: tip.hidden, text: tip.textContent }),
  };
}

function tipUnderThePointer(studio: Studio, { hover, tip }: Pointer): Pick<TipFollowing, 'tipOverAMark' | 'tipAwayFromMarks' | 'tipHiddenByAScroll'> {
  hover(60, 150);
  const tipOverAMark = tip();
  hover(60, 400);
  const tipAwayFromMarks = tip().hidden;
  hover(60, 150);
  editorOf(studio).closest('.st-editor')?.dispatchEvent(new studio.view.Event('scroll'));
  return { tipOverAMark, tipAwayFromMarks, tipHiddenByAScroll: tip().hidden };
}

function tipWhileTypingAndAway(studio: Studio, { press, tip }: Pointer): Pick<TipFollowing, 'tipWhileTyping' | 'tipOffTheMarkedLines'> {
  press('keydown', 'x');
  press('keyup', 'x');
  const tipWhileTyping = tip().hidden;
  editorOf(studio).setSelectionRange(0, 0);
  press('keyup', 'ArrowUp');
  return { tipWhileTyping, tipOffTheMarkedLines: tip().hidden };
}

function tipAtTheCaret(studio: Studio, pointer: Pointer): Pick<TipFollowing, 'tipAtTheCaretLine' | 'tipWhileTyping' | 'tipOffTheMarkedLines'> {
  const { press, tip } = pointer;
  const editor = editorOf(studio);
  const tipStyle = studio.byId('ed-tip').style;
  const onTheWarnedLine = EDITOR_TEXT_LINES.slice(0, 5).join('\n').length + 3;
  editor.setSelectionRange(onTheWarnedLine, onTheWarnedLine);
  press('keyup', 'ArrowDown');
  const tipAtTheCaretLine = { ...tip(), left: tipStyle.left, top: tipStyle.top };
  return { tipAtTheCaretLine, ...tipWhileTypingAndAway(studio, pointer) };
}

function editorTipFollowing(studio: Studio): TipFollowing {
  const pointer = pointerOn(studio);
  const underThePointer = tipUnderThePointer(studio, pointer);
  const atTheCaret = tipAtTheCaret(studio, pointer);
  studio.call('markWarningsInEditor', []);
  return { ...underThePointer, ...atTheCaret, cleared: { marked: warnedLinesIn(studio), tipHidden: pointer.tip().hidden } };
}

function editorMarksIn(studio: Studio): EditorMarks & TipFollowing {
  const out = editorMarksOfText(studio);
  layEditorOut(studio);
  return { ...out, ...editorTipFollowing(studio) };
}

const lineNumberOf = ([line]: MarkedLine): number => line;
const oneLineFurther = ([line, text]: MarkedLine): MarkedLine => [line + 1, text];
const MARKED_LINES: readonly MarkedLine[] = [[2, 'toc: maybe'], [5, '\tTab\t![x](/x.png)'], [6, '## 長い行です ![y](../y.png)'], [8, ':::nope']];
const REASON_OF_LINE_6 = `image "../y.png" not embedded: '..' leaves the document's folder; its alt text is shown instead`;

describe('the editor underlines the line of each warning and tells its reason issue 128', () => {
  let out: (EditorMarks & TipFollowing) | null = null;
  const observed = (): EditorMarks & TipFollowing => {
    assert.ok(out, 'the editor marks were watched');
    return out;
  };
  beforeAll(async () => {
    out = await withStudio({ width: 1200 }, editorMarksIn);
    assertTheEditorSourcesWireTheMarks();
  });
  test('each line with a warning is marked, once however many warnings it has', () => {
    assert.deepEqual(fieldOfEach(observed().warnings, 'line'), [2, 5, 6, 8]);
    assert.deepEqual(observed().byLine, [[6, ['B', 'C']], [2, ['A']]]);
    assert.deepEqual(observed().marked, MARKED_LINES);
  });
  test('the marks stay on their line numbers while the text changes, and move with the next compile', () => {
    assert.deepEqual(observed().afterALineAbove.map(lineNumberOf), [2, 5, 6, 8], 'the editor redraws its lines on every edit, and the marks are drawn again');
    assert.deepEqual(observed().afterTheNextCompile, MARKED_LINES.map(oneLineFurther));
  });
  test('the reason shows under the pointer or the caret, and hides while typing, scrolling or away', () => {
    const shown = observed();
    assert.deepEqual(shown.tipOverAMark, { hidden: false, text: REASON_OF_LINE_6 });
    assert.equal(shown.tipAwayFromMarks, true);
    assert.equal(shown.tipHiddenByAScroll, true);
    assert.deepEqual(shown.tipAtTheCaretLine, { hidden: false, text: REASON_OF_LINE_6, left: '52px', top: '175px' }, 'moving the caret onto a marked line shows its reason under the line, without a mouse');
    assert.equal(shown.tipWhileTyping, true, 'typing does not pop the reason up');
    assert.equal(shown.tipOffTheMarkedLines, true);
    assert.deepEqual(shown.cleared, { marked: [], tipHidden: true });
  });
});
