#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import type { OutputChunk, OutputOptions } from 'rolldown';
import { VENDORED_CLASSIC_SCRIPT, VENDORED_STYLESHEET } from '../packages/cli/cli/studio-scripts.ts';
import { REPO } from './repository.ts';
import { devDependencyOf, exportedPathOf, nameAndVersionOf, versionOf } from './schemas/package-manifest.ts';

export type Library = string | readonly string[];

export interface Imported {
  readonly names: readonly string[];
  readonly studio: boolean;
}

export interface Vendored {
  readonly names: readonly string[];
  readonly size: number;
}

export interface VendorOptions {
  readonly nodeModules?: string;
  readonly to?: string;
  readonly root?: string;
  readonly libraries?: Readonly<Record<string, Library>>;
}

interface Importers {
  readonly names: Set<string>;
  readonly importers: Set<string>;
}

export const NODE_MODULES = `${REPO}/node_modules`;
export const PACKAGE_DIR = `${REPO}/packages/cli`;
export const VENDOR_DIR = `${PACKAGE_DIR}/vendor`;
export const LIBRARIES: Readonly<Record<string, Library>> = {
  zod: 'zod',
  entities: 'entities',
  'noble-hashes': '@noble/hashes/sha2.js',
  htmlparser2: 'htmlparser2',
  didyoumean2: 'didyoumean2',
  culori: 'culori/fn',
  'css-tokenizer': '@csstools/css-tokenizer',
  'css-parser-algorithms': '@csstools/css-parser-algorithms',
  'prism-code-editor': ['prism-code-editor', 'prism-code-editor/commands', 'prism-code-editor/search/api', 'prism-code-editor/utils', 'prism-code-editor/prism/languages/markdown', 'prism-code-editor/layout.css'],
};
export const BUNDLE = 'index.js';
export const STYLESHEET = VENDORED_STYLESHEET;
export const CLASSIC_SCRIPT = VENDORED_CLASSIC_SCRIPT;
export const DECLARATIONS = 'index.d.ts';
export const LICENSE = 'LICENSE';
const LICENSE_FILE = /^licen[cs]e(?:\.(?:md|txt))?$/i;
const PACKAGE_IN_NODE_MODULES = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//;
const PACKAGE_MODULE = /\.[jt]s$/;
const OUTSIDE_THE_SOURCES = /^(?:dist|vendor)\//;
const VENDOR_IMPORT = /^import \{([^}]*)\} from '(?:\.\.\/)+vendor\/([\w-]+)\/index\.js';$/gm;
const TYPE_ONLY = /^type\s/;
const STYLESHEET_SPECIFIER = /\.css$/;
const STUDIO_MODULE = /^studio\//;

const ENTRY = '\0vendor-entry';
const FORMATS: ReadonlyMap<string, OutputOptions> = new Map([
  [BUNDLE, { format: 'esm' }],
  [CLASSIC_SCRIPT, { format: 'iife', intro: '"use strict";' }],
]);

export class VendorFailure extends Error {}

export const packageName = (specifier: string): string => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

const specifiersOf = (library: Library): string[] => [library].flat();
export const libraryPackage = (library: Library): string => packageName(specifiersOf(library)[0] ?? '');
const modulesOf = (library: Library): string[] => specifiersOf(library).filter(specifier => !STYLESHEET_SPECIFIER.test(specifier));
const stylesheetsOf = (library: Library): string[] => specifiersOf(library).filter(specifier => STYLESHEET_SPECIFIER.test(specifier));

export function pinnedVersion(name: string): string {
  const pinned = devDependencyOf(fs.readFileSync(`${REPO}/package.json`, 'utf-8'), name);
  if (pinned === undefined || !/^\d+\.\d+\.\d+$/.test(pinned)) throw new VendorFailure(`package.json pins no exact ${name} version: ${pinned}`);
  return pinned;
}

function installedVersion(name: string, nodeModules: string): string {
  const manifest = `${nodeModules}/${name}/package.json`;
  if (!fs.existsSync(manifest)) throw new VendorFailure(`${manifest} is missing: run make deps`);
  return versionOf(fs.readFileSync(manifest, 'utf-8'), manifest);
}

const packageModules = (root: string): string[] =>
  fs.readdirSync(root, { recursive: true, encoding: 'utf-8' }).filter(rel => PACKAGE_MODULE.test(rel) && !OUTSIDE_THE_SOURCES.test(rel)).sort();

const importedValues = (specifiers: string): string[] =>
  specifiers
    .split(',')
    .map(name => name.trim())
    .filter(name => name !== '' && !TYPE_ONLY.test(name))
    .map(name => name.split(/\s+as\s+/)[0] ?? name);

