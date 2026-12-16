import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { VERSIONED_MANIFESTS, workspaceVersion } from '../../scripts/release-manifests.ts';
import { checkTag } from '../../scripts/release-run.ts';
import { MAKEFILE, copyIntoRepo, git, isolateGitInEveryTest, read, runScript } from './release-script-helpers.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { readJsonRecord, textAt } from './schemas/release-repo.ts';
import { jobNamed, parseWorkflow, scriptOf } from './schemas/repository-workflows.ts';

const RELEASE_YML = read(`${REPO}/.github/workflows/release.yml`);
const MANIFEST_LABELS = [
  'Cargo.toml',
  '.claude-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
  'gemini-extension.json',
  'packages/cli/package.json',
  'Cargo.lock (dockit-core)',
  'Cargo.lock (doc-kit-studio)',
];

isolateGitInEveryTest();

function committedManifests(): string {
  const dst = `${temporaryDirectory()}/repo`;
  copyIntoRepo(dst, ['Cargo.toml', 'Cargo.lock', ...VERSIONED_MANIFESTS]);
  git(dst, 'init', '-q', '-b', 'main');
  git(dst, 'add', '.');
  git(dst, 'commit', '-q', '-m', 'chore: start');
  return dst;
}

function assertTheTagCheckCommand(): void {
  const cli = runScript('release.ts', ['9.9.9', '--check-tag', '--skip-fetch']);
  assert.equal(cli.status, 1);
  assert.ok(cli.stderr.includes('packages/cli/package.json'), cli.stderr);
  assert.ok(MAKEFILE.includes('scripts/release.ts "$(V)" --check-tag'));
  assert.ok(scriptOf(jobNamed(parseWorkflow(RELEASE_YML), 'verify')).split('\n').includes('make check-release-tag V="${TAG_NAME#v}"'));
}

test('check-tag holds the manifests to the tag and the tag to main', () => {
  const dst = committedManifests();
  const version = workspaceVersion(read(`${dst}/Cargo.toml`));
  assert.deepEqual(checkTag(dst, version, { skipFetch: true }), ['HEAD is not on origin/main']);
  git(dst, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.deepEqual(checkTag(dst, version, { skipFetch: true }), []);
  const problems = checkTag(dst, '9.9.9', { skipFetch: true });
  assert.equal(problems.length, 7, problems.join('\n'));
  for (const label of MANIFEST_LABELS) assert.ok(problems.join('\n').includes(label), label);
  assertTheTagCheckCommand();
});

test('every agent manifest names the npm package version and release bumps it issue 139', () => {
  const npmVersion = textAt(readJsonRecord('packages/cli/package.json'), 'version');
  const top = fs.readdirSync(REPO);
  const plugins = top.filter(name => /^\..*-plugin$/.test(name) && fs.existsSync(`${REPO}/${name}/plugin.json`)).map(name => `${name}/plugin.json`);
  const onDisk = [...plugins, ...top.filter(name => name.endsWith('-extension.json'))].sort();
  assert.deepEqual(onDisk, ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'gemini-extension.json']);
  assert.ok(onDisk.every(rel => VERSIONED_MANIFESTS.includes(rel)), 'scripts/release.ts bumps every agent manifest');
  for (const rel of VERSIONED_MANIFESTS) assert.equal(textAt(readJsonRecord(rel), 'version'), npmVersion, rel);
});

const MISUSES: ReadonlyArray<readonly [readonly string[], string]> = [
  [[], 'the following arguments are required: version'],
  [['1.0.0', 'extra', 'more'], 'unrecognized arguments: extra more'],
  [['1.0.0', '--bogus'], "Unknown option '--bogus'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"--bogus\""],
  [['1.0.0', '--since'], "Option '--since <value>' argument missing"],
  [['1.0.0', '--s', 'x'], "Unknown option '--s'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"--s\""],
  [['1.0.0', '--notes=x'], "Option '--notes' does not take an argument"],
];

function assertTheReleaseMisuses(): void {
  for (const [args, error] of MISUSES) {
    const run = runScript('release.ts', args);
    assert.equal(run.status, 2, args.join(' '));
    assert.ok(run.stderr.startsWith('usage: release.ts [-h]'), run.stderr);
    assert.ok(run.stderr.endsWith(`\nrelease.ts: error: ${error}\n`), run.stderr);
  }
}

function assertTheSmokeInstalledCommandLine(): void {
  const smokeHelp = runScript('smoke-installed.ts', ['--help']);
  assert.equal(smokeHelp.stdout, 'usage: smoke-installed.ts [-h] [--dist-dir DIST_DIR]\n\n'
    + 'Pack the npm package, install the tarball into a fresh prefix and run its\n`dockit` outside the checkout.\n\n'
    + 'options:\n  -h, --help           show this help message and exit\n  --dist-dir DIST_DIR  also keep the packed tarball here\n');
  const smokeExtra = runScript('smoke-installed.ts', ['x']);
  assert.deepEqual([smokeExtra.status, smokeExtra.stderr], [2, 'usage: smoke-installed.ts [-h] [--dist-dir DIST_DIR]\nsmoke-installed.ts: error: Unexpected argument \'x\'. This command does not take positional arguments\n']);
}

test('the release scripts parse their command line with node parseArgs', () => {
  const help = runScript('release.ts', ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.startsWith('usage: release.ts [-h] [--dry-run] [--since SINCE] [--allow-branch]\n'), help.stdout);
  assert.ok(help.stdout.includes('  --promote-stable  Fast-forward origin\'s stable branch'), help.stdout);
  assertTheReleaseMisuses();
  const bad = runScript('release.ts', ['1.0', '--notes']);
  assert.deepEqual([bad.status, bad.stderr], [1, 'release failed: invalid version "1.0": expected strict X.Y.Z (e.g. 1.0.0)\n']);
  assertTheSmokeInstalledCommandLine();
});
