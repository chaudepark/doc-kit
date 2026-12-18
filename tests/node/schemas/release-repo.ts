import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type JsonRecord = Readonly<Record<string, unknown>>;

export const REPO = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');

export const repoPath = (rel: string): string => `${REPO}/${rel}`;

export const repoFileExists = (rel: string): boolean => existsSync(repoPath(rel));

export const readRepoText = (rel: string): string => readFileSync(repoPath(rel), 'utf-8');

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function asRecord(value: unknown, where: string): JsonRecord {
  if (isRecord(value)) return value;
  throw new TypeError(`${where} is not a JSON object`);
}

function asText(value: unknown, where: string): string {
  if (typeof value === 'string') return value;
  throw new TypeError(`${where} is not a string`);
}

function asList(value: unknown, where: string): readonly unknown[] {
  if (Array.isArray(value)) return value.map((item: unknown) => item);
  throw new TypeError(`${where} is not a JSON array`);
}

export const parseJsonRecord = (text: string, where: string): JsonRecord => asRecord(JSON.parse(text), where);

export const readJsonRecord = (rel: string): JsonRecord => parseJsonRecord(readRepoText(rel), rel);

export const recordAt = (record: JsonRecord, key: string): JsonRecord => asRecord(record[key], key);

export const textAt = (record: JsonRecord, key: string): string => asText(record[key], key);

export function optionalTextAt(record: JsonRecord, key: string): string | undefined {
  const value = record[key];
  return value === undefined ? undefined : asText(value, key);
}

const ENGINE_FLOOR = /^(?:\^|>=)(\d+)\.(\d+)\.(\d+)$/;

export function nodeEngineFloors(): ReadonlyMap<number, readonly number[]> {
  const range = textAt(recordAt(readJsonRecord('packages/cli/package.json'), 'engines'), 'node');
  return new Map(
    range.split('||').map(part => {
      const found = ENGINE_FLOOR.exec(part.trim());
      if (!found) throw new TypeError(`engines.node: ${part.trim()} is not ^x.y.z or >=x.y.z`);
      const version = found.slice(1).map(Number);
      return [version[0] ?? 0, version];
    }),
  );
}

export const textsAt = (record: JsonRecord, key: string): string[] => asList(record[key], key).map(item => asText(item, key));

export const recordsAt = (record: JsonRecord, key: string): JsonRecord[] => asList(record[key], key).map(item => asRecord(item, key));
