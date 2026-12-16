import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { test } from 'vitest';
import { REPO, temporaryDirectory } from './run.ts';
import { rustRunnerOses } from '../../scripts/ci-plan.ts';
import * as buildPackage from '../../scripts/build-package.ts';
import * as minifyJs from '../../scripts/minify-js.ts';
import * as vendor from '../../scripts/vendor.ts';
import { classicScriptSource, vendoredStylesheets } from '../../packages/cli/cli/studio-scripts.ts';

const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const EVERYWHERE = ['ubuntu-22.04', 'macos-latest', 'windows-latest'];
const LINUX_AND_WINDOWS = ['ubuntu-22.04', 'windows-latest'];

const gitEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
});

const runScript = (name, args, cwd = REPO, env = process.env) =>
  spawnSync(process.execPath, [`${REPO}/scripts/${name}`, ...args], { cwd, env, encoding: 'utf-8' });

test('ci-plan: a rust change runs every os on a pull request and leaves macos to pre-push on main', () => {
  assert.deepEqual(rustRunnerOses('pull_request', ['crates/dockit-core/src/lib.rs']), EVERYWHERE);
  assert.deepEqual(rustRunnerOses('push', ['apps/desktop/src-tauri/src/commands.rs']), LINUX_AND_WINDOWS);
  assert.deepEqual(rustRunnerOses('push', ['packages/cli/studio/js/app.js', 'README.md']), LINUX_AND_WINDOWS);
});

test('ci-plan: the desktop build scripts in scripts still run the rust jobs issue 150', () => {
  for (const script of ['bundle-macos-app.ts', 'collect-release-assets.ts', 'schemas/desktop.ts']) {
    assert.deepEqual(rustRunnerOses('push', [`scripts/${script}`]), LINUX_AND_WINDOWS, script);
  }
  for (const config of ['clippy.toml', 'deny.toml', '.config/nextest.toml', 'apps/desktop/src-tauri/clippy.toml']) assert.deepEqual(rustRunnerOses('push', [config]), LINUX_AND_WINDOWS, config);
  assert.deepEqual(rustRunnerOses('push', ['scripts/release.ts']), []);
});

test('ci-plan: a change to the ci plumbing alone lints rust on linux only', () => {
  for (const event of ['push', 'pull_request']) {
    assert.deepEqual(rustRunnerOses(event, ['.github/workflows/test.yml']), ['ubuntu-22.04']);
    assert.deepEqual(rustRunnerOses(event, ['Makefile', 'docs/syntax.md']), ['ubuntu-22.04']);
    for (const plumbing of ['scripts/ci-plan.ts', 'scripts/schemas/ci-plan.ts']) assert.deepEqual(rustRunnerOses(event, [plumbing]), ['ubuntu-22.04'], plumbing);
  }
});

test('ci-plan: docs and other workflows skip rust and an unknown diff runs everything', () => {
  assert.deepEqual(rustRunnerOses('push', ['docs/syntax.md', '.github/workflows/release.yml', 'renovate.json']), []);
  assert.deepEqual(rustRunnerOses('workflow_dispatch', null), EVERYWHERE);
  assert.deepEqual(rustRunnerOses('push', null), EVERYWHERE);
});

