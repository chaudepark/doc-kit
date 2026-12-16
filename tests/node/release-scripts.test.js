import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, vi } from 'vitest';
import zlib from 'node:zlib';
import { packTar } from 'modern-tar';
import { REPO, temporaryDirectory } from './run.ts';
import { jobNamed, parseWorkflow, scriptOf } from './schemas/repository-workflows.ts';
import { which } from '../../packages/cli/cli/browser.ts';
import * as releaseChangelog from '../../scripts/release-changelog.ts';
import * as releaseGit from '../../scripts/release-git.ts';
import * as releaseManifests from '../../scripts/release-manifests.ts';
import * as releaseRun from '../../scripts/release-run.ts';
import * as releaseVersion from '../../scripts/release-version.ts';
import * as smokeInstalled from '../../scripts/smoke-installed.ts';
import * as smokeManagers from '../../scripts/smoke-managers.ts';
import * as smokeTarball from '../../scripts/smoke-tarball.ts';

const release = { ...releaseChangelog, ...releaseGit, ...releaseManifests, ...releaseRun, ...releaseVersion };
const smoke = { ...smokeInstalled, ...smokeManagers, ...smokeTarball };
const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const RELEASE_YML = fs.readFileSync(`${REPO}/.github/workflows/release.yml`, 'utf-8');
const read = file => fs.readFileSync(file, 'utf-8');

for (const key of Object.keys(process.env).filter(name => name.startsWith('GIT_'))) delete process.env[key];
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
});

const git = (cwd, ...args) => {
  const run = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
};

const runScript = (name, args) => spawnSync(process.execPath, [`${REPO}/scripts/${name}`, ...args], { cwd: REPO, encoding: 'utf-8' });

