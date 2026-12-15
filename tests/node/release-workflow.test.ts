import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstGroup, indexIn, sliceBetween, sliceFrom } from './release-helpers.ts';
import { readJsonRecord, readRepoText, recordsAt, repoFileExists, textAt } from './schemas/release-repo.ts';
import { releaseJobs, releaseWorkflow } from './schemas/release-workflow.ts';

const INSTALLS_OR_RUNS_A_SCRIPT = /\b(?:npm (?:ci|install|i|add|run|run-script|exec|rebuild|pack|test|start|link)|pnpm|yarn|npx|corepack|make)\b/;

function jobOf(jobs: Record<string, string>, name: string): string {
  const job = jobs[name];
  if (job === undefined) throw new Error(`release.yml has no ${name} job`);
  return job;
}

const assertBefore = (text: string, [earlier, later]: readonly [string, string], message: string): void =>
  assert.ok(indexIn(text, earlier) < indexIn(text, later), message);

function assertIncludesEach(text: string, parts: readonly string[], message?: string): void {
  for (const part of parts) assert.ok(text.includes(part), message ?? part);
}

function assertTheDraftIsWrittenOnceFromTheChangelog(workflow: string): void {
  const verify = sliceBetween(workflow, '\n  verify:', '\n  build-npm:');
  assert.ok(verify.includes('scripts/release.js "${TAG_NAME#v}" --notes'), 'a tag without CHANGELOG entries fails before any build');
  const draft = sliceBetween(workflow, '\n  publish-draft:', '\n  verify-published-release:');
  assertIncludesEach(draft, ['actions/checkout@', '--notes-file', 'isDraft', 'needs: [build-npm, build-desktop]']);
  assert.ok(!draft.includes('--generate-notes'), 'release notes are the CHANGELOG section, written by people');
  assert.ok(draft.includes('already published'), 'a published tag is never released again; fixes take a new tag');
}

test('release workflow never re releases a tag and ships the smoke tested npm tarball', () => {
  const workflow = releaseWorkflow();
  assertTheDraftIsWrittenOnceFromTheChangelog(workflow);
  const build = sliceBetween(workflow, '\n  build-npm:', '\n  build-desktop:');
  assert.ok(build.includes('make smoke-installed DIST_DIR=dist'), 'the release ships the tarball the smoke test installed and ran');
  assertBefore(build, ['run: make deps', 'make smoke-installed DIST_DIR=dist'], 'tsc, a dev tool from pnpm-lock.yaml, builds the package before it is packed');
  assert.ok(build.includes('path: dist/*.tgz'));
  assert.doesNotMatch(workflow, /pypi|pnpm publish/i, 'PyPI publishing stopped; the CLI is published to npm only');
  const publishing = Object.entries(releaseJobs()).filter(([, body]) => /\bnpm (?:stage )?publish\b/.test(body));
  assert.deepEqual(publishing.map(([job]) => job), ['publish-npm']);
});

function assertThePublishJobHeadIsGated(publish: string): void {
  const head = publish.slice(0, indexIn(publish, '    steps:'));
  assert.ok(head.includes('needs: [verify-published-release]'));
  assert.ok(head.includes('environment: npm'), 'the npm environment waits for the maintainer and is what the trusted publisher matches');
  assert.ok(head.includes('    permissions:\n      contents: read\n      id-token: write\n'));
}

function assertThePublishJobRunsNoRepositoryCode(publish: string): void {
  assert.ok(publish.includes('name: verified-npm-dist'), 'the job publishes the tarball verify-published-release checked');
  assert.doesNotMatch(publish, /actions\/(?:checkout|cache)@/, 'the publish job reads no repository code and restores no cache');
  assert.doesNotMatch(publish, /^\s*(?:cache|cache-dependency-path|registry-url):/m, 'setup-node restores no cache and writes no .npmrc');
  assert.ok(publish.includes('package-manager-cache: false'), "setup-node's automatic package cache stays off");
  assert.doesNotMatch(publish, INSTALLS_OR_RUNS_A_SCRIPT, 'nothing in the publish job installs a package or runs a lifecycle script');
  assert.doesNotMatch(publish, /\bnpm publish\b/, 'CI only stages: the maintainer makes a version live on npmjs.com with 2FA');
}

function assertThePublishJobStagesTheCheckedTarball(publish: string): void {
  const publishes = [...publish.matchAll(/^\s*run: (npm stage publish [^\n]+)$/gm)].map(([, command = '']) => command);
  assert.equal(publishes.length, 1, publish);
  const [command = ''] = publishes;
  assertIncludesEach(command, ['--ignore-scripts', '--provenance', '--access public']);
  assert.ok(command.includes('"./doc-kit-studio-${TAG_NAME#v}.tgz"'), 'the tarball published is the one named by the release tag');
  assertBefore(publish, ['sha256sum -c', 'npm stage publish'], 'the checksum is checked before anything is staged');
  assertBefore(publish, ['"$(npm --version)"', 'npm stage publish'], 'npm 11.15.0 or later is checked before staging');
  assert.ok(publish.includes('SHA256SUMS.txt'));
}

