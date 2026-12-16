import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import zlib from 'node:zlib';
import { test } from 'vitest';
import { classicScriptSource, vendoredStylesheets } from '../../packages/cli/cli/studio-scripts.ts';
import * as vendor from '../../scripts/vendor.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { textFieldIn } from './schemas/json-files.ts';

const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const VENDORED_GZIP_BUDGET = 32 * 1024;
const read = (file: string): string => fs.readFileSync(file, 'utf-8');

const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).filter(rel => fs.statSync(`${dir}/${rel}`).isFile()).sort();

function fakeLibrary(): string {
  const nodeModules = `${temporaryDirectory()}/node_modules`;
  fs.mkdirSync(`${nodeModules}/fake-lib`, { recursive: true });
  fs.writeFileSync(`${nodeModules}/fake-lib/package.json`, JSON.stringify({ name: 'fake-lib', type: 'module', exports: './index.js' }));
  fs.writeFileSync(`${nodeModules}/fake-lib/index.js`, 'export const used = () => "kept by the bundle";\nexport const unused = () => "dropped by the bundle";\nexport const strict = function () { return this === undefined; };\n');
  fs.writeFileSync(`${nodeModules}/fake-lib/LICENSE`, 'MIT\n');
  return nodeModules;
}

function packageImporting(lines: Readonly<Record<string, string>>): string {
  const root = temporaryDirectory();
  for (const [rel, source] of Object.entries(lines)) {
    fs.mkdirSync(path.dirname(`${root}/${rel}`), { recursive: true });
    fs.writeFileSync(`${root}/${rel}`, source);
  }
  return root;
}

function assertTheFakeBundle(outDir: string): void {
  assert.deepEqual(filesUnder(outDir), ['cli-only/LICENSE', 'cli-only/index.d.ts', 'cli-only/index.js', 'fake/LICENSE', 'fake/classic.js', 'fake/index.d.ts', 'fake/index.js'], 'the bundles replace the whole folder, and only a library a Studio module imports gets the classic script the Studio bundle inlines');
  const bundle = read(`${outDir}/fake/index.js`);
  assert.ok(bundle.includes('kept by the bundle') && !bundle.includes('dropped by the bundle'), bundle);
  assert.ok(!bundle.includes('\n  '), 'the bundle is minified');
  assert.equal(read(`${outDir}/fake/index.d.ts`), "export { used } from 'fake-lib';\nexport type * from 'fake-lib';\n", 'a value nobody imports is a type error until make build bundles it');
}

const FAKE_LIBRARIES = { fake: 'fake-lib', 'cli-only': 'fake-lib' };
const FAKE_IMPORTERS: Readonly<Record<string, string>> = {
  'studio/js/a.ts': "import { used, type Unused } from '../../vendor/fake/index.js';\n",
  'cli/b.js': "import { used } from '../vendor/fake/index.js';\nimport { used as alsoUsed } from '../vendor/cli-only/index.js';\n",
};

async function assertAnUnnamedOrUnusedLibraryIsRefused(nodeModules: string, outDir: string): Promise<void> {
  const unnamed = packageImporting({ 'cli/c.js': "import { other } from '../vendor/unknown/index.js';\nimport { used } from '../vendor/fake/index.js';\n" });
  await assert.rejects(vendor.vendor({ nodeModules, to: outDir, root: unnamed, libraries: { fake: 'fake-lib' } }), /vendor\/unknown\/, which scripts\/vendor\.ts LIBRARIES does not name/);
  await assert.rejects(vendor.vendor({ nodeModules, to: outDir, root: packageImporting({ 'cli/d.js': '' }), libraries: FAKE_LIBRARIES }), /drop it from LIBRARIES/);
}

