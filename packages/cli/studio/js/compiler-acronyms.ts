import { _found, type Doctor } from './compiler-findings.ts';
import { _glossaryEntries, _glossaryNames, _glossaryTermPattern, _isGlossaryOpener } from './compiler-lines.ts';
import { _NOT_PROSE_RE, _balloonWords, _firstClash, type Place } from './compiler-meanings.ts';
import { _DIRECTIVE_CLOSER_RE, _DIR_OPEN_RE, _HEADING_RE } from './compiler-source.ts';

type AcronymUse = { term: string; count: number; index: number; keyPlace?: true };
type AcronymUses = Map<string, AcronymUse>;
type AcronymCheck = { readonly uses: AcronymUses; readonly isUnexplained: (term: string) => boolean; readonly glossaryUses: RegExp | null };

const _WELL_KNOWN_ACRONYMS: ReadonlySet<string> = new Set([
  'HTML', 'CSS', 'URL', 'CLI', 'PDF', 'PNG', 'SVG', 'JPG', 'API', '\x4aSON', 'YAML', 'HTTP', 'HTTPS', 'UTF', 'FAQ', 'README', 'MIT',
  'ID', 'OK', 'NG', 'PC', 'TV', 'USB', 'AI', 'IT', 'OS', 'GB', 'MB', 'KB', 'TB', 'CSV', 'QR', 'GPS', 'SNS', 'CEO', 'TODO',
]);
const _ACRONYM_RE = /(?<![A-Za-z0-9_])[A-Z][A-Z0-9]+(?![A-Za-z0-9_])/g;
const _hasTwoLetters = (term: string): boolean => /[A-Z][^A-Z]*[A-Z]/.test(term);
function _describedGlossaryWords(lines: readonly string[]): Set<string> {
  const names = _glossaryEntries(lines).filter(entry => entry.desc).flatMap(entry => _glossaryNames(entry.head));
  return new Set(names.flatMap(name => name.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
}
function _glossaryUsesPattern(lines: readonly string[]): RegExp | null {
  const words = _glossaryEntries(lines).filter(entry => entry.desc).flatMap(entry => _balloonWords(_glossaryNames(entry.head)));
  return _glossaryTermPattern(new Map(words.map((word): [string, boolean] => [word, true])));
}
function _countAcronymsOfLine(uses: AcronymUses, [line, index]: Place, glossaryUses: RegExp | null): void {
  const text = line.replace(_NOT_PROSE_RE, ' ');
  for (const term of ((glossaryUses ? text.replace(glossaryUses, ' ') : text).match(_ACRONYM_RE) || []).filter(_hasTwoLetters)) {
    const use = uses.get(term) || { term, count: 0, index };
    use.count += 1;
    uses.set(term, use);
  }
}
function _acronymUses(places: readonly Place[], glossaryUses: RegExp | null): AcronymUses {
  const uses: AcronymUses = new Map();
  for (const place of places) _countAcronymsOfLine(uses, place, glossaryUses);
  return uses;
}
function _inSummaryBlock(scan: { open: boolean }, line: string): boolean {
  const opener = line.match(_DIR_OPEN_RE);
  scan.open = scan.open || Boolean(opener && /^(?:tldr|summary)$/i.test(opener[2] ?? ''));
  const inside = scan.open;
  scan.open = scan.open && !_DIRECTIVE_CLOSER_RE.test(line);
  return inside;
}
function _keyPlaces(doctor: Doctor): Place[] {
  const scan = { open: false };
  return [...doctor.lead, ...doctor.places.filter(([line]) => _inSummaryBlock(scan, line.trim()) || _HEADING_RE.test(line.trim()))];
}
const _GLOSSED_ACRONYM_RE = /(?<![A-Za-z0-9_])([A-Z][A-Z0-9]+)\s*[（(]|\S\s?[（(]([A-Z][A-Z0-9]+)[)）]/g;
const _glossedAcronyms = (places: readonly Place[]): (string | undefined)[] => places.flatMap(([line]) => [...line.matchAll(_GLOSSED_ACRONYM_RE)].map(match => match[1] || match[2]));
const _countOf = (uses: AcronymUses, term: string): number => uses.get(term)?.count || 0;
function _onceInAKeyPlace(doctor: Doctor, check: AcronymCheck): AcronymUse[] {
  const keyUses = _acronymUses(_keyPlaces(doctor), check.glossaryUses);
  const candidates = [...keyUses.keys()].filter(term => !((check.uses.get(term)?.count ?? NaN) >= 2) && check.isUnexplained(term));
  if (!candidates.length) return [];
  const glossed = new Set(_glossedAcronyms([...doctor.lead, ...doctor.places]));
  const leadUses = _acronymUses(doctor.lead, check.glossaryUses);
  const countOf = (term: string): number => _countOf(check.uses, term) + _countOf(leadUses, term);
  return candidates.filter(term => !glossed.has(term)).map(term => ({ term, count: countOf(term), index: keyUses.get(term)?.index ?? NaN, keyPlace: true }));
}
function _unexplainedAcronyms(doctor: Doctor, known: ReadonlySet<string>, glossaryUses: RegExp | null): AcronymUse[] {
  const isUnexplained = (term: string): boolean => !_WELL_KNOWN_ACRONYMS.has(term) && !known.has(term.toLowerCase());
  const uses = _acronymUses(doctor.places, glossaryUses);
  const frequent = [...uses.values()].filter(use => use.count >= 2 && isUnexplained(use.term));
  return [...frequent, ..._onceInAKeyPlace(doctor, { uses, isUnexplained, glossaryUses })].sort((more, fewer) => fewer.count - more.count);
}
function _doctorAcronymFinding(doctor: Doctor): void {
  const unexplained = _unexplainedAcronyms(doctor, _describedGlossaryWords(doctor.lines), _glossaryUsesPattern(doctor.lines));
  if (!unexplained.length) return;
  const glossary = doctor.lines.findIndex(_isGlossaryOpener);
  const terms = unexplained.map(({ term, count }) => ({ term, count }));
  const keyPlaces = unexplained.some(use => use.keyPlace) ? { inKeyPlaces: true } : {};
  _found(doctor, Math.min(...unexplained.map(use => use.index)), { code: 'glossary', terms, glossaryLine: glossary < 0 ? null : doctor.bodyLine + glossary, ...keyPlaces });
}
function _doctorMeaningFindings(doctor: Doctor): void {
  for (const term of new Set(doctor.meanings.map(meaning => meaning.term))) {
    const clash = _firstClash(doctor.meanings.filter(meaning => meaning.term === term));
    if (clash) _found(doctor, clash[1].index, { code: 'two-meanings', term, first: clash[0].text, firstLine: doctor.bodyLine + clash[0].index, second: clash[1].text });
  }
}

export { _doctorAcronymFinding, _doctorMeaningFindings };
