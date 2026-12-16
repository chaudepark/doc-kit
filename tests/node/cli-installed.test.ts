import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { closeServer, portOf, serveOnFreePort } from '../../packages/cli/cli/loopback-server.ts';
import { makeStudioServer } from '../../packages/cli/cli/studio.ts';
import { getVersion } from '../../packages/cli/cli/version.ts';
import { buildPackage } from '../../scripts/build-package.ts';
import { PACKAGE_DIR, write } from './cli-runs.ts';
import { DOCKIT_JS, type DockitRun, NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.ts';
import { installedPaths } from './schemas/cli-probes.ts';
import { cargoWorkspaceVersion } from './schemas/release-cargo.ts';
import { environmentOver } from './schemas/run-environment.ts';
import { netPortOf } from './server-requests.ts';

function listenOnAnyFreeLoopbackPort(): Promise<net.Server> {
  const taken = net.createServer();
  return new Promise((resolve, reject) => {
    taken.once('error', reject);
    taken.listen(0, '127.0.0.1', () => resolve(taken));
  });
}

async function assertTheStudioServerSkipsABusyPort(root: string): Promise<void> {
  const taken = await listenOnAnyFreeLoopbackPort();
  const busy = netPortOf(taken);
  try {
    const { server } = await serveOnFreePort(port => makeStudioServer(root, { port }), busy);
    try {
      assert.notEqual(portOf(server), busy);
    } finally {
      closeServer(server);
    }
  } finally {
    taken.close();
  }
}

function linesUntilTheUrlAfterAtMostARebuiltLine(child: ChildProcess): Promise<string> {
  let seen = '';
  const firstLines = (): string => seen.split('\n').slice(0, 3).join('\n');
  return new Promise(resolve => {
    const look = (chunk: string): void => {
      seen += chunk;
      const lines = seen.split('\n');
      if (firstLines().includes('http://') || lines.length > 3) resolve(firstLines());
    };
    child.stdout?.on('data', look);
    child.stderr?.on('data', look);
    child.once('exit', () => resolve(firstLines()));
  });
}

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const killLater = setTimeout(() => child.kill('SIGKILL'), 5000);
  return exited.finally(() => clearTimeout(killLater));
}

async function assertWithoutATerminalTheServerPrintsItsUrlAndOpensNothing(command: readonly string[], fake: string, marker: string): Promise<void> {
  const env = environmentOver({ DOCKIT_BROWSER: fake, BROWSER: fake });
  const child = spawn(process.execPath, [DOCKIT_JS, ...command], { stdio: ['ignore', 'pipe', 'pipe'], env });
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  try {
    const seen = await linesUntilTheUrlAfterAtMostARebuiltLine(child);
    assert.match(seen, /http:\/\/127\.0\.0\.1:\d+/);
    await sleep(300);
    assert.ok(!fs.existsSync(marker), 'no terminal: print the URL, open nothing');
  } finally {
    await stopChild(child);
  }
}

describe('servers take the next free port and open no browser without a terminal', () => {
  const dir = temporaryDirectory();
  const marker = `${dir}/browser-opened`;
  const fake = `${dir}/fake-browser`;
  beforeAll(async () => {
    write(`${dir}/a.md`, '# A\n');
    await assertTheStudioServerSkipsABusyPort(dir);
    write(fake, `#!/bin/sh\ntouch '${marker}'\n`);
    fs.chmodSync(fake, 0o755);
  });
  for (const command of [['studio', dir], ['preview', `${dir}/a.md`]] as const) {
    test(command[0], () => assertWithoutATerminalTheServerPrintsItsUrlAndOpensNothing(command, fake, marker));
  }
});

const NEEDS_TSC = !fs.existsSync(`${REPO}/node_modules/.bin/tsc`) && 'make deps installs typescript, which builds the package';

interface InstalledPackage {
  readonly home: string;
  readonly pkg: string;
}

const installed: InstalledPackage[] = [];