test('publish npm installs nothing and stages only the checksummed tarball issue 135', () => {
  const jobs = releaseJobs();
  const verify = jobOf(jobs, 'verify-published-release');
  const publish = jobOf(jobs, 'publish-npm');
  assertBefore(verify, ['gh attestation verify', 'name: verified-npm-dist'], 'only a tarball whose provenance verified is handed on');
  assertThePublishJobHeadIsGated(publish);
  assertThePublishJobRunsNoRepositoryCode(publish);
  assertThePublishJobStagesTheCheckedTarball(publish);
  const secrets = new Set([...releaseWorkflow().matchAll(/secrets\.(\w+)/g)].map(([, name]) => name));
  assert.deepEqual([...secrets], ['GITHUB_TOKEN'], 'trusted publishing needs no npm token, so none is stored');
});

const SMOKE_COMMANDS = [
  'test "$(dockit --version)" = "dockit ${VERSION}"',
  'dockit html smoke.md -o smoke.html',
  'dockit check smoke.html',
];

function assertTheSmokeJobWaitsForApproval(smoke: string): void {
  assert.ok(smoke.includes('needs: [publish-npm]'));
  assert.ok(smoke.includes('timeout-minutes: 75'), 'the wait has a limit');
  const wait = sliceBetween(smoke, 'for i in $(seq 1 120); do', 'npm install ');
  assert.ok(wait.includes('npm view "doc-kit-studio@${VERSION}" version --prefer-online'), 'a staged version is not served until approved');
  assert.ok(wait.includes('sleep 30'));
  assert.ok(wait.includes('npm stage approve'), 'a timeout says how to approve and rerun');
  assert.ok(smoke.includes('    permissions:\n      contents: read\n    steps:'));
}

test('smoke npm waits for the maintainers approval then installs the version and runs it issue 135', () => {
  const smoke = jobOf(releaseJobs(), 'smoke-npm');
  assertTheSmokeJobWaitsForApproval(smoke);
  const install = firstGroup(/^\s*(npm install [^\n]+)$/m, smoke);
  assertIncludesEach(install, ['--global --prefix', '--ignore-scripts', '"doc-kit-studio@${VERSION}"']);
  assert.ok(smoke.includes('for i in 1 2 3 4 5 6 7 8 9 10; do'), 'the registry may take a while to serve a new version');
  assertIncludesEach(smoke, ['sleep 30', ...SMOKE_COMMANDS]);
  assert.ok(smoke.includes('dist.attestations.provenance.predicateType'), 'the published version carries npm provenance');
  assert.ok(smoke.includes('https://slsa.dev/provenance/v1'));
  const servesTheReleasedBytes = 'grep -F "  doc-kit-studio-${VERSION}.tgz" SHA256SUMS.txt | sha256sum -c -';
  assert.ok(smoke.includes(servesTheReleasedBytes), 'the registry serves the released bytes');
});

test('the package name is written once', () => {
  const packageName = textAt(readJsonRecord('packages/cli/package.json'), 'name');
  assert.equal(packageName, 'doc-kit-studio', 'the npm name follows the PyPI name: doc-kit reads as the unrelated dockit');
  assert.ok(readRepoText('scripts/smoke-installed.js').includes(`const PACKAGE_NAME = '${packageName}';`));
});

function assertTheReleaseIsGated(workflow: string): void {
  assert.ok(!workflow.includes('--clobber'));
  assertIncludesEach(workflow, ['types: [published]', "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')"]);
  assert.doesNotMatch(workflow, /ENABLE_\w*PUBLISH/, 'a variable that silently skips publishing hides why nothing was published');
  const verify = sliceFrom(workflow, '\n  verify-published-release:');
  assertIncludesEach(verify, ['gh attestation verify', 'sha256sum -c']);
  assert.ok(verify.includes('*.tgz'), "the published release's npm tarball is checked against its checksum and provenance");
  assert.equal(repoFileExists('.github/workflows/release-desktop.yml'), false);
}

function assertTheSkillLaunchesThroughNpxFirst(skill: string): void {
  assert.ok(skill.includes('${CLAUDE_SKILL_DIR}/scripts/dockit'));
  assert.ok(!skill.includes('python3 scripts/dockit'));
  const sentences = sliceFrom(skill, '## Commands').split(/(?<=\.)\s+/);
  const launcher = sentences.find(sentence => sentence.includes('${CLAUDE_SKILL_DIR}')) ?? '';
  assert.ok(launcher.startsWith('In Claude Code'), `other agents have no CLAUDE_SKILL_DIR: ${JSON.stringify(launcher)}`);
  assertBefore(skill, ['npx -y doc-kit-studio', '${CLAUDE_SKILL_DIR}'], 'npx is the fallback everywhere');
}

test('release workflow gates publishing and skill dir', () => {
  assertTheReleaseIsGated(releaseWorkflow());
  assertTheSkillLaunchesThroughNpxFirst(readRepoText('skills/doc-kit/SKILL.md'));
  const plugins = recordsAt(readJsonRecord('.claude-plugin/marketplace.json'), 'plugins');
  assert.equal(plugins.length, 1);
  assert.deepEqual(
    plugins[0]?.['source'],
    { source: 'url', url: 'https://github.com/chaudepark/doc-kit.git', ref: 'stable' },
    'Codex skips a github source; Claude Code, Codex and Copilot CLI all read a url source',
  );
});
