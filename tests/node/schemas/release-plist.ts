import { readRepoText } from './release-repo.ts';

export type PlistValue = string | number | boolean | PlistValue[] | PlistDict;

export interface PlistDict {
  readonly [key: string]: PlistValue;
}

interface PlistTag {
  readonly closing: boolean;
  readonly name: string;
  readonly empty: boolean;
  readonly text: string;
}

const TAG = /<(\/?)([a-z]+)[^>]*?(\/?)>([^<]*)/g;
const NUMBER_TAGS = new Set(['integer', 'real']);
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const unescapeXml = (text: string): string => text.replace(/&(\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole);

const plistTags = (xml: string): PlistTag[] =>
  [...xml.matchAll(TAG)].map(([, slash = '', name = '', selfClosing = '', text = '']) => ({
    closing: slash === '/',
    name,
    empty: selfClosing === '/',
    text: unescapeXml(text),
  }));

function scalar(tag: PlistTag): PlistValue {
  if (tag.name === 'true') return true;
  if (tag.name === 'false') return false;
  if (NUMBER_TAGS.has(tag.name)) return Number(tag.text);
  return tag.text;
}

function emptyValue(tag: PlistTag): PlistValue {
  if (tag.name === 'array') return [];
  if (tag.name === 'dict') return {};
  if (tag.name === 'string') return '';
  return scalar(tag);
}

class PlistReader {
  readonly #tags: readonly PlistTag[];
  #cursor = 0;

  constructor(tags: readonly PlistTag[]) {
    this.#tags = tags;
  }

  next(): PlistTag {
    const tag = this.#tags[this.#cursor];
    if (tag === undefined) throw new Error('Info.plist ends before its last value closes');
    this.#cursor += 1;
    return tag;
  }

  closes(name: string): boolean {
    const tag = this.#tags[this.#cursor];
    if (tag?.closing !== true || tag.name !== name) return false;
    this.#cursor += 1;
    return true;
  }

  textOf(name: string): string {
    const opening = this.next();
    if (opening.closing || opening.name !== name) throw new Error(`Info.plist has <${opening.name}> where <${name}> belongs`);
    if (opening.empty) return '';
    this.next();
    return opening.text;
  }

  value(): PlistValue {
    const tag = this.next();
    if (tag.empty) return emptyValue(tag);
    if (tag.name === 'array') return this.#array();
    if (tag.name === 'dict') return this.#dict();
    this.next();
    return scalar(tag);
  }

  #array(): PlistValue[] {
    const items: PlistValue[] = [];
    while (!this.closes('array')) items.push(this.value());
    return items;
  }

  #dict(): PlistDict {
    const entries: Record<string, PlistValue> = {};
    while (!this.closes('dict')) entries[this.textOf('key')] = this.value();
    return entries;
  }
}

const isPlistDict = (value: PlistValue | undefined): value is PlistDict => typeof value === 'object' && !Array.isArray(value);

export function readPlistDict(rel: string): PlistDict {
  const reader = new PlistReader(plistTags(readRepoText(rel)).filter(tag => tag.name !== 'plist'));
  const root = reader.value();
  if (isPlistDict(root)) return root;
  throw new TypeError(`${rel} does not hold a dictionary`);
}

export function plistDicts(value: PlistValue | undefined): PlistDict[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isPlistDict);
}

const isText = (value: PlistValue): value is string => typeof value === 'string';

export function plistTexts(value: PlistValue | undefined): string[] | undefined {
  if (!Array.isArray(value) || !value.every(isText)) return undefined;
  return value.filter(isText);
}

export const plistText = (value: PlistValue | undefined): string | undefined => (typeof value === 'string' ? value : undefined);
