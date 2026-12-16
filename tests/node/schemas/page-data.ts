type JsonRecord = Readonly<Record<string, unknown>>;

export type PageTerms = Readonly<Record<string, JsonRecord>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

const recordOrEmpty = (value: unknown): JsonRecord => (isRecord(value) ? value : {});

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
