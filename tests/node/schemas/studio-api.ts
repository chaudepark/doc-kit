type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function parsedRecord(text: string, what: string): JsonRecord {
  const parsed: unknown = JSON.parse(text);
  if (isRecord(parsed)) return parsed;
  throw new TypeError(`${what} is not a JSON object`);
}

const nameOf = (item: unknown): unknown => (isRecord(item) ? item['name'] : undefined);

export function listedFileNames(body: string): unknown[] {
  const files = parsedRecord(body, 'the file list')['files'];
  if (!Array.isArray(files)) throw new TypeError('the file list has no files');
  return files.map((item: unknown) => nameOf(item));
}

export const jsonBody = (body: string): JsonRecord => parsedRecord(body, 'the reply');

export function stringRecordOf(text: string, what: string): Record<string, string> {
  const parsed = parsedRecord(text, what);
  return Object.fromEntries(Object.entries(parsed).flatMap(([key, value]) => (typeof value === 'string' ? [[key, value]] : [])));
}

export function manifestModules(text: string): string[] {
  const modules = parsedRecord(text, 'the Studio manifest')['modules'];
  if (Array.isArray(modules) && modules.every(name => typeof name === 'string')) return modules.map(String);
  throw new TypeError('the Studio manifest lists no modules');
}