function copyIntoRepo(dst, rels) {
  for (const rel of rels) {
    fs.mkdirSync(path.dirname(path.join(dst, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), path.join(dst, rel));
  }
}

async function writeAnNpmTarballHolding(file, manifest, names) {
  const body = name => (name === 'package/package.json' ? JSON.stringify(manifest) : '');
  const entries = names.map(name => ({ header: { name, size: Buffer.byteLength(body(name)) }, body: body(name) }));
  fs.writeFileSync(file, zlib.gzipSync(await packTar(entries)));
}

test('dockit pdf and smoke-installed find a program with one which, on PATH split at the platform delimiter', () => {
  const [first, second] = [temporaryDirectory(), temporaryDirectory()];
  fs.writeFileSync(`${first}/tool`, '');
  fs.writeFileSync(`${second}/tool`, '#!/bin/sh\n', { mode: 0o755 });
  fs.mkdirSync(`${second}/folder`, { mode: 0o755 });
  assert.equal(which('tool', [first, second]), `${second}/tool`, 'a file that is not executable is passed over');
  assert.equal(which('folder', [second]), null, 'a folder is no program');
  assert.equal(which(`${second}/tool`, []), `${second}/tool`, 'a path is taken as it is, not looked up');
  vi.stubEnv('PATH', [first, second].join(path.delimiter));
  assert.equal(which('tool'), `${second}/tool`);
  assert.match(fs.readFileSync(`${REPO}/scripts/smoke-process.ts`, 'utf-8'), /^import \{ which \} from '\.\.\/packages\/cli\/cli\/browser\.ts';$/m, 'smoke-installed looks programs up with the CLI\'s which');
});

test('smoke-installed packs the npm tarball and checks what it ships', async () => {
  assert.deepEqual(smoke.packCommand('out', '/bin/npm').slice(0, 3), ['/bin/npm', 'pack', '--ignore-scripts']);
  assert.equal(smoke.packCommand('out', '/bin/npm').at(-1), smoke.BUILT_PACKAGE_DIR, 'npm packs the built package, not the TypeScript sources');
  assert.equal(path.relative(REPO, smoke.BUILT_PACKAGE_DIR), 'packages/cli/dist');
  const install = smoke.installCommand('d.tgz', 'prefix', '/bin/npm');
  for (const flag of ['--global', '--offline', '--ignore-scripts']) assert.ok(install.includes(flag), flag);
  assert.throws(() => smoke.packCommand('out', null), /npm/);

  const dist = temporaryDirectory();
  const tarball = `${dist}/doc-kit-studio-1.0.0.tgz`;
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, [...smoke.TARBALL_HAS, 'package/cli/version.py']);
  assert.deepEqual(await smoke.tarballProblems(dist), ['tarball ships .py']);
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, [...smoke.TARBALL_HAS, 'package/cli/paths.ts']);
  assert.deepEqual(await smoke.tarballProblems(dist), ['tarball ships TypeScript package/cli/paths.ts']);
  await writeAnNpmTarballHolding(tarball, { name: 'dockit', scripts: {} }, smoke.TARBALL_HAS.slice(0, -1));
  assert.deepEqual(await smoke.tarballProblems(dist), [
    `tarball lacks ${smoke.TARBALL_HAS.at(-1)}`,
    'package.json declares scripts',
    'package.json names "dockit", not doc-kit-studio',
  ]);
  fs.unlinkSync(tarball);
  assert.match((await smoke.tarballProblems(dist))[0], /one npm tarball/);

  assert.deepEqual(
    Object.fromEntries(Object.entries(smoke.SHIPPED_COPIES).map(([name, source]) => [name, path.relative(REPO, source)])),
    { 'package/docs/syntax.en.md': 'docs/syntax.en.md', 'package/docs/syntax.md': 'docs/syntax.md' },
  );
  assert.ok(Object.keys(smoke.SHIPPED_COPIES).every(name => smoke.TARBALL_HAS.includes(name)));
  for (const prebuilt of ['package/assets/enhance.js', 'package/studio/scripts.min.json']) assert.ok(smoke.TARBALL_HAS.includes(prebuilt), `the smoke test holds the tarball to the prebuilt ${prebuilt}`);
  const source = `${temporaryDirectory()}/guide.md`;
  fs.writeFileSync(source, '# Guide\n');
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, ['package/docs/guide.md']);
  assert.deepEqual(await smoke.copyProblems(dist, { 'package/docs/guide.md': source }), [
    `tarball's package/docs/guide.md differs from ${source}; run make build`,
  ]);
  fs.writeFileSync(source, '');
  assert.deepEqual(await smoke.copyProblems(dist, { 'package/docs/guide.md': source }), []);
  assert.match(MAKEFILE, /^smoke-installed: .*## .+\n\t\$\(NODE\) scripts\/smoke-installed\.ts/m);
  assert.match(MAKEFILE, /^smoke-installed: package ##/m, 'make smoke-installed builds packages/cli/dist first');
  assert.match(MAKEFILE, /^package: \$\(TSC\) ## .+\n\t\$\(NODE\) scripts\/build-package\.ts$/m);
});

test('smoke-installed also installs the tarball with pnpm, yarn and bun into a throwaway home issue 137', () => {
  const home = '/tmp/h', tgz = '/tmp/d.tgz';
  assert.deepEqual(smoke.OTHER_MANAGERS, ['pnpm', 'yarn', 'bun']);
  const pnpm = smoke.installPlan('pnpm', { program: '/bin/pnpm', tarball: tgz, home });
  assert.deepEqual(pnpm.command.slice(0, 3), ['/bin/pnpm', 'add', '--global']);
  assert.ok(pnpm.command.includes('--offline'));
  assert.equal(pnpm.env.PNPM_HOME, home);
  assert.ok(pnpm.binDirs.every(dir => dir === home || dir.startsWith(`${home}/`)));
  const yarn = smoke.installPlan('yarn', { program: '/bin/yarn', tarball: tgz, home });
  assert.deepEqual(yarn.command.slice(0, 4), ['/bin/yarn', 'global', 'add', '--prefix']);
  for (const flag of ['--offline', '--ignore-scripts', '--non-interactive']) assert.ok(yarn.command.includes(flag), flag);
  const bun = smoke.installPlan('bun', { program: '/bin/bun', tarball: tgz, home });
  assert.deepEqual(bun.command, ['/bin/bun', 'add', '--global', tgz]);
  assert.deepEqual([bun.env.BUN_INSTALL, bun.binDirs], [home, [`${home}/bin`]]);
  for (const plan of [pnpm, yarn, bun]) assert.equal(plan.command.at(-1), tgz, "each manager installs the packed tarball, not the registry's");
  assert.equal(smoke.skipReason('yarn', '/bin/yarn', '1.22.22'), null);
  assert.match(smoke.skipReason('yarn', '/bin/yarn', '4.19.0'), /no global install/);
  assert.match(smoke.skipReason('bun', null, ''), /not on PATH/);
  assert.equal(smoke.skipReason('pnpm', '/bin/pnpm', '12.26.0'), null);
  for (const readme of ['README.md', 'README.ja.md']) {
    const listed = [...read(`${REPO}/${readme}`).matchAll(/`(\w+) (?:add -g|global add) doc-kit-studio`/g)].map(m => m[1]);
    assert.deepEqual(listed, smoke.OTHER_MANAGERS, `${readme} lists only the managers make smoke-installed installs with`);
  }
});

test('release takes a strict version and sorts the changelog by commit type', () => {
  assert.deepEqual(release.validateVersion('1.0.0'), [1, 0, 0]);
  for (const bad of ['v1.0.0', '1.0', '1.0.0-beta.1', 'abc', '1.0.0\n']) assert.throws(() => release.validateVersion(bad), release.ReleaseError, bad);
  assert.equal(release.updatePyprojectText, undefined, 'pyproject.toml carries no release version any more');

  const section = release.buildChangelogSection({ version: '1.0.0', date: '2026-12-07' }, [
    ['abc1234', 'feat(studio): add new widget'],
    ['def5678', 'fix(core): prevent crash'],
    ['9990001', 'feat!: drop legacy format'],
  ]);
  for (const line of ['## [1.0.0] - 2026-12-07', '### Breaking Changes', '### Features', '### Fixes']) assert.ok(section.includes(line), line);
  const merged = release.prependChangelog('# Changelog\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n', section, '1.0.0');
  assert.ok(merged.indexOf('## [1.0.0]') < merged.indexOf('## [0.9.0]'));
  assert.throws(() => release.prependChangelog(merged, section, '1.0.0'), release.ReleaseError);
});

test('a hand-written intro leads the release notes', () => {
  const commits = [['abc1234', 'feat(cli): add a menu']];
  const intro = 'First public release.\n\n### Highlights\n- one\n';
  const section = release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits, intro);
  assert.ok(section.startsWith('## [1.0.0] - 2026-12-09\n\nFirst public release.\n\n### Highlights\n- one\n\n### Features\n'), section);
  assert.equal(release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits), release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits, '  \n'));
  const repo = temporaryDirectory();
  assert.equal(release.readReleaseIntro(repo, '1.0.0'), '');
  fs.mkdirSync(`${repo}/docs/release-notes`, { recursive: true });
  fs.writeFileSync(`${repo}/docs/release-notes/1.0.0.md`, intro);
  assert.equal(release.readReleaseIntro(repo, '1.0.0'), intro);
  assert.equal(release.readReleaseIntro(repo, '1.0.1'), '');
});

