import { object, string } from '../../vendor/zod/index.js';

export interface SavedFile {
  readonly path: string;
  readonly content: string;
}

const SAVED_FILE = object({ path: string(), content: string().refine(content => content.isWellFormed()) });

const parsedJson = (text: string): unknown => JSON.parse(text);

export const savedFileOf = (text: string): SavedFile | undefined => SAVED_FILE.safeParse(parsedJson(text)).data;

export const queryValue = (query: string, name: string): string => new URLSearchParams(query).get(name) ?? '';
