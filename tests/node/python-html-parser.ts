import { unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';

type Attribute = readonly [string, string | null | undefined];

interface StartTag {
  readonly name: string;
  readonly attrs: readonly Attribute[];
}

interface Parser {
  readonly html: string;
  rawText: string | null;
  readonly tags: StartTag[];
}

type MarkupStep = (parser: Parser, position: number) => number;

export interface InjectedMarkup {
  readonly badEvents: (readonly [string, string, string | null | undefined])[];
  readonly badHrefs: (readonly [string, string | null | undefined])[];
}

const LOCATE_TAG_END = /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*)*>?/y;
const TAG_NAME = /([a-zA-Z][^\t\n\r\f />]*)(?:[\t\n\r\f ]|\/(?!>))*/y;
const ATTRIBUTE = /((?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*)([\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?(?:[\t\n\r\f ]|\/(?!>))*/y;
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext', 'textarea', 'title']);

function stickyMatch(pattern: RegExp, text: string, position: number): RegExpExecArray | null {
  pattern.lastIndex = position;
  return pattern.exec(text);
}

const tagEnd = (html: string, position: number): number => position + (stickyMatch(LOCATE_TAG_END, html, position)?.[0].length ?? 0);
const closeAfter = (html: string, close: string, from: number): number => (html.indexOf(close, from) < 0 ? -1 : html.indexOf(close, from) + close.length);
const isQuoted = (value: string): boolean => value.length > 1 && (value[0] === "'" || value[0] === '"') && value.at(-1) === value[0];

function attributeValue(match: RegExpExecArray): string | null | undefined {
  if (!match[2]) return null;
  const raw = match[3] ?? '';
  const value = isQuoted(raw) ? raw.slice(1, -1) : match[3];
  return value ? unescapeHtml(value) : value;
}

function attributesFrom(html: string, start: number, end: number): { attrs: Attribute[]; rest: string } {
  const attrs: Attribute[] = [];
  let next = start;
  let match = next < end ? stickyMatch(ATTRIBUTE, html, next) : null;
  while (match) {
    attrs.push([(match[1] ?? '').toLowerCase(), attributeValue(match)]);
    next = ATTRIBUTE.lastIndex;
    match = next < end ? stickyMatch(ATTRIBUTE, html, next) : null;
  }
  return { attrs, rest: html.slice(next, end).trim() };
}

function parseStartTag(parser: Parser, position: number): number {
  const { html } = parser;
  const end = tagEnd(html, position + 1);
  if (html[end - 1] !== '>') return -1;
  const name = (stickyMatch(TAG_NAME, html, position + 1)?.[1] ?? '').toLowerCase();
  const { attrs, rest } = attributesFrom(html, TAG_NAME.lastIndex, end);
  if (rest !== '>' && rest !== '/>') return end;
  parser.tags.push({ name, attrs });
  if (rest === '>' && RAW_TEXT_ELEMENTS.has(name)) parser.rawText = name;
  return end;
}

function parseEndTag(parser: Parser, position: number): number {
  const { html } = parser;
  if (html.indexOf('>', position + 2) < 0) return -1;
  if (!/[a-zA-Z]/.test(html[position + 2] ?? '')) return html[position + 2] === '>' ? position + 3 : closeAfter(html, '>', position + 2);
  const end = tagEnd(html, position + 2);
  if (html[end - 1] !== '>') return -1;
  parser.rawText = null;
  return end;
}

function parseComment(parser: Parser, position: number): number {
  if (stickyMatch(/-?>/y, parser.html, position + 4)) return parser.html.indexOf('>', position + 4) + 1;
  const close = /--!?>/g;
  close.lastIndex = position + 4;
  return close.exec(parser.html) ? close.lastIndex : -1;
}

function parseDeclaration(parser: Parser, position: number): number {
  const { html } = parser;
  if (html.startsWith('<![CDATA[', position)) return closeAfter(html, ']]>', position + 9);
  if (html.slice(position, position + 9).toLowerCase() === '<!doctype') return closeAfter(html, '>', position + 9);
  return closeAfter(html, '>', position + 2);
}

const MARKUP: readonly (readonly [(html: string, position: number) => boolean, MarkupStep])[] = [
  [(html, position) => /^<[a-zA-Z]/.test(html.slice(position, position + 2)), parseStartTag],
  [(html, position) => html.startsWith('</', position), parseEndTag],
  [(html, position) => html.startsWith('<!--', position), parseComment],
  [(html, position) => html.startsWith('<?', position), (parser, position) => closeAfter(parser.html, '>', position + 2)],
  [(html, position) => html.startsWith('<!', position), parseDeclaration],
];

function endOfMarkupAt(parser: Parser, position: number): number {
  const found = MARKUP.find(([startsHere]) => startsHere(parser.html, position));
  if (found) return found[1](parser, position);
  return position + 1 < parser.html.length ? position + 1 : -1;
}

function nextMarkupAt(parser: Parser, from: number): number {
  if (!parser.rawText) return parser.html.indexOf('<', from);
  if (parser.rawText === 'plaintext') return -1;
  const close = new RegExp(`</${parser.rawText}(?=[\\t\\n\\r\\f />])`, 'gi');
  close.lastIndex = from;
  return close.exec(parser.html)?.index ?? -1;
}

function startTagsPythonsHtmlParserReads(html: string): StartTag[] {
  const parser: Parser = { html, rawText: null, tags: [] };
  let position = nextMarkupAt(parser, 0);
  while (position >= 0) {
    const end = endOfMarkupAt(parser, position);
    position = end < 0 ? -1 : nextMarkupAt(parser, end);
  }
  return parser.tags;
}

export function eventAttributesAndHtmlInHrefs(html: string): InjectedMarkup {
  const tags = startTagsPythonsHtmlParserReads(html);
  const badEvents = tags.flatMap(({ name, attrs }) => attrs.filter(([attribute]) => attribute.startsWith('on')).map(([attribute, value]) => [name, attribute, value] as const));
  const badHrefs = tags.flatMap(({ name, attrs }) => attrs.filter(([attribute, value]) => attribute === 'href' && value && value.includes('<')).map(([, value]) => [name, value] as const));
  return { badEvents, badHrefs };
}
