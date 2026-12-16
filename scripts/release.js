#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const VERSIONED_MANIFESTS = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'gemini-extension.json', 'packages/cli/package.json'];
export const RELEASE_FILES = ['Cargo.toml', 'Cargo.lock', ...VERSIONED_MANIFESTS, 'CHANGELOG.md'];
const CONV_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+([^\n]+)$/;
const LOCKED_CRATES = ['dockit-core', 'doc-kit-studio'];
const STRIPPED_GIT_ENV_KEYS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_PREFIX',
];
const SECTION_MAP = {
  feat: 'Features',
  fix: 'Fixes',
  perf: 'Performance',
  refactor: 'Refactoring',
  docs: 'Documentation',
  ci: 'CI & Build',
  build: 'CI & Build',
  test: 'Tests',
  chore: 'Maintenance',
  style: 'Maintenance',
  revert: 'Reverts',
};
const SECTION_ORDER = [
  'Breaking Changes',
  'Features',
  'Fixes',
  'Performance',
  'Refactoring',
  'Documentation',
  'CI & Build',
  'Tests',
  'Reverts',
  'Maintenance',
  'Other',
];
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
const AFTER_LINE_BREAK = /(?<=\r\n|[\n\v\f\x1c\x1d\x1e\x85\u2028\u2029]|\r(?!\n))/;

const PROG = 'release.js';
const USAGE = `usage: ${PROG} [-h] [--dry-run] [--since SINCE] [--allow-branch]
                  [--skip-fetch] [--skip-ci] [--notes] [--check-tag]
                  [--promote-stable]
                  version
`;
const HELP = `${USAGE}
Prepare a doc-kit release commit and annotated tag.

positional arguments:
  version           Release version in strict X.Y.Z format (e.g. 1.0.0)

options:
  -h, --help        show this help message and exit
  --dry-run         Preview changes without modifying any files
  --since SINCE     Git revision to collect CHANGELOG commits from (default:
                    latest v* tag)
  --allow-branch    Allow running outside the main branch
  --skip-fetch      Skip fetching and checking origin/main
  --skip-ci         Skip running make ci before committing
  --notes           Print the CHANGELOG.md section of VERSION (the release
                    notes) and exit
  --check-tag       Check that the manifests say VERSION and HEAD is on
                    origin/main, and exit
  --promote-stable  Fast-forward origin's stable branch, which the plugin
                    marketplace installs, to vVERSION
`;
const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  'dry-run': { type: 'boolean' },
  since: { type: 'string' },
  'allow-branch': { type: 'boolean' },
  'skip-fetch': { type: 'boolean' },
  'skip-ci': { type: 'boolean' },
  notes: { type: 'boolean' },
  'check-tag': { type: 'boolean' },
  'promote-stable': { type: 'boolean' },
};

export class ReleaseError extends Error {}

export class CalledProcessError extends Error {
  constructor(cmd, result) {
    const how = result.status === null ? `was killed by ${result.signal}` : `exited with status ${result.status}`;
    super(`\`${cmd.join(' ')}\` ${how}`);
    this.returncode = result.status;
    this.stderr = result.stderr ?? null;
  }
}

class Interrupted extends Error {}

const sanitizedEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !STRIPPED_GIT_ENV_KEYS.includes(key)));
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

function run(cmd, { cwd, capture = true, check = true }) {
  const stdio = capture ? ['inherit', 'pipe', 'pipe'] : 'inherit';
  const result = spawnSync(cmd[0], cmd.slice(1), { cwd, env: sanitizedEnv(), stdio, encoding: 'utf-8', maxBuffer: 1 << 30 });
  if (result.error) throw result.error;
  if (result.signal === 'SIGINT') throw new Interrupted('KeyboardInterrupt');
  if (check && result.status !== 0) throw new CalledProcessError(cmd, result);
  return result;
}

