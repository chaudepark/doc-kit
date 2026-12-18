import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';
import { firstGroup, indexIn, sliceFrom } from './release-helpers.ts';
import { REPO, nodeEngineFloors, readRepoText } from './schemas/release-repo.ts';
import { releaseWorkflowFile } from './schemas/release-workflow.ts';
import { jobNamed } from './schemas/repository-workflows.ts';

const EVERYDAY_TARGETS = ['setup', 'build', 'test', 'lint', 'studio', 'ci'];
const RELEASE_TARGETS = ['release', 'check-release-tag', 'promote-stable', 'ci-plan'];

function olderLineFloors(): string[] {
  const floors = [...nodeEngineFloors()].filter(([line]) => line !== 26).map(([, version]) => version.join('.'));
  assert.deepEqual(floors, ['22.24.0', '24.24.0']);
  return floors;
}

test('make ci needs no mise and the release tests every supported node line', () => {
  const ciPrerequisites = firstGroup(/^ci:([^#\n]*)/m, readRepoText('Makefile')).split(/\s+/);
  assert.ok(!ciPrerequisites.includes('test-node-lts'), 'make ci and pre-push run without mise; test-node-lts is by hand');
  const workflow = releaseWorkflowFile();
  const job = jobNamed(workflow, 'node-lts');
  assert.deepEqual(job.matrix['node'], olderLineFloors(), 'the 22 and 24 LTS lines at the floors engines names');
  assert.ok(job.steps.some(step => step.inputs['node-version'] === '${{ matrix.node }}'));
  const runs = job.steps.map(step => step.run);
  assert.ok(runs.includes('make test-node'));
  assert.ok(runs.includes('make deps'), 'with the dev tools, the package build and the lint fixtures are tested on every supported line too');
  assert.deepEqual(jobNamed(workflow, 'build-npm').needs, ['verify', 'node-lts']);
});

function makeHelp(): string {
  const run = spawnSync('make', ['--no-print-directory', 'help'], { cwd: REPO, encoding: 'utf-8' });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

function assertTheGroupLists(group: string, targets: readonly string[]): void {
  for (const target of targets) assert.match(group, new RegExp(`^ {2}${target} `, 'm'), target);
}

function phonyTargets(): string[] {
  const database = spawnSync('make', ['--no-print-directory', '-p', '-n', '-q', '-r', '-R', '.PHONY'], { cwd: REPO, encoding: 'utf-8' });
  const phony = [...database.stdout.matchAll(/^\.PHONY:(.*)$/gm)].flatMap(([, targets = '']) => targets.split(/\s+/));
  assert.ok(phony.includes('ci'), `make's database lists the phony targets of every .PHONY line: ${database.stderr}`);
  return phony;
}

function helpedTargetsAreAllPhony(): string[] {
  const makefile = readRepoText('Makefile');
  const helped = [...makefile.matchAll(/^([a-zA-Z0-9_-]+):.*?## /gm)].map(([, target = '']) => target);
  const phony = phonyTargets();
  assert.deepEqual([...new Set(helped)].filter(target => !phony.includes(target)).sort(), []);
  return helped;
}

test('make help groups the targets and every target is phony', () => {
  const helped = helpedTargetsAreAllPhony();
  const help = makeHelp();
  const headings = help.split('\n').filter(line => line !== '' && !line.startsWith(' ')).map(line => line.trim());
  assert.deepEqual(headings, ['Everyday', 'Single checks', 'Release and CI']);
  assertTheGroupLists(help.slice(0, indexIn(help, 'Single checks')), EVERYDAY_TARGETS);
  assertTheGroupLists(sliceFrom(help, 'Release and CI'), RELEASE_TARGETS);
  const listed = [...help.matchAll(/^ {2}(\S+) /gm)].map(([, target = '']) => target);
  assert.deepEqual([...listed].sort(), [...helped].sort());
});