test('vendor: make build bundles and minifies only the exports the package modules import, one file per library', async () => {
  const [nodeModules, outDir] = [fakeLibrary(), temporaryDirectory()];
  fs.writeFileSync(`${outDir}/stale.js`, '');
  const vendored = await vendor.vendor({ nodeModules, to: outDir, root: packageImporting(FAKE_IMPORTERS), libraries: FAKE_LIBRARIES });
  assert.deepEqual([...vendored].map(([library, { names }]) => [library, names]), [['fake', ['used']], ['cli-only', ['used']]], 'a type-only import adds nothing, and a name two modules import is bundled once');
  assertTheFakeBundle(outDir);
  await assertAnUnnamedOrUnusedLibraryIsRefused(nodeModules, outDir);
  assert.match(MAKEFILE, /^build: .+\n\t\$\(NODE\) scripts\/vendor\.ts\n/m, 'make build vendors the libraries first, since the Studio scripts it minifies inline them, so make check-drift catches a stale copy');
  assert.equal(path.relative(REPO, vendor.VENDOR_DIR), 'packages/cli/vendor');
});

const MULTI_MODULE_LIBRARY: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({ name: 'multi-lib', type: 'module', exports: { '.': './core.js', './extra': './extra.js', './register': './register.js', './style.css': './dist/style.css' } }),
  'core.js': 'export const core = () => "core";\nexport const shared = () => "shared from core";\nexport const spare = () => "spare core";\n',
  'extra.js': 'export const extra = () => "extra";\nexport const shared = () => "shared from extra";\n',
  'register.js': 'globalThis.registered = "registered by a side effect";\nexport default 1;\n',
  'dist/style.css': '.x{color:red}\n',
  LICENSE: 'MIT\r\nCopyright\r\n',
};
const MULTI_LIBRARIES = { multi: ['multi-lib', 'multi-lib/extra', 'multi-lib/register', 'multi-lib/style.css'] };
const MULTI_IMPORTER = "import { core, extra, shared } from '../../vendor/multi/index.js';\nconst used = [core(), extra(), shared(), globalThis.registered];\nexport { used };\n";

function multiModuleLibrary(): string {
  const nodeModules = `${temporaryDirectory()}/node_modules`;
  for (const [rel, text] of Object.entries(MULTI_MODULE_LIBRARY)) {
    fs.mkdirSync(path.dirname(`${nodeModules}/multi-lib/${rel}`), { recursive: true });
    fs.writeFileSync(`${nodeModules}/multi-lib/${rel}`, text);
  }
  return nodeModules;
}

function assertTheMultiModuleBundle(outDir: string): void {
  assert.equal(read(`${outDir}/multi/index.d.ts`), "export { core, shared } from 'multi-lib';\nexport { extra } from 'multi-lib/extra';\nexport type * from 'multi-lib';\nexport type * from 'multi-lib/extra';\nexport type * from 'multi-lib/register';\n");
  const bundle = read(`${outDir}/multi/index.js`);
  assert.ok(!bundle.includes('spare core') && !bundle.includes('shared from extra'), bundle);
  const used: unknown = runInNewContext(`${classicScriptSource(MULTI_IMPORTER, outDir)}JSON.stringify(used);`);
  assert.equal(used, '["core","extra","shared from core","registered by a side effect"]');
  assert.equal(read(`${outDir}/multi/${vendor.STYLESHEET}`), '.x{color:red}\n');
  assert.equal(vendoredStylesheets(outDir), '.x{color:red}\n', 'the Studio page inlines the stylesheet of every vendored library');
  assert.equal(vendor.libraryPackage(MULTI_LIBRARIES.multi), 'multi-lib');
  assert.equal(read(`${outDir}/multi/${vendor.LICENSE}`), 'MIT\nCopyright\n', 'the licence is copied with the line endings git checks it out with, so a fresh copy matches the committed one');
}

test('vendor: a library of several modules bundles each imported name from the first module that exports it, keeps the side effects of the others, and copies its stylesheets and licence', async () => {
  const [nodeModules, outDir] = [multiModuleLibrary(), temporaryDirectory()];
  const vendored = await vendor.vendor({ nodeModules, to: outDir, root: packageImporting({ 'studio/js/a.ts': MULTI_IMPORTER }), libraries: MULTI_LIBRARIES });
  assert.deepEqual(vendored.get('multi')?.names, ['core', 'extra', 'shared']);
  assertTheMultiModuleBundle(outDir);
  const missing = packageImporting({ 'studio/js/b.ts': "import { nowhere } from '../../vendor/multi/index.js';\n" });
  await assert.rejects(vendor.vendor({ nodeModules, to: outDir, root: missing, libraries: MULTI_LIBRARIES }), /export no nowhere/);
});

