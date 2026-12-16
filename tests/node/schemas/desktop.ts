import { readFileSync, readdirSync } from 'node:fs';

export type JsonRecord = Readonly<Record<string, unknown>>;
export type Catalog = Readonly<Record<string, string>>;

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
