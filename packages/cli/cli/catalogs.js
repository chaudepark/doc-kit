import fs from 'node:fs';

const CATALOG_DIR = new URL('../i18n/', import.meta.url);
const CATALOG_FILE = /^([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/;

const catalogFiles = () => fs.readdirSync(CATALOG_DIR).map(name => name.match(CATALOG_FILE)).filter(Boolean);

export const I18N_CATALOGS = Object.fromEntries(
  catalogFiles().sort((a, b) => a[1].localeCompare(b[1])).map(([name, lang]) => [lang, JSON.parse(fs.readFileSync(new URL(name, CATALOG_DIR), 'utf-8'))]),
);