test('ci-plan: make ci-plan prints the plan and writes it to GITHUB_OUTPUT', () => {
  assert.match(MAKEFILE, /^ci-plan: .*## .+\n\t\$\(NODE\) scripts\/ci-plan\.ts$/m);
  const output = path.join(temporaryDirectory(), 'github-output');
  const run = runScript('ci-plan.ts', [], REPO, { ...process.env, EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'rust_os=["ubuntu-22.04", "macos-latest", "windows-latest"]\n');
  assert.equal(fs.readFileSync(output, 'utf-8'), run.stdout);
});

test('check-drift fails only for what the build changed', () => {
  const repo = temporaryDirectory();
  const env = gitEnv();
  const git = (...args) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, env, encoding: 'utf-8' });
  fs.writeFileSync(`${repo}/built.css`, 'a\n');
  fs.writeFileSync(`${repo}/notes.md`, 'mine\n');
  for (const args of [['init', '-q'], ['add', '--', 'built.css', 'notes.md'], ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'chore: start']]) {
    assert.equal(git(...args).status, 0, args.join(' '));
  }
  const uncommitted = () => {
    fs.writeFileSync(`${repo}/notes.md`, 'my uncommitted edit\n');
    fs.writeFileSync(`${repo}/draft.md`, 'untracked\n');
  };
  uncommitted();
  const drift = build => runScript('check-drift.ts', ['sh', '-c', build], repo, env);

  const clean = drift('echo a > built.css');
  assert.equal(clean.status, 0, `a build that changes nothing passes, whatever else is uncommitted: ${clean.stderr}`);
  for (const [build, changed] of [
    ['echo b > built.css', 'built.css'],
    ['echo new > stray.txt', 'stray.txt'],
    ['echo more >> draft.md', 'draft.md'],
    ['rm notes.md', 'notes.md'],
  ]) {
    const run = drift(build);
    assert.equal(run.status, 1, build);
    assert.ok(run.stderr.includes(`\n  ${changed}\n`), `${build}: ${run.stderr}`);
    git('checkout', '-q', '--', 'built.css');
    fs.rmSync(`${repo}/stray.txt`, { force: true });
    uncommitted();
  }
  assert.equal(drift('exit 3').status, 3, 'a failing build fails the check with its own code');
  assert.equal(runScript('check-drift.ts', [], repo, env).status, 2, 'no build command prints the usage');
  assert.match(MAKEFILE, /^check-drift:.*\n\t\$\(NODE\) scripts\/check-drift\.ts \$\(MAKE\) [^\n]*build$/m);
});

