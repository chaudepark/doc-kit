import assert from 'node:assert/strict';
import { test } from 'vitest';
import { firstGroup, indexIn, sliceBetween, sliceFrom } from './release-helpers.ts';
import { readJsonRecord, readRepoText, recordsAt, repoFileExists, textAt } from './schemas/release-repo.ts';
import { type WorkflowJob, jobNamed, scriptOf, usesOf } from './schemas/repository-workflows.ts';
import { releaseWorkflow, releaseWorkflowFile } from './schemas/release-workflow.ts';

const INSTALLS_OR_RUNS_A_SCRIPT = /\b(?:npm (?:ci|install|i|add|run|run-script|exec|rebuild|pack|test|start|link)|pnpm|yarn|npx|corepack|make)\b/;
const SETUP_NODE_CACHE_INPUTS = ['cache', 'cache-dependency-path', 'registry-url'];

const releaseJob = (id: string): WorkflowJob => jobNamed(releaseWorkflowFile(), id);

const assertBefore = (text: string, [earlier, later]: readonly [string, string], message: string): void =>
  assert.ok(indexIn(text, earlier) < indexIn(text, later), message);

function assertIncludesEach(text: string, parts: readonly string[], message?: string): void {
  for (const part of parts) assert.ok(text.includes(part), message ?? part);
}

function stepIndex(job: WorkflowJob, found: (step: WorkflowJob['steps'][number]) => boolean, what: string): number {
  const index = job.steps.findIndex(found);
  assert.notEqual(index, -1, `${job.id} has no step that ${what}`);
  return index;
}

const uploadsOrDownloads = (job: WorkflowJob, artifact: string): number => stepIndex(job, step => step.inputs['name'] === artifact, `moves the ${artifact} artifact`);

function assertTheDraftIsWrittenOnceFromTheChangelog(): void {
  assert.ok(scriptOf(releaseJob('verify')).includes('scripts/release.ts "${TAG_NAME#v}" --notes'), 'a tag without CHANGELOG entries fails before any build');
  const draft = releaseJob('publish-draft');
  assert.deepEqual(draft.needs, ['build-npm', 'build-desktop']);
  assert.ok(usesOf(draft).some(uses => uses.startsWith('actions/checkout@')));
  const script = scriptOf(draft);
  assertIncludesEach(script, ['--notes-file', 'isDraft']);
  assert.ok(!script.includes('--generate-notes'), 'release notes are the CHANGELOG section, written by people');
  assert.ok(script.includes('already published'), 'a published tag is never released again; fixes take a new tag');
}

test('release workflow never re releases a tag and ships the smoke tested npm tarball', () => {
  assertTheDraftIsWrittenOnceFromTheChangelog();
  const build = releaseJob('build-npm');
  const smoke = stepIndex(build, step => step.run === 'make smoke-installed DIST_DIR=dist', 'runs make smoke-installed DIST_DIR=dist');
  assert.ok(stepIndex(build, step => step.run === 'make deps', 'runs make deps') < smoke, 'tsc, a dev tool from pnpm-lock.yaml, builds the package before it is packed');
  assert.ok(smoke < uploadsOrDownloads(build, 'npm-dist'), 'the release ships the tarball the smoke test installed and ran');
  assert.equal(build.steps[uploadsOrDownloads(build, 'npm-dist')]?.inputs['path'], 'dist/*.tgz');
  assert.doesNotMatch(releaseWorkflow(), /pypi|pnpm publish/i, 'PyPI publishing stopped; the CLI is published to npm only');
  const publishing = releaseWorkflowFile().jobs.filter(job => /\bnpm (?:stage )?publish\b/.test(scriptOf(job)));
  assert.deepEqual(publishing.map(job => job.id), ['publish-npm']);
});

