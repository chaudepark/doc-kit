import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readWorkflowFile, workflowFiles } from './repository-helpers.ts';
import { type PinnedAction, grantsWrite, nodeVersions, parseWorkflow, stepConditions } from './schemas/repository-workflows.ts';

interface WorkflowUse extends PinnedAction {
  readonly where: string;
}

interface WorkflowNode {
  readonly name: string;
  readonly version: string;
}

const COMMIT_SHA = /^[0-9a-f]{40}$/;
const TAG_COMMENT = /^# \S+$/;
const EXACT_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const NODE_SECURITY_FLOOR: ReadonlyMap<number, readonly number[]> = new Map([
  [22, [22, 24, 0]],
  [24, [24, 24, 0]],
  [26, [26, 15, 0]],
]);
const RELEASE_TRIGGERS = { push: { tags: ['v*'] }, release: { types: ['published'] }, workflow_dispatch: null };

const usesOf = (name: string): WorkflowUse[] => readWorkflowFile(name).actions.map(pin => ({ ...pin, where: `${name}: ${pin.action}@${pin.ref}` }));

const nodesOf = (name: string): WorkflowNode[] => nodeVersions(readWorkflowFile(name)).map(version => ({ name, version }));

function assertPinnedToATag(use: WorkflowUse): void {
  assert.match(use.ref, COMMIT_SHA, `${use.where}: pin the action to a full commit SHA, not a movable tag`);
  assert.match(use.comment, TAG_COMMENT, `${use.where}: say which tag the SHA is, e.g. \`# v4\``);
}

function pinsByAction(uses: readonly WorkflowUse[]): Map<string, Set<string>> {
  const pins = new Map<string, Set<string>>();
  for (const use of uses) pins.set(use.action, (pins.get(use.action) ?? new Set<string>()).add(`${use.ref} ${use.comment}`));
  return pins;
}

function compareVersions(version: readonly number[], floor: readonly number[]): number {
  for (let i = 0; i < floor.length; i += 1) {
    const difference = (version[i] ?? 0) - (floor[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function assertAtOrAboveTheFloor({ name, version }: WorkflowNode): void {
  const exact = EXACT_VERSION.exec(version);
  if (exact === null) {
    assert.ok(version.includes('matrix.'), `${name}: node-version ${version} lets setup-node take an older cached build; pin an exact x.y.z`);
    return;
  }
  const parts = exact.slice(1).map(Number);
  const floor = NODE_SECURITY_FLOOR.get(parts[0] ?? 0);
  assert.ok(floor, `${name}: Node ${parts[0]} is not a supported LTS line ${[...NODE_SECURITY_FLOOR.keys()].join(', ')}`);
  assert.ok(compareVersions(parts, floor) >= 0, `${name}: node-version ${version} is below ${floor.join('.')}`);
}

test('release workflow pins every action by sha and scopes permissions', () => {
  const release = readWorkflowFile('release.yml');
  assert.ok(release.actions.length > 10);
  const loose = release.actions.filter(use => !COMMIT_SHA.test(use.ref)).map(use => `${use.action}@${use.ref}`);
  assert.deepEqual(loose, [], 'release.yml runs with write access: pin every action to a full commit SHA');
  assert.deepEqual(release.permissions, { contents: 'read' }, 'default token is read-only; jobs widen it themselves');
});

test('only publish draft and publish npm get a write scope in release yml', () => {
  const { jobs } = readWorkflowFile('release.yml');
  assert.ok(jobs.length > 5);
  const writes = Object.fromEntries(jobs.filter(grantsWrite).map(job => [job.id, job.permissions]));
  assert.deepEqual(
    writes,
    {
      'publish-draft': { contents: 'write', 'id-token': 'write', attestations: 'write' },
      'publish-npm': { contents: 'read', 'id-token': 'write' },
    },
    'a new write scope in release.yml is a security change: say so in SECURITY.md section 7',
  );
});

test('every workflow pins every action to one commit sha', () => {
  const workflows = workflowFiles();
  assert.ok(workflows.length >= 3);
  const uses = workflows.flatMap(usesOf);
  for (const use of uses) assertPinnedToATag(use);
  const pins = pinsByAction(uses);
  assert.ok(pins.has('actions/checkout'));
  const split = [...pins].filter(([, pinned]) => pinned.size > 1).map(([action, pinned]) => [action, [...pinned].sort()]);
  assert.deepEqual(Object.fromEntries(split), {}, 'one action, one pin: bump it in every workflow at once');
});

test('every workflow runs an exact node at or above the security floor', () => {
  const versions = workflowFiles().flatMap(nodesOf);
  assert.notDeepEqual(versions, [], 'test.yml sets up Node for oxlint, pnpm and the Studio runtime tests');
  for (const node of versions) assertAtOrAboveTheFloor(node);
});

test('release workflow runs only for a tag a published release or by hand', () => {
  const release = readWorkflowFile('release.yml');
  assert.deepEqual(release.triggers, RELEASE_TRIGGERS, 'releases are cut by tag; pushing main builds nothing here');
  const conditions = release.jobs.flatMap(stepConditions);
  assert.deepEqual(conditions.filter(condition => condition?.includes("refs/heads/main' &&") === true), [], 'no job is left waiting for a main push');
});

const AWKWARD_WORKFLOW = [
  'on: push',
  'permissions: write-all',
  'jobs:',
  '  build:',
  '    runs-on: ubuntu-latest',
  '    needs: setup',
  '    steps:',
  '      - name: Chomped',
  '        run: |-',
  '          make lint',
  '          make test',
  '      - name: >-',
  '          Folded',
  '          name',
  '        run: make site',
  '      - { name: Flow, uses: actions/checkout@v4, with: { persist-credentials: false } }',
  '      - uses: actions/setup-node',
  '',
].join('\n');

test('the workflow reader reads block scalars flow mappings and refless uses as yaml does', () => {
  const workflow = parseWorkflow(AWKWARD_WORKFLOW);
  assert.deepEqual(workflow.permissions, { '*': 'write-all' });
  const [build] = workflow.jobs;
  assert.deepEqual(build?.needs, ['setup']);
  assert.deepEqual(
    build?.steps.map(step => [step.name, step.run, step.uses]),
    [
      ['Chomped', 'make lint\nmake test', undefined],
      ['Folded name', 'make site', undefined],
      ['Flow', undefined, 'actions/checkout@v4'],
      [undefined, undefined, 'actions/setup-node'],
    ],
  );
  assert.deepEqual(build?.steps[2]?.inputs, { 'persist-credentials': 'false' });
  assert.deepEqual(workflow.actions, [
    { action: 'actions/checkout', ref: 'v4', comment: '#' },
    { action: 'actions/setup-node', ref: '', comment: '#' },
  ]);
  assert.throws(() => parseWorkflow('jobs:\n  a: [unclosed\n'), /not valid YAML/);
});
