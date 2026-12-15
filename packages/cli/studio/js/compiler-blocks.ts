import type { Directive } from './compiler-cards.ts';
import { _directiveRenderer, _isKnownDirective } from './compiler-directives.ts';
import { _escAttr, _escText, _rawHtmlSafe, _unescapeReferencesTheTextKeeps } from './compiler-escape.ts';
import { _headingHtml, type Block, type BlockCursor } from './compiler-headings.ts';
import { _imageHtml } from './compiler-image.ts';
import { _BLOCK_IMAGE_RE, _inline, _tableCellHtml } from './compiler-inline.ts';
import { _atLine, _directiveBody, _insideNesting, _nestingExceeded, _numbered, _sourceLine, _sourceLinesAsText, _warn, _warningText } from './compiler-lines.ts';
import { _isListItem, _parseList } from './compiler-lists.ts';
import type { Page } from './compiler-page.ts';
import { _DIRECTIVE_CLOSER_RE, _DIR_OPEN_RE, _FENCE_RE, _HR_RE, _groupOf, _lineAt } from './compiler-source.ts';
import { _splitRow, _startsTable, _tableLayout } from './compiler-table.ts';

type BlockRenderer = (page: Page, cursor: BlockCursor) => Block | null;
type DirectiveBlock = Directive & { readonly next: number; readonly closed: boolean; readonly line: number };

