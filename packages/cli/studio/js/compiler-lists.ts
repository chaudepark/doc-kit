import { _inline } from './compiler-inline.ts';
import { _atLine, _insideNesting, _nestingExceeded, _numbered, _sourceLine, _sourceLinesAsText } from './compiler-lines.ts';
import type { Page } from './compiler-page.ts';
import { _FENCE_RE, _OL_RE, _UL_RE, _groupOf, _lineAt } from './compiler-source.ts';

type ListShape = { readonly isOl: boolean; readonly pattern: RegExp; readonly base: number; readonly first: string };
type ListItem = { text: string[]; sub: string; line: number };
type ListEntry = { done: boolean | null; html: string; sub: string };
type ListScan = { readonly page: Page; readonly lines: string[]; readonly shape: ListShape };
type ListLineKind = 'nested' | 'end' | 'continuation';
type ListHtml = readonly [string, number];

const _isListItem = (line: string): boolean => _UL_RE.test(line) || _OL_RE.test(line);
const _indentOf = (line: string): number => line.length - line.trimStart().length;
function _nextFilledLine(lines: readonly string[], start: number): number {
  let row = start;
  while (row < lines.length && !_lineAt(lines, row).trim()) row++;
  return row;
}
function _listShape(line: string): ListShape {
  const isOl = _OL_RE.test(line), pattern = isOl ? _OL_RE : _UL_RE;
  return { isOl, pattern, base: _groupOf(line.match(pattern), 1).length, first: line };
}
const _isDeeperListItem = (marker: RegExpMatchArray | null, base: number): boolean => Boolean(marker) && _groupOf(marker, 1).length > base;
function _listLineKind(line: string, base: number): ListLineKind {
  const bullet = line.match(_UL_RE), ordered = line.match(_OL_RE);
  if (_isDeeperListItem(bullet, base) || _isDeeperListItem(ordered, base)) return 'nested';
  if (bullet || ordered) return 'end';
  return line.startsWith(' '.repeat(base + 2)) && !_FENCE_RE.test(line.trim()) ? 'continuation' : 'end';
}
function _nestItem(scan: ListScan, item: ListItem, row: number): number {
  const [nested, next] = _parseList(scan.page, scan.lines, row);
  item.sub += nested;
  return next;
}
function _scanItemLines(scan: ListScan, item: ListItem, start: number): number {
  let row = start;
  while (row < scan.lines.length && _lineAt(scan.lines, row).trim()) {
    const kind = _listLineKind(_lineAt(scan.lines, row), scan.shape.base);
    if (kind === 'end') return row;
    if (kind === 'continuation') item.text.push(_lineAt(scan.lines, row).trim());
    row = kind === 'continuation' ? row + 1 : _nestItem(scan, item, row);
  }
  return row;
}
const _isIndentedUnder = (line: string, base: number): boolean => _indentOf(line) >= base + 2;
function _belongsToItemBlock(lines: readonly string[], row: number, base: number): boolean {
  if (_lineAt(lines, row).trim()) return _isIndentedUnder(_lineAt(lines, row), base);
  const following = _nextFilledLine(lines, row);
  return following < lines.length && _isIndentedUnder(_lineAt(lines, following), base);
}
function _scanItemIndentedBlock(scan: ListScan, item: ListItem, start: number): number {
  const { lines, shape } = scan;
  const first = _nextFilledLine(lines, start);
  if (first >= lines.length || !_isIndentedUnder(_lineAt(lines, first), shape.base)) return start;
  let end = start;
  while (end < lines.length && _belongsToItemBlock(lines, end, shape.base)) end++;
  const block = lines.slice(start, end);
  const cut = Math.min(...block.filter(line => line.trim()).map(_indentOf));
  item.sub += scan.page.renderBlocks(_numbered(block.map(line => line.slice(cut)), _sourceLine(lines, start)));
  return end;
}
function _nextSiblingItem(lines: readonly string[], row: number, shape: ListShape): number {
  const sibling = _nextFilledLine(lines, row);
  const marker = sibling < lines.length ? _lineAt(lines, sibling).match(shape.pattern) : null;
  return sibling > row && marker && _groupOf(marker, 1).length === shape.base ? sibling : row;
}
function _listEntry(page: Page, item: ListItem): ListEntry {
  const joined = item.text.join(' '), task = joined.match(/^\[([ xX])\]\s+(.*)$/);
  if (!task) return { done: null, html: _atLine(page, item.line, () => _inline(page, joined)), sub: item.sub };
  return { done: _groupOf(task, 1).toLowerCase() === 'x', html: _atLine(page, item.line, () => _inline(page, _groupOf(task, 2))), sub: item.sub };
}
function _scanListItem(scan: ListScan, row: number, entries: ListEntry[]): number {
  const item: ListItem = { text: [_groupOf(_lineAt(scan.lines, row).match(scan.shape.pattern), 2).trim()], sub: '', line: _sourceLine(scan.lines, row) };
  const afterLines = _scanItemLines(scan, item, row + 1);
  const afterBlock = _scanItemIndentedBlock(scan, item, afterLines);
  entries.push(_listEntry(scan.page, item));
  return _nextSiblingItem(scan.lines, afterBlock, scan.shape);
}
const _isSiblingItem = (scan: ListScan, row: number): boolean => {
  const marker = _lineAt(scan.lines, row).match(scan.shape.pattern);
  return Boolean(marker) && _groupOf(marker, 1).length === scan.shape.base;
};
function _scanListItems(scan: ListScan, start: number): { entries: ListEntry[]; next: number } {
  const entries: ListEntry[] = [];
  let row = start;
  while (row < scan.lines.length && _isSiblingItem(scan, row)) row = _scanListItem(scan, row, entries);
  return { entries, next: row };
}

