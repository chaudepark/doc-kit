import { _catalogText, type CatalogParams } from './compiler-catalog.ts';
import { _escText } from './compiler-escape.ts';
import { _DIRECTIVE_CLOSER_RE, _DIR_OPEN_RE, _FENCE_RE, _lineAt } from './compiler-source.ts';

type Fence = readonly [string, number];
type DirectiveScan = { depth: number; fence: Fence | null };
type DirectiveBody = { inner: string[]; next: number; closed: boolean };
type GlossaryEntry = { head: string; desc: string };
type IndexedGlossaryEntry = GlossaryEntry & { index: number };
type Warning = { line: number; message: string };
type WarningContext = { line: number; nesting: number; warnings: Warning[]; messageLang: string };

const _firstLineOf = new WeakMap<readonly string[], number>();
function _numbered(lines: string[], first: number): string[] {
  _firstLineOf.set(lines, first);
  return lines;
}
const _sourceLine = (lines: readonly string[], index: number): number => (_firstLineOf.get(lines) ?? NaN) + index;

function _closesFence(fence: Fence, line: string): boolean {
  return new RegExp(`^${fence[0] === '`' ? '`' : '~'}{${fence[1]},}$`).test(line);
}
function _fenceOpenedBy(line: string): Fence {
  const marker = line.match(/^(`{3,}|~{3,})/)?.[1] ?? '';
  return [marker.charAt(0), marker.length];
}
function _fenceAfter(fence: Fence | null, line: string): Fence | null {
  if (fence) return _closesFence(fence, line) ? null : fence;
  return _FENCE_RE.test(line) ? _fenceOpenedBy(line) : null;
}
function _linesOfCodeFences(inner: readonly string[]): boolean[] {
  let fence: Fence | null = null;
  return inner.map(line => {
    const trimmed = line.trim(), inFence = Boolean(fence) || _FENCE_RE.test(trimmed);
    fence = _fenceAfter(fence, trimmed);
    return inFence;
  });
}
function _closesDirective(scan: DirectiveScan, line: string): boolean {
  if (scan.fence) {
    scan.fence = _closesFence(scan.fence, line) ? null : scan.fence;
    return false;
  }
  if (/^(`{3,}|~{3,})([^\s`~]*)(.*)$/.test(line)) {
    scan.fence = _fenceOpenedBy(line);
    return false;
  }
  if (_DIR_OPEN_RE.test(line)) {
    scan.depth++;
    return false;
  }
  return _DIRECTIVE_CLOSER_RE.test(line) && --scan.depth === 0;
}
function _directiveBody(lines: readonly string[], start: number): DirectiveBody {
  const inner = _numbered([], _sourceLine(lines, start)), scan: DirectiveScan = { depth: 1, fence: null };
  for (let i = start; i < lines.length; i++) {
    const line = _lineAt(lines, i);
    if (_closesDirective(scan, line.trim())) return { inner, next: i + 1, closed: true };
    inner.push(line);
  }
  return { inner, next: Math.max(start, lines.length), closed: false };
}

function _splitGlossaryEntry(line: string): GlossaryEntry | null {
  const entry = line.trim().replace(/^[-*+]\s+/, '');
  const colon = entry.search(/[:：]/);
  return colon < 0 ? null : { head: entry.slice(0, colon), desc: entry.slice(colon + 1).trim() };
}
const _glossaryNames = (head: string): string[] => head.split('|').map(name => name.trim()).filter(Boolean);
function _isGlossaryOpener(line: string): boolean {
  const opener = line.trim().match(_DIR_OPEN_RE);
  return Boolean(opener) && (opener?.[2] ?? '').toLowerCase() === 'glossary';
}
function _endOfGlossaryBlock(lines: readonly string[], start: number): number {
  let end = start;
  while (end < lines.length && !_DIRECTIVE_CLOSER_RE.test(_lineAt(lines, end).trim())) end++;
  return end;
}
function _collectGlossaryBlock(lines: readonly string[], start: number, entries: IndexedGlossaryEntry[]): number {
  const end = _endOfGlossaryBlock(lines, start);
  for (let i = start; i < end; i++) {
    const entry = _splitGlossaryEntry(_lineAt(lines, i));
    if (entry) entries.push({ ...entry, index: i });
  }
  return end + 1;
}
function _glossaryEntries(lines: readonly string[]): IndexedGlossaryEntry[] {
  const entries: IndexedGlossaryEntry[] = [];
  let row = 0;
  while (row < lines.length) row = _isGlossaryOpener(_lineAt(lines, row)) ? _collectGlossaryBlock(lines, row + 1, entries) : row + 1;
  return entries;
}
const _escapeForRegExp = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const _glossaryWordPattern = (word: string): string => (/^[A-Za-z0-9 \x5f-]+$/.test(word) ? `(?<![A-Za-z0-9_&#])${_escapeForRegExp(word)}(?![A-Za-z0-9_])` : _escapeForRegExp(word));
function _glossaryTermPattern(byWord: ReadonlyMap<string, unknown>): RegExp | null {
  if (!byWord.size) return null;
  return new RegExp([...byWord.keys()].sort((longer, shorter) => shorter.length - longer.length).map(_glossaryWordPattern).join('|'), 'g');
}

function _atLine<Result>(context: WarningContext, line: number, render: () => Result): Result {
  const outer = context.line;
  context.line = line;
  try {
    return render();
  } finally {
    context.line = outer;
  }
}
const _warningText = (context: WarningContext, key: string, params?: CatalogParams): string => _catalogText(context.messageLang, `warning.${key}`, params);
function _warn(context: WarningContext, line: number, message: string): void {
  context.warnings.push({ line, message });
}
const MAX_NESTING_DEPTH = 50;
function _warnNestingTooDeep(context: WarningContext, line: number): void {
  const { warnings } = context;
  const message = _warningText(context, 'nestingTooDeep', { depth: MAX_NESTING_DEPTH });
  const earlier = warnings.findIndex(warning => warning.message === message);
  if (earlier >= 0 && (warnings[earlier]?.line ?? NaN) <= line) return;
  if (earlier >= 0) warnings.splice(earlier, 1);
  warnings.push({ line, message });
}
function _nestingExceeded(context: WarningContext, line: number): boolean {
  if (context.nesting < MAX_NESTING_DEPTH) return false;
  _warnNestingTooDeep(context, line);
  return true;
}
function _insideNesting<Result>(context: WarningContext, render: () => Result): Result {
  context.nesting++;
  try {
    return render();
  } finally {
    context.nesting--;
  }
}
function _sourceLinesAsText(lines: readonly string[]): string {
  const text = lines.map(line => line.trim()).filter(Boolean).join('\n');
  return text ? `<p>${_escText(text)}</p>` : '';
}

export { _atLine, _directiveBody, _glossaryEntries, _glossaryNames, _glossaryTermPattern, _insideNesting, _isGlossaryOpener, _linesOfCodeFences, _nestingExceeded, _numbered, _sourceLine, _sourceLinesAsText, _splitGlossaryEntry, _warn, _warningText, type IndexedGlossaryEntry, type Warning, type WarningContext };