function installedPackage(): InstalledPackage {
  const [built] = installed;
  if (built) return built;
  const home = temporaryDirectory('dockit-installed-');
  const pkg = `${home}/node_modules/doc-kit-studio`;
  buildPackage(pkg);
  installed.push({ home, pkg });
  return { home, pkg };
}

const INSTALLED_PATHS_PROBE = `
const { isRepoCheckout } = await import(process.argv[1] + '/cli/maintainer.js');
const { resolveStudioDir } = await import(process.argv[1] + '/cli/playground.js');
const { REPO_ROOT, STUDIO_DIR, SRC_CSS_PATH } = await import(process.argv[1] + '/cli/version.js');
process.stdout.write(JSON.stringify({ isRepoCheckout: isRepoCheckout(), studioDir: resolveStudioDir(), REPO_ROOT, STUDIO_DIR, SRC_CSS_PATH }));
`;

test.skipIf(NEEDS_TSC)('installed package is not a checkout and finds its packaged studio', () => {
  const { home, pkg } = installedPackage();
  const seen = installedPaths(execFileSync(process.execPath, ['--input-type=module', '-e', INSTALLED_PATHS_PROBE, pkg], { cwd: home, encoding: 'utf-8' }));
  assert.equal(seen.REPO_ROOT, home, 'two folders up from the package stands where a checkout root would (packages/cli/)');
  assert.equal(seen.SRC_CSS_PATH, `${pkg}/src/kit.css`);
  assert.ok(!fs.existsSync(seen.SRC_CSS_PATH), 'the package ships no src/');
  assert.equal(seen.isRepoCheckout, false);
  assert.equal(seen.STUDIO_DIR, `${pkg}/studio`);
  assert.equal(seen.studioDir, `${pkg}/studio`);
});

function runInstalled(pkg: string, args: readonly string[], cwd: string): DockitRun {
  const result = spawnSync(process.execPath, [`${pkg}/bin/dockit.js`, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: environmentOver({ DOCKIT_BROWSER: NO_BROWSER }),
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function snapshotOf(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true }).map(String).sort().map(rel => {
    const file = `${dir}/${rel}`;
    return fs.statSync(file).isFile() ? `${rel}:${fs.readFileSync(file, 'base64')}` : `${rel}/`;
  });
}

interface CheckoutOnlyCase {
  readonly args: readonly string[];
  readonly says: string;
  readonly why?: string;
}

function assertItFailsCleanly(pkg: string, { args, says, why }: CheckoutOnlyCase, work: string): void {
  const run = runInstalled(pkg, args, work);
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr.trim().split('\n').length, 1, run.stderr);
  assert.ok(run.stderr.includes(says), why ?? run.stderr);
}

describe.skipIf(NEEDS_TSC)('checkout only defaults fail cleanly outside checkout', () => {
  const state = { home: '', pkg: '', before: [''] };
  const work = temporaryDirectory();
  beforeAll(() => {
    Object.assign(state, installedPackage());
    write(`${work}/custom.css`, 'body { color: #fff; }\n');
    state.before = snapshotOf(state.home);
  });
  const cases: readonly CheckoutOnlyCase[] = [
    { args: ['playground'], says: '-o' },
    { args: ['bench'], says: 'no input file' },
    { args: ['minify'], says: 'no input CSS' },
    { args: ['minify', `${work}/custom.css`], says: '-o', why: 'explicit CSS without -o outside a checkout never overwrites the installed package' },
  ];
  for (const testCase of cases) test(testCase.args.join(' '), () => assertItFailsCleanly(state.pkg, testCase, work));
  afterAll(() => {
    assert.deepEqual(snapshotOf(state.home), state.before, 'nothing is written into the installed package');
    assert.deepEqual(fs.readdirSync(work), ['custom.css']);
  });
});

test('cli version flags', () => {
  const expected = `dockit ${cargoWorkspaceVersion()}`;
  for (const option of ['--version', '-V']) {
    const run = dockit([option]);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stdout.trim(), expected);
  }
});

interface PackageLayout {
  readonly pyproject?: string;
  readonly packageJson?: unknown;
  readonly pluginJson?: unknown;
}