function _checklistHtml(page: Page, entries: readonly ListEntry[]): string {
  page.chkSeq++;
  const cid = 'cl-' + page.chkSeq, done = entries.filter(entry => entry.done).length;
  const items = entries.map((entry, position) => `<li><label class="dk-check-item"><input type="checkbox" data-chk="${cid}-${position}"${entry.done ? ' checked' : ''}><span>${entry.html}</span></label>${entry.sub}</li>`);
  return `<div class="dk-check-wrap" data-checklist="${cid}"><div class="dk-check-head"><span data-chk-count>${done} / ${entries.length} ${page.words.checklistDone}</span><span class="dk-check-bar" aria-hidden="true"><i></i></span></div><ul class="dk-checklist">${items.join('')}</ul></div>`;
}
function _taskAwareItems(entries: readonly ListEntry[], persist: boolean, cid: string): string[] {
  let task = 0;
  return entries.map(entry => {
    if (entry.done === null) return `<li>${entry.html}${entry.sub}</li>`;
    const chk = persist ? ` data-chk="${cid}-${task}"` : '';
    task++;
    return `<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox"${chk}${entry.done ? ' checked' : ''}><span>${entry.html}</span></label>${entry.sub}</li>`;
  });
}
function _persistedChecklistId(page: Page, persist: boolean): string {
  if (!persist) return '';
  page.chkSeq++;
  return 'cl-' + page.chkSeq;
}
function _plainListHtml(page: Page, shape: ListShape, entries: readonly ListEntry[]): string {
  const tag = shape.isOl ? 'ol' : 'ul';
  const startNumber = shape.isOl ? parseInt(_groupOf(shape.first.match(/\s*(\d+)/), 1), 10) : 1;
  const persist = shape.base === 0 && entries.some(entry => entry.done !== null);
  const cid = _persistedChecklistId(page, persist);
  const items = _taskAwareItems(entries, persist, cid);
  return `<${tag}${persist ? ` data-checklist="${cid}"` : ''}${startNumber === 1 ? '' : ` start="${startNumber}"`}>${items.join('')}</${tag}>`;
}
function _staysInListShownAsText(line: string, base: number): boolean {
  const marker = line.match(_UL_RE) || line.match(_OL_RE);
  return _indentOf(line) >= base + 2 || Boolean(marker && _groupOf(marker, 1).length >= base);
}
function _endOfListShownAsText(lines: readonly string[], start: number): number {
  const base = _listShape(_lineAt(lines, start)).base;
  let row = start + 1;
  while (row < lines.length) {
    const following = _nextFilledLine(lines, row);
    if (following === lines.length || !_staysInListShownAsText(_lineAt(lines, following), base)) return row;
    row = following + 1;
  }
  return row;
}
function _listShownAsText(lines: readonly string[], start: number): ListHtml {
  const end = _endOfListShownAsText(lines, start);
  return [_sourceLinesAsText(lines.slice(start, end)), end];
}
const _isChecklist = (shape: ListShape, entries: readonly ListEntry[]): boolean => !shape.isOl && shape.base === 0 && entries.length > 0 && entries.every(entry => entry.done !== null);
function _parseListWithinTheCap(page: Page, lines: string[], start: number): ListHtml {
  const shape = _listShape(_lineAt(lines, start));
  const { entries, next } = _scanListItems({ page, lines, shape }, start);
  return [_isChecklist(shape, entries) ? _checklistHtml(page, entries) : _plainListHtml(page, shape, entries), next];
}
function _parseList(page: Page, lines: string[], start: number): ListHtml {
  if (_nestingExceeded(page, _sourceLine(lines, start))) return _listShownAsText(lines, start);
  return _insideNesting(page, () => _parseListWithinTheCap(page, lines, start));
}

export { _isListItem, _parseList };
