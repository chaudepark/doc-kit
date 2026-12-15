import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { REPO, tempDir } from './run.js';
import { rustRunnerOses } from '../../scripts/ci-plan.js';
import * as buildPackage from '../../scripts/build-package.js';
import * as minifyJs from '../../scripts/minify-js.js';
import * as vendorZod from '../../scripts/vendor-zod.js';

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
  for (const script of ['bundle-macos-app.js', 'check-airgap-deps.js', 'collect-release-assets.js']) {
    assert.deepEqual(rustRunnerOses('push', [`scripts/${script}`]), LINUX_AND_WINDOWS, script);
  }
  assert.deepEqual(rustRunnerOses('push', ['scripts/release.js']), []);
});

test('ci-plan: a change to the ci plumbing alone lints rust on linux only', () => {
  for (const event of ['push', 'pull_request']) {
    assert.deepEqual(rustRunnerOses(event, ['.github/workflows/test.yml']), ['ubuntu-22.04']);
    assert.deepEqual(rustRunnerOses(event, ['Makefile', 'docs/syntax.md']), ['ubuntu-22.04']);
    assert.deepEqual(rustRunnerOses(event, ['scripts/ci-plan.js']), ['ubuntu-22.04']);
  }
});

test('ci-plan: docs and other workflows skip rust and an unknown diff runs everything', () => {
  assert.deepEqual(rustRunnerOses('push', ['docs/syntax.md', '.github/workflows/release.yml', 'renovate.json']), []);
  assert.deepEqual(rustRunnerOses('workflow_dispatch', null), EVERYWHERE);
  assert.deepEqual(rustRunnerOses('push', null), EVERYWHERE);
});