function assertThePublishJobIsGated(publish: WorkflowJob): void {
  assert.deepEqual(publish.needs, ['verify-published-release']);
  assert.equal(publish.environment, 'npm', 'the npm environment waits for the maintainer and is what the trusted publisher matches');
  assert.deepEqual(publish.permissions, { contents: 'read', 'id-token': 'write' });
}

function assertThePublishJobRunsNoRepositoryCode(publish: WorkflowJob): void {
  assert.ok(uploadsOrDownloads(publish, 'verified-npm-dist') >= 0, 'the job publishes the tarball verify-published-release checked');
  assert.deepEqual(usesOf(publish).filter(uses => /^actions\/(?:checkout|cache)@/.test(uses)), [], 'the publish job reads no repository code and restores no cache');
  const inputs = publish.steps.flatMap(step => Object.keys(step.inputs));
  assert.deepEqual(inputs.filter(input => SETUP_NODE_CACHE_INPUTS.includes(input)), [], 'setup-node restores no cache and writes no .npmrc');
  const setupNode = publish.steps.filter(step => step.uses?.startsWith('actions/setup-node@') === true);
  assert.deepEqual(setupNode.map(step => step.inputs['package-manager-cache']), ['false'], "setup-node's automatic package cache stays off");
  const script = scriptOf(publish);
  assert.doesNotMatch(script, INSTALLS_OR_RUNS_A_SCRIPT, 'nothing in the publish job installs a package or runs a lifecycle script');
  assert.doesNotMatch(script, /\bnpm publish\b/, 'CI only stages: the maintainer makes a version live on npmjs.com with 2FA');
}

function assertThePublishJobStagesTheCheckedTarball(publish: WorkflowJob): void {
  const script = scriptOf(publish);
  const publishes = publish.steps.flatMap(step => (step.run?.startsWith('npm stage publish ') === true ? [step.run] : []));
  assert.equal(publishes.length, 1, script);
  const [command = ''] = publishes;
  assertIncludesEach(command, ['--ignore-scripts', '--provenance', '--access public']);
  assert.ok(command.includes('"./doc-kit-studio-${TAG_NAME#v}.tgz"'), 'the tarball published is the one named by the release tag');
  assertBefore(script, ['sha256sum -c', 'npm stage publish'], 'the checksum is checked before anything is staged');
  assertBefore(script, ['"$(npm --version)"', 'npm stage publish'], 'npm 11.15.0 or later is checked before staging');
  assert.ok(script.includes('SHA256SUMS.txt'));
}

