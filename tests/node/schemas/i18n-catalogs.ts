import fs from 'node:fs';
import { type Callable, callable, liveRecord, textOf } from './studio-values.ts';

export type CatalogRecord = Readonly<Record<string, unknown>>;

export interface ReaderTextData {
  readonly byLanguage: Readonly<Record<string, CatalogRecord>>;
  readonly fallback: CatalogRecord;
}

export interface PageReaderText {
  readonly readerText: Callable;
  readonly filledReaderText: Callable;
}

function parsedRecord(text: string, what: string): CatalogRecord {
  const parsed: unknown = JSON.parse(text);
  return liveRecord(parsed, what);
}

export const readCatalogRecord = (path: string): CatalogRecord => parsedRecord(fs.readFileSync(path, 'utf-8'), path);

export function readTextCatalog(path: string): Readonly<Record<string, string>> {
  const texts = Object.entries(readCatalogRecord(path)).map(([key, text]) => [key, textOf(text, `${path} ${key}`)] as const);
  return Object.fromEntries(texts);
}

export const i18nParamsOf = (json: string): CatalogRecord => parsedRecord(json, 'data-i18n-params');

export function readerTextData(json: string): ReaderTextData {
  const shipped = parsedRecord(json, 'the shipped reader text');
  const byLanguage = liveRecord(shipped['byLanguage'], 'the reader text by language');
  const languages = Object.entries(byLanguage).map(([lang, texts]) => [lang, liveRecord(texts, `the reader text of ${lang}`)] as const);
  return { byLanguage: Object.fromEntries(languages), fallback: liveRecord(shipped['fallback'], 'the fallback reader text') };
}

export function pageReaderText(value: unknown): PageReaderText {
  const found = liveRecord(value, 'the page reader text module');
  return { readerText: callable(found['readerText'], 'readerText'), filledReaderText: callable(found['filledReaderText'], 'filledReaderText') };
}