test('ci-plan: make ci-plan prints the plan and writes it to GITHUB_OUTPUT', () => {
  assert.match(MAKEFILE, /^ci-plan: .*## .+\n\t\$\(NODE\) scripts\/ci-plan\.js$/m);
  const output = path.join(tempDir(), 'github-output');
  const run = runScript('ci-plan.js', [], REPO, { ...process.env, EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'rust_os=["ubuntu-22.04", "macos-latest", "windows-latest"]\n');
  assert.equal(fs.readFileSync(output, 'utf-8'), run.stdout);
});

test('check-drift fails only for what the build changed', () => {
  const repo = tempDir();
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
  const drift = build => runScript('check-drift.js', ['sh', '-c', build], repo, env);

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
  assert.equal(runScript('check-drift.js', [], repo, env).status, 2, 'no build command prints the usage');
  assert.match(MAKEFILE, /^check-drift:.*\n\t\$\(NODE\) scripts\/check-drift\.js \$\(MAKE\) [^\n]*build$/m);
});

test('the site link check finds relative links with no target', () => {
  const site = tempDir();
  fs.mkdirSync(`${site}/sub`);
  fs.writeFileSync(
    `${site}/index.html`,
    '<a href="sub/page.html#top">ok</a><a href="https://example.com/x.md">ext</a><a href="#here">frag</a>'
      + '<img src="data:image/png;base64,AA"><script>const t = `<a href="${u}">`;</script><a href="a%20b.html?x=1">space</a>',
  );
  fs.writeFileSync(`${site}/a b.html`, '');
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a>');
  const ok = runScript('check-site-links.js', [site]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a><a href="syntax.en.md">EN</a><a href="/doc-kit/x.html">root</a>');
  const bad = runScript('check-site-links.js', [site]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.equal(
    bad.stderr,
    'error: sub/page.html: syntax.en.md -> no such file\nerror: sub/page.html: /doc-kit/x.html -> root-relative; the Pages site lives under /doc-kit/\n',
  );
  assert.match(MAKEFILE, /^site:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts\/check-site-links\.js _site$/m, 'make site checks _site\'s links');
});

const squeezing = seen => (name, source) => {
  seen.push([name, source]);
  return { code: `${source.replace(/\s+/g, '')}\n\n`, errors: [] };
};

test('minify-js: each manifest module is minified as a classic script, in manifest order, without its imports and exports', () => {
  const studio = tempDir();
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
  assert.equal(minifyJs.minifiedEnhanceJs('const UI=__READER_TEXT__;\n', keep), 'const UI=__READER_TEXT__;');
  const minifyingEnhance = broken => () => minifyJs.minifiedEnhanceJs(broken, keep);
  for (const broken of ['const UI={};', '__READER_TEXT__;__READER_TEXT__;']) assert.throws(minifyingEnhance(broken), /__READER_TEXT__ exactly once/, broken);
});

test('minify-js: make build minifies the page script and the Studio scripts with oxc-minify, a dev tool the npm package never needs', () => {
  assert.match(MAKEFILE, /^build: \$\(OXC_MINIFY\) ## .+\n\t\$\(DOCKIT\) minify\n\t\$\(NODE\) scripts\/minify-js\.js\n(?:\t.+\n)*\t\$\(NODE\) scripts\/build-package\.js\n/m, 'make build ends by building the npm package from what it minified and copied');
  assert.match(fs.readFileSync(`${REPO}/scripts/minify-js.js`, 'utf-8'), /withCompiledSources\(/, 'the page script and Studio modules are compiled by tsc (TypeScript or JavaScript alike) before they are minified');
  assert.match(MAKEFILE, /^apps\/desktop\/dist\/index\.html: \$\(STUDIO_SRCS\)\n\t\$\(DOCKIT\) playground -o \$@$/m, 'the desktop bundle (make lint-rust in CI) builds from the committed minified scripts, without the minifier');
  assert.deepEqual(minifyJs.MINIFY_OPTIONS, { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } }, 'classic scripts whose top-level names the other modules and the runtime tests share');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_SOURCE), 'packages/cli/src/enhance.js');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_OUTPUT), 'packages/cli/assets/enhance.js');
  const root = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8'));
  assert.match(root.devDependencies['oxc-minify'], /^\d+\.\d+\.\d+$/, 'oxc-minify is pinned exactly, like oxlint');
});

test('build-package: each files entry takes the JavaScript tsc emitted, else the file itself, never a .ts source, and an entry that matches nothing stops the build', () => {
  const [compiled, source] = [tempDir(), tempDir()];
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

test('vendor-zod: make build copies the import closure of the pinned zod, code and types, into packages/cli/vendor/zod/ and drops what it no longer imports', () => {
  const [from, to] = [tempDir(), tempDir()];
  fs.mkdirSync(`${from}/v4`);
  fs.writeFileSync(`${from}/index.js`, 'import * as z from "./v4/a.js";\nexport { z };\n');
  fs.writeFileSync(`${from}/index.d.ts`, 'export * from "./v4/a.js";\n');
  fs.writeFileSync(`${from}/v4/a.js`, 'export const a = 1;\n');
  fs.writeFileSync(`${from}/v4/a.d.ts`, 'export declare const a: import("./b.js").B;\n');
  fs.writeFileSync(`${from}/v4/b.d.ts`, 'export type B = 1;\n');
  fs.writeFileSync(`${from}/v4/unused.js`, 'export const unused = 1;\n');
  fs.writeFileSync(`${from}/LICENSE`, 'MIT\n');
  fs.writeFileSync(`${to}/stale.js`, '');
  vendorZod.vendorZod(from, to);
  assert.deepEqual(filesUnder(to), ['LICENSE', 'index.d.ts', 'index.js', 'v4/a.d.ts', 'v4/a.js', 'v4/b.d.ts']);
  fs.writeFileSync(`${from}/v4/a.js`, 'export * from "./gone.js";\n');
  assert.throws(() => vendorZod.moduleClosure(from), vendorZod.VendorFailure);
  assert.match(MAKEFILE, /^\t\$\(NODE\) scripts\/vendor-zod\.js\n\t\$\(NODE\) scripts\/build-package\.js$/m, 'make build vendors zod before it builds the package, so make check-drift catches a stale copy');
  assert.equal(path.relative(REPO, vendorZod.ZOD_VENDOR), 'packages/cli/vendor/zod');
});

test('vendor-zod: the committed copy is the pinned zod, file for file', { skip: !fs.existsSync(vendorZod.ZOD_SOURCE) && 'make deps installs zod' }, () => {
  const fresh = tempDir();
  vendorZod.vendorZod(vendorZod.ZOD_SOURCE, fresh);
  assert.deepEqual(filesUnder(vendorZod.ZOD_VENDOR), filesUnder(fresh), 'run make build');
  for (const rel of filesUnder(fresh)) assert.ok(fs.readFileSync(`${fresh}/${rel}`).equals(fs.readFileSync(`${vendorZod.ZOD_VENDOR}/${rel}`)), `packages/cli/vendor/zod/${rel} is stale: run make build`);
  assert.equal(JSON.parse(fs.readFileSync(`${vendorZod.ZOD_SOURCE}/package.json`, 'utf-8')).version, vendorZod.pinnedVersion(), 'node_modules holds the pinned zod: run make deps');
});