test('publish npm installs nothing and stages only the checksummed tarball issue 135', () => {
  const verify = releaseJob('verify-published-release');
  const attested = stepIndex(verify, step => step.run?.includes('gh attestation verify') === true, 'verifies the attestation');
  assert.ok(attested < uploadsOrDownloads(verify, 'verified-npm-dist'), 'only a tarball whose provenance verified is handed on');
  const publish = releaseJob('publish-npm');
  assertThePublishJobIsGated(publish);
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

function assertTheSmokeJobWaitsForApproval(smoke: WorkflowJob): void {
  assert.deepEqual(smoke.needs, ['publish-npm']);
  assert.equal(smoke.timeoutMinutes, '75', 'the wait has a limit');
  assert.deepEqual(smoke.permissions, { contents: 'read' });
  const wait = sliceBetween(scriptOf(smoke), 'for _ in $(seq 1 120); do', 'npm pack ');
  assert.ok(wait.includes('npm view "doc-kit-studio@${VERSION}" version --prefer-online'), 'a staged version is not served until approved');
  assert.ok(wait.includes('sleep 30'));
  assert.ok(wait.includes('npm stage approve'), 'a timeout says how to approve and rerun');
}

const SERVES_THE_RELEASED_BYTES = 'grep -F "  doc-kit-studio-${VERSION}.tgz" SHA256SUMS.txt | sha256sum -c -';

function assertTheSmokeJobChecksTheRegistryBytes(script: string): void {
  const pack = firstGroup(/^\s*(npm pack [^\n]+)$/m, script);
  assertIncludesEach(pack, ['"doc-kit-studio@${VERSION}"', '--prefer-online', '--ignore-scripts']);
  assert.ok(script.includes('for i in 1 2 3 4 5 6 7 8 9 10; do'), 'the registry may take a while to serve a new version');
  assert.ok(script.includes(SERVES_THE_RELEASED_BYTES), 'the registry serves the released bytes');
  assert.ok(script.includes('dist.attestations.provenance.predicateType'), 'the published version carries npm provenance');
  assert.ok(script.includes('https://slsa.dev/provenance/v1'));
}

function assertTheSmokeJobRunsOnlyTheCheckedBytes(script: string): void {
  assert.doesNotMatch(script, /\b(?:npm (?:install|i|ci|exec)|npx)\b/, 'nothing is installed from the registry: the checked tarball is what runs');
  assertBefore(script, [SERVES_THE_RELEASED_BYTES, 'tar -xzf'], 'the bytes are checked against SHA256SUMS.txt before they run');
  assertBefore(script, ['https://slsa.dev/provenance/v1', 'tar -xzf'], 'and their provenance');
  assert.ok(script.includes(".bin.dockit'"), 'dockit runs from the bin the package.json names');
  assertIncludesEach(script, ['sleep 30', ...SMOKE_COMMANDS]);
}

test('smoke npm waits for the maintainers approval then runs the released bytes npm serves issue 135', () => {
  const smoke = releaseJob('smoke-npm');
  assertTheSmokeJobWaitsForApproval(smoke);
  assertTheSmokeJobChecksTheRegistryBytes(scriptOf(smoke));
  assertTheSmokeJobRunsOnlyTheCheckedBytes(scriptOf(smoke));
});

const runsScript = (script: string) => (step: WorkflowJob['steps'][number]): boolean => (step.run ?? '').includes(`scripts/${script}`);

test('each release job installs the packages its scripts import before running them, and the job that drafts the release installs none', () => {
  const verify = releaseJob('verify');
  const deps = stepIndex(verify, step => step.run === 'make deps', 'runs make deps');
  assert.ok(deps < stepIndex(verify, runsScript('release.ts'), 'runs scripts/release.ts'), 'make check-release-tag reads Cargo.toml and Cargo.lock with smol-toml');
  const desktop = releaseJob('build-desktop');
  assert.ok(usesOf(desktop).some(uses => uses.startsWith('pnpm/action-setup@')));
  const install = stepIndex(desktop, step => step.run === 'pnpm install --frozen-lockfile', 'installs the lockfile');
  assert.ok(install < stepIndex(desktop, runsScript('collect-release-assets.ts'), 'collects the bundles'), 'collect-release-assets reads Info.plist with plist');
  const draft = scriptOf(releaseJob('publish-draft'));
  assert.ok(draft.includes('scripts/release.ts "${TAG_NAME#v}" --notes'));
  assert.doesNotMatch(draft, INSTALLS_OR_RUNS_A_SCRIPT, 'release.ts --notes imports no package (tests/node/release-scripts.test.js), so the job that can write the release installs none');
});

test('the package name is written once', () => {
  const packageName = textAt(readJsonRecord('packages/cli/package.json'), 'name');
  assert.equal(packageName, 'doc-kit-studio', 'the npm name follows the PyPI name: doc-kit reads as the unrelated dockit');
  assert.ok(readRepoText('scripts/smoke-tarball.ts').includes(`const PACKAGE_NAME = '${packageName}';`));
});

function assertTheReleaseIsGated(workflow: string): void {
  assert.ok(!workflow.includes('--clobber'));
  assert.doesNotMatch(workflow, /ENABLE_\w*PUBLISH/, 'a variable that silently skips publishing hides why nothing was published');
  assert.equal(releaseJob('publish-draft').condition, "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')");
  const verify = scriptOf(releaseJob('verify-published-release'));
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
