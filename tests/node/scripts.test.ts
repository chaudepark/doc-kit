import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import * as buildPackage from '../../scripts/build-package.ts';
import { rustRunnerOses } from '../../scripts/ci-plan.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { environmentWithoutGit } from './schemas/release-env.ts';
import { environmentWith } from './schemas/repository-environment.ts';

const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const EVERYWHERE = ['ubuntu-22.04', 'macos-latest', 'windows-latest'];
const LINUX_AND_WINDOWS = ['ubuntu-22.04', 'windows-latest'];

const gitEnv = (): NodeJS.ProcessEnv => ({ ...environmentWithoutGit(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' });

interface ScriptPlace {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

const runScript = (name: string, args: readonly string[], { cwd = REPO, env = environmentWith({}, []) }: ScriptPlace = {}): SpawnSyncReturns<string> =>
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
  const run = runScript('ci-plan.ts', [], { env: environmentWith({ EVENT_NAME: 'workflow_dispatch', GITHUB_OUTPUT: output }, []) });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'rust_os=["ubuntu-22.04", "macos-latest", "windows-latest"]\n');
  assert.equal(fs.readFileSync(output, 'utf-8'), run.stdout);
});

interface DriftRepo {
  readonly repo: string;
  readonly git: (...args: string[]) => SpawnSyncReturns<string>;
  readonly uncommitted: () => void;
  readonly drift: (build: string) => SpawnSyncReturns<string>;
  readonly usage: () => SpawnSyncReturns<string>;
}

function driftRepo(): DriftRepo {
  const repo = temporaryDirectory();
  const env = gitEnv();
  const git = (...args: string[]): SpawnSyncReturns<string> => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, env, encoding: 'utf-8' });
  fs.writeFileSync(`${repo}/built.css`, 'a\n');
  fs.writeFileSync(`${repo}/notes.md`, 'mine\n');
  for (const args of [['init', '-q'], ['add', '--', 'built.css', 'notes.md'], ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'chore: start']]) {
    assert.equal(git(...args).status, 0, args.join(' '));
  }
  const uncommitted = (): void => {
    fs.writeFileSync(`${repo}/notes.md`, 'my uncommitted edit\n');
    fs.writeFileSync(`${repo}/draft.md`, 'untracked\n');
  };
  const drift = (build: string): SpawnSyncReturns<string> => runScript('check-drift.ts', ['sh', '-c', build], { cwd: repo, env });
  return { repo, git, uncommitted, drift, usage: () => runScript('check-drift.ts', [], { cwd: repo, env }) };
}

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ['echo b > built.css', 'built.css'],
  ['echo new > stray.txt', 'stray.txt'],
  ['echo more >> draft.md', 'draft.md'],
  ['rm notes.md', 'notes.md'],
];

function assertEachDriftFails({ repo, git, uncommitted, drift }: DriftRepo): void {
  for (const [build, changed] of DRIFTS) {
    const run = drift(build);
    assert.equal(run.status, 1, build);
    assert.ok(run.stderr.includes(`\n  ${changed}\n`), `${build}: ${run.stderr}`);
    git('checkout', '-q', '--', 'built.css');
    fs.rmSync(`${repo}/stray.txt`, { force: true });
    uncommitted();
  }
}

test('check-drift fails only for what the build changed', () => {
  const repo = driftRepo();
  repo.uncommitted();
  const clean = repo.drift('echo a > built.css');
  assert.equal(clean.status, 0, `a build that changes nothing passes, whatever else is uncommitted: ${clean.stderr}`);
  assertEachDriftFails(repo);
  assert.equal(repo.drift('exit 3').status, 3, 'a failing build fails the check with its own code');
  assert.equal(repo.usage().status, 2, 'no build command prints the usage');
  assert.match(MAKEFILE, /^check-drift:.*\n\t\$\(NODE\) scripts\/check-drift\.ts \$\(MAKE\) [^\n]*build$/m);
});

function aSiteWithGoodLinks(): string {
  const site = temporaryDirectory();
  fs.mkdirSync(`${site}/sub`);
  fs.writeFileSync(
    `${site}/index.html`,
    '<a href="sub/page.html#top">ok</a><a href="https://example.com/x.md">ext</a><a href="#here">frag</a>'
      + '<img src="data:image/png;base64,AA"><script>const t = `<a href="${u}">`;</script><a href="a%20b.html?x=1">space</a>',
  );
  fs.writeFileSync(`${site}/a b.html`, '');
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a>');
  return site;
}

test('the site link check finds relative links with no target', () => {
  const site = aSiteWithGoodLinks();
  const good = runScript('check-site-links.ts', [site]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  fs.writeFileSync(`${site}/sub/page.html`, '<a href="../index.html">up</a><a href="syntax.en.md">EN</a><a href="/doc-kit/x.html">root</a>');
  const bad = runScript('check-site-links.ts', [site]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.equal(
    bad.stderr,
    'error: sub/page.html: syntax.en.md -> no such file\nerror: sub/page.html: /doc-kit/x.html -> root-relative; the Pages site lives under /doc-kit/\n',
  );
  assert.match(MAKEFILE, /^site:[^\n]*\n(?:\t[^\n]*\n)*?\t[^\n]*scripts\/check-site-links\.ts _site$/m, 'make site checks _site\'s links');
});

function put(dir: string, rel: string, text: string = rel): void {
  fs.mkdirSync(path.dirname(`${dir}/${rel}`), { recursive: true });
  fs.writeFileSync(`${dir}/${rel}`, text);
}

function compiledAndSourceTrees(): readonly [string, string] {
  const [compiled, source] = [temporaryDirectory(), temporaryDirectory()];
  put(compiled, 'cli/paths.js', 'emitted');
  put(compiled, 'cli/io.js', 'emitted');
  put(source, 'cli/paths.ts');
  put(source, 'cli/io.js', 'source');
  put(source, 'docs/guide.md');
  return [compiled, source];
}

test('build-package: each files entry takes the JavaScript tsc emitted, else the file itself, never a .ts source, and an entry that matches nothing stops the build', () => {
  const [compiled, source] = compiledAndSourceTrees();
  const files = buildPackage.packageFiles(['cli/*.js', 'docs/guide.md'], compiled, source);
  const origin = (rel: string, from: string): string | false => path.relative(from.startsWith(compiled) ? compiled : source, from) === rel && (from.startsWith(compiled) ? 'tsc' : 'source');
  assert.deepEqual(Object.fromEntries([...files].map(([rel, from]) => [rel, origin(rel, from)])), { 'cli/io.js': 'tsc', 'cli/paths.js': 'tsc', 'docs/guide.md': 'source' });
  assert.throws(() => buildPackage.packageFiles(['cli/*.ts'], compiled, source), /files entry "cli\/\*\.ts" matches nothing/);
  assert.throws(() => buildPackage.packageFiles(['studio/js/gone.js'], compiled, source), buildPackage.BuildFailure);
});
