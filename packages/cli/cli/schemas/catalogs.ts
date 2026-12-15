export type Catalog = Readonly<Record<string, string>>;

const isCatalog = (value: unknown): value is Catalog => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(text => typeof text === 'string');

export function catalogTexts(text: string): Catalog | undefined {
  const catalog: unknown = JSON.parse(text);
  return isCatalog(catalog) ? catalog : undefined;
}
