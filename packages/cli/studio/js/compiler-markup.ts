import { _unescapeHtml } from './compiler-escape.ts';

type MatchFrom = (position: number) => RegExpExecArray | null;
type MatchScans = { get: (pattern: RegExp) => MatchFrom };
type LazyPair = { readonly closer: RegExp; readonly attributesBeforeTheBody: boolean; readonly bodyEndsAt: RegExp | null };
type LazyPairs = { readonly opener: RegExp; readonly pairs: readonly LazyPair[] };
type LazyPairMatch = { opener: RegExpExecArray; end: number; whole: string; body: string };
type Span = readonly [number, number, number];

function _firstMatchFrom(pattern: RegExp, text: string): MatchFrom {
  const scan = new RegExp(pattern.source, pattern.flags + 'g');
  let searchedFrom = text.length + 1;
  let found: RegExpExecArray | null = null;
  return position => {
    if (position < searchedFrom || (found && found.index < position)) {
      searchedFrom = position;
      scan.lastIndex = position;
      found = scan.exec(text);
    }
    return found;
  };
}
const _lazyPair = (closer: RegExp, attributesBeforeTheBody: boolean, bodyEndsAt: RegExp | null = null): LazyPair => ({ closer, attributesBeforeTheBody, bodyEndsAt });
const _TAG_END = />/;
const _LINE_END = /[\n\r\u2028\u2029]/;
const _INLINE_HTML_KEPT_WHEN_SAFE: LazyPairs = {
  opener: /<(?:(svg)\b|(kbd)\b|(span)\b|(ruby)\b|br\s*\/?>)/g,
  pairs: [
    _lazyPair(/<\/svg>/, false),
    _lazyPair(/<\/kbd>/, true, _LINE_END),
    _lazyPair(/<\/span>/, true, _LINE_END),
    _lazyPair(/<\/ruby>/, true, _LINE_END),
  ],
};
const _matchEnd = (match: RegExpExecArray): number => match.index + match[0].length;
function _lazyPairBodyStart(candidate: RegExpExecArray, pair: LazyPair, scans: MatchScans): number {
  const afterName = _matchEnd(candidate);
  if (!pair.attributesBeforeTheBody) return afterName;
  const tagEnd = scans.get(_TAG_END)(afterName);
  return tagEnd ? tagEnd.index + 1 : -1;
}
function _lazyPairSpan(candidate: RegExpExecArray, pair: LazyPair | null, scans: MatchScans): Span | null {
  if (!pair) return [0, 0, _matchEnd(candidate)];
  const bodyStart = _lazyPairBodyStart(candidate, pair, scans);
  const closer = bodyStart < 0 ? null : scans.get(pair.closer)(bodyStart);
  if (!closer) return null;
  const bodyEnd = pair.bodyEndsAt ? scans.get(pair.bodyEndsAt)(bodyStart) : null;
  if (bodyEnd && bodyEnd.index < closer.index) return null;
  return [bodyStart, closer.index, _matchEnd(closer)];
}
function _cachedScan(scans: Map<RegExp, MatchFrom>, pattern: RegExp, text: string): MatchFrom {
  const known = scans.get(pattern);
  if (known) return known;
  const scan = _firstMatchFrom(pattern, text);
  scans.set(pattern, scan);
  return scan;
}
function _firstMatchesFrom(text: string): MatchScans {
  const scans = new Map<RegExp, MatchFrom>();
  return { get: pattern => _cachedScan(scans, pattern, text) };
}
function _pairOf(candidate: RegExpExecArray, pairs: readonly LazyPair[]): LazyPair | null {
  const kind = candidate.slice(1).findIndex(group => group !== undefined);
  return kind < 0 ? null : (pairs[kind] ?? null);
}
function* _lazyPairMatches(text: string, html: LazyPairs): Generator<LazyPairMatch> {
  const scans = _firstMatchesFrom(text);
  let done = 0;
  for (const candidate of text.matchAll(html.opener)) {
    const span = candidate.index < done ? null : _lazyPairSpan(candidate, _pairOf(candidate, html.pairs), scans);
    if (!span) continue;
    yield { opener: candidate, end: span[2], whole: text.slice(candidate.index, span[2]), body: text.slice(span[0], span[1]) };
    done = span[2];
  }
}
function _subLazyPairs(text: string, html: LazyPairs, replace: (whole: string) => string): string {
  const out: string[] = [];
  let done = 0;
  for (const match of _lazyPairMatches(text, html)) {
    out.push(text.slice(done, match.opener.index), replace(match.whole));
    done = match.end;
  }
  out.push(text.slice(done));
  return out.join('');
}

const _placeholderPatterns = new Map<string, RegExp>();
function _placeholderPattern(tag: string): RegExp {
  const known = _placeholderPatterns.get(tag);
  if (known) return known;
  const pattern = new RegExp(`\\x00${tag}(\\d{1,6})\\x00`, 'g');
  _placeholderPatterns.set(tag, pattern);
  return pattern;
}
function _heldAt(held: readonly string[], digits: string): string {
  const position = +digits;
  return position < held.length ? (held[position] ?? '') : '';
}
function _restorePh(text: string, held: readonly string[], tag: string): string {
  const marker = `\u0000${tag}`;
  if (!text.includes(marker)) return text;
  const pattern = _placeholderPattern(tag);
  const restore = (_: string, digits: string): string => _heldAt(held, digits);
  let restored = text;
  for (let i = 0; i < held.length + 1 && restored.includes(marker); i++) {
    const next = restored.replace(pattern, restore);
    if (next === restored) break;
    restored = next;
  }
  return restored;
}
function _plainPhText(text: string, held: readonly string[], tag: string): string {
  return _unescapeHtml(_restorePh(text, held, tag).replace(/<[^>]+>/g, '')).replace(/\u0000/g, '');
}

export { _INLINE_HTML_KEPT_WHEN_SAFE, _plainPhText, _restorePh, _subLazyPairs };
