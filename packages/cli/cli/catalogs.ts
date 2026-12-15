import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Catalog, catalogTexts } from './schemas/catalogs.ts';

const CATALOG_DIR = new URL('../i18n/', import.meta.url);
const CATALOG_FILE = /^([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/;

const catalogLanguages = (): string[] => fs.readdirSync(CATALOG_DIR).flatMap(name => CATALOG_FILE.exec(name)?.[1] ?? []).sort((first, second) => first.localeCompare(second));

function readCatalog(lang: string): Catalog {
  const file = new URL(`${lang}.json`, CATALOG_DIR);
  const catalog = catalogTexts(fs.readFileSync(file, 'utf-8'));
  if (catalog === undefined) throw new TypeError(fileURLToPath(file));
  return catalog;
}

export const I18N_CATALOGS: Readonly<Record<string, Catalog>> = Object.fromEntries(catalogLanguages().map(lang => [lang, readCatalog(lang)]));