function packageLayout({ pyproject, packageJson, pluginJson }: PackageLayout): string {
  const root = temporaryDirectory('dockit-version-');
  fs.cpSync(`${PACKAGE_DIR}/cli`, `${root}/packages/cli/cli`, { recursive: true });
  write(`${root}/packages/cli/cli/package.json`, '{"type": "module"}\n');
  if (pyproject !== undefined) write(`${root}/pyproject.toml`, pyproject);
  if (packageJson !== undefined) write(`${root}/packages/cli/package.json`, JSON.stringify(packageJson));
  if (pluginJson !== undefined) {
    fs.mkdirSync(`${root}/.claude-plugin`);
    write(`${root}/.claude-plugin/plugin.json`, JSON.stringify(pluginJson));
  }
  return root;
}

function versionIn(root: string): string {
  const code = `const { getVersion } = await import(process.argv[1]); process.stdout.write(getVersion());`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', code, `${root}/packages/cli/cli/version.ts`], { cwd: root, encoding: 'utf-8' });
}

const OUR_PYPROJECT = '[build-system]\nrequires = ["setuptools"]\n\n[project]\nname = "doc-kit-studio"\nversion = "1.0.1"\n\n[tool.other]\nversion = "6.6.6"\n';
const PACKAGE_JSON = { name: 'doc-kit-studio', version: '2.0.2', type: 'module' };
const PLUGIN_JSON = { name: 'doc-kit', version: '3.0.3' };

describe('get version precedence', () => {
  test('the checkout reports the release version', () => {
    assert.equal(getVersion(), cargoWorkspaceVersion());
  });
  test('1. packages/cli/package.json comes first', () => {
    assert.equal(versionIn(packageLayout({ packageJson: PACKAGE_JSON, pluginJson: PLUGIN_JSON })), '2.0.2');
  });
  test('1b. the pyproject.toml of the retired Python package is not read', () => {
    assert.equal(versionIn(packageLayout({ pyproject: OUR_PYPROJECT, packageJson: PACKAGE_JSON, pluginJson: PLUGIN_JSON })), '2.0.2');
    assert.equal(versionIn(packageLayout({ pyproject: OUR_PYPROJECT })), '0.0.0+unknown');
  });
  test('2. .claude-plugin/plugin.json comes next', () => {
    assert.equal(versionIn(packageLayout({ pluginJson: PLUGIN_JSON })), '3.0.3');
  });
  test('3. with none of them the version is unknown', () => {
    assert.equal(versionIn(packageLayout({})), '0.0.0+unknown');
  });
});

const SKILL_LAUNCHER = `${REPO}/skills/doc-kit/scripts/dockit`;

function runWithOnlyNode(args: readonly string[], cwd: string): DockitRun {
  const nodeOnly = temporaryDirectory('dockit-node-only-');
  fs.symlinkSync(process.execPath, `${nodeOnly}/node`);
  const result = spawnSync(SKILL_LAUNCHER, args, { cwd, env: { PATH: nodeOnly, HOME: cwd, CI: '1', DOCKIT_BROWSER: NO_BROWSER }, encoding: 'utf-8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function assertTheLauncherBuildsAPage(work: string): void {
  const built = runWithOnlyNode(['guide.md'], work);
  assert.equal(built.code, 0, built.stderr);
  assert.match(built.stdout, /^built .*guide\.html/);
  assert.equal(dockit(['check', `${work}/guide.html`]).code, 0);
}

test('the skill launcher is a node script that runs this checkout cli with only node on the path', () => {
  assert.match(fs.readFileSync(SKILL_LAUNCHER, 'utf-8'), /^#!\/usr\/bin\/env node\n/);
  fs.accessSync(SKILL_LAUNCHER, fs.constants.X_OK);
  const work = temporaryDirectory('dockit-skill-');
  fs.writeFileSync(`${work}/guide.md`, '# Guide\n\nText.\n');
  const version = runWithOnlyNode(['--version'], work);
  assert.equal(version.code, 0, version.stderr);
  assert.equal(version.stdout, dockit(['--version']).stdout);
  assertTheLauncherBuildsAPage(work);
});
