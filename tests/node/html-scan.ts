import { unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';

type Attribute = readonly [string, string | null];

interface StartTag {
  readonly tag: string;
  readonly attrs: readonly Attribute[];
}

interface Markup {
  readonly end: number;
  readonly start?: StartTag;
  readonly raw?: string;
}

export interface TagsEventsAndIsland {
  readonly events: (readonly [string, string])[];
  readonly tags: string[];
  island: string;
}

const TAG_NAME = /<([a-zA-Z][^\t\n\r\f />\u0000]*)(?:\s|\/(?!>))*/y;
const ATTRIBUTE = /([^\s/>][^\s/=>]*)(?:\s*=+\s*('[^']*'|"[^"]*"|(?!['"])[^>\s]*))?(?:\s|\/(?!>))*/y;
const RAW_TEXT_TAGS = new Set(['script', 'style']);

function attributeValue(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const quoted = /^'[\s\S]*'$|^"[\s\S]*"$/.test(raw);
  return unescapeHtml(quoted ? raw.slice(1, -1) : raw);
}

function attributesFrom(html: string, position: number): { attrs: Attribute[]; end: number } {
  const attrs: Attribute[] = [];
  ATTRIBUTE.lastIndex = position;
  let found = ATTRIBUTE.exec(html);
  while (found && found[0]) {
    attrs.push([(found[1] ?? '').toLowerCase(), attributeValue(found[2])]);
    found = ATTRIBUTE.exec(html);
  }
  return { attrs, end: found ? ATTRIBUTE.lastIndex : position };
}

function endAfter(html: string, marker: string, from: number): number {
  const position = html.indexOf(marker, from);
  return position < 0 ? html.length : position + marker.length;
}

function startTagAt(html: string, lower: string, position: number): Markup {
  TAG_NAME.lastIndex = position;
  const tag = (TAG_NAME.exec(html)?.[1] ?? '').toLowerCase();
  const { attrs, end: attrsEnd } = attributesFrom(html, TAG_NAME.lastIndex);
  const tagEnd = endAfter(html, '>', attrsEnd);
  if (!RAW_TEXT_TAGS.has(tag)) return { end: tagEnd, start: { tag, attrs }, raw: '' };
  const close = lower.indexOf(`</${tag}`, tagEnd);
  const rawEnd = close < 0 ? html.length : close;
  return { end: rawEnd, start: { tag, attrs }, raw: html.slice(tagEnd, rawEnd) };
}

function markupAt(html: string, lower: string, position: number): Markup {
  if (html.startsWith('<!--', position)) return { end: endAfter(html, '-->', position + 4) };
  if (html.startsWith('</', position)) return { end: endAfter(html, '>', position) };
  if (/^<[a-zA-Z]/.test(html.slice(position, position + 2))) return startTagAt(html, lower, position);
  if (html.startsWith('<!', position) || html.startsWith('<?', position)) return { end: endAfter(html, '>', position) };
  return { end: position + 1 };
}

const isDataIsland = ({ tag, attrs }: StartTag): boolean => tag === 'script' && attrs.some(([name, value]) => name === 'id' && value === 'dk-data');

function recordStartTag(found: TagsEventsAndIsland, start: StartTag, raw: string): void {
  found.tags.push(start.tag);
  found.events.push(...start.attrs.filter(([name]) => name.startsWith('on')).map(([name]) => [start.tag, name] as const));
  if (isDataIsland(start)) found.island += raw;
}

export function collectTagsEventsAndIsland(html: string): TagsEventsAndIsland {
  const lower = html.toLowerCase();
  const found: TagsEventsAndIsland = { events: [], tags: [], island: '' };
  let position = html.indexOf('<');
  while (position >= 0) {
    const markup = markupAt(html, lower, position);
    if (markup.start) recordStartTag(found, markup.start, markup.raw ?? '');
    position = html.indexOf('<', markup.end);
  }
  return found;
}