function addImports(imports: ReadonlyMap<string, Importers>, rel: string, source: string): void {
  for (const [, specifiers = '', library = ''] of source.matchAll(VENDOR_IMPORT)) {
    const imported = imports.get(library);
    if (imported === undefined) throw new VendorFailure(`${rel} imports vendor/${library}/, which scripts/vendor.ts LIBRARIES does not name`);
    for (const name of importedValues(specifiers)) imported.names.add(name);
    imported.importers.add(rel);
  }
}

const importedByStudio = ({ names, importers }: Importers): Imported => ({ names: [...names].sort(), studio: [...importers].some(rel => STUDIO_MODULE.test(rel)) });

export function importsOf(root: string = PACKAGE_DIR, libraries: Readonly<Record<string, Library>> = LIBRARIES): Map<string, Imported> {
  const imports = new Map(Object.keys(libraries).map(library => [library, { names: new Set<string>(), importers: new Set<string>() }]));
  for (const rel of packageModules(root)) addImports(imports, rel, fs.readFileSync(`${root}/${rel}`, 'utf-8'));
  const unused = [...imports].filter(([, { names }]) => names.size === 0).map(([library]) => library);
  if (unused.length > 0) throw new VendorFailure(`no module under ${root} imports a value from vendor/${unused.join('/, vendor/')}/: drop it from LIBRARIES`);
  return new Map([...imports].map(([library, imported]) => [library, importedByStudio(imported)]));
}

async function rolldownChunk(source: string, nodeModules: string, output: OutputOptions): Promise<OutputChunk> {
  const { build } = await import('rolldown');
  const entry = { name: 'vendor-entry', resolveId: (id: string) => (id === ENTRY ? id : null), load: (id: string) => (id === ENTRY ? source : null) };
  const resolve = { mainFields: ['module', 'main'] };
  const result = await build({ input: ENTRY, cwd: path.dirname(nodeModules), platform: 'neutral', resolve, logLevel: 'silent', write: false, plugins: [entry], output });
  const [chunk, ...rest] = result.output;
  if (chunk.type !== 'chunk' || rest.length > 0) throw new VendorFailure(`rolldown did not bundle ${source} into one file`);
  return chunk;
}

const ownedNames = (owned: ReadonlyMap<string, readonly string[]>): Set<string> => new Set([...owned.values()].flat());

async function namesByModule(modules: readonly string[], names: readonly string[], nodeModules: string): Promise<Map<string, readonly string[]>> {
  const [only] = modules;
  if (modules.length === 1 && only !== undefined) return new Map([[only, names]]);
  const owned = new Map<string, readonly string[]>();
  for (const module of modules) {
    const exported = new Set((await rolldownChunk(`export * from ${JSON.stringify(module)};`, nodeModules, {})).exports);
    const taken = ownedNames(owned);
    owned.set(module, names.filter(name => exported.has(name) && !taken.has(name)));
  }
  const orphans = names.filter(name => !ownedNames(owned).has(name));
  if (orphans.length > 0) throw new VendorFailure(`${modules.join(', ')} export no ${orphans.join(', ')}`);
  return owned;
}

const reexport = ([module, names]: readonly [string, readonly string[]]): string =>
  names.length > 0 ? `export { ${names.join(', ')} } from ${JSON.stringify(module)};` : `import ${JSON.stringify(module)};`;

export function declarations(owned: ReadonlyMap<string, readonly string[]>): string {
  const values = [...owned].flatMap(([module, names]) => (names.length > 0 ? [`export { ${names.join(', ')} } from '${module}';`] : []));
  const types = [...owned.keys()].map(module => `export type * from '${module}';`);
  return `${[...values, ...types].join('\n')}\n`;
}

const bundled = (owned: ReadonlyMap<string, readonly string[]>, nodeModules: string, output: OutputOptions): Promise<OutputChunk> =>
  rolldownChunk([...owned].map(reexport).join('\n'), nodeModules, { ...output, minify: true });

function licenseOf(packageDir: string): string {
  const file = fs.readdirSync(packageDir).find(name => LICENSE_FILE.test(name));
  if (file === undefined) throw new VendorFailure(`${packageDir} holds no licence file`);
  return fs.readFileSync(`${packageDir}/${file}`, 'utf-8').replaceAll('\r\n', '\n');
}

const bundledPackageDirs = (moduleIds: readonly string[]): string[] => [...new Set(moduleIds.flatMap(id => PACKAGE_IN_NODE_MODULES.exec(id)?.[0].slice(0, -1) ?? []))];

