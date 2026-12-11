const edMarks = document.getElementById('ed-marks');
const edMarksText = document.getElementById('ed-marks-text');
const edTip = document.getElementById('ed-tip');

const EDITOR_TEXT_LAYOUT_PROPERTIES = [
  'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontStretch', 'fontVariant', 'fontKerning', 'fontFeatureSettings', 'fontVariationSettings',
  'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform', 'textRendering', 'direction',
  'whiteSpace', 'overflowWrap', 'wordBreak', 'lineBreak', 'hyphens',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
];
let editorWarningsByLine = new Map();

function warningsByLine(warnings) {
  const byLine = new Map();
  for (const { line, message } of warnings) {
    if (!byLine.has(line)) byLine.set(line, []);
    byLine.get(line).push(message);
  }
  return byLine;
}

function markedEditorLine(text, line) {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  if (end <= start) return `<span class="st-ed-warn" data-line="${line}">${esc(text)}</span>`;
  return `${esc(text.slice(0, start))}<span class="st-ed-warn" data-line="${line}">${esc(text.slice(start, end))}</span>${esc(text.slice(end))}`;
}

function editorMarksHtml(value, byLine) {
  const lines = value.split('\n');
  const last = Math.min(lines.length, Math.max(0, ...byLine.keys()));
  return lines.slice(0, last).map((text, k) => (byLine.has(k + 1) ? markedEditorLine(text, k + 1) : esc(text))).join('\n');
}

const px = n => `${n}px`;
const editorMarksTransform = box => `translate(${px(-box.scrollLeft)}, ${px(-box.scrollTop)})`;

function editorMirrorLayout(style, box) {
  const text = Object.fromEntries(EDITOR_TEXT_LAYOUT_PROPERTIES.map(name => [name, style[name]]));
  return {
    frame: { left: px(box.offsetLeft + box.clientLeft), top: px(box.offsetTop + box.clientTop), width: px(box.clientWidth), height: px(box.clientHeight) },
    text: Object.assign(text, { boxSizing: 'border-box', width: px(box.clientWidth), margin: '0', border: '0', transform: editorMarksTransform(box) }),
  };
}

function lineUnderPointer(marks, x, y, lineHeight) {
  for (const { line, rects } of marks) {
    const hit = rects.some(r => {
      const reach = Math.max(0, (lineHeight - r.height) / 2);
      return x >= r.left && x <= r.right && y >= r.top - reach && y <= r.bottom + reach;
    });
    if (hit) return line;
  }
  return 0;
}

function markWarningsInEditor(warnings) {
  editorWarningsByLine = warningsByLine(warnings);
  hideEditorTip();
  edMarks.hidden = editorWarningsByLine.size === 0;
  edMarksText.innerHTML = editorMarksHtml(ed.value, editorWarningsByLine);
  layoutEditorMarks();
}

function layoutEditorMarks() {
  if (edMarks.hidden || typeof getComputedStyle !== 'function') return;
  const layout = editorMirrorLayout(getComputedStyle(ed), ed);
  Object.assign(edMarks.style, layout.frame);
  Object.assign(edMarksText.style, layout.text);
}

function followEditorScrollWithMarks() {
  hideEditorTip();
  if (!edMarks.hidden) edMarksText.style.transform = editorMarksTransform(ed);
}

function marksInEditor() {
  return [...edMarksText.querySelectorAll('.st-ed-warn')].map(span => ({ line: Number(span.dataset.line), rects: [...span.getClientRects()] }));
}

function placeEditorTip(line, x, y) {
  edTip.textContent = editorWarningsByLine.get(line).join('\n');
  edTip.hidden = false;
  edTip.style.left = px(Math.max(8, Math.min(x + 12, window.innerWidth - edTip.offsetWidth - 8)));
  edTip.style.top = px(y + 18);
}

function showEditorTipAt(e) {
  if (edMarks.hidden || typeof getComputedStyle !== 'function') return;
  const line = lineUnderPointer(marksInEditor(), e.clientX, e.clientY, parseFloat(getComputedStyle(ed).lineHeight) || 0);
  if (!line) { hideEditorTip(); return; }
  placeEditorTip(line, e.clientX, e.clientY);
}

const KEYS_THAT_MOVE_THE_CARET = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const caretLine = () => ed.value.slice(0, ed.selectionStart).split('\n').length;

function showEditorTipAtCaretLine() {
  if (edMarks.hidden) return;
  const line = caretLine();
  const rect = marksInEditor().find(mark => mark.line === line)?.rects[0];
  if (!rect) { hideEditorTip(); return; }
  placeEditorTip(line, rect.left, rect.bottom);
}

function showEditorTipAfterCaretKey(e) {
  if (KEYS_THAT_MOVE_THE_CARET.has(e.key)) showEditorTipAtCaretLine();
}

function jumpToFindingLine(e) {
  const line = Number(e.target?.dataset?.line);
  if (!line) return;
  docPop.classList.remove('open');
  docBtn.setAttribute('aria-expanded', 'false');
  jumpToLine(line);
  showEditorTipAtCaretLine();
}

function hideEditorTip() {
  edTip.hidden = true;
}

ed.addEventListener('scroll', followEditorScrollWithMarks);
ed.addEventListener('mousemove', showEditorTipAt);
ed.addEventListener('mouseleave', hideEditorTip);
ed.addEventListener('keydown', hideEditorTip);
ed.addEventListener('keyup', showEditorTipAfterCaretKey);
docBody.addEventListener('click', jumpToFindingLine);
if (typeof ResizeObserver === 'function') new ResizeObserver(layoutEditorMarks).observe(ed);
