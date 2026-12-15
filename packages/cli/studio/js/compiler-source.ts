type Frontmatter = { meta: Record<string, string>; body: string; keyLines: Record<string, number>; bodyLine: number };
type FrontmatterEntries = Pick<Frontmatter, 'meta' | 'keyLines'>;
type ProseCounts = { japanese: number; latinLetters: number; latinWords: number };

const _DIR_OPEN_RE = /^(:{3,})\s*([a-zA-Z][\p{L}\p{N}\x5f-]*)(?:\s+(.*))?$/u;
const _DIRECTIVE_CLOSER_RE = /^:{3,}$/;
const _HEADING_RE = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const _FENCE_RE = /^(`{3,}|~{3,})([^\s`~]*)(.*)$/;
const _UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const _OL_RE = /^(\s*)\d+[.)]\s+(.*)$/;
const _HR_RE = /^(?:[-*\x5f]\s*){3,}$/;

const _lineAt = (lines: readonly string[], index: number): string => lines[index] ?? '';
const _groupOf = (match: RegExpMatchArray | null, group: number): string => match?.[group] ?? '';

function _normalizeInput(raw: string): string {
  return raw.replace(/\x00/g, '').replace(/^\ufeff+/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
function _frontmatterValue(text: string): string {
  const value = text.trim();
  const quoted = value.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
  return quoted ? _groupOf(quoted, 2) : value.replace(/(?:^|\s+)#.*$/, '').trim();
}
const _FRONTMATTER_KEY_LINE = /^[^\s:#"'-][^:]*:/;
function _addFrontmatterLine(entries: FrontmatterEntries, line: string, position: number): boolean {
  if (!_FRONTMATTER_KEY_LINE.test(line)) return false;
  const colon = line.indexOf(':');
  const key = line.slice(0, colon).trim().toLowerCase();
  entries.meta[key] = _frontmatterValue(line.slice(colon + 1));
  entries.keyLines[key] = position + 2;
  return true;
}
function _frontmatterEntries(text: string): FrontmatterEntries | null {
  const entries: FrontmatterEntries = { meta: {}, keyLines: {} };
  for (const [position, rawLine] of text.split('\n').entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (!_addFrontmatterLine(entries, line, position)) return null;
  }
  return entries;
}
const _withoutFrontmatter = (source: string): Frontmatter => ({ meta: {}, body: source, keyLines: {}, bodyLine: 1 });
function _splitFrontmatter(raw: string): Frontmatter {
  const source = _normalizeInput(raw);
  const block = source.match(/^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/);
  if (!block) return _withoutFrontmatter(source);
  const entries = _frontmatterEntries(block[1] || '');
  if (!entries) return _withoutFrontmatter(source);
  return { meta: entries.meta, body: source.slice(block[0].length), keyLines: entries.keyLines, bodyLine: block[0].split('\n').length };
}

const _PROSE_STRIP = /<!--(?:(?!<!--)[\s\S])*?-->|<(style|script|pre|code)\b(?:(?!<\1\b)[\s\S])*?<\/\1>|(?:^|\n)[ \t]*(`{3,}(?!`)|~{3,}(?!~))[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)|`[^`\n]+`|<[^<>]*>|&#?[0-9a-z]+;/gi;
const _JAPANESE = 1, _LATIN_LETTER = 2, _LATIN_DIGIT = 4, _LATIN_WORD = _LATIN_LETTER | _LATIN_DIGIT;
const _CODE_UNIT_CLASS = new Uint8Array(0x10000);
const _CODE_UNIT_RANGES: readonly (readonly [number, number, number])[] = [[0x3040, 0x30ff, _JAPANESE], [0x4e00, 0x9fff, _JAPANESE], [0x41, 0x5a, _LATIN_LETTER], [0x61, 0x7a, _LATIN_LETTER], [0x30, 0x39, _LATIN_DIGIT]];
for (const [first, last, unitClass] of _CODE_UNIT_RANGES) _CODE_UNIT_CLASS.fill(unitClass, first, last + 1);
function _proseCounts(prose: string): ProseCounts {
  const classOf = _CODE_UNIT_CLASS, length = prose.length;
  let japanese = 0, latinLetters = 0, latinWords = 0, inWord = false;
  for (let i = 0; i < length; i++) {
    const cls = classOf[prose.charCodeAt(i)] ?? 0, wordUnit = (cls & _LATIN_WORD) !== 0;
    japanese += cls === _JAPANESE ? 1 : 0;
    latinLetters += cls === _LATIN_LETTER ? 1 : 0;
    latinWords += wordUnit && !inWord ? 1 : 0;
    inWord = wordUnit;
  }
  return { japanese, latinLetters, latinWords };
}
function _isJa(body: string): boolean {
  const { japanese, latinLetters } = _proseCounts(body.replace(_PROSE_STRIP, ' '));
  return japanese * 10 > japanese + latinLetters;
}
function _readingMinutes(markup: string): number {
  const { japanese, latinWords } = _proseCounts(markup.replace(_PROSE_STRIP, ' '));
  return Math.max(1, Math.ceil(japanese / 500 + latinWords / 220));
}

export { _DIRECTIVE_CLOSER_RE, _DIR_OPEN_RE, _FENCE_RE, _HEADING_RE, _HR_RE, _OL_RE, _UL_RE, _groupOf, _isJa, _lineAt, _readingMinutes, _splitFrontmatter, type Frontmatter };
