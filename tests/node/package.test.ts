import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { BUILD_TSCONFIG, DIST_DIR, buildPackage } from '../../scripts/build-package.ts';
import { DOCKIT_JS, REPO, temporaryDirectory } from './run.ts';
import { type PackedFile, npmPackFiles, optionalRecordAt } from './schemas/json-files.ts';
import { searchPathVariable } from './schemas/process-environment.ts';
import { nodeEngineFloors, parseJsonRecord, readJsonRecord, recordAt, textAt } from './schemas/release-repo.ts';

const PACKAGE_DIR = `${REPO}/packages/cli`;
const NEEDS_TSC = !fs.existsSync(`${REPO}/node_modules/.bin/tsc`) && 'make deps installs typescript, which builds the package';
const BUILT = NEEDS_TSC ? '' : `${temporaryDirectory('dockit-built-')}/package`;
if (BUILT) buildPackage(BUILT);
const MANIFEST = readJsonRecord('packages/cli/package.json');
const NAME = textAt(MANIFEST, 'name');
const VERSION = textAt(MANIFEST, 'version');
const BIN = textAt(recordAt(MANIFEST, 'bin'), 'dockit');
const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'prepack', 'postpack', 'prepublishOnly', 'publish', 'postpublish'];
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'];
const STUDIO_PAGE_FILES = ['package.json', 'assets/kit.css', 'assets/enhance.js', 'studio/index.html', 'studio/js/manifest.json', 'studio/scripts.min.json', 'studio/styles/studio.css'];
const SYNTAX_GUIDES = ['docs/syntax.en.md', 'docs/syntax.md'];
const PACKAGE_PAGE = ['README.md', 'LICENSE'];
const VENDORED_LICENSES = fs.readdirSync(`${PACKAGE_DIR}/vendor`).map(library => `vendor/${library}/LICENSE`);
const VENDORED_STYLESHEETS = fs.readdirSync(`${PACKAGE_DIR}/vendor`).map(library => `vendor/${library}/index.css`).filter(sheet => fs.existsSync(`${PACKAGE_DIR}/${sheet}`));
const CHECKOUT_ONLY_SOURCES = new Set(['src/kit.css', 'src/enhance.ts']);
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bnew URL\(\s*)['"](?<target>\.{1,2}\/[^'"]+)['"]/g;
const MANIFEST_FIELDS = ['author', 'bin', 'bugs', 'description', 'engines', 'files', 'homepage', 'keywords', 'license', 'name', 'repository', 'type', 'version'];

const packedFiles = (): PackedFile[] => npmPackFiles(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: BUILT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }));

function importedBy(rel: string): string[] {
  const source = fs.readFileSync(`${BUILT}/${rel}`, 'utf-8');
  const targets = [...source.matchAll(RELATIVE_IMPORT)].map(found => path.posix.normalize(path.posix.join(path.posix.dirname(rel), found.groups?.['target'] ?? '')));
  return targets.filter(target => !target.startsWith('..') && !CHECKOUT_ONLY_SOURCES.has(target) && path.posix.extname(target));
}

function filesTheCliLoads(start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  for (let rel = queue.pop(); rel !== undefined; rel = queue.pop()) {
    if (seen.has(rel)) continue;
    seen.add(rel);
    if (rel.endsWith('.js')) queue.push(...importedBy(rel));
  }
  return seen;
}

function assertNothingRunsOnInstall(): void {
  assert.equal(MANIFEST['scripts'], undefined, 'no scripts at all, so no lifecycle script can run on install or pack');
  for (const field of DEPENDENCY_FIELDS) assert.equal(MANIFEST[field], undefined, field);
  const scripts = optionalRecordAt(MANIFEST, 'scripts');
  for (const script of LIFECYCLE_SCRIPTS) assert.equal(scripts?.[script], undefined, script);
}