test('the site link check finds relative links with no target', () => {
  const site = temporaryDirectory();
  fs.mkdirSync(`${site}/sub`);
  fs.writeFileSync(
    `${site}/index.html`,
    '<a href="sub/page.html#top">ok</a><a href="https://example.com/x.md">ext</a><a href="#here">frag</a>'
      + '<img src="data:image/png;base64,AA"><script>const t = `<a href="${u}">`;</script><a href="a%20b.html?x=1">space</a>',
  );
  fs.writeFileSync(`${site}/a b.html`, '');
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a>');
  const ok = runScript('check-site-links.ts', [site]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a><a href="syntax.en.md">EN</a><a href="/doc-kit/x.html">root</a>');
  const bad = runScript('check-site-links.ts', [site]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.equal(
    bad.stderr,
    'error: sub/page.html: syntax.en.md -> no such file\nerror: sub/page.html: /doc-kit/x.html -> root-relative; the Pages site lives under /doc-kit/\n',
  );
  assert.match(MAKEFILE, /^site:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts\/check-site-links\.ts _site$/m, 'make site checks _site\'s links');
});

const squeezing = seen => (name, source) => {
  seen.push([name, source]);
  return { code: `${source.replace(/\s+/g, '')}\n\n`, errors: [] };
};

test('minify-js: each manifest module is minified as a classic script, in manifest order, without its imports and exports', () => {
  const studio = temporaryDirectory();
  fs.mkdirSync(`${studio}/js`);
  fs.writeFileSync(`${studio}/js/manifest.json`, JSON.stringify({ modules: ['b.js', 'a.js'] }));
  fs.writeFileSync(`${studio}/js/a.js`, "import { b } from './b.js';\nconst a = b + 1;\nexport { a };\n");
  fs.writeFileSync(`${studio}/js/b.js`, 'const b = 1;\n');
  fs.writeFileSync(`${studio}/js/unlisted.js`, 'const c = 1;\n');
  const seen = [];
  const scripts = minifyJs.minifiedStudioScripts(studio, squeezing(seen));
  assert.deepEqual(Object.entries(scripts), [['b.js', 'constb=1;'], ['a.js', 'consta=b+1;']]);
  assert.deepEqual(seen, [['b.js', 'const b = 1;\n'], ['a.js', 'const a = b + 1;\n']]);
});

test('minify-js: a minifier error stops the build, and the page script keeps its reader-text placeholder exactly once', () => {
  const failing = () => ({ code: '', errors: [{ message: 'Unexpected token' }] });
  assert.throws(() => minifyJs.minifiedScript('x.js', 'x(', failing), /^Error: x\.js: Unexpected token$/);
  const keep = (_name, source) => ({ code: source, errors: [] });
  assert.equal(minifyJs.minifiedEnhanceJs("const UI=JSON.parse('__READER_TEXT__');\n", keep), "const UI=JSON.parse('__READER_TEXT__');");
  assert.equal(minifyJs.minifiedEnhanceJs('const UI=JSON.parse(`__READER_TEXT__`);\n', keep), 'const UI=JSON.parse(`__READER_TEXT__`);', 'the minifier may pick any quote');
  const minifyingEnhance = broken => () => minifyJs.minifiedEnhanceJs(broken, keep);
  for (const broken of ['const UI={};', "'__READER_TEXT__';'__READER_TEXT__';", 'const UI=__READER_TEXT__;', "const UI='x__READER_TEXT__';", "const UI='__READER_TEXT__\"';"]) assert.throws(minifyingEnhance(broken), /__READER_TEXT__ exactly once, as a whole string literal/, broken);
});

test('minify-js: a control character the minifier writes raw into a string stays an escape, since an html parser turns a raw NUL in a script into U+FFFD', async () => {
  const { minifySync } = await import('rolldown/utils');
  const minify = (name, source) => minifySync(name, source, minifyJs.MINIFY_OPTIONS);
  const code = minifyJs.minifiedScript('held.js', 'globalThis.held = n => `\\u0000I${n}\\u0000\\u001f`;\n', minify);
  assert.doesNotMatch(code, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/);
  const context = {};
  vm.runInNewContext(code, context);
  assert.equal(context.held(3), '\u0000I3\u0000\u001f');
});

test('minify-js: the shipped page script and Studio scripts hold no raw control character', () => {
  const shipped = [['enhance.js', fs.readFileSync(minifyJs.ENHANCE_OUTPUT, 'utf-8')], ...Object.entries(JSON.parse(fs.readFileSync(`${minifyJs.STUDIO_DIR}/scripts.min.json`, 'utf-8')))];
  assert.deepEqual(shipped.filter(([, code]) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(code)).map(([name]) => name), []);
});

test('minify-js: the page script is enhance.ts and every module it imports, each once and before its importers, joined into one function', () => {
  const modules = {
    enhance: "import { shown } from './shown.ts';\nimport { saved } from './schemas/saved.ts';\nshown(saved);\n",
    shown: "import { saved } from './schemas/saved.ts';\nconst shown = value => value === saved;\nexport { shown };\n",
    'schemas/saved': "const saved = localStorage.getItem('dk-theme');\nexport { saved };\n",
  };
  const read = [];
  const joined = minifyJs.pageScriptSource(name => (read.push(name), modules[name]));
  assert.equal(joined, "(()=>{\nconst saved = localStorage.getItem('dk-theme');\n\nconst shown = value => value === saved;\n\nshown(saved);\n\n})();");
  assert.deepEqual(read, ['enhance', 'shown', 'schemas/saved'], 'a module two others import is read and joined once');
  const reached = [];
  minifyJs.pageScriptSource(name => (reached.push(name), fs.readFileSync(`${minifyJs.PAGE_SCRIPT_DIR}/${name}.ts`, 'utf-8')));
  const sources = fs.globSync('**/*.{js,ts}', { cwd: minifyJs.PAGE_SCRIPT_DIR }).map(rel => rel.replace(/\.[jt]s$/, ''));
  assert.deepEqual(reached.sort(), sources.sort(), 'every page script module is reached from enhance.ts, so none is left out of the shipped script');
  assert.ok(reached.some(name => name.startsWith('schemas/')), 'the schema modules ship inside the one page script');
});

test('minify-js: make build minifies the page script and the Studio scripts with rolldown, a dev tool the npm package never needs', () => {
  assert.match(MAKEFILE, /^build: \$\(ROLLDOWN\) ## .+\n\t\$\(NODE\) scripts\/vendor\.ts\n\t\$\(DOCKIT\) minify\n\t\$\(NODE\) scripts\/minify-js\.ts\n(?:\t.+\n)*\t\$\(NODE\) scripts\/build-package\.ts\n/m, 'make build ends by building the npm package from what it minified and copied');
  const minifier = fs.readFileSync(`${REPO}/scripts/minify-js.ts`, 'utf-8');
  assert.match(minifier, /withCompiledSources\(/, 'the page script and Studio modules are compiled by tsc (TypeScript or JavaScript alike) before they are minified');
  assert.match(minifier, /import\('rolldown\/utils'\)/, 'rolldown minifies with the oxc minifier it bundles');
  assert.match(MAKEFILE, /^apps\/desktop\/dist\/index\.html: \$\(STUDIO_SRCS\)\n\t\$\(DOCKIT\) playground -o \$@$/m, 'the desktop bundle (make lint-rust in CI) builds from the committed minified scripts, without the minifier');
  assert.deepEqual(minifyJs.MINIFY_OPTIONS, { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } }, 'classic scripts whose top-level names the other modules and the runtime tests share');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_SOURCE), 'packages/cli/src/enhance.ts');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_OUTPUT), 'packages/cli/assets/enhance.js');
  const root = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8'));
  assert.match(root.devDependencies.rolldown, /^\d+\.\d+\.\d+$/, 'rolldown is pinned exactly, like oxlint');
});

