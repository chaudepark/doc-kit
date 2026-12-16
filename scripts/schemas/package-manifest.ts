import { type JsonRecord, isJsonRecord, optionalTextAt, parseJsonRecord, recordAt, recordOrEmpty, textAt } from './json.ts';

export interface PackedFiles {
  readonly files: readonly string[];
  readonly bins: readonly string[];
}

export interface NamedVersion {
  readonly name: unknown;
  readonly version: unknown;
}

function textsAt(record: JsonRecord, key: string, where: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) throw new TypeError(`${where}: ${key} is not a list`);
  return value.map((item: unknown) => (typeof item === 'string' ? item : String(item)));
}

const textValues = (record: JsonRecord): string[] => Object.values(record).map(value => (typeof value === 'string' ? value : String(value)));

export function packedFilesOf(text: string, where: string): PackedFiles {
  const manifest = parseJsonRecord(text, where);
  return { files: textsAt(manifest, 'files', where), bins: textValues(recordAt(manifest, 'bin')) };
}

export const versionOf = (text: string, where: string): string => textAt(parseJsonRecord(text, where), 'version', where);

export function nameAndVersionOf(text: string): NamedVersion {
  const manifest = recordOrEmpty(JSON.parse(text));
  return { name: manifest['name'], version: manifest['version'] };
}

export const devDependencyOf = (text: string, name: string): string | undefined => optionalTextAt(recordAt(recordOrEmpty(JSON.parse(text)), 'devDependencies'), name);

export function exportedPathOf(text: string, subpath: string): string | undefined {
  const exported = recordOrEmpty(JSON.parse(text))['exports'];
  return isJsonRecord(exported) ? optionalTextAt(exported, subpath) : undefined;
}

export function packageManifestOf(text: string | undefined): JsonRecord {
  return text === undefined ? {} : recordOrEmpty(JSON.parse(text));
}