test('promote-stable fast-forwards stable to a release tag and never back', () => {
  const root = temporaryDirectory();
  const work = `${root}/work`;
  git(root, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(root, 'init', '-q', '-b', 'main', 'work');
  git(work, 'remote', 'add', 'origin', '../remote.git');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  git(work, 'tag', '-a', 'v0.9.0', '-m', 'v0.9.0');
  git(work, 'push', '-q', 'origin', 'main', 'HEAD:refs/heads/stable');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'feat: more');
  git(work, 'tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  assert.equal(release.promoteStable(work, '1.0.0'), 'v1.0.0');
  assert.equal(git(`${root}/remote.git`, 'rev-parse', 'stable'), git(work, 'rev-parse', 'v1.0.0^{commit}'));
  assert.throws(() => release.promoteStable(work, '0.9.0'), release.CalledProcessError, 'stable never moves back to an older release');
  assert.throws(() => release.promoteStable(work, '1.0.1'), release.ReleaseError, 'only a tag that exists can be promoted');
  assert.throws(() => release.promoteStable(work, '1.1.0-rc.1'), release.ReleaseError, 'a prerelease never reaches stable');
  assert.match(MAKEFILE, /^promote-stable:.*## .*\n(?:\t.*\n)*\t\$\(NODE\) scripts\/release\.ts "\$\(V\)" --promote-stable$/m);
  assert.match(MAKEFILE, /^release:.*## .*\n(?:\t.*\n)*\t\$\(NODE\) scripts\/release\.ts "\$\(V\)"$/m);
});

test('a release has content and its notes come from the changelog', () => {
  assert.throws(() => release.buildChangelogSection({ version: '1.0.1', date: '2026-12-09' }, []), release.ReleaseError, 'a tag with no commit since the last one releases nothing');
  const changelog = '# Changelog\n\n## [1.1.0] - 2026-12-10\n\n### Breaking Changes\n- **cli**: drop x (`abc`)\n\n### Fixes\n- y (`def`)\n\n'
    + '## [1.0.0] - 2026-12-09\n\n### Features\n- z (`123`)\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n';
  const notes = release.changelogNotes(changelog, '1.1.0');
  assert.ok(notes.startsWith('### Breaking Changes\n- **cli**: drop x'), notes);
  assert.ok(notes.includes('### Fixes\n- y'));
  assert.ok(!notes.includes('## ['));
  assert.ok(!notes.includes('z (`123`)'));
  assert.throws(() => release.changelogNotes(changelog, '2.0.0'), release.ReleaseError);
  assert.throws(() => release.changelogNotes(changelog, '0.9.0'), release.ReleaseError, 'a section without a single entry is not release notes');
  const ok = runScript('release.ts', ['0.9.0', '--notes']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^- \S/m);
  assert.ok(!ok.stdout.includes('## [0.9.0]'));
  const missing = runScript('release.ts', ['9.9.9', '--notes']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no section for \[9\.9\.9\]/);
});

test('release --notes imports no package, so the job that drafts the release runs it without installing any', () => {
  const copy = temporaryDirectory();
  fs.cpSync(`${REPO}/scripts`, `${copy}/scripts`, { recursive: true });
  fs.copyFileSync(`${REPO}/CHANGELOG.md`, `${copy}/CHANGELOG.md`);
  const inCopy = args => spawnSync(process.execPath, [`${copy}/scripts/release.ts`, ...args], { cwd: copy, encoding: 'utf-8' });
  const notes = inCopy(['0.9.0', '--notes']);
  assert.equal(notes.status, 0, notes.stderr);
  assert.equal(notes.stdout, runScript('release.ts', ['0.9.0', '--notes']).stdout);
  assert.match(inCopy(['0.9.0', '--check-tag', '--skip-fetch']).stderr, /Cannot find package/, 'the copy has no node_modules: the tag check, which make deps precedes in release.yml, reads TOML with smol-toml');
});

function releaseRepoWithFakeCargo() {
  const dst = `${temporaryDirectory()}/repo`;
  copyIntoRepo(dst, release.RELEASE_FILES);
  git(dst, 'init', '-q', '-b', 'main');
  git(dst, 'add', '.');
  git(dst, 'commit', '-q', '-m', 'feat(core): initial commit');
  const before = Object.fromEntries(release.RELEASE_FILES.map(rel => [rel, fs.readFileSync(`${dst}/${rel}`)]));
  const unchanged = why => {
    for (const [rel, data] of Object.entries(before)) assert.ok(fs.readFileSync(`${dst}/${rel}`).equals(data), `${why}: ${rel}`);
  };
  const bin = temporaryDirectory();
  fs.writeFileSync(`${bin}/cargo`, "#!/bin/sh\nprintf '\\n# lock-refreshed\\n' >> Cargo.lock\n", { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
  return { dst, unchanged };
}

function assertADryRunChangesNothing(dst, unchanged) {
  for (const downgradeOrSame of ['0.1.0', '0.9.0']) {
    assert.throws(() => release.runRelease(dst, downgradeOrSame, { dryRun: true, skipFetch: true, date: '2026-12-07' }), release.ReleaseError);
  }
  assert.throws(
    () => release.runRelease(dst, '1.0.0', { dryRun: true, skipFetch: true, sinceRev: 'nosuchrev', date: '2026-12-07' }),
    release.ReleaseError,
    'an invalid --since revision is refused',
  );
  release.runRelease(dst, '1.0.0', { dryRun: true, skipFetch: true, date: '2026-12-07' });
  unchanged('--dry-run with no prior tag modified');
  assert.equal(git(dst, 'tag'), '');
}

function assertAFailingMakeCiRollsBack(dst, unchanged) {
  fs.writeFileSync(`${dst}/Makefile`, 'ci:\n\texit 1\n');
  git(dst, 'add', 'Makefile');
  git(dst, 'commit', '-q', '-m', 'chore: failing ci');
  const headBefore = git(dst, 'rev-parse', 'HEAD');
  assert.throws(() => release.runRelease(dst, '1.0.0', { skipFetch: true, date: '2026-12-07' }), release.CalledProcessError);
  unchanged('not restored on CI failure');
  assert.equal(git(dst, 'rev-parse', 'HEAD'), headBefore);
  assert.equal(git(dst, 'tag'), '');
  assert.equal(git(dst, 'status', '--porcelain'), '');
}

function releaseOutsideAnOuterGitIndex(dst) {
  const outerIndex = `${path.dirname(dst)}/outer-git-index`;
  process.env.GIT_INDEX_FILE = outerIndex;
  try {
    release.runRelease(dst, '1.0.0', { skipFetch: true, skipCi: true, date: '2026-12-07' });
  } finally {
    delete process.env.GIT_INDEX_FILE;
  }
  assert.ok(!fs.existsSync(outerIndex), 'release.ts must not write to an outer GIT_INDEX_FILE');
}

function assertAReleaseCommitsAndTags(dst) {
  const bumpedFrom = release.manifestVersions(dst)['packages/cli/package.json'];
  releaseOutsideAnOuterGitIndex(dst);
  assert.ok(read(`${dst}/Cargo.toml`).includes('version = "1.0.0"'));
  assert.ok(read(`${dst}/Cargo.lock`).includes('# lock-refreshed'));
  assert.deepEqual(release.VERSIONED_MANIFESTS.filter(rel => !release.RELEASE_FILES.includes(rel)), [], 'a release commits every manifest it bumps');
  const bumped = release.manifestVersions(dst);
  for (const rel of ['Cargo.toml', ...release.VERSIONED_MANIFESTS]) assert.equal(bumped[rel], '1.0.0', rel);
  for (const rel of release.VERSIONED_MANIFESTS) {
    assert.equal(read(`${dst}/${rel}`), read(`${REPO}/${rel}`).replace(`"version": "${bumpedFrom}"`, '"version": "1.0.0"'), `only the version of ${rel} changes`);
  }
  assert.ok(read(`${dst}/CHANGELOG.md`).includes('## [1.0.0] - 2026-12-07'));
  assert.equal(git(dst, 'tag'), 'v1.0.0');
  assert.equal(git(dst, 'log', '-1', '--pretty=%s'), 'chore(release): v1.0.0');
}

test('release: a dry run changes nothing, a failing make ci rolls back, and a release commits and tags', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const { dst, unchanged } = releaseRepoWithFakeCargo();
  assertADryRunChangesNothing(dst, unchanged);
  assertAFailingMakeCiRollsBack(dst, unchanged);
  assertAReleaseCommitsAndTags(dst);
});

test('check-tag holds the manifests to the tag and the tag to main', () => {
  const dst = `${temporaryDirectory()}/repo`;
  copyIntoRepo(dst, ['Cargo.toml', 'Cargo.lock', ...release.VERSIONED_MANIFESTS]);
  const version = release.workspaceVersion(read(`${dst}/Cargo.toml`));
  git(dst, 'init', '-q', '-b', 'main');
  git(dst, 'add', '.');
  git(dst, 'commit', '-q', '-m', 'chore: start');
  assert.deepEqual(release.checkTag(dst, version, { skipFetch: true }), ['HEAD is not on origin/main']);
  git(dst, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.deepEqual(release.checkTag(dst, version, { skipFetch: true }), []);
  const problems = release.checkTag(dst, '9.9.9', { skipFetch: true });
  assert.equal(problems.length, 7, problems.join('\n'));
  for (const label of [
    'Cargo.toml',
    '.claude-plugin/plugin.json',
    '.cursor-plugin/plugin.json',
    'gemini-extension.json',
    'packages/cli/package.json',
    'Cargo.lock (dockit-core)',
    'Cargo.lock (doc-kit-studio)',
  ]) {
    assert.ok(problems.join('\n').includes(label), label);
  }
  const cli = runScript('release.ts', ['9.9.9', '--check-tag', '--skip-fetch']);
  assert.equal(cli.status, 1);
  assert.ok(cli.stderr.includes('packages/cli/package.json'), cli.stderr);
  assert.ok(MAKEFILE.includes('scripts/release.ts "$(V)" --check-tag'));
  const verify = scriptOf(jobNamed(parseWorkflow(RELEASE_YML), 'verify'));
  assert.ok(verify.split('\n').includes('make check-release-tag V="${TAG_NAME#v}"'));
});

test('every agent manifest names the npm package version and release bumps it issue 139', () => {
  const npmVersion = JSON.parse(read(`${REPO}/packages/cli/package.json`)).version;
  const top = fs.readdirSync(REPO);
  const plugins = top.filter(name => /^\..*-plugin$/.test(name) && fs.existsSync(`${REPO}/${name}/plugin.json`)).map(name => `${name}/plugin.json`);
  const onDisk = [...plugins, ...top.filter(name => name.endsWith('-extension.json'))].sort();
  assert.deepEqual(onDisk, ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'gemini-extension.json']);
  assert.ok(onDisk.every(rel => release.VERSIONED_MANIFESTS.includes(rel)), 'scripts/release.ts bumps every agent manifest');
  for (const rel of release.VERSIONED_MANIFESTS) assert.equal(JSON.parse(read(`${REPO}/${rel}`)).version, npmVersion, rel);
});

test('the release scripts parse their command line with node parseArgs', () => {
  const help = runScript('release.ts', ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.startsWith('usage: release.ts [-h] [--dry-run] [--since SINCE] [--allow-branch]\n'), help.stdout);
  assert.ok(help.stdout.includes('  --promote-stable  Fast-forward origin\'s stable branch'), help.stdout);
  for (const [args, error] of [
    [[], 'the following arguments are required: version'],
    [['1.0.0', 'extra', 'more'], 'unrecognized arguments: extra more'],
    [['1.0.0', '--bogus'], "Unknown option '--bogus'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"--bogus\""],
    [['1.0.0', '--since'], "Option '--since <value>' argument missing"],
    [['1.0.0', '--s', 'x'], "Unknown option '--s'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"--s\""],
    [['1.0.0', '--notes=x'], "Option '--notes' does not take an argument"],
  ]) {
    const run = runScript('release.ts', args);
    assert.equal(run.status, 2, args.join(' '));
    assert.ok(run.stderr.startsWith('usage: release.ts [-h]'), run.stderr);
    assert.ok(run.stderr.endsWith(`\nrelease.ts: error: ${error}\n`), run.stderr);
  }
  const bad = runScript('release.ts', ['1.0', '--notes']);
  assert.deepEqual([bad.status, bad.stderr], [1, 'release failed: invalid version "1.0": expected strict X.Y.Z (e.g. 1.0.0)\n']);
  const smokeHelp = runScript('smoke-installed.ts', ['--help']);
  assert.equal(smokeHelp.stdout, 'usage: smoke-installed.ts [-h] [--dist-dir DIST_DIR]\n\n'
    + 'Pack the npm package, install the tarball into a fresh prefix and run its\n`dockit` outside the checkout.\n\n'
    + 'options:\n  -h, --help           show this help message and exit\n  --dist-dir DIST_DIR  also keep the packed tarball here\n');
  const smokeExtra = runScript('smoke-installed.ts', ['x']);
  assert.deepEqual([smokeExtra.status, smokeExtra.stderr], [2, 'usage: smoke-installed.ts [-h] [--dist-dir DIST_DIR]\nsmoke-installed.ts: error: Unexpected argument \'x\'. This command does not take positional arguments\n']);
});
