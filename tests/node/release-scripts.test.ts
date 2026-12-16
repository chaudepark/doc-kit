import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, vitest } from 'vitest';
import * as releaseChangelog from '../../scripts/release-changelog.ts';
import * as releaseGit from '../../scripts/release-git.ts';
import * as releaseManifests from '../../scripts/release-manifests.ts';
import * as releaseRun from '../../scripts/release-run.ts';
import * as releaseVersion from '../../scripts/release-version.ts';
import { MAKEFILE, copyIntoRepo, git, isolateGitInEveryTest, read, runScript } from './release-script-helpers.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { searchPathVariable } from './schemas/process-environment.ts';

const release = { ...releaseChangelog, ...releaseGit, ...releaseManifests, ...releaseRun, ...releaseVersion };

isolateGitInEveryTest();

function assertTheSectionHeadings(section: string): void {
  for (const line of ['## [1.0.0] - 2026-12-07', '### Breaking Changes', '### Features', '### Fixes']) assert.ok(section.includes(line), line);
}

test('release takes a strict version and sorts the changelog by commit type', () => {
  assert.deepEqual(release.validateVersion('1.0.0'), [1, 0, 0]);
  for (const bad of ['v1.0.0', '1.0', '1.0.0-beta.1', 'abc', '1.0.0\n']) assert.throws(() => release.validateVersion(bad), release.ReleaseError, bad);
  assert.ok(!('updatePyprojectText' in release), 'pyproject.toml carries no release version any more');
  const section = release.buildChangelogSection({ version: '1.0.0', date: '2026-12-07' }, [
    ['abc1234', 'feat(studio): add new widget'],
    ['def5678', 'fix(core): prevent crash'],
    ['9990001', 'feat!: drop legacy format'],
  ]);
  assertTheSectionHeadings(section);
  const merged = release.prependChangelog('# Changelog\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n', section, '1.0.0');
  assert.ok(merged.indexOf('## [1.0.0]') < merged.indexOf('## [0.9.0]'));
  assert.throws(() => release.prependChangelog(merged, section, '1.0.0'), release.ReleaseError);
});

const INTRO = 'First public release.\n\n### Highlights\n- one\n';

function assertTheIntroIsReadFromItsFile(): void {
  const repo = temporaryDirectory();
  assert.equal(release.readReleaseIntro(repo, '1.0.0'), '');
  fs.mkdirSync(`${repo}/docs/release-notes`, { recursive: true });
  fs.writeFileSync(`${repo}/docs/release-notes/1.0.0.md`, INTRO);
  assert.equal(release.readReleaseIntro(repo, '1.0.0'), INTRO);
  assert.equal(release.readReleaseIntro(repo, '1.0.1'), '');
}

test('a hand-written intro leads the release notes', () => {
  const commits: Array<[string, string]> = [['abc1234', 'feat(cli): add a menu']];
  const intro = INTRO;
  const section = release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits, intro);
  assert.ok(section.startsWith('## [1.0.0] - 2026-12-09\n\nFirst public release.\n\n### Highlights\n- one\n\n### Features\n'), section);
  assert.equal(release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits), release.buildChangelogSection({ version: '1.0.0', date: '2026-12-09' }, commits, '  \n'));
  assertTheIntroIsReadFromItsFile();
});