const git = (repo, args, check = true) => run(['git', ...args], { cwd: repo, check });

export function validateVersion(version) {
  const m = SEMVER_RE.exec(version);
  if (!m) throw new ReleaseError(`invalid version ${JSON.stringify(version)}: expected strict X.Y.Z (e.g. 1.0.0)`);
  return m.slice(1).map(Number);
}

const compareVersions = (a, b) => a.map((part, i) => part - b[i]).find(diff => diff !== 0) ?? 0;

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ReleaseError(error.message);
  }
}

export function readSectionVersion(text, section) {
  let inSection = false;
  for (const line of text.split(LINE_BREAK)) {
    const st = line.trim();
    if (st.startsWith('[')) {
      inSection = st === section;
      continue;
    }
    const m = inSection ? /^version\s*=\s*"([^"]+)"/.exec(st) : null;
    if (m) return m[1];
  }
  throw new ReleaseError(`could not find version key under ${section}`);
}

export function updateSectionVersion(text, section, newVersion) {
  let inSection = false;
  let replaced = false;
  const out = text.split(AFTER_LINE_BREAK).map(line => {
    const st = line.trim();
    if (st.startsWith('[')) inSection = st === section;
    if (st.startsWith('[') || !inSection || replaced || !/^version\s*=\s*"[^"]+"/.test(st)) return line;
    replaced = true;
    return line.replace(/^(version\s*=\s*")[^"]+(")/, (_, head, tail) => `${head}${newVersion}${tail}`);
  });
  if (!replaced) throw new ReleaseError(`could not find version key under ${section}`);
  return out.join('');
}

export function updateManifestVersion(text, newVersion, label) {
  const data = parseJson(text);
  const isObject = data !== null && typeof data === 'object' && !Array.isArray(data);
  if (!isObject || !Object.hasOwn(data, 'version')) throw new ReleaseError(`missing top-level version in ${label}`);
  data.version = newVersion;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function getPreviousTag(repo) {
  const r = git(repo, ['tag', '--list', 'v*', '--sort=-v:refname'], false);
  if (r.status !== 0) return null;
  return r.stdout.split(LINE_BREAK).map(tag => tag.trim()).find(Boolean) ?? null;
}

export function collectCommitsSince(repo, sinceRev) {
  if (sinceRev) {
    const verify = git(repo, ['rev-parse', '--verify', `${sinceRev}^{commit}`], false);
    if (verify.status !== 0) throw new ReleaseError(`invalid --since revision ${JSON.stringify(sinceRev)}: ${verify.stderr.trim() || 'not found'}`);
  }
  const log = git(repo, ['log', sinceRev ? `${sinceRev}..HEAD` : 'HEAD', '--no-merges', '--pretty=format:%h%x09%s']);
  return log.stdout
    .split(LINE_BREAK)
    .filter(line => line.includes('\t'))
    .map(line => [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)])
    .filter(([, subject]) => !subject.startsWith('chore(release):'))
    .map(([sha, subject]) => [sha.trim(), subject.trim()]);
}

export function refreshCargoLock(repo) {
  run(['cargo', 'update', '--workspace', '--offline'], { cwd: repo, capture: false });
}

function changelogEntry(sha, subject) {
  const m = CONV_RE.exec(subject);
  if (!m) return ['Other', `- ${subject} (\`${sha}\`)`];
  const [, type, scope, bang, description] = m;
  const prefix = scope ? `**${scope}**: ` : '';
  return [bang ? 'Breaking Changes' : (SECTION_MAP[type] ?? 'Other'), `- ${prefix}${description} (\`${sha}\`)`];
}

export function buildChangelogSection(version, dateStr, commits, intro = '') {
  const grouped = new Map();
  for (const [sha, subject] of commits) {
    const [section, bullet] = changelogEntry(sha, subject);
    grouped.set(section, [...(grouped.get(section) ?? []), bullet]);
  }
  if (!grouped.size) throw new ReleaseError('no commits since the previous release: nothing to release');
  const lines = [`## [${version}] - ${dateStr}`, ''];
  if (intro.trim()) lines.push(intro.trim(), '');
  for (const section of SECTION_ORDER.filter(name => grouped.has(name))) lines.push(`### ${section}`, ...grouped.get(section), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

export function readReleaseIntro(repo, version) {
  const file = path.join(repo, 'docs', 'release-notes', `${version}.md`);
  return isFile(file) ? fs.readFileSync(file, 'utf-8') : '';
}

export function changelogNotes(changelog, version) {
  const head = new RegExp(`^## \\[${escapeRegExp(version)}\\][^\\n]*\\n`, 'm').exec(changelog);
  if (!head) throw new ReleaseError(`CHANGELOG.md has no section for [${version}]`);
  const rest = changelog.slice(head.index + head[0].length);
  const next = /^## /m.exec(rest);
  const body = (next ? rest.slice(0, next.index) : rest).trim();
  if (!/^- \S/m.test(body)) throw new ReleaseError(`CHANGELOG.md section [${version}] has no entries; write the release notes first`);
  return `${body}\n`;
}

export function prependChangelog(existing, section, version) {
  if (new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm').test(existing)) {
    throw new ReleaseError(`CHANGELOG.md already contains a section for [${version}]`);
  }
  const m = /^## \[/m.exec(existing);
  if (m) return `${existing.slice(0, m.index)}${section}\n${existing.slice(m.index)}`;
  return `${existing.trimEnd() || '# Changelog'}\n\n${section}`;
}

function checkOrigin(repo, tag) {
  git(repo, ['fetch', 'origin', 'main', '--tags']);
  const head = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const origin = git(repo, ['rev-parse', 'origin/main']).stdout.trim();
  if (head !== origin) {
    throw new ReleaseError(`HEAD (${head.slice(0, 7)}) does not match origin/main (${origin.slice(0, 7)}); pull or push before releasing`);
  }
  if (git(repo, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).stdout.trim()) throw new ReleaseError(`tag ${tag} already exists on origin`);
}

const hasTag = (repo, tag) => git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], false).status === 0;

export function checkGitPreconditions(repo, version, { allowBranch, skipFetch } = {}) {
  const status = git(repo, ['status', '--porcelain']).stdout.trim();
  if (status) throw new ReleaseError(`working tree is not clean:\n${status}`);
  const branch = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  if (!allowBranch && branch !== 'main') throw new ReleaseError(`must release from branch 'main' (currently on ${JSON.stringify(branch)})`);
  const tag = `v${version}`;
  if (hasTag(repo, tag)) throw new ReleaseError(`tag ${tag} already exists locally`);
  if (!skipFetch) checkOrigin(repo, tag);
}

function manifestVersion(text, rel) {
  const data = parseJson(text);
  if (data?.version === undefined) throw new ReleaseError(`${rel} has no version`);
  return data.version;
}

export function manifestVersions(repo) {
  const read = rel => fs.readFileSync(path.join(repo, rel), 'utf-8');
  const found = new Map([['Cargo.toml', readSectionVersion(read('Cargo.toml'), '[workspace.package]')]]);
  for (const rel of VERSIONED_MANIFESTS) found.set(rel, manifestVersion(read(rel), rel));
  for (const [, name, version] of read('Cargo.lock').matchAll(/^name = "([^"]+)"\nversion = "([^"]+)"/gm)) {
    if (LOCKED_CRATES.includes(name)) found.set(`Cargo.lock (${name})`, version);
  }
  return Object.fromEntries(found);
}

export function checkTag(repo, version, { skipFetch = false } = {}) {
  validateVersion(version);
  const problems = Object.entries(manifestVersions(repo))
    .filter(([, found]) => found !== version)
    .map(([label, found]) => `${label} says ${found}, the tag says ${version}`);
  if (!skipFetch) git(repo, ['fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main']);
  if (git(repo, ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], false).status !== 0) problems.push('HEAD is not on origin/main');
  return problems;
}

export function promoteStable(repo, version) {
  validateVersion(version);
  const tag = `v${version}`;
  if (!hasTag(repo, tag)) throw new ReleaseError(`no tag ${tag} here: release it first`);
  git(repo, ['push', 'origin', `${tag}^{commit}:refs/heads/stable`]);
  return tag;
}

function printDryRun(version, { currentVersion, effectiveSince, commits, section }) {
  console.log(`[dry-run] Would bump version ${currentVersion} -> ${version} (tag v${version})`);
  if (effectiveSince) console.log(`[dry-run] Commits since ${effectiveSince}: ${commits.length}`);
  else console.log(`[dry-run] No prior v* tag found; commits collected: ${commits.length}`);
  console.log('[dry-run] Preview CHANGELOG.md section:\n');
  console.log(section);
}

function snapshotReleaseFiles(repo) {
  return new Map(RELEASE_FILES.map(rel => path.join(repo, rel)).map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
}

function rollBackReleaseFiles(repo, originals) {
  git(repo, ['reset', '-q', 'HEAD', '--', ...RELEASE_FILES], false);
  for (const [file, original] of originals) {
    if (original === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, original);
  }
}

function reportTagFailureAfterReleaseCommit(version) {
  console.error(
    `error: release commit succeeded but creating tag v${version} failed; `
      + `working tree left clean at release commit. Fix and run: git tag -a v${version} -m 'Release v${version}'`,
  );
}

function commitRelease(repo, version, writes, skipCi) {
  const originals = snapshotReleaseFiles(repo);
  const state = { committed: false };
  const keepRunningToRollBack = () => {};
  const steps = [
    () => writes.forEach((text, file) => fs.writeFileSync(file, text, 'utf-8')),
    () => refreshCargoLock(repo),
    () => skipCi || run(['make', 'ci'], { cwd: repo, capture: false }),
    () => git(repo, ['add', '--', ...RELEASE_FILES]),
    () => git(repo, ['commit', '-m', `chore(release): v${version}`, '--', ...RELEASE_FILES]),
    () => Object.assign(state, { committed: true }),
    () => git(repo, ['tag', '-a', `v${version}`, '-m', `Release v${version}`]),
  ];
  process.on('SIGINT', keepRunningToRollBack);
  try {
    for (const step of steps) step();
  } catch (error) {
    if (state.committed) reportTagFailureAfterReleaseCommit(version);
    else rollBackReleaseFiles(repo, originals);
    throw error;
  } finally {
    process.off('SIGINT', keepRunningToRollBack);
  }
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
};

function plannedWrites(repo, version, cargoText, section) {
  const read = rel => fs.readFileSync(path.join(repo, rel), 'utf-8');
  const writes = new Map([[path.join(repo, 'Cargo.toml'), updateSectionVersion(cargoText, '[workspace.package]', version)]]);
  for (const rel of VERSIONED_MANIFESTS) writes.set(path.join(repo, rel), updateManifestVersion(read(rel), version, rel));
  const changelogPath = path.join(repo, 'CHANGELOG.md');
  const existingChangelog = fs.existsSync(changelogPath) ? read('CHANGELOG.md') : '# Changelog\n';
  writes.set(changelogPath, prependChangelog(existingChangelog, section, version));
  return writes;
}

function releasePlan(repo, version, { sinceRev, dateStr }) {
  const cargoText = fs.readFileSync(path.join(repo, 'Cargo.toml'), 'utf-8');
  const currentVersion = readSectionVersion(cargoText, '[workspace.package]');
  if (compareVersions(validateVersion(version), validateVersion(currentVersion)) <= 0) {
    throw new ReleaseError(`new version ${version} must be greater than current version ${currentVersion}`);
  }
  const effectiveSince = sinceRev || getPreviousTag(repo);
  const commits = collectCommitsSince(repo, effectiveSince);
  const section = buildChangelogSection(version, dateStr || today(), commits, readReleaseIntro(repo, version));
  return { currentVersion, effectiveSince, commits, section, writes: plannedWrites(repo, version, cargoText, section) };
}

function printNextSteps(version) {
  console.log(`Created release commit and annotated tag v${version}.`);
  console.log('Review with `git show --stat HEAD`, then publish with:');
  console.log('  git push origin main --follow-tags');
  console.log('After publishing the draft GitHub Release, advance the stable plugin ref with:');
  console.log(`  git push origin "v${version}^{commit}:refs/heads/stable"`);
}

export function runRelease(repo, version, options = {}) {
  validateVersion(version);
  checkGitPreconditions(repo, version, options);
  const plan = releasePlan(repo, version, options);
  if (options.dryRun) {
    printDryRun(version, plan);
    return plan.section;
  }
  commitRelease(repo, version, plan.writes, options.skipCi);
  printNextSteps(version);
  return plan.section;
}

const isOsError = error => typeof error?.code === 'string' && typeof error?.syscall === 'string';
const failed = (prefix, error) => {
  console.error(`${prefix}: ${error.message}`);
  return 1;
};

function checkTagCommand(version, skipFetch) {
  let problems;
  try {
    problems = checkTag(REPO, version, { skipFetch });
  } catch (error) {
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError || isOsError(error))) throw error;
    problems = [error.message];
  }
  for (const problem of problems) console.error(`release check failed: ${problem}`);
  if (!problems.length) console.log(`ok: the manifests say ${version} and HEAD is on origin/main`);
  return problems.length ? 1 : 0;
}

