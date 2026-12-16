import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WORKFLOW_TOOLS, ZIZMOR_ARGUMENTS, actionlintArguments, toolNamed, toolPath } from '../../scripts/workflow-tools.ts';
import { REPO, readRepoText, readWorkflowFile, runCommand } from './repository-helpers.ts';
import { actionlintKinds, zizmorAudits } from './schemas/repository-json.ts';
import { jobNamed, stepNamed } from './schemas/repository-workflows.ts';

interface Expected {
  readonly zizmor: readonly string[] | 'refuses';
  readonly actionlint: readonly string[];
}

const FIXTURES = 'tests/fixtures/workflows';
const SHA256 = /^[0-9a-f]{64}$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const RELEASE_DOWNLOAD = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/v\d+\.\d+\.\d+$/;
const TOOLS_ABSENT = 'make lint-workflows fetches actionlint, shellcheck and zizmor on first use';
const EXPECTED: Readonly<Record<string, Expected>> = {
  'good.yml': { zizmor: [], actionlint: [] },
  'unpinned-action.yml': { zizmor: ['unpinned-uses'], actionlint: [] },
  'unpinned-action-flow-mapping.yml': { zizmor: ['unpinned-uses'], actionlint: [] },
  'action-without-ref.yml': { zizmor: 'refuses', actionlint: ['action'] },
  'write-all.yml': { zizmor: ['excessive-permissions'], actionlint: [] },
  'job-write-all.yml': { zizmor: ['excessive-permissions'], actionlint: [] },
  'workflow-write-scope.yml': { zizmor: ['excessive-permissions'], actionlint: [] },
  'checkout-keeps-credentials.yml': { zizmor: ['artipacked'], actionlint: [] },
  'release-cache.yml': { zizmor: ['cache-poisoning'], actionlint: [] },
  'template-injection.yml': { zizmor: ['template-injection'], actionlint: ['expression'] },
  'unquoted-shell.yml': { zizmor: [], actionlint: ['shellcheck'] },
};

const toolsFetched = (): boolean => WORKFLOW_TOOLS.every(pin => fs.existsSync(toolPath(pin)));

function zizmorOn(target: string): Expected['zizmor'] {
  const run = runCommand(toolPath(toolNamed('zizmor')), [...ZIZMOR_ARGUMENTS, '--offline', '--format', 'json', target]);
  if (run.stdout.trim() === '') return 'refuses';
  return zizmorAudits(run.stdout);
}

function actionlintOn(targets: readonly string[]): readonly string[] {
  const shellcheck = toolPath(toolNamed('shellcheck'));
  const run = runCommand(toolPath(toolNamed('actionlint')), [...actionlintArguments(shellcheck), '-format', '{{json .}}', ...targets]);
  return actionlintKinds(run.stdout);
}

function assertTheToolsArePinned(): void {
  for (const pin of WORKFLOW_TOOLS) {
    assert.match(pin.version, EXACT_VERSION, pin.name);
    assert.match(pin.release, RELEASE_DOWNLOAD, `${pin.name} comes from its GitHub release`);
    for (const download of Object.values(pin.downloads)) assert.match(download.sha256, SHA256, `${pin.name} ${download.asset}`);
  }
}

function assertCiLintsTheWorkflowsBeforeTheTests(): void {
  const job = jobNamed(readWorkflowFile('test.yml'), 'test');
  const lint = stepNamed(job, 'make lint-workflows');
  assert.equal(lint.env['GH_TOKEN'], '${{ github.token }}', "CI runs zizmor's online audits too: impostor commits, known-vulnerable actions, tag comments that name another commit");
  assert.ok(job.steps.indexOf(lint) < job.steps.indexOf(stepNamed(job, 'make test-node')), 'the fixture tests below run in CI with the fetched linters');
}

test('make lint and ci run actionlint and zizmor from release binaries pinned by sha 256', () => {
  const make = readRepoText('Makefile');
  assert.match(make, /^lint: [^#]*\blint-workflows\b/m, 'make lint, so make ci and pre-push, lints the workflows');
  assert.match(make, /^lint-workflows: .*## .+\n\t\$\(NODE\) scripts\/lint-workflows\.ts$/m);
  assert.ok(readRepoText('.githooks/pre-commit').includes('make lint-workflows'), 'a staged workflow is linted before it is committed');
  assertTheToolsArePinned();
  assertCiLintsTheWorkflowsBeforeTheTests();
});

test('each stock workflow check fires on its bad fixture and the repository passes them all', context => {
  if (!toolsFetched()) {
    context.skip(TOOLS_ABSENT);
    return;
  }
  const fixtures = fs.readdirSync(path.join(REPO, FIXTURES)).filter(name => name.endsWith('.yml')).sort();
  assert.deepEqual(fixtures, Object.keys(EXPECTED).sort(), 'every fixture says what it proves');
  for (const [name, expected] of Object.entries(EXPECTED)) {
    const target = `${FIXTURES}/${name}`;
    assert.deepEqual({ zizmor: zizmorOn(target), actionlint: actionlintOn([target]) }, expected, name);
  }
  assert.deepEqual(zizmorOn('.github/workflows'), [], 'zizmor finds nothing in the workflows');
  assert.deepEqual(actionlintOn([]), [], 'actionlint finds nothing in the workflows');
});
