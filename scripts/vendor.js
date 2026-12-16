#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VENDORED_CLASSIC_SCRIPT } from '../packages/cli/cli/studio-scripts.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const NODE_MODULES = `${REPO}/node_modules`;
export const PACKAGE_DIR = `${REPO}/packages/cli`;
export const VENDOR_DIR = `${PACKAGE_DIR}/vendor`;
export const LIBRARIES = {
  zod: 'zod',
  entities: 'entities',
  'noble-hashes': '@noble/hashes/sha2.js',
  htmlparser2: 'htmlparser2',
  didyoumean2: 'didyoumean2',
  culori: 'culori/fn',
  'css-tokenizer': '@csstools/css-tokenizer',
  'css-parser-algorithms': '@csstools/css-parser-algorithms',
};
export const BUNDLE = 'index.js';
export const CLASSIC_SCRIPT = VENDORED_CLASSIC_SCRIPT;
export const DECLARATIONS = 'index.d.ts';
export const LICENSE = 'LICENSE';
const LICENSE_FILE = /^licen[cs]e(?:\.(?:md|txt))?$/i;
const PACKAGE_IN_NODE_MODULES = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//;
const PACKAGE_MODULE = /\.[jt]s$/;
const OUTSIDE_THE_SOURCES = /^(?:dist|vendor)\//;
const VENDOR_IMPORT = /^import \{([^}]*)\} from '(?:\.\.\/)+vendor\/([\w-]+)\/index\.js';$/gm;
const TYPE_ONLY = /^type\s/;

const ENTRY = '\0vendor-entry';
const FORMATS = { [BUNDLE]: { format: 'esm' }, [CLASSIC_SCRIPT]: { format: 'iife', intro: '"use strict";' } };

export class VendorFailure extends Error {}

export const packageName = specifier => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

export function pinnedVersion(name) {
  const pinned = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies?.[name];
  if (!/^\d+\.\d+\.\d+$/.test(pinned ?? '')) throw new VendorFailure(`package.json pins no exact ${name} version: ${pinned}`);
  return pinned;
}

function installedVersion(name, nodeModules) {
  const manifest = `${nodeModules}/${name}/package.json`;
  if (!fs.existsSync(manifest)) throw new VendorFailure(`${manifest} is missing: run make deps`);
  return JSON.parse(fs.readFileSync(manifest, 'utf-8')).version;
}

const packageModules = root =>
  fs.readdirSync(root, { recursive: true }).map(String).filter(rel => PACKAGE_MODULE.test(rel) && !OUTSIDE_THE_SOURCES.test(rel)).sort();

const importedValues = specifiers => specifiers.split(',').map(name => name.trim()).filter(name => name !== '' && !TYPE_ONLY.test(name)).map(name => name.split(/\s+as\s+/)[0]);

const STUDIO_MODULE = /^studio\//;

function addImports(imports, rel, source) {
  for (const [, specifiers, library] of source.matchAll(VENDOR_IMPORT)) {
    if (!imports.has(library)) throw new VendorFailure(`${rel} imports vendor/${library}/, which scripts/vendor.js LIBRARIES does not name`);
    const { names, importers } = imports.get(library);
    importedValues(specifiers).forEach(name => names.add(name));
    importers.add(rel);
  }
}

export function importsOf(root = PACKAGE_DIR, libraries = LIBRARIES) {
  const imports = new Map(Object.keys(libraries).map(library => [library, { names: new Set(), importers: new Set() }]));
  for (const rel of packageModules(root)) addImports(imports, rel, fs.readFileSync(`${root}/${rel}`, 'utf-8'));
  const unused = [...imports].filter(([, { names }]) => names.size === 0).map(([library]) => library);
  if (unused.length) throw new VendorFailure(`no module under ${root} imports a value from vendor/${unused.join('/, vendor/')}/: drop it from LIBRARIES`);
  return new Map([...imports].map(([library, { names, importers }]) => [library, { names: [...names].sort(), studio: [...importers].some(rel => STUDIO_MODULE.test(rel)) }]));
}

export const declarations = (specifier, names) => `export { ${names.join(', ')} } from '${specifier}';\nexport type * from '${specifier}';\n`;

