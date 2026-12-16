import assert from 'node:assert/strict';
import { test } from 'vitest';
import { splitLines } from '../../scripts/hooks/schemas/text.ts';
import { escapeRegExp, readRepoText, readWorkflowFile } from './repository-helpers.ts';
import { packageManifest } from './schemas/repository-json.ts';
import { scriptOf, usesOf } from './schemas/repository-workflows.ts';

const MAKE_PINS_NO_TOOL = /\b(uvx|npx)\b|@\d+\.\d+/;
const MAKE_INSTALLS_FROM_THE_LOCKFILE = [
  /^setup: deps\b/m,
  /^deps: .*## .+\n\tpnpm install --frozen-lockfile$/m,
  /^OXLINT := node_modules\/\.bin\/oxlint$/m,
  /^UNCOMMENT := node_modules\/\.bin\/uncomment$/m,
];
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const EXACT_PIN = /^(?:npm:((?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+)|\d+\.\d+\.\d+)$/;
const COMMENT_LINTER = '@polylint/uncomment';
const COMMENT_LINTER_BINARIES = ['darwin-arm64', 'linux-x64-gnu'];
const COMMENT_LINTER_DOWNLOADS_NOTHING = /^allowBuilds:\n(?: {2}.+\n)*? {2}'@polylint\/uncomment': false$/m;
const DOWNLOAD_FALLBACK_PACKAGES = ['tar', 'adm-zip'];

function assertTheNodeToolsAreLocked(): void {
  const manifest = packageManifest(readRepoText('package.json'));
  assert.match(manifest.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
  const pnpmLock = readRepoText('pnpm-lock.yaml');
  for (const [tool, version] of Object.entries(manifest.devDependencies)) {
    assert.match(version, EXACT_PIN, `package.json pins ${tool} exactly, or aliases one exact version (npm:typescript@7.0.2)`);
    const resolved = EXACT_PIN.exec(version)?.[1] ?? version;
    const locked = new RegExp(`^ {6}'?${escapeRegExp(tool)}'?:\n {8}specifier: ${escapeRegExp(version)}\n {8}version: '?${escapeRegExp(resolved)}'?(?:\\(.+\\))?$`, 'm');
    assert.match(pnpmLock, locked, "pnpm-lock.yaml holds the version package.json names; a scoped package's key is quoted in YAML");
  }
}

function assertTheCommentLinterIsLocked(): void {
  const version = packageManifest(readRepoText('package.json')).devDependencies[COMMENT_LINTER] ?? '';
  assert.match(version, EXACT_VERSION, `make lint-comments runs ${COMMENT_LINTER}, a root devDependency`);
  const pnpmLock = readRepoText('pnpm-lock.yaml');
  for (const binary of COMMENT_LINTER_BINARIES) {
    assert.ok(pnpmLock.includes(`'${COMMENT_LINTER}-${binary}@${version}':`), `the lockfile pins the ${binary} binary, so make deps downloads nothing else`);
  }
  assert.match(readRepoText('pnpm-workspace.yaml'), COMMENT_LINTER_DOWNLOADS_NOTHING, 'its postinstall download fallback never runs');
  for (const unused of DOWNLOAD_FALLBACK_PACKAGES) {
    assert.ok(!pnpmLock.includes(`\n  ${unused}@`), `${unused} serves only the fallback that never runs, so it is not installed and its advisories never reach the tree`);
  }
}

test('dev tools come from the lockfiles', () => {
  const make = readRepoText('Makefile');
  assert.doesNotMatch(make, MAKE_PINS_NO_TOOL, 'the lockfiles pin the tools, not the Makefile');
  for (const pattern of MAKE_INSTALLS_FROM_THE_LOCKFILE) assert.match(make, pattern);
  assertTheNodeToolsAreLocked();
  assertTheCommentLinterIsLocked();
  assert.ok(splitLines(readRepoText('.gitignore')).includes('node_modules/'));
});

test('every job that runs check drift sets up pnpm for the minifier', () => {
  const make = readRepoText('Makefile');
  assert.match(make, /^build: \$\(ROLLDOWN\) ##/m, 'make build bundles the vendored libraries and minifies the page and Studio scripts with rolldown');
  const jobs = ['test.yml', 'release.yml'].flatMap(name => readWorkflowFile(name).jobs);
  const drifting = jobs.filter(job => scriptOf(job).includes('check-drift'));
  assert.equal(drifting.length, 2, 'test.yml and release.yml each run make check-drift once');
  for (const job of drifting) assert.ok(usesOf(job).some(uses => uses.startsWith('pnpm/action-setup@')), job.id);
});