test('the npm package declares a bin, an engine and a files allowlist, and nothing that runs on install', () => {
  assert.deepEqual(Object.keys(MANIFEST).sort(), [...MANIFEST_FIELDS].sort());
  assert.equal(NAME, 'doc-kit-studio');
  assert.equal(MANIFEST['type'], 'module');
  assert.equal(MANIFEST['license'], 'MIT');
  assert.deepEqual(MANIFEST['bin'], { dockit: 'bin/dockit.js' });
  assert.deepEqual(MANIFEST['engines'], { node: '^22.24.0 || ^24.24.0 || >=26.15.1' }, 'each LTS line from its last fix: 26.15.1 fixes JSON.parse (nodejs/node#67287)');
  assert.equal(MANIFEST['private'], undefined, 'release.yml publishes this package to npm through trusted publishing');
  const files = MANIFEST['files'];
  assert.ok(Array.isArray(files) && files.length > 0);
  assertNothingRunsOnInstall();
});

test('the package version is the release version every other manifest carries', () => {
  const cargo = fs.readFileSync(`${REPO}/Cargo.toml`, 'utf-8');
  assert.equal(VERSION, /^\[workspace\.package\]\n(?:[^[\n].*\n)*?version = "(?<version>[^"]+)"/m.exec(cargo)?.groups?.['version']);
  assert.equal(VERSION, textAt(readJsonRecord('.claude-plugin/plugin.json'), 'version'));
});