function bundledNotice(dir: string): string {
  const { name, version } = nameAndVersionOf(fs.readFileSync(`${dir}/package.json`, 'utf-8'));
  return `\n---\n\n${String(name)} ${String(version)}, bundled into this file:\n\n${licenseOf(dir)}`;
}

function licenses(name: string, moduleIds: readonly string[], nodeModules: string): string {
  const main = fs.realpathSync(`${nodeModules}/${name}`);
  const others = bundledPackageDirs(moduleIds).filter(dir => fs.realpathSync(dir) !== main).sort();
  return licenseOf(main) + others.map(bundledNotice).join('');
}

function exportedFile(specifier: string, nodeModules: string): string {
  const name = packageName(specifier);
  const exported = exportedPathOf(fs.readFileSync(`${nodeModules}/${name}/package.json`, 'utf-8'), `.${specifier.slice(name.length)}`);
  if (exported === undefined) throw new VendorFailure(`${name} exports no file as ${specifier}`);
  return `${nodeModules}/${name}/${exported}`;
}

const stylesheet = (specifiers: readonly string[], nodeModules: string): string =>
  specifiers.map(specifier => fs.readFileSync(exportedFile(specifier, nodeModules), 'utf-8').trim()).join('\n') + '\n';

interface LibraryTarget {
  readonly library: Library;
  readonly nodeModules: string;
  readonly libraryDir: string;
}

async function writeBundles(target: LibraryTarget, owned: ReadonlyMap<string, readonly string[]>, studio: boolean): Promise<string[]> {
  const moduleIds = new Set<string>();
  for (const [file, output] of FORMATS) {
    if (!studio && file === CLASSIC_SCRIPT) continue;
    const chunk = await bundled(owned, target.nodeModules, output);
    fs.writeFileSync(`${target.libraryDir}/${file}`, chunk.code);
    for (const id of chunk.moduleIds) moduleIds.add(id);
  }
  return [...moduleIds];
}

async function vendorLibrary(target: LibraryTarget, { names, studio }: Imported): Promise<Vendored> {
  const { library, nodeModules, libraryDir } = target;
  const owned = await namesByModule(modulesOf(library), names, nodeModules);
  fs.mkdirSync(libraryDir, { recursive: true });
  const moduleIds = await writeBundles(target, owned, studio);
  fs.writeFileSync(`${libraryDir}/${DECLARATIONS}`, declarations(owned));
  const stylesheets = stylesheetsOf(library);
  if (stylesheets.length > 0) fs.writeFileSync(`${libraryDir}/${STYLESHEET}`, stylesheet(stylesheets, nodeModules));
  fs.writeFileSync(`${libraryDir}/${LICENSE}`, licenses(libraryPackage(library), moduleIds, nodeModules));
  return { names, size: fs.statSync(`${libraryDir}/${BUNDLE}`).size };
}

export async function vendor(options: VendorOptions = {}): Promise<Map<string, Vendored>> {
  const { nodeModules = NODE_MODULES, to: vendorDir = VENDOR_DIR, root = PACKAGE_DIR, libraries = LIBRARIES } = options;
  const imports = importsOf(root, libraries);
  const vendored = new Map<string, Vendored>();
  fs.rmSync(vendorDir, { recursive: true, force: true });
  for (const [name, imported] of imports) {
    const library = libraries[name] ?? name;
    vendored.set(name, await vendorLibrary({ library, nodeModules, libraryDir: `${vendorDir}/${name}` }, imported));
  }
  return vendored;
}

function assertInstalledIsPinned(libraries: Readonly<Record<string, Library>> = LIBRARIES): void {
  for (const name of Object.values(libraries).map(library => libraryPackage(library))) {
    const [pinned, installed] = [pinnedVersion(name), installedVersion(name, NODE_MODULES)];
    if (installed !== pinned) throw new VendorFailure(`node_modules holds ${name} ${installed}, package.json pins ${pinned}: run make deps`);
  }
}

function report(library: string, { names, size }: Vendored): void {
  const name = libraryPackage(LIBRARIES[library] ?? library);
  console.log(`vendored ${name} ${pinnedVersion(name)} -> ${path.relative(REPO, VENDOR_DIR)}/${library}/${BUNDLE}: ${names.join(', ')} (${(size / 1024).toFixed(1)} KB, minified)`);
}

export async function main(): Promise<number> {
  try {
    assertInstalledIsPinned();
    for (const [library, vendored] of await vendor()) report(library, vendored);
    return 0;
  } catch (error) {
    if (!(error instanceof VendorFailure)) throw error;
    console.error(`vendor: ${error.message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main();