function _directiveBlock({ lines, index, trimmed }: BlockCursor): DirectiveBlock | null {
  const opener = trimmed.match(_DIR_OPEN_RE);
  if (!opener) return null;
  const { inner, next, closed } = _directiveBody(lines, index + 1);
  return { kind: _groupOf(opener, 2).toLowerCase(), arg: (opener[3] || '').trim(), inner, next, closed, line: _sourceLine(lines, index) };
}
function _warnAboutDirective(page: Page, directive: DirectiveBlock): void {
  if (!directive.closed) _warn(page, directive.line, _warningText(page, 'unclosedDirective', { kind: directive.kind }));
  if (!_isKnownDirective(directive.kind)) _warn(page, directive.line, _warningText(page, 'unknownDirective', { kind: directive.kind }));
}
const _directiveHtml: BlockRenderer = (page, cursor) => {
  const directive = _directiveBlock(cursor);
  if (!directive) return null;
  if (_nestingExceeded(page, directive.line)) return { html: _sourceLinesAsText(cursor.lines.slice(cursor.index, directive.next)), next: directive.next };
  _warnAboutDirective(page, directive);
  const render = _directiveRenderer(directive.kind);
  return { html: _insideNesting(page, () => render(page, directive)), next: directive.next };
};
function _fencedCode(lines: readonly string[], start: number, marker: string): { code: string; next: number } {
  const close = new RegExp(`^\\s*${marker.charAt(0)}{${marker.length},}\\s*$`), code: string[] = [];
  let row = start;
  while (row < lines.length && !close.test(_lineAt(lines, row))) code.push(_lineAt(lines, row++));
  return { code: code.join('\n'), next: row < lines.length ? row + 1 : row };
}
const _codeHtml: BlockRenderer = (page, { lines, index, trimmed }) => {
  const fence = trimmed.match(_FENCE_RE);
  if (!fence) return null;
  const lang = _groupOf(fence, 2).trim() || 'code', { code, next } = _fencedCode(lines, index + 1, _groupOf(fence, 1));
  return { html: `<div class="dk-code"><div class="dk-code-bar"><span class="dk-code-lang">${_escAttr(lang)}</span><button type="button" class="dk-btn dk-btn-xs" data-copy>${page.words.copy}</button></div><pre><code>${_escAttr(code)}</code></pre></div>`, next };
};
const _RAW_HTML_OPEN = /^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b/i;
function _endOfRawHtml(lines: readonly string[], start: number, close: string): number {
  for (let i = start; i < lines.length; i++) if (_lineAt(lines, i).toLowerCase().includes(close)) return i + 1;
  return lines.length;
}
const _rawHtml: BlockRenderer = (_, { lines, index, trimmed }) => {
  const opener = trimmed.match(_RAW_HTML_OPEN);
  if (!opener) return null;
  const close = `</${_groupOf(opener, 1).toLowerCase()}>`;
  const next = trimmed.toLowerCase().includes(close) ? index + 1 : _endOfRawHtml(lines, index + 1, close);
  const markup = lines.slice(index, next).join('\n');
  return { html: _rawHtmlSafe(markup) ? markup : `<p>${_escText(markup)}</p>`, next };
};
const _blockImageHtml: BlockRenderer = (page, { index, trimmed }) => {
  const image = trimmed.match(_BLOCK_IMAGE_RE);
  if (!image) return null;
  return { html: _imageHtml(page, { alt: _unescapeReferencesTheTextKeeps(_groupOf(image, 1)), target: _unescapeReferencesTheTextKeeps(_groupOf(image, 2).trim()), block: true }), next: index + 1 };
};
const _ruleHtml: BlockRenderer = (_, { index, trimmed }) => (_HR_RE.test(trimmed) ? { html: '<hr>', next: index + 1 } : null);
function _quotedLines(lines: readonly string[], start: number): { quoted: string[]; next: number } {
  const quoted = _numbered([], _sourceLine(lines, start));
  let row = start;
  while (row < lines.length && _lineAt(lines, row).trim().startsWith('>')) quoted.push(_lineAt(lines, row++).replace(/^\s*>\s?/, ''));
  return { quoted, next: row };
}
const _quoteHtml: BlockRenderer = (page, { lines, index, trimmed }) => {
  if (!trimmed.startsWith('>')) return null;
  const { quoted, next } = _quotedLines(lines, index);
  if (_nestingExceeded(page, _sourceLine(lines, index))) return { html: _sourceLinesAsText(lines.slice(index, next)), next };
  return { html: `<blockquote>${_insideNesting(page, () => page.renderBlocks(quoted))}</blockquote>`, next };
};
const _listHtml: BlockRenderer = (page, { lines, index }) => {
  if (!_isListItem(_lineAt(lines, index))) return null;
  const [html, next] = _parseList(page, lines, index);
  return { html, next };
};
function _tableRows(lines: readonly string[], start: number): { header: string[]; rows: string[][]; next: number } {
  const header = _splitRow(_lineAt(lines, start).trim()), rows: string[][] = [];
  let next = start + 2;
  while (next < lines.length && _lineAt(lines, next).trim() && _lineAt(lines, next).includes('|')) rows.push(_splitRow(_lineAt(lines, next++).trim()));
  return { header, rows, next };
}
const _tableBodyRow = (page: Page, row: readonly string[]): string => '<tr>' + row.map((cell, column) => (column === 0 && row.length > 1 ? `<th>${_tableCellHtml(page, cell)}</th>` : `<td>${_tableCellHtml(page, cell)}</td>`)).join('') + '</tr>';
const _tableHtml: BlockRenderer = (page, { lines, index }) => {
  if (!_startsTable(lines, index)) return null;
  const { header, rows, next } = _tableRows(lines, index);
  const [cls, colgroup] = _tableLayout(header, rows);
  const body = rows.map((row, position) => _atLine(page, _sourceLine(lines, index + 2 + position), () => _tableBodyRow(page, row))).join('');
  return { html: `<div class="dk-table-wrap"><table${cls ? ` class="${cls}"` : ''}>${colgroup}<thead><tr>${header.map(cell => `<th>${_tableCellHtml(page, cell)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`, next };
};
const _PARAGRAPH_BREAKERS: readonly RegExp[] = [_DIR_OPEN_RE, /^(#{1,6}\s|>)/, _FENCE_RE, _RAW_HTML_OPEN, _HR_RE, _BLOCK_IMAGE_RE];
function _endsParagraph(lines: readonly string[], row: number): boolean {
  const trimmed = _lineAt(lines, row).trim();
  return !trimmed || _PARAGRAPH_BREAKERS.some(pattern => pattern.test(trimmed)) || _isListItem(_lineAt(lines, row)) || _startsTable(lines, row);
}
function _paragraphLines(lines: readonly string[], start: number): { text: string; next: number } {
  const parts = [_lineAt(lines, start).trim()];
  let next = start + 1;
  while (next < lines.length && !_endsParagraph(lines, next)) parts.push(_lineAt(lines, next++).trim());
  return { text: parts.join(' '), next };
}
function _completePendingSearch(page: Page, paragraph: string): void {
  const entry = page.pendingSearch;
  if (!entry) return;
  const snip = _unescapeReferencesTheTextKeeps(paragraph.replace(/[`*~\[\]{}|]+/g, '')).trim();
  entry.sub = snip.slice(0, 96);
  entry.q = `${entry.q} ${snip.toLowerCase()}`;
  page.pendingSearch = null;
}
function _paragraphHtml(page: Page, { lines, index }: BlockCursor): Block {
  const { text, next } = _paragraphLines(lines, index);
  for (let i = index; i < next; i++) {
    if (_DIRECTIVE_CLOSER_RE.test(_lineAt(lines, i).trim())) _warn(page, _sourceLine(lines, i), _warningText(page, 'strayCloser'));
  }
  _completePendingSearch(page, text);
  return { html: `<p>${_inline(page, text)}</p>`, next };
}
const _HTML_BLOCK_RENDERERS: readonly BlockRenderer[] = [_directiveHtml, _codeHtml, _rawHtml, _blockImageHtml, _headingHtml, _ruleHtml, _quoteHtml, _listHtml, _tableHtml];
function _firstBlock(page: Page, cursor: BlockCursor): Block | null {
  for (const render of _HTML_BLOCK_RENDERERS) {
    const block = render(page, cursor);
    if (block) return block;
  }
  return null;
}
function _renderLineAt(page: Page, out: string[], cursor: BlockCursor): number {
  if (!cursor.trimmed) return cursor.index + 1;
  const block = _atLine(page, _sourceLine(cursor.lines, cursor.index), () => _firstBlock(page, cursor) || _paragraphHtml(page, cursor));
  out.push(block.html);
  return block.next;
}
function _renderLineSequence(page: Page, lines: string[], top: boolean): string {
  const out: string[] = [];
  let row = 0;
  while (row < lines.length) row = _renderLineAt(page, out, { lines, index: row, trimmed: _lineAt(lines, row).trim(), top });
  return out.join('\n');
}
const _renderBlocks = (page: Page, lines: string[]): string => _renderLineSequence(page, lines, false);

export { _renderBlocks, _renderLineSequence };