function repositoryWithStableAtTheFirstRelease(root: string): string {
  const work = `${root}/work`;
  git(root, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(root, 'init', '-q', '-b', 'main', 'work');
  git(work, 'remote', 'add', 'origin', '../remote.git');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  git(work, 'tag', '-a', 'v0.9.0', '-m', 'v0.9.0');
  git(work, 'push', '-q', 'origin', 'main', 'HEAD:refs/heads/stable');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'feat: more');
  git(work, 'tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  return work;
}

test('promote-stable fast-forwards stable to a release tag and never back', () => {
  const root = temporaryDirectory();
  const work = repositoryWithStableAtTheFirstRelease(root);
  assert.equal(release.promoteStable(work, '1.0.0'), 'v1.0.0');
  assert.equal(git(`${root}/remote.git`, 'rev-parse', 'stable'), git(work, 'rev-parse', 'v1.0.0^{commit}'));
  assert.throws(() => release.promoteStable(work, '0.9.0'), release.CalledProcessError, 'stable never moves back to an older release');
  assert.throws(() => release.promoteStable(work, '1.0.1'), release.ReleaseError, 'only a tag that exists can be promoted');
  assert.throws(() => release.promoteStable(work, '1.1.0-rc.1'), release.ReleaseError, 'a prerelease never reaches stable');
  assert.match(MAKEFILE, /^promote-stable:.*## .*\n(?:\t.*\n)*\t\$\(NODE\) scripts\/release\.ts "\$\(V\)" --promote-stable$/m);
  assert.match(MAKEFILE, /^release:.*## .*\n(?:\t.*\n)*\t\$\(NODE\) scripts\/release\.ts "\$\(V\)"$/m);
});

const CHANGELOG = '# Changelog\n\n## [1.1.0] - 2026-12-10\n\n### Breaking Changes\n- **cli**: drop x (`abc`)\n\n### Fixes\n- y (`def`)\n\n'
  + '## [1.0.0] - 2026-12-09\n\n### Features\n- z (`123`)\n\n## [0.9.0] - 2026-12-07\n\nBaseline.\n';

function assertTheNotesOfTheChangelog(): void {
  const notes = release.changelogNotes(CHANGELOG, '1.1.0');
  assert.ok(notes.startsWith('### Breaking Changes\n- **cli**: drop x'), notes);
  assert.ok(notes.includes('### Fixes\n- y'));
  assert.ok(!notes.includes('## ['));
  assert.ok(!notes.includes('z (`123`)'));
  assert.throws(() => release.changelogNotes(CHANGELOG, '2.0.0'), release.ReleaseError);
  assert.throws(() => release.changelogNotes(CHANGELOG, '0.9.0'), release.ReleaseError, 'a section without a single entry is not release notes');
}

test('a release has content and its notes come from the changelog', () => {
  assert.throws(() => release.buildChangelogSection({ version: '1.0.1', date: '2026-12-09' }, []), release.ReleaseError, 'a tag with no commit since the last one releases nothing');
  assertTheNotesOfTheChangelog();
  const notes = runScript('release.ts', ['0.9.0', '--notes']);
  assert.equal(notes.status, 0, notes.stderr);
  assert.match(notes.stdout, /^- \S/m);
  assert.ok(!notes.stdout.includes('## [0.9.0]'));
  const missing = runScript('release.ts', ['9.9.9', '--notes']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no section for \[9\.9\.9\]/);
});

test('release --notes imports no package, so the job that drafts the release runs it without installing any', () => {
  const copy = temporaryDirectory();
  fs.cpSync(`${REPO}/scripts`, `${copy}/scripts`, { recursive: true });
  fs.copyFileSync(`${REPO}/CHANGELOG.md`, `${copy}/CHANGELOG.md`);
  const inCopy = (args: readonly string[]): SpawnSyncReturns<string> => spawnSync(process.execPath, [`${copy}/scripts/release.ts`, ...args], { cwd: copy, encoding: 'utf-8' });
  const notes = inCopy(['0.9.0', '--notes']);
  assert.equal(notes.status, 0, notes.stderr);
  assert.equal(notes.stdout, runScript('release.ts', ['0.9.0', '--notes']).stdout);
  assert.match(inCopy(['0.9.0', '--check-tag', '--skip-fetch']).stderr, /Cannot find package/, 'the copy has no node_modules: the tag check, which make deps precedes in release.yml, reads TOML with smol-toml');
});

interface ReleaseRepo {
  readonly dst: string;
  readonly unchanged: (why: string) => void;
}

function putAFakeCargoFirstOnThePath(): void {
  const bin = temporaryDirectory();
  fs.writeFileSync(`${bin}/cargo`, "#!/bin/sh\nprintf '\\n# lock-refreshed\\n' >> Cargo.lock\n", { mode: 0o755 });
  vitest.stubEnv('PATH', `${bin}${path.delimiter}${searchPathVariable()}`);
}

function releaseRepoWithFakeCargo(): ReleaseRepo {
  const dst = `${temporaryDirectory()}/repo`;
  copyIntoRepo(dst, release.RELEASE_FILES);
  git(dst, 'init', '-q', '-b', 'main');
  git(dst, 'add', '.');
  git(dst, 'commit', '-q', '-m', 'feat(core): initial commit');
  const before = Object.fromEntries(release.RELEASE_FILES.map(rel => [rel, fs.readFileSync(`${dst}/${rel}`)]));
  const unchanged = (why: string): void => {
    for (const [rel, bytes] of Object.entries(before)) assert.ok(fs.readFileSync(`${dst}/${rel}`).equals(bytes), `${why}: ${rel}`);
  };
  putAFakeCargoFirstOnThePath();
  return { dst, unchanged };
}

function assertADryRunChangesNothing({ dst, unchanged }: ReleaseRepo): void {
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

function assertAFailingMakeCiRollsBack({ dst, unchanged }: ReleaseRepo): void {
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

function releaseOutsideAnOuterGitIndex(dst: string): void {
  const outerIndex = `${path.dirname(dst)}/outer-git-index`;
  vitest.stubEnv('GIT_INDEX_FILE', outerIndex);
  try {
    release.runRelease(dst, '1.0.0', { skipFetch: true, skipCi: true, date: '2026-12-07' });
  } finally {
    vitest.stubEnv('GIT_INDEX_FILE', undefined);
  }
  assert.ok(!fs.existsSync(outerIndex), 'release.ts must not write to an outer GIT_INDEX_FILE');
}

function assertOnlyTheVersionsChanged(dst: string, bumpedFrom: unknown): void {
  assert.deepEqual(release.VERSIONED_MANIFESTS.filter(rel => !release.RELEASE_FILES.includes(rel)), [], 'a release commits every manifest it bumps');
  const bumped = release.manifestVersions(dst);
  for (const rel of ['Cargo.toml', ...release.VERSIONED_MANIFESTS]) assert.equal(bumped[rel], '1.0.0', rel);
  for (const rel of release.VERSIONED_MANIFESTS) {
    assert.equal(read(`${dst}/${rel}`), read(`${REPO}/${rel}`).replace(`"version": "${String(bumpedFrom)}"`, '"version": "1.0.0"'), `only the version of ${rel} changes`);
  }
}

function assertAReleaseCommitsAndTags(dst: string): void {
  const bumpedFrom = release.manifestVersions(dst)['packages/cli/package.json'];
  releaseOutsideAnOuterGitIndex(dst);
  assert.ok(read(`${dst}/Cargo.toml`).includes('version = "1.0.0"'));
  assert.ok(read(`${dst}/Cargo.lock`).includes('# lock-refreshed'));
  assertOnlyTheVersionsChanged(dst, bumpedFrom);
  assert.ok(read(`${dst}/CHANGELOG.md`).includes('## [1.0.0] - 2026-12-07'));
  assert.equal(git(dst, 'tag'), 'v1.0.0');
  assert.equal(git(dst, 'log', '-1', '--pretty=%s'), 'chore(release): v1.0.0');
}

test('release: a dry run changes nothing, a failing make ci rolls back, and a release commits and tags', () => {
  vitest.spyOn(console, 'log').mockImplementation(() => {});
  const repo = releaseRepoWithFakeCargo();
  assertADryRunChangesNothing(repo);
  assertAFailingMakeCiRollsBack(repo);
  assertAReleaseCommitsAndTags(repo.dst);
});
