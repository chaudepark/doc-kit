import { readFileSync, readdirSync } from 'node:fs';

export type JsonRecord = Readonly<Record<string, unknown>>;
export type Catalog = Readonly<Record<string, string>>;
export type PlistValue = boolean | string;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

const isCatalog = (value: JsonRecord): value is Catalog => Object.values(value).every(text => typeof text === 'string');

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

const recordOrEmpty = (value: unknown): JsonRecord => (isRecord(value) ? value : {});

function readJsonRecord(path: string): JsonRecord {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'));
  if (isRecord(parsed)) return parsed;
  throw new TypeError(`${path} holds no JSON object`);
}

export const capabilityPermissions = (path: string): unknown => readJsonRecord(path)['permissions'];

export const tauriWithGlobalTauri = (path: string): boolean => Boolean(recordOrEmpty(readJsonRecord(path)['app'])['withGlobalTauri']);

export function tauriBundleIcons(path: string): string[] {
  const icons = recordOrEmpty(readJsonRecord(path)['bundle'])['icon'];
  if (isStringList(icons)) return icons;
  throw new TypeError(`${path}: bundle.icon is not a list of paths`);
}

function readCatalog(path: string): Catalog {
  const catalog = readJsonRecord(path);
  if (isCatalog(catalog)) return catalog;
  throw new TypeError(`${path}: a catalog maps keys to text`);
}

export function readCatalogs(dir: string): ReadonlyMap<string, Catalog> {
  const names = readdirSync(dir).filter(name => name.endsWith('.json')).sort();
  return new Map(names.map(name => [name.slice(0, -'.json'.length), readCatalog(`${dir}/${name}`)] as const));
}

export const pngWidth = (path: string): number => readFileSync(path).readUInt32BE(16);

const PLIST_ENTRY = /\s*<key>([^<]*)<\/key>\s*<(\w+)(\/?)>/y;
const PLIST_TOP_DICT = /<plist[^>]*>\s*<dict>/;

function elementEnd(xml: string, name: string, from: number): number {
  let depth = 1;
  for (const tag of xml.slice(from).matchAll(new RegExp(`<(/?)${name}>`, 'g'))) {
    depth += tag[1] === '/' ? -1 : 1;
    if (depth === 0) return from + tag.index + tag[0].length;
  }
  throw new TypeError(`<${name}> is never closed`);
}

function plistLeaf(name: string, selfClosing: boolean): PlistValue {
  if (selfClosing && name === 'true') return true;
  if (selfClosing && name === 'false') return false;
  return `<${name}>`;
}

interface PlistEntry {
  readonly key: string;
  readonly value: PlistValue;
  readonly end: number;
}

function plistEntry(xml: string, from: number): PlistEntry | undefined {
  PLIST_ENTRY.lastIndex = from;
  const found = PLIST_ENTRY.exec(xml);
  if (found === null) return undefined;
  const [, key = '', name = '', slash = ''] = found;
  if (slash === '/') return { key, value: plistLeaf(name, true), end: PLIST_ENTRY.lastIndex };
  const end = elementEnd(xml, name, PLIST_ENTRY.lastIndex);
  const inner = xml.slice(PLIST_ENTRY.lastIndex, end - `</${name}>`.length);
  return { key, value: name === 'string' ? inner : plistLeaf(name, false), end };
}

export function plistTopLevel(path: string): ReadonlyMap<string, PlistValue> {
  const xml = readFileSync(path, 'utf-8');
  const top = PLIST_TOP_DICT.exec(xml);
  if (top === null) throw new TypeError(`${path} holds no top-level <dict>`);
  const entries = new Map<string, PlistValue>();
  let entry = plistEntry(xml, top.index + top[0].length);
  while (entry !== undefined) {
    entries.set(entry.key, entry.value);
    entry = plistEntry(xml, entry.end);
  }
  return entries;
}

function addCargoKey(tables: Map<string, Set<string>>, current: string | undefined, line: string): void {
  const equals = line.indexOf('=');
  if (current === undefined || equals === -1) return;
  tables.get(current)?.add(line.slice(0, equals).trim());
}

export function cargoTableKeys(path: string): ReadonlyMap<string, ReadonlySet<string>> {
  const tables = new Map<string, Set<string>>();
  let current: string | undefined;
  for (const line of readFileSync(path, 'utf-8').split('\n').map(text => text.trim())) {
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      current = line;
      tables.set(current, tables.get(current) ?? new Set());
      continue;
    }
    addCargoKey(tables, current, line);
  }
  return tables;
}
