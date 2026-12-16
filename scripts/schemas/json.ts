export type JsonRecord = Readonly<Record<string, unknown>>;

export const isJsonRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseJson = (text: string): unknown => JSON.parse(text);

export const recordOrEmpty = (value: unknown): JsonRecord => (isJsonRecord(value) ? value : {});

export function parseJsonRecord(text: string, where: string): JsonRecord {
  const value = parseJson(text);
  if (isJsonRecord(value)) return value;
  throw new TypeError(`${where} is not a JSON object`);
}

export function textAt(record: JsonRecord, key: string, where: string): string {
  const value = record[key];
  if (typeof value === 'string') return value;
  throw new TypeError(`${where}: ${key} is not a string`);
}

export const optionalTextAt = (record: JsonRecord, key: string): string | undefined => {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
};

export const recordAt = (record: JsonRecord, key: string): JsonRecord => recordOrEmpty(record[key]);
