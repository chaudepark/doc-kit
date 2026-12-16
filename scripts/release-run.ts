import fs from 'node:fs';
import path from 'node:path';
import type { LoggedCommit } from './schemas/git-output.ts';
import { buildChangelogSection, prependChangelog, readReleaseIntro } from './release-changelog.ts';
import { type GitPreconditions, checkGitPreconditions, collectCommitsSince, getPreviousTag, git, refreshCargoLock, run } from './release-git.ts';
import { RELEASE_FILES, VERSIONED_MANIFESTS, manifestVersions, updateManifestVersion, withWorkspaceVersion, workspaceVersion } from './release-manifests.ts';
import { ReleaseError, compareVersions, validateVersion } from './release-version.ts';

export interface ReleaseOptions extends GitPreconditions {
  readonly dryRun?: boolean | undefined;
  readonly skipCi?: boolean | undefined;
  readonly sinceRev?: string | undefined;
  readonly date?: string | undefined;
}

interface ReleasePlan {
  readonly currentVersion: string;
  readonly effectiveSince: string | null;
  readonly commits: readonly LoggedCommit[];
  readonly section: string;
  readonly writes: ReadonlyMap<string, string>;
}

interface ReleaseCommit {
  readonly repo: string;
  readonly version: string;
  readonly writes: ReadonlyMap<string, string>;
  readonly skipCi: boolean;
}

export function checkTag(repo: string, version: string, { skipFetch = false }: { readonly skipFetch?: boolean | undefined } = {}): string[] {
  validateVersion(version);
  const problems = Object.entries(manifestVersions(repo))
    .filter(([, found]) => found !== version)
    .map(([label, found]) => `${label} says ${String(found)}, the tag says ${version}`);
  if (!skipFetch) git(repo, ['fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main']);
  if (git(repo, ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], false).status !== 0) problems.push('HEAD is not on origin/main');
  return problems;
}

function printDryRun(version: string, { currentVersion, effectiveSince, commits, section }: ReleasePlan): void {
  console.log(`[dry-run] Would bump version ${currentVersion} -> ${version} (tag v${version})`);
  if (effectiveSince) console.log(`[dry-run] Commits since ${effectiveSince}: ${commits.length}`);
  else console.log(`[dry-run] No prior v* tag found; commits collected: ${commits.length}`);
  console.log('[dry-run] Preview CHANGELOG.md section:\n');
  console.log(section);
}

const snapshotReleaseFiles = (repo: string): Map<string, Buffer | null> =>
  new Map(RELEASE_FILES.map(rel => path.join(repo, rel)).map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));

function rollBackReleaseFiles(repo: string, originals: ReadonlyMap<string, Buffer | null>): void {
  git(repo, ['reset', '-q', 'HEAD', '--', ...RELEASE_FILES], false);
  for (const [file, original] of originals) {
    if (original === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, original);
  }
}

function reportTagFailureAfterReleaseCommit(version: string): void {
  console.error(
    `error: release commit succeeded but creating tag v${version} failed; `
      + `working tree left clean at release commit. Fix and run: git tag -a v${version} -m 'Release v${version}'`,
  );
}

function releaseSteps(commit: ReleaseCommit, state: { committed: boolean }): (() => void)[] {
  const { repo, version } = commit;
  return [
    () => commit.writes.forEach((text, file) => fs.writeFileSync(file, text, 'utf-8')),
    () => refreshCargoLock(repo),
    () => (commit.skipCi ? undefined : run(['make', 'ci'], { cwd: repo, capture: false })),
    () => git(repo, ['add', '--', ...RELEASE_FILES]),
    () => git(repo, ['commit', '-m', `chore(release): v${version}`, '--', ...RELEASE_FILES]),
    () => Object.assign(state, { committed: true }),
    () => git(repo, ['tag', '-a', `v${version}`, '-m', `Release v${version}`]),
  ];
}

function commitRelease(commit: ReleaseCommit): void {
  const originals = snapshotReleaseFiles(commit.repo);
  const state = { committed: false };
  const keepRunningToRollBack = (): void => {};
  process.on('SIGINT', keepRunningToRollBack);
  try {
    for (const step of releaseSteps(commit, state)) step();
  } catch (error) {
    if (state.committed) reportTagFailureAfterReleaseCommit(commit.version);
    else rollBackReleaseFiles(commit.repo, originals);
    throw error;
  } finally {
    process.off('SIGINT', keepRunningToRollBack);
  }
}

function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part, position) => String(part).padStart(position === 0 ? 4 : 2, '0')).join('-');
}

function plannedWrites(repo: string, heading: { readonly version: string; readonly cargoText: string }, section: string): Map<string, string> {
  const read = (rel: string): string => fs.readFileSync(path.join(repo, rel), 'utf-8');
  const writes = new Map([[path.join(repo, 'Cargo.toml'), withWorkspaceVersion(heading.cargoText, heading.version)]]);
  for (const rel of VERSIONED_MANIFESTS) writes.set(path.join(repo, rel), updateManifestVersion(read(rel), heading.version, rel));
  const changelogPath = path.join(repo, 'CHANGELOG.md');
  const existingChangelog = fs.existsSync(changelogPath) ? read('CHANGELOG.md') : '# Changelog\n';
  writes.set(changelogPath, prependChangelog(existingChangelog, section, heading.version));
  return writes;
}

function releasePlan(repo: string, version: string, { sinceRev, date }: ReleaseOptions): ReleasePlan {
  const cargoText = fs.readFileSync(path.join(repo, 'Cargo.toml'), 'utf-8');
  const currentVersion = workspaceVersion(cargoText);
  if (compareVersions(validateVersion(version), validateVersion(currentVersion)) <= 0) {
    throw new ReleaseError(`new version ${version} must be greater than current version ${currentVersion}`);
  }
  const effectiveSince = sinceRev || getPreviousTag(repo);
  const commits = collectCommitsSince(repo, effectiveSince);
  const section = buildChangelogSection({ version, date: date || today() }, commits, readReleaseIntro(repo, version));
  return { currentVersion, effectiveSince, commits, section, writes: plannedWrites(repo, { version, cargoText }, section) };
}

function printNextSteps(version: string): void {
  console.log(`Created release commit and annotated tag v${version}.`);
  console.log('Review with `git show --stat HEAD`, then publish with:');
  console.log('  git push origin main --follow-tags');
  console.log('After publishing the draft GitHub Release, advance the stable plugin ref with:');
  console.log(`  git push origin "v${version}^{commit}:refs/heads/stable"`);
}

export function runRelease(repo: string, version: string, options: ReleaseOptions = {}): string {
  validateVersion(version);
  checkGitPreconditions(repo, version, options);
  const plan = releasePlan(repo, version, options);
  if (options.dryRun) {
    printDryRun(version, plan);
    return plan.section;
  }
  commitRelease({ repo, version, writes: plan.writes, skipCi: options.skipCi ?? false });
  printNextSteps(version);
  return plan.section;
}
