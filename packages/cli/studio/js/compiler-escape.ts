import { _HTML5_NAMED_REFERENCES, _NAMED_REFERENCES_VALID_WITHOUT_SEMICOLON, _NUMERIC_REFERENCES_REMAPPED } from './compiler-entities.ts';

type Escape = (value: unknown) => string;
type Slugger = (text: unknown) => string;
type BookFiles = Readonly<Record<string, string>>;

const _ATTR_SPECIALS = /[&<>"']/;
const _TEXT_SPECIALS = /[&<>]/;
const _escapedAttr = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const _escapedText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _escapedDocText = (text: string): string => text.replace(/&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _whenAny = (specials: RegExp, escape: (text: string) => string): Escape => value => {
  const text = String(value);
  return specials.test(text) ? escape(text) : text;
};
const _escAttr: Escape = _whenAny(_ATTR_SPECIALS, _escapedAttr);
const _escText: Escape = _whenAny(_TEXT_SPECIALS, _escapedText);
const _escDocText: Escape = _whenAny(_TEXT_SPECIALS, _escapedDocText);

const _DROPPED_CODE_POINT_RANGES: readonly (readonly [number, number])[] = [[0x1, 0x8], [0xb, 0xb], [0xe, 0x1f], [0x7f, 0x9f], [0xfdd0, 0xfdef]];
const _isDroppedCodePoint = (codePoint: number): boolean => (codePoint & 0xfffe) === 0xfffe || _DROPPED_CODE_POINT_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
const _isOutsideUnicode = (codePoint: number): boolean => (codePoint >= 0xd800 && codePoint <= 0xdfff) || codePoint > 0x10ffff;
const _isHexReference = (digits: string): boolean => digits[1] === 'x' || digits[1] === 'X';
function _decodeNumericReference(reference: string): string {
  const digits = reference.replace(/;$/, '');
  const codePoint = _isHexReference(digits) ? parseInt(digits.slice(2), 16) : parseInt(digits.slice(1), 10);
  const remapped = _NUMERIC_REFERENCES_REMAPPED.get(codePoint);
  if (remapped !== undefined) return remapped;
  if (_isOutsideUnicode(codePoint)) return '�';
  return _isDroppedCodePoint(codePoint) ? '' : String.fromCodePoint(codePoint);
}
function _namedReferenceWithSemicolon(name: string): string | null {
  return Object.hasOwn(_HTML5_NAMED_REFERENCES, name) ? (_HTML5_NAMED_REFERENCES[name] ?? null) : null;
}
function _namedReferenceValue(name: string): string | null {
  if (name.endsWith(';')) return _namedReferenceWithSemicolon(name.slice(0, -1));
  return _NAMED_REFERENCES_VALID_WITHOUT_SEMICOLON.has(name) ? (_HTML5_NAMED_REFERENCES[name] ?? null) : null;
}
function _decodeNamedReference(name: string): string {
  const whole = _namedReferenceValue(name);
  if (whole !== null) return whole;
  const chars = [...name];
  for (let i = chars.length - 1; i > 1; i--) {
    const prefix = _namedReferenceValue(chars.slice(0, i).join(''));
    if (prefix !== null) return prefix + chars.slice(i).join('');
  }
  return '&' + name;
}
const _CHARACTER_REFERENCE = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;
const _decodeReference = (_: string, reference: string): string => (reference.startsWith('#') ? _decodeNumericReference(reference) : _decodeNamedReference(reference));
function _unescapeHtml(value: unknown): string {
  const text = String(value);
  if (!text.includes('&')) return text;
  return text.replace(_CHARACTER_REFERENCE, _decodeReference);
}
const _unescapeReferencesTheTextKeeps = (text: string): string => _unescapeHtml(_escDocText(text));

const _PAGE_IDS: readonly string[] = ['all', 'home', 'dk-search', 'dk-search-res', 'dk-balloon', 'dk-balloon-t', 'dk-balloon-b', 'dk-balloon-m',
  'dk-drawer', 'dk-drawer-bg', 'dk-drawer-h', 'dk-drawer-in', 'dk-drawer-list', 'dk-data'];
function _slugBase(text: unknown): string {
  const plain = _unescapeHtml(String(text).replace(/<[^>]+>/g, '')).trim().toLowerCase();
  return plain.replace(/[^\p{L}\p{N}\x5f\u3040-\u30ff\u4e00-\u9fff-]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
}
function _nextSlug(counts: Map<string, number>, text: unknown): string {
  const base = _slugBase(text);
  const count = (counts.get(base) || 0) + 1;
  counts.set(base, count);
  return count === 1 ? base : `${base}-${count}`;
}
function _makeSlugger(reserved: readonly string[] = []): Slugger {
  const counts = new Map(reserved.map((name): [string, number] => [name, 1]));
  return text => _nextSlug(counts, text);
}

const _BOOK_PAGE_LINK = /^([\p{L}\p{N}\x5f.-]+\.md)(#[^\n]*)?\n?$/u;
function _bookPageLink(url: string, bookFiles: BookFiles): string {
  const link = url.match(_BOOK_PAGE_LINK);
  const file = link?.[1];
  if (file === undefined || !Object.hasOwn(bookFiles, file)) return url;
  return bookFiles[file] + (link?.[2] || '');
}
function _rewriteLink(url: string, bookFiles: BookFiles = {}): string {
  if (url.includes('\x00')) return '#';
  return /^(?:javascript|vbscript|data|file):/i.test(url.replace(/[\u0000-\u001f\s]+/g, '')) ? '#' : _bookPageLink(url, bookFiles);
}

const _PYTHON_REPR_ESCAPED = /[\\'\t\n\r]|[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;
const _PYTHON_REPR_NAMED_ESCAPES: ReadonlyMap<string, string> = new Map([['\\', '\\\\'], ['\t', '\\t'], ['\n', '\\n'], ['\r', '\\r']]);
function _pythonReprCodePoint(codePoint: number): string {
  if (codePoint < 0x100) return '\\x' + codePoint.toString(16).padStart(2, '0');
  if (codePoint < 0x10000) return '\\u' + codePoint.toString(16).padStart(4, '0');
  return '\\U' + codePoint.toString(16).padStart(8, '0');
}
function _pythonReprEscape(char: string, quote: string): string {
  if (char === "'") return quote === "'" ? "\\'" : char;
  const named = _PYTHON_REPR_NAMED_ESCAPES.get(char);
  if (named !== undefined) return named;
  return _pythonReprCodePoint(char.codePointAt(0) ?? 0);
}
function _pythonRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  return quote + text.replace(_PYTHON_REPR_ESCAPED, char => _pythonReprEscape(char, quote)) + quote;
}

function _rawW(text: string): number {
  let width = 0;
  for (const char of text) width += char > '\u2e7f' ? 2 : 1;
  return width;
}
const _visW = (value: unknown): number => _rawW(String(value).replace(/<[^>]+>|[`*~[\]]/g, '').trim());

const _PAGE_ID_ATTRIBUTE = new RegExp(String.raw`[\s"'/]id\s*=\s*["']?(?:${_PAGE_IDS.join('|')})(?=["'\s/>]|$)`, 'i');
function _rawHtmlSafe(html: string): boolean {
  const flat = _unescapeHtml(html).replace(/[\u0000- \u007f-\u009f]+/g, '');
  return !(
    _PAGE_ID_ATTRIBUTE.test(_unescapeHtml(html)) ||
    /[\s"'/]on[a-z]+\s*=/i.test(html) ||
    /<\s*\/?\s*(?:script|iframe|frame|frameset|object|embed|applet|base|meta|link|form|portal|noscript|template|math)\b/i.test(html) ||
    /(?:javascript|vbscript|livescript):/i.test(flat) ||
    /data:(?!image\/(?:png|jpe?g|gif|webp|avif)[;,])/i.test(flat) ||
    /srcdoc|formaction|@import/i.test(flat)
  );
}

export { _PAGE_IDS, _escAttr, _escDocText, _escText, _makeSlugger, _pythonRepr, _rawHtmlSafe, _rawW, _rewriteLink, _unescapeHtml, _unescapeReferencesTheTextKeeps, _visW, type BookFiles, type Escape, type Slugger };