function assertEachVendoredLibraryStaysSmall(): void {
  for (const library of Object.keys(vendor.LIBRARIES)) {
    const gzipped = zlib.gzipSync(fs.readFileSync(`${vendor.VENDOR_DIR}/${library}/index.js`), { level: 9 }).length;
    assert.ok(gzipped <= VENDORED_GZIP_BUDGET, `the vendored ${library} is ${gzipped} bytes gzipped, over ${VENDORED_GZIP_BUDGET}: import the functions a module needs by name, never a namespace such as zod's z, which pulls in all of zod and its locales`);
  }
}

test.skipIf(!fs.existsSync(`${vendor.NODE_MODULES}/rolldown`) && 'make deps installs the vendored libraries')('vendor: the committed copies are the pinned libraries bundled for the current modules, and each stays small', async () => {
  const fresh = temporaryDirectory();
  await vendor.vendor({ to: fresh });
  assert.deepEqual(filesUnder(vendor.VENDOR_DIR), filesUnder(fresh), 'run make build');
  for (const rel of filesUnder(fresh)) assert.ok(fs.readFileSync(`${fresh}/${rel}`).equals(fs.readFileSync(`${vendor.VENDOR_DIR}/${rel}`)), `packages/cli/vendor/${rel} is stale: run make build`);
  for (const name of Object.values(vendor.LIBRARIES).map(vendor.libraryPackage)) {
    assert.equal(textFieldIn(`${vendor.NODE_MODULES}/${name}/package.json`, 'version'), vendor.pinnedVersion(name), `node_modules holds the pinned ${name}: run make deps`);
  }
  assertEachVendoredLibraryStaysSmall();
});

const studioModulesImporting = (library: string): string[] => fs.globSync('**/*.{js,ts}', { cwd: `${vendor.PACKAGE_DIR}/studio/js` }).filter(rel => read(`${vendor.PACKAGE_DIR}/studio/js/${rel}`).includes(`/vendor/${library}/index.js'`));

const A_STUDIO_MODULE = "import { used as kept, strict, type Unused } from '../../vendor/fake/index.js';\nimport { b } from './b.ts';\nconst a = kept() + b;\nexport { a };\n";

function assertOneStudioModuleImportsEachLibrary(): void {
  for (const library of Object.keys(vendor.LIBRARIES)) assert.ok(studioModulesImporting(library).length <= 1, `${library}: one Studio module imports it and exports what the others need, since the modules share one scope`);
  assert.deepEqual(studioModulesImporting('entities'), ['compiler-escape.ts'], 'the compiler decodes character references in Studio too');
  assert.deepEqual(studioModulesImporting('prism-code-editor'), ['editor.ts'], 'the editor module creates the one editor and hands the others what they need');
}

test('vendor: a Studio module that imports a vendored library declares it in the shared scope, and only one Studio module imports each library', async () => {
  const outDir = temporaryDirectory();
  await vendor.vendor({ nodeModules: fakeLibrary(), to: outDir, root: packageImporting({ 'studio/js/a.ts': A_STUDIO_MODULE }), libraries: { fake: 'fake-lib' } });
  const classic = classicScriptSource(A_STUDIO_MODULE, outDir);
  assert.match(classic, /^const\{used:kept,strict\}=\(function\(\w+\)\{"use strict";[^\n]+\}\)\(\{\}\);\nconst a = kept\(\) \+ b;\n$/, 'one declaration of the imported names, from the library rolldown wrapped in a function');
  const called: unknown = runInNewContext(`const b = '!';\n${classic}JSON.stringify([a, strict()]);`);
  assert.equal(called, '["kept by the bundle!",true]', 'the module calls the bundled functions by the names it imported, and the library runs in strict mode, as its ES module would');
  fs.rmSync(`${outDir}/fake/classic.js`);
  assert.throws(() => classicScriptSource(A_STUDIO_MODULE, outDir), /Studio JS asset not found: .*fake\/classic\.js/);
  assertOneStudioModuleImportsEachLibrary();
});