test('build-package: each files entry takes the JavaScript tsc emitted, else the file itself, never a .ts source, and an entry that matches nothing stops the build', () => {
  const [compiled, source] = [temporaryDirectory(), temporaryDirectory()];
  const put = (dir, rel, text = rel) => {
    fs.mkdirSync(path.dirname(`${dir}/${rel}`), { recursive: true });
    fs.writeFileSync(`${dir}/${rel}`, text);
  };
  put(compiled, 'cli/paths.js', 'emitted');
  put(compiled, 'cli/io.js', 'emitted');
  put(source, 'cli/paths.ts');
  put(source, 'cli/io.js', 'source');
  put(source, 'docs/guide.md');
  const files = buildPackage.packageFiles(['cli/*.js', 'docs/guide.md'], compiled, source);
  assert.deepEqual(Object.fromEntries([...files].map(([rel, from]) => [rel, path.relative(from.startsWith(compiled) ? compiled : source, from) === rel && (from.startsWith(compiled) ? 'tsc' : 'source')])), { 'cli/io.js': 'tsc', 'cli/paths.js': 'tsc', 'docs/guide.md': 'source' });
  assert.throws(() => buildPackage.packageFiles(['cli/*.ts'], compiled, source), /files entry "cli\/\*\.ts" matches nothing/);
  assert.throws(() => buildPackage.packageFiles(['studio/js/gone.js'], compiled, source), buildPackage.BuildFailure);
});

const filesUnder = dir => fs.readdirSync(dir, { recursive: true }).map(String).filter(rel => fs.statSync(`${dir}/${rel}`).isFile()).sort();

const VENDORED_GZIP_BUDGET = 32 * 1024;

function fakeLibrary() {
  const nodeModules = `${temporaryDirectory()}/node_modules`;
  fs.mkdirSync(`${nodeModules}/fake-lib`, { recursive: true });
  fs.writeFileSync(`${nodeModules}/fake-lib/package.json`, JSON.stringify({ name: 'fake-lib', type: 'module', exports: './index.js' }));
  fs.writeFileSync(`${nodeModules}/fake-lib/index.js`, 'export const used = () => "kept by the bundle";\nexport const unused = () => "dropped by the bundle";\nexport const strict = function () { return this === undefined; };\n');
  fs.writeFileSync(`${nodeModules}/fake-lib/LICENSE`, 'MIT\n');
  return nodeModules;
}

function packageImporting(lines) {
  const root = temporaryDirectory();
  for (const [rel, source] of Object.entries(lines)) {
    fs.mkdirSync(path.dirname(`${root}/${rel}`), { recursive: true });
    fs.writeFileSync(`${root}/${rel}`, source);
  }
  return root;
}