async function bundled(specifier, names, nodeModules, output) {
  const { build } = await import('rolldown');
  const entry = { name: 'vendor-entry', resolveId: id => (id === ENTRY ? id : null), load: id => (id === ENTRY ? `export { ${names.join(', ')} } from ${JSON.stringify(specifier)};` : null) };
  const resolve = { mainFields: ['module', 'main'] };
  const result = await build({ input: ENTRY, cwd: path.dirname(nodeModules), platform: 'neutral', resolve, logLevel: 'silent', write: false, plugins: [entry], output: { ...output, minify: true } });
  const [chunk, ...rest] = result.output;
  if (chunk?.type !== 'chunk' || rest.length > 0) throw new VendorFailure(`rolldown did not bundle ${specifier} into one file`);
  return chunk;
}

function licenseOf(packageDir) {
  const file = fs.readdirSync(packageDir).find(name => LICENSE_FILE.test(name));
  if (file === undefined) throw new VendorFailure(`${packageDir} holds no licence file`);
  return fs.readFileSync(`${packageDir}/${file}`, 'utf-8');
}

const bundledPackageDirs = moduleIds => [...new Set(moduleIds.map(id => PACKAGE_IN_NODE_MODULES.exec(id)?.[0].slice(0, -1)).filter(Boolean))];

function licenses(specifier, moduleIds, nodeModules) {
  const main = fs.realpathSync(`${nodeModules}/${packageName(specifier)}`);
  const others = bundledPackageDirs(moduleIds).filter(dir => fs.realpathSync(dir) !== main).sort();
  const notices = others.map(dir => {
    const { name, version } = JSON.parse(fs.readFileSync(`${dir}/package.json`, 'utf-8'));
    return `\n---\n\n${name} ${version}, bundled into this file:\n\n${licenseOf(dir)}`;
  });
  return licenseOf(main) + notices.join('');
}

async function vendorLibrary(specifier, { names, studio }, nodeModules, to) {
  const formats = Object.entries(FORMATS).filter(([file]) => studio || file !== CLASSIC_SCRIPT);
  fs.mkdirSync(to, { recursive: true });
  const moduleIds = new Set();
  for (const [file, output] of formats) {
    const chunk = await bundled(specifier, names, nodeModules, output);
    fs.writeFileSync(`${to}/${file}`, chunk.code);
    chunk.moduleIds.forEach(id => moduleIds.add(id));
  }
  fs.writeFileSync(`${to}/${DECLARATIONS}`, declarations(specifier, names));
  fs.writeFileSync(`${to}/${LICENSE}`, licenses(specifier, [...moduleIds], nodeModules));
  return { names, size: fs.statSync(`${to}/${BUNDLE}`).size };
}

export async function vendor({ nodeModules = NODE_MODULES, to = VENDOR_DIR, root = PACKAGE_DIR, libraries = LIBRARIES } = {}) {
  const imports = importsOf(root, libraries);
  const vendored = new Map();
  fs.rmSync(to, { recursive: true, force: true });
  for (const [library, imported] of imports) vendored.set(library, await vendorLibrary(libraries[library], imported, nodeModules, `${to}/${library}`));
  return vendored;
}

function assertInstalledIsPinned(libraries = LIBRARIES) {
  for (const name of Object.values(libraries).map(packageName)) {
    const [pinned, installed] = [pinnedVersion(name), installedVersion(name, NODE_MODULES)];
    if (installed !== pinned) throw new VendorFailure(`node_modules holds ${name} ${installed}, package.json pins ${pinned}: run make deps`);
  }
}

export async function main() {
  try {
    assertInstalledIsPinned();
    for (const [library, { names, size }] of await vendor()) {
      console.log(`vendored ${LIBRARIES[library]} ${pinnedVersion(packageName(LIBRARIES[library]))} -> ${path.relative(REPO, VENDOR_DIR)}/${library}/${BUNDLE}: ${names.join(', ')} (${(size / 1024).toFixed(1)} KB, minified)`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof VendorFailure)) throw error;
    console.error(`vendor: ${error.message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main();
