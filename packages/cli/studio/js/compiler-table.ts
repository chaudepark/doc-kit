import { _rawW, _visW } from './compiler-escape.ts';

type TableLayout = readonly [string, string];
type ColumnTier = readonly [string, number];

const _TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/;
const _startsTable = (lines: readonly string[], index: number): boolean => (lines[index] ?? '').includes('|') && index + 1 < lines.length && _TABLE_SEP_RE.test((lines[index + 1] ?? '').trim());
function _splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map(cell => cell.trim().split('\\|').join('|'));
}
const _numberAt = (numbers: readonly number[], index: number): number => numbers[index] ?? 0;
const _COLUMN_TIERS: readonly ColumnTier[] = [['dk-col-xs', 11], ['dk-col-sm', 16], ['dk-col-md', 22], ['dk-col-lg', 34]];
const _COLUMN_TIER_CEILINGS: readonly number[] = [12, 22, 38];
const _tierWidth = (tier: number): number => _COLUMN_TIERS[tier]?.[1] ?? 0;
const _tierClass = (tier: number): string => (tier < 0 ? 'dk-col-fill' : (_COLUMN_TIERS[tier]?.[0] ?? ''));
function _columnTier(score: number): number {
  const tier = _COLUMN_TIER_CEILINGS.findIndex(ceiling => score <= ceiling);
  return tier < 0 ? 3 : tier;
}
function _columnScore(heading: string, rows: readonly (readonly string[])[], column: number): number {
  const widths = rows.filter(row => column < row.length).map(row => _visW(row[column])).sort((narrower, wider) => narrower - wider);
  const p75 = widths.length ? _numberAt(widths, Math.floor((widths.length - 1) * 0.75)) : 0;
  return Math.max(p75, Math.min(_visW(heading), 18));
}
const _CODE_SPAN_RE = /`([^`\n]+)`/g;
const _CODE_BREAK_RE = /(?<=[^\s/=-])([/=-]+)(?=[^\s/=-])/g;
const _WIDE_CHAR_RE = /[^\0-\u2e7f]/u;
const _CODE_TOKEN_GAP_RE = /\s+|(?<=[^\0-\u2e7f])|(?=[^\0-\u2e7f])/u;
const _codeTokens = (code: string): string[] => code.replace(_CODE_BREAK_RE, '$1\n').split(_WIDE_CHAR_RE.test(code) ? _CODE_TOKEN_GAP_RE : /\s+/);
function _longestCodeToken(cell: string): number {
  if (!cell.includes('`')) return 0;
  let longest = 0;
  for (const span of cell.matchAll(_CODE_SPAN_RE)) longest = _codeTokens(span[1] ?? '').reduce((widest, token) => Math.max(widest, _rawW(token)), longest);
  return longest;
}
const _columnCodeChars = (heading: string, rows: readonly (readonly string[])[], column: number): number => rows.reduce((widest, row) => (column < row.length ? Math.max(widest, _longestCodeToken(row[column] ?? '')) : widest), _longestCodeToken(heading));
const _TABLE_MIN_WIDTH_REM = 38;
const _CELL_PADDING_REM = 2;
const _INLINE_CODE_PADDING_REM = 0.875;
const _CODE_CHAR_REM = 0.6 * 0.875 * 0.875;
const _codeCharsInTier = ([, percent]: ColumnTier): number => ((percent / 100) * _TABLE_MIN_WIDTH_REM - _CELL_PADDING_REM - _INLINE_CODE_PADDING_REM) / _CODE_CHAR_REM;
function _codeFloorTier(chars: number): number {
  const tier = _COLUMN_TIERS.findIndex(columnTier => chars <= _codeCharsInTier(columnTier));
  return tier < 0 ? 3 : tier;
}
const _tiersWidth = (tiers: readonly number[]): number => tiers.filter(tier => tier >= 0).reduce((total, tier) => total + _tierWidth(tier), 0);
const _isNarrowable = (tiers: readonly number[], floors: readonly number[], column: number): boolean => _numberAt(tiers, column) > _numberAt(floors, column);
function _widestNarrowableColumn(tiers: readonly number[], floors: readonly number[]): number | null {
  let widest: number | null = null;
  for (let i = 0; i < tiers.length; i++) {
    if (_isNarrowable(tiers, floors, i) && (widest === null || _numberAt(tiers, i) > _numberAt(tiers, widest))) widest = i;
  }
  return widest;
}
function _narrowColumnsToFit(tiers: number[], floors: readonly number[]): void {
  while (_tiersWidth(tiers) > 62) {
    const widest = _widestNarrowableColumn(tiers, floors);
    if (widest === null) return;
    tiers[widest] = _numberAt(tiers, widest) - 1;
  }
}
const _NO_TABLE_LAYOUT: TableLayout = ['', ''];
function _tableTiers(scores: readonly number[], floors: readonly number[]): number[] {
  const fill = scores.indexOf(Math.max(...scores));
  const tiers = scores.map((score, column) => (column === fill ? -1 : Math.max(_columnTier(score), _numberAt(floors, column))));
  _narrowColumnsToFit(tiers, floors);
  return tiers;
}
function _tableLayout(header: readonly string[], rows: readonly (readonly string[])[]): TableLayout {
  if (header.length < 2 || !rows.length) return _NO_TABLE_LAYOUT;
  const scores = header.map((heading, column) => _columnScore(heading, rows, column));
  if (Math.max(...scores) < 44) return _NO_TABLE_LAYOUT;
  const codeChars = header.map((heading, column) => _columnCodeChars(heading, rows, column));
  const tiers = _tableTiers(scores, codeChars.map(_codeFloorTier));
  const cls = codeChars.some(chars => chars > 0) ? 'dk-table-prose dk-table-code' : 'dk-table-prose';
  return [cls, `<colgroup>${tiers.map(tier => `<col class="${_tierClass(tier)}">`).join('')}</colgroup>`];
}

export { _CODE_BREAK_RE, _CODE_SPAN_RE, _numberAt, _splitRow, _startsTable, _tableLayout };
