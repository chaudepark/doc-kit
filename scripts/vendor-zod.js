#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const ZOD_SOURCE = `${REPO}/node_modules/zod`;
export const ZOD_VENDOR = `${REPO}/packages/cli/vendor/zod`;
export const BUNDLE = 'index.js';
export const DECLARATIONS = 'index.d.ts';
export const LICENSE = 'LICENSE';
export const VENDORED_FILES = [BUNDLE, DECLARATIONS, LICENSE];
export const SCHEMA_ROOT = `${REPO}/packages/cli`;
const SCHEMA_MODULE = /(?:^|\/)schemas\/[^/]+\.ts$/;
const VENDOR_IMPORT = /^import \{([^}]*)\} from '(?:\.\.\/)+vendor\/zod\/index\.js';$/gm;
const TYPE_ONLY = /^type\s/;

const ENTRY = '\0vendor-zod-entry';

export class VendorFailure extends Error {}

export function pinnedVersion() {
  const pinned = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies?.zod;
  if (!/^\d+\.\d+\.\d+$/.test(pinned ?? '')) throw new VendorFailure(`package.json pins no exact zod version: ${pinned}`);
  return pinned;
}

function installedVersion(from) {
  const manifest = `${from}/package.json`;
  if (!fs.existsSync(manifest)) throw new VendorFailure(`${manifest} is missing: run make deps`);
  return JSON.parse(fs.readFileSync(manifest, 'utf-8')).version;
}

const schemaModules = root =>
  fs.readdirSync(root, { recursive: true }).map(String).filter(rel => SCHEMA_MODULE.test(rel) && !rel.startsWith('dist/') && !rel.startsWith('vendor/')).sort();

const importedValues = specifiers => specifiers.split(',').map(name => name.trim()).filter(name => name !== '' && !TYPE_ONLY.test(name)).map(name => name.split(/\s+as\s+/)[0]);

const valuesImportedBy = file => [...fs.readFileSync(file, 'utf-8').matchAll(VENDOR_IMPORT)].flatMap(([, specifiers]) => importedValues(specifiers));

export function importedNames(root = SCHEMA_ROOT) {
  const names = new Set(schemaModules(root).flatMap(rel => valuesImportedBy(`${root}/${rel}`)));
  if (names.size === 0) throw new VendorFailure(`no schema module under ${root} imports a value from vendor/zod/index.js`);
  return [...names].sort();
}

export const declarations = names => `export { ${names.join(', ')} } from 'zod';\nexport type * from 'zod';\n`;

async function bundledZod(from, names) {
  const { build } = await import('rolldown');
  const entry = { name: 'vendor-zod-entry', resolveId: id => (id === ENTRY ? id : null), load: id => (id === ENTRY ? `export { ${names.join(', ')} } from ${JSON.stringify(`${from}/index.js`)};` : null) };
  const result = await build({ input: ENTRY, platform: 'neutral', logLevel: 'silent', write: false, plugins: [entry], output: { format: 'esm', minify: true } });
  const [chunk, ...rest] = result.output;
  if (chunk?.type !== 'chunk' || rest.length > 0) throw new VendorFailure('rolldown did not bundle zod into one file');
  return chunk.code;
}

export async function vendorZod(from = ZOD_SOURCE, to = ZOD_VENDOR, root = SCHEMA_ROOT) {
  const names = importedNames(root);
  const code = await bundledZod(from, names);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(`${to}/${BUNDLE}`, code);
  fs.writeFileSync(`${to}/${DECLARATIONS}`, declarations(names));
  fs.copyFileSync(`${from}/${LICENSE}`, `${to}/${LICENSE}`);
  return { names, size: code.length };
}

export async function main() {
  try {
    const pinned = pinnedVersion();
    const installed = installedVersion(ZOD_SOURCE);
    if (installed !== pinned) throw new VendorFailure(`node_modules holds zod ${installed}, package.json pins ${pinned}: run make deps`);
    const { names, size } = await vendorZod();
    console.log(`vendored zod ${pinned} -> ${path.relative(REPO, ZOD_VENDOR)}/${BUNDLE}: ${names.join(', ')} (${(size / 1024).toFixed(1)} KB, minified)`);
    return 0;
  } catch (error) {
    if (!(error instanceof VendorFailure)) throw error;
    console.error(`vendor-zod: ${error.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