test('vendor: make build bundles and minifies only the exports the package modules import, one file per library', async () => {
  const [nodeModules, to] = [fakeLibrary(), temporaryDirectory()];
  fs.writeFileSync(`${to}/stale.js`, '');
  const libraries = { fake: 'fake-lib', 'cli-only': 'fake-lib' };
  const root = packageImporting({
    'studio/js/a.ts': "import { used, type Unused } from '../../vendor/fake/index.js';\n",
    'cli/b.js': "import { used } from '../vendor/fake/index.js';\nimport { used as alsoUsed } from '../vendor/cli-only/index.js';\n",
  });
  const vendored = await vendor.vendor({ nodeModules, to, root, libraries });
  assert.deepEqual([...vendored].map(([library, { names }]) => [library, names]), [['fake', ['used']], ['cli-only', ['used']]], 'a type-only import adds nothing, and a name two modules import is bundled once');
  assert.deepEqual(filesUnder(to), ['cli-only/LICENSE', 'cli-only/index.d.ts', 'cli-only/index.js', 'fake/LICENSE', 'fake/classic.js', 'fake/index.d.ts', 'fake/index.js'], 'the bundles replace the whole folder, and only a library a Studio module imports gets the classic script the Studio bundle inlines');
  const bundle = fs.readFileSync(`${to}/fake/index.js`, 'utf-8');
  assert.ok(bundle.includes('kept by the bundle') && !bundle.includes('dropped by the bundle'), bundle);
  assert.ok(!bundle.includes('\n  '), 'the bundle is minified');
  assert.equal(fs.readFileSync(`${to}/fake/index.d.ts`, 'utf-8'), "export { used } from 'fake-lib';\nexport type * from 'fake-lib';\n", 'a value nobody imports is a type error until make build bundles it');
  const unnamed = packageImporting({ 'cli/c.js': "import { other } from '../vendor/unknown/index.js';\nimport { used } from '../vendor/fake/index.js';\n" });
  await assert.rejects(vendor.vendor({ nodeModules, to, root: unnamed, libraries: { fake: 'fake-lib' } }), /vendor\/unknown\/, which scripts\/vendor\.ts LIBRARIES does not name/);
  await assert.rejects(vendor.vendor({ nodeModules, to, root: packageImporting({ 'cli/d.js': '' }), libraries }), /drop it from LIBRARIES/);
  assert.match(MAKEFILE, /^build: .+\n\t\$\(NODE\) scripts\/vendor\.ts\n/m, 'make build vendors the libraries first, since the Studio scripts it minifies inline them, so make check-drift catches a stale copy');
  assert.equal(path.relative(REPO, vendor.VENDOR_DIR), 'packages/cli/vendor');
});

const MULTI_MODULE_LIBRARY = {
  'package.json': JSON.stringify({ name: 'multi-lib', type: 'module', exports: { '.': './core.js', './extra': './extra.js', './register': './register.js', './style.css': './dist/style.css' } }),
  'core.js': 'export const core = () => "core";\nexport const shared = () => "shared from core";\nexport const spare = () => "spare core";\n',
  'extra.js': 'export const extra = () => "extra";\nexport const shared = () => "shared from extra";\n',
  'register.js': 'globalThis.registered = "registered by a side effect";\nexport default 1;\n',
  'dist/style.css': '.x{color:red}\n',
  LICENSE: 'MIT\r\nCopyright\r\n',
};

function multiModuleLibrary() {
  const nodeModules = `${temporaryDirectory()}/node_modules`;
  for (const [rel, text] of Object.entries(MULTI_MODULE_LIBRARY)) {
    fs.mkdirSync(path.dirname(`${nodeModules}/multi-lib/${rel}`), { recursive: true });
    fs.writeFileSync(`${nodeModules}/multi-lib/${rel}`, text);
  }
  return nodeModules;
}

test('vendor: a library of several modules bundles each imported name from the first module that exports it, keeps the side effects of the others, and copies its stylesheets and licence', async () => {
  const [nodeModules, to] = [multiModuleLibrary(), temporaryDirectory()];
  const libraries = { multi: ['multi-lib', 'multi-lib/extra', 'multi-lib/register', 'multi-lib/style.css'] };
  const source = "import { core, extra, shared } from '../../vendor/multi/index.js';\nconst used = [core(), extra(), shared(), globalThis.registered];\nexport { used };\n";
  const vendored = await vendor.vendor({ nodeModules, to, root: packageImporting({ 'studio/js/a.ts': source }), libraries });
  assert.deepEqual(vendored.get('multi').names, ['core', 'extra', 'shared']);
  assert.equal(fs.readFileSync(`${to}/multi/index.d.ts`, 'utf-8'), "export { core, shared } from 'multi-lib';\nexport { extra } from 'multi-lib/extra';\nexport type * from 'multi-lib';\nexport type * from 'multi-lib/extra';\nexport type * from 'multi-lib/register';\n");
  const bundle = fs.readFileSync(`${to}/multi/index.js`, 'utf-8');
  assert.ok(!bundle.includes('spare core') && !bundle.includes('shared from extra'), bundle);
  assert.equal(vm.runInNewContext(`${classicScriptSource(source, to)}JSON.stringify(used);`), '["core","extra","shared from core","registered by a side effect"]');
  assert.equal(fs.readFileSync(`${to}/multi/${vendor.STYLESHEET}`, 'utf-8'), '.x{color:red}\n');
  assert.equal(vendoredStylesheets(to), '.x{color:red}\n', 'the Studio page inlines the stylesheet of every vendored library');
  assert.equal(vendor.libraryPackage(libraries.multi), 'multi-lib');
  assert.equal(fs.readFileSync(`${to}/multi/${vendor.LICENSE}`, 'utf-8'), 'MIT\nCopyright\n', 'the licence is copied with the line endings git checks it out with, so a fresh copy matches the committed one');
  const missing = packageImporting({ 'studio/js/b.ts': "import { nowhere } from '../../vendor/multi/index.js';\n" });
  await assert.rejects(vendor.vendor({ nodeModules, to, root: missing, libraries }), /export no nowhere/);
});

