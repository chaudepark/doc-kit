import { _glossaryEntries, _glossaryNames, type IndexedGlossaryEntry } from './compiler-lines.ts';

type Meaning = { term: string; text: string; latin: boolean; key: string };
type PlacedMeaning = Meaning & { index: number };
type Place = readonly [string, number];
type SpellFrom = { readonly letter: number; readonly word: number };
type Sound = readonly [RegExp, string];

const _NOT_PROSE_RE = /`[^`]+`|\]\([^()\n]*\)|<[a-z]+:[^<>\s]*>|https?:\/\/\S+/g;
const _isAbbreviation = (term: string): boolean => /^[A-Z]{2,}$/.test(term);
const _SMALL_WORDS: ReadonlySet<string> = new Set(['a', 'an', 'and', 'by', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);
const _SPELL_START: SpellFrom = { letter: 0, word: 0 };
function _wordSpellsFrom(abbreviation: string, words: readonly string[], from: SpellFrom): boolean {
  const word = words[from.word] ?? '';
  if (word.charAt(0).toUpperCase() !== abbreviation[from.letter]) return false;
  const capitals = word.slice(1).replace(/[^A-Z]/g, '');
  for (let i = capitals.length; i >= 0; i--) {
    if (abbreviation.startsWith(capitals.slice(0, i), from.letter + 1) && _spells(abbreviation, words, { letter: from.letter + 1 + i, word: from.word + 1 })) return true;
  }
  return false;
}
function _spells(abbreviation: string, words: readonly string[], from: SpellFrom = _SPELL_START): boolean {
  const word = words[from.word];
  if (word === undefined) return from.letter === abbreviation.length;
  const skippable = _SMALL_WORDS.has(word.toLowerCase());
  return (skippable && _spells(abbreviation, words, { letter: from.letter, word: from.word + 1 })) || _wordSpellsFrom(abbreviation, words, from);
}
const _LATIN_EXPANSION_RE = /^[A-Za-z][A-Za-z' -]*$/;
const _JAPANESE_EXPANSION_RE = /^[ァ-ヺー一-鿿々・ ]{3,}$/;
const _latinMeaningKey = (words: readonly string[]): string => words.map(word => word.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')).filter(word => !_SMALL_WORDS.has(word)).join(' ');
function _meaningOf(term: string, text: string): Meaning | null {
  const words = text.split(/[\s-]+/).filter(Boolean);
  if (_LATIN_EXPANSION_RE.test(text) && _spells(term, words)) return { term, text, latin: true, key: _latinMeaningKey(words) };
  return _JAPANESE_EXPANSION_RE.test(text) ? { term, text, latin: false, key: text.replace(/[・ ]/g, '') } : null;
}
function _trailingWords(before: string): string[] {
  const tokens = before.slice(-200).trimEnd().split(/\s+/);
  return tokens.slice(tokens.findLastIndex(token => !/^[A-Za-z][A-Za-z'-]*$/.test(token)) + 1);
}
function _meaningBefore(term: string, before: string): Meaning | null {
  const words = _trailingWords(before);
  for (let i = 1; i <= words.length; i++) {
    const meaning = _meaningOf(term, words.slice(-i).join(' '));
    if (meaning) return meaning;
  }
  return null;
}
const _MEANING_AFTER_RE = /(?<![A-Za-z0-9_])([A-Z]{2,})(?![A-Za-z0-9_])\s*[（(]([^()（）\n]+)[)）]/g;
const _ABBREVIATION_IN_PARENS_RE = /[（(]([A-Z]{2,})[)）]/g;
const _MAY_HAVE_MEANING_RE = /[A-Z]{2}\s*[（(]|[（(][A-Z]{2}/;
type MeaningAt = readonly [number, Meaning];
const _meaningAt = (offset: number, meaning: Meaning | null): MeaningAt[] => (meaning ? [[offset, meaning]] : []);
const _meaningAfter = (match: RegExpExecArray): MeaningAt[] => _meaningAt(match.index, _meaningOf(match[1] ?? '', (match[2] ?? '').trim()));
const _meaningBeforeMatch = (text: string, match: RegExpExecArray): MeaningAt[] => _meaningAt(match.index, _meaningBefore(match[1] ?? '', text.slice(0, match.index)));
function _meaningsOfLine(line: string, index: number): PlacedMeaning[] {
  if (!_MAY_HAVE_MEANING_RE.test(line)) return [];
  const text = line.replace(_NOT_PROSE_RE, ' ');
  const after = [...text.matchAll(_MEANING_AFTER_RE)].flatMap(_meaningAfter);
  const before = [...text.matchAll(_ABBREVIATION_IN_PARENS_RE)].flatMap(match => _meaningBeforeMatch(text, match));
  return [...after, ...before].sort((earlier, later) => earlier[0] - later[0]).map(([, meaning]) => ({ ...meaning, index }));
}
function _glossaryMeanings({ head, index }: IndexedGlossaryEntry): PlacedMeaning[] {
  const names = _glossaryNames(head);
  const meaningsOf = (term: string): Meaning[] => names.filter(name => name !== term).map(name => _meaningOf(term, name)).filter(meaning => meaning !== null);
  return names.filter(_isAbbreviation).flatMap(meaningsOf).map(meaning => ({ ...meaning, index }));
}
const _KATAKANA_CONSONANTS_FROM_30A1 = '..........kgkgkgkgkgsssgsssssstdtg.tstdtdnnnnn.bp.bpfbp.bp.bpmmmmm......rrrrr.....nbkkbbbb';
const _ENGLISH_SOUNDS: readonly Sound[] = [[/ph/g, 'f'], [/th|sh/g, 's'], [/ch/g, 't'], [/c(?=[eiy])/g, 's'], [/ck|c|q/g, 'k'], [/x/g, 'ks'], [/l/g, 'r'], [/v/g, 'b'], [/z/g, 's'], [/j/g, 'g'], [/r(?![aeiouy])/g, ''], [/[^bdfgkmnprst]/g, '']];
const _withoutRepeats = (sounds: string): string => sounds.replace(/(.)\1+/g, '$1');
const _kanaConsonants = (run: string): string => _withoutRepeats([...run].map(kana => _KATAKANA_CONSONANTS_FROM_30A1[kana.charCodeAt(0) - 0x30a1] || '').join('').replace(/\./g, ''));
const _englishConsonants = (word: string): string => _withoutRepeats(_ENGLISH_SOUNDS.reduce((sounds, [pattern, sound]) => sounds.replace(pattern, sound), word.toLowerCase())).slice(0, 3);
const _startsLike = (run: string, word: string): boolean => run.startsWith(word) && (word.length > 1 || run.length <= 2);
function _soundsLike(japanese: string, latin: string): boolean {
  const runs = (japanese.match(/[ァ-ヺー]+/g) || []).map(_kanaConsonants);
  const words = latin.split(/[\s-]+/).map(_englishConsonants).filter(Boolean);
  return !runs.length || runs.some(run => words.some(word => _startsLike(run, word)));
}
function _sameMeaning(first: Meaning, second: Meaning): boolean {
  if (first.latin === second.latin) return first.key === second.key;
  return first.latin ? _soundsLike(second.text, first.text) : _soundsLike(first.text, second.text);
}
function _firstClash<Found extends Meaning>(meanings: readonly Found[]): readonly [Found, Found] | null {
  for (const [position, later] of meanings.entries()) {
    const earlier = meanings.slice(0, position).find(meaning => !_sameMeaning(meaning, later));
    if (earlier) return [earlier, later];
  }
  return null;
}
const _NAME_WITH_PARENTHESES_RE = /^(.+?)\s*[（(]([^()（）]+)[)）]$/;
const _expands = (abbreviation: string, expansion: string): boolean => _isAbbreviation(abbreviation) && _meaningOf(abbreviation, expansion) !== null;
function _namesInName(name: string): string[] {
  const parts = name.match(_NAME_WITH_PARENTHESES_RE);
  if (!parts) return [name];
  const outside = (parts[1] ?? '').trim(), inside = (parts[2] ?? '').trim();
  return _expands(outside, inside) || _expands(inside, outside) ? [name, outside, inside] : [name];
}
const _balloonWords = (names: readonly string[]): string[] => names.flatMap(_namesInName);
function _meaningsIn(places: readonly Place[], prose: readonly string[]): PlacedMeaning[] {
  const meanings = places.flatMap(([line, index]) => _meaningsOfLine(line, index));
  return [...meanings, ..._glossaryEntries(prose).flatMap(_glossaryMeanings)].sort((earlier, later) => earlier.index - later.index);
}

export { _NOT_PROSE_RE, _balloonWords, _firstClash, _meaningsIn, type Place, type PlacedMeaning };
