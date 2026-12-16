type JsonRecord = Readonly<Record<string, unknown>>;

export type PageTerms = Readonly<Record<string, JsonRecord>>;

export type DataPath = readonly (string | number)[];

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

const recordOrEmpty = (value: unknown): JsonRecord => (isRecord(value) ? value : {});

const stepInto = (value: unknown, key: string | number): unknown => (typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined);

export function pageTerms(islandJson: string): PageTerms {
  const island: unknown = JSON.parse(islandJson);
  const terms = recordOrEmpty(recordOrEmpty(island)['terms']);
  return Object.fromEntries(Object.entries(terms).map(([id, term]) => [id, recordOrEmpty(term)]));
}

export function termText(terms: PageTerms, id: string, field: string): string {
  const text = terms[id]?.[field];
  if (typeof text === 'string') return text;
  throw new TypeError(`term ${id} has no text ${field}`);
}

export function pageDataAt(json: string, path: DataPath): unknown {
  const parsed: unknown = JSON.parse(json);
  return path.reduce(stepInto, parsed);
}