test.skipIf(!fs.existsSync(`${vendor.NODE_MODULES}/rolldown`) && 'make deps installs the vendored libraries')('vendor: the committed copies are the pinned libraries bundled for the current modules, and each stays small', async () => {
  const fresh = temporaryDirectory();
  await vendor.vendor({ to: fresh });
  assert.deepEqual(filesUnder(vendor.VENDOR_DIR), filesUnder(fresh), 'run make build');
  for (const rel of filesUnder(fresh)) assert.ok(fs.readFileSync(`${fresh}/${rel}`).equals(fs.readFileSync(`${vendor.VENDOR_DIR}/${rel}`)), `packages/cli/vendor/${rel} is stale: run make build`);
  for (const name of Object.values(vendor.LIBRARIES).map(vendor.libraryPackage)) {
    assert.equal(JSON.parse(fs.readFileSync(`${vendor.NODE_MODULES}/${name}/package.json`, 'utf-8')).version, vendor.pinnedVersion(name), `node_modules holds the pinned ${name}: run make deps`);
  }
  for (const library of Object.keys(vendor.LIBRARIES)) {
    const gzipped = zlib.gzipSync(fs.readFileSync(`${vendor.VENDOR_DIR}/${library}/index.js`), { level: 9 }).length;
    assert.ok(gzipped <= VENDORED_GZIP_BUDGET, `the vendored ${library} is ${gzipped} bytes gzipped, over ${VENDORED_GZIP_BUDGET}: import the functions a module needs by name, never a namespace such as zod's z, which pulls in all of zod and its locales`);
  }
});

const studioModulesImporting = library => fs.globSync('**/*.{js,ts}', { cwd: `${vendor.PACKAGE_DIR}/studio/js` }).filter(rel => fs.readFileSync(`${vendor.PACKAGE_DIR}/studio/js/${rel}`, 'utf-8').includes(`/vendor/${library}/index.js'`));

test('vendor: a Studio module that imports a vendored library declares it in the shared scope, and only one Studio module imports each library', async () => {
  const to = temporaryDirectory();
  const source = "import { used as kept, strict, type Unused } from '../../vendor/fake/index.js';\nimport { b } from './b.ts';\nconst a = kept() + b;\nexport { a };\n";
  await vendor.vendor({ nodeModules: fakeLibrary(), to, root: packageImporting({ 'studio/js/a.ts': source }), libraries: { fake: 'fake-lib' } });
  const classic = classicScriptSource(source, to);
  assert.match(classic, /^const\{used:kept,strict\}=\(function\(\w+\)\{"use strict";[^\n]+\}\)\(\{\}\);\nconst a = kept\(\) \+ b;\n$/, 'one declaration of the imported names, from the library rolldown wrapped in a function');
  assert.equal(vm.runInNewContext(`const b = '!';\n${classic}JSON.stringify([a, strict()]);`), '["kept by the bundle!",true]', 'the module calls the bundled functions by the names it imported, and the library runs in strict mode, as its ES module would');
  fs.rmSync(`${to}/fake/classic.js`);
  assert.throws(() => classicScriptSource(source, to), /Studio JS asset not found: .*fake\/classic\.js/);
  for (const library of Object.keys(vendor.LIBRARIES)) assert.ok(studioModulesImporting(library).length <= 1, `${library}: one Studio module imports it and exports what the others need, since the modules share one scope`);
  assert.deepEqual(studioModulesImporting('entities'), ['compiler-escape.ts'], 'the compiler decodes character references in Studio too');
  assert.deepEqual(studioModulesImporting('prism-code-editor'), ['editor.ts'], 'the editor module creates the one editor and hands the others what they need');
});