function promoteStableCommand(version) {
  try {
    console.log(`ok: stable is now ${promoteStable(REPO, version)}`);
  } catch (error) {
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError)) throw error;
    console.error(`promote failed: ${error.stderr || error.message}`);
    return 1;
  }
  return 0;
}

function notesCommand(version) {
  try {
    validateVersion(version);
    process.stdout.write(changelogNotes(fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf-8'), version));
  } catch (error) {
    if (!(error instanceof ReleaseError || isOsError(error))) throw error;
    return failed('release failed', error);
  }
  return 0;
}

function releaseCommand(version, values) {
  try {
    runRelease(REPO, version, { ...values, sinceRev: values.since });
  } catch (error) {
    if (error instanceof Interrupted) {
      console.error(error.message);
      process.kill(process.pid, 'SIGINT');
      return 130;
    }
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError)) throw error;
    return failed('release failed', error);
  }
  return 0;
}

class UsageError extends Error {}

const camelCase = name => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());

function versionAndOptions(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  if (values.help) {
    process.stdout.write(HELP);
    return { code: 0 };
  }
  if (!positionals.length) throw new UsageError('the following arguments are required: version');
  if (positionals.length > 1) throw new UsageError(`unrecognized arguments: ${positionals.slice(1).join(' ')}`);
  return { version: positionals[0], values: Object.fromEntries(Object.entries(values).map(([name, value]) => [camelCase(name), value])) };
}

function parsedCommandLine(argv) {
  try {
    return versionAndOptions(argv);
  } catch (error) {
    if (!(error instanceof UsageError || error.code?.startsWith('ERR_PARSE_ARGS_'))) throw error;
    process.stderr.write(`${USAGE}${PROG}: error: ${error.message}\n`);
    return { code: 2 };
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = parsedCommandLine(argv);
  if ('code' in args) return args.code;
  const { version, values } = args;
  if (values.promoteStable) return promoteStableCommand(version);
  if (values.checkTag) return checkTagCommand(version, values.skipFetch);
  if (values.notes) return notesCommand(version);
  return releaseCommand(version, values);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