test.skipIf(NEEDS_TSC)('the bin is an executable Node script', () => {
  const bin = `${BUILT}/${BIN}`;
  assert.match(fs.readFileSync(bin, 'utf-8'), /^#!\/usr\/bin\/env node\n/);
  fs.accessSync(bin, fs.constants.X_OK);
  assert.match(fs.readFileSync(DOCKIT_JS, 'utf-8'), /^#!\/usr\/bin\/env node\n/, 'the checkout launcher the plugin runs is a Node script too');
});

function assertTheBuildConfiguration(): void {
  const build = parseJsonRecord(fs.readFileSync(BUILD_TSCONFIG, 'utf-8'), BUILD_TSCONFIG);
  assert.equal(build['extends'], './tsconfig.json', 'the package is compiled under the strict options make typecheck holds');
  const compilerOptions = recordAt(build, 'compilerOptions');
  assert.equal(compilerOptions['rewriteRelativeImportExtensions'], true, "an import of './x.ts' ships as './x.js'");
  assert.equal(compilerOptions['allowJs'], true, 'the JavaScript modules not yet ported compile alongside');
  assert.equal(path.relative(REPO, DIST_DIR), 'packages/cli/dist');
  assert.ok(fs.readFileSync(`${REPO}/.gitignore`, 'utf-8').split('\n').includes('dist/'), 'the built package is not committed');
}

test.skipIf(NEEDS_TSC)('the npm package is built from the TypeScript sources into packages/cli/dist and ships no .ts', () => {
  assertTheBuildConfiguration();
  const packed = packedFiles().map(file => file.path);
  assert.deepEqual(packed.filter(rel => rel.endsWith('.ts')), [], 'Node strips no types under node_modules, so the package ships JavaScript only');
  const built = fs.readdirSync(BUILT, { recursive: true }).map(String).filter(rel => fs.statSync(`${BUILT}/${rel}`).isFile());
  assert.deepEqual(built.sort(), [...packed].sort(), 'the built directory is the package, file for file');
  for (const rel of packed.filter(name => name.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(`${BUILT}/${rel}`, 'utf-8'), /\bfrom\s*['"]\.{1,2}\/[^'"]+\.ts['"]/, `${rel} imports a .ts module`);
  }
});

test.skipIf(NEEDS_TSC)('npm pack takes exactly the files the CLI loads and the Studio page it serves', () => {
  const packed = packedFiles();
  const catalogs = fs.readdirSync(`${PACKAGE_DIR}/i18n`).filter(name => name.endsWith('.json')).map(name => `i18n/${name}`);
  const expected = new Set([...filesTheCliLoads(BIN), ...STUDIO_PAGE_FILES, ...catalogs, ...SYNTAX_GUIDES, ...PACKAGE_PAGE, ...VENDORED_LICENSES, ...VENDORED_STYLESHEETS]);
  assert.deepEqual(packed.map(file => file.path).sort(), [...expected].sort());
  assert.ok(!packed.some(file => file.path.startsWith('src/')), 'the readable sources of the minified assets stay in the repository');
  assert.ok(!packed.some(file => file.path === 'studio/js/app.js'), 'the Studio page ships its scripts prebuilt (studio/scripts.min.json), not as modules');
  assert.equal((packed.find(file => file.path === BIN)?.mode ?? 0) & 0o111, 0o111);
});

test.skipIf(NEEDS_TSC)('npm pack ships the syntax guides byte for byte as the repository holds them in docs/', () => {
  const packed = packedFiles().map(file => file.path);
  for (const guide of SYNTAX_GUIDES) {
    assert.ok(packed.includes(guide), `npm pack ships ${guide}`);
    assert.ok(fs.readFileSync(`${PACKAGE_DIR}/${guide}`).equals(fs.readFileSync(`${REPO}/${guide}`)), `packages/cli/${guide} differs from ${guide}: run make build`);
    assert.ok(fs.readFileSync(`${BUILT}/${guide}`).equals(fs.readFileSync(`${REPO}/${guide}`)), `the built ${guide} differs from ${guide}`);
  }
});

function installThePackedFiles(home: string): string {
  const installed = `${home}/node_modules/doc-kit-studio`;
  for (const file of packedFiles()) {
    fs.mkdirSync(path.dirname(`${installed}/${file.path}`), { recursive: true });
    fs.copyFileSync(`${BUILT}/${file.path}`, `${installed}/${file.path}`);
  }
  return installed;
}

test.skipIf(NEEDS_TSC)('the packed files run on their own, outside the checkout', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-pack-')));
  try {
    const installed = installThePackedFiles(home);
    const run = (bin: string, ...argv: string[]): string => execFileSync(process.execPath, [bin, ...argv], { cwd: home, env: { PATH: searchPathVariable(), CI: '1' }, encoding: 'utf-8' });
    assert.equal(run(`${installed}/bin/dockit.js`, '--version'), `dockit ${VERSION}\n`);
    run(`${installed}/bin/dockit.js`, 'html', `${REPO}/apps/web/sample.md`, '-o', 'installed.html');
    run(DOCKIT_JS, 'html', `${REPO}/apps/web/sample.md`, '-o', 'checkout.html');
    assert.equal(fs.readFileSync(`${home}/installed.html`, 'utf-8'), fs.readFileSync(`${home}/checkout.html`, 'utf-8'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

const ENGINE_TEXT = `Node.js ${[...nodeEngineFloors().values()].map(version => version.join('.')).join(', ')}`;

test('the readmes install the package by its npm name, on the node versions its engines field asks for', () => {
  for (const doc of ['README.md', 'README.ja.md', 'apps/web/index.html']) {
    const text = fs.readFileSync(`${REPO}/${doc}`, 'utf-8');
    assert.ok(text.includes(ENGINE_TEXT), `${doc} names ${ENGINE_TEXT}`);
    if (doc.endsWith('.md')) assert.ok(text.includes(`npm install -g ${NAME}\n`), `${doc} installs ${NAME} from npm`);
  }
});

test.skipIf(NEEDS_TSC)('npm pack ships the package page npmjs.com shows, a readme with absolute links, and the repository licence byte for byte', () => {
  const packed = packedFiles().map(file => file.path);
  for (const file of PACKAGE_PAGE) assert.ok(packed.includes(file), `npm pack ships ${file}`);
  assert.ok(fs.readFileSync(`${PACKAGE_DIR}/LICENSE`).equals(fs.readFileSync(`${REPO}/LICENSE`)), 'packages/cli/LICENSE differs from LICENSE: run make build');
  const readme = fs.readFileSync(`${BUILT}/README.md`, 'utf-8');
  assert.ok(readme.includes(`npm install -g ${NAME}\n`), 'the npm page installs the package by its npm name');
  assert.ok(readme.includes(ENGINE_TEXT), `the npm page names ${ENGINE_TEXT}`);
  const targets = [...readme.matchAll(/\]\((?<target>[^)\s]+)\)|\bsrc="(?<source>[^"]+)"/g)].map(found => found.groups?.['target'] ?? found.groups?.['source'] ?? '');
  assert.ok(targets.length > 0);
  assert.deepEqual(targets.filter(target => !target.startsWith('https://')), [], 'npmjs.com cannot follow a relative link out of packages/cli');
});
