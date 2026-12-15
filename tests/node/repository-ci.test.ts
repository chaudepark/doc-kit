import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strip } from '../../scripts/hooks/schemas/text.ts';
import { indexOf, readRepoText, readWorkflow, sectionBetween, sectionFrom } from './repository-helpers.ts';
import { type WorkflowStep, workflowSteps } from './schemas/repository-workflows.ts';

const CI_SETUP_STEPS = new Set([
  'Read Rust toolchain version',
  'Install Linux WebKitGTK dependencies',
  'Verify all required CI jobs succeeded',
  'Verify commit is still main HEAD',
  'Wait before retrying Pages deployment',
]);
const MAKE_COMMAND = /^make( [a-z][\w-]*)+( [A-Z_]+=\S+)*$/;
const MAKE_TARGET = / ([a-z][\w-]*)/g;
const MAIN_RUNS_ARE_NEVER_CANCELLED = /^concurrency:\n {2}group: [^\n]+\n {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}$/m;

const runSteps = (): WorkflowStep[] => workflowSteps(readWorkflow('test.yml')).filter(step => step.run !== undefined);

function assertTheStepRunsMake(step: WorkflowStep, make: string): void {
  const run = strip(step.run ?? '');
  assert.match(run, MAKE_COMMAND, `${step.name}: CI calls make; move the check into the Makefile`);
  assert.equal(step.name, run, 'a CI step is named after the make command it runs');
  for (const [, target = ''] of run.matchAll(MAKE_TARGET)) {
    assert.match(make, new RegExp(`^${target}:.*## `, 'm'), `${target} is a make target listed by make help`);
  }
}

function assertCiRunsTheInstalledPackageSmokeTest(checks: readonly WorkflowStep[], make: string): void {
  assert.ok(checks.map(step => strip(step.run ?? '')).includes('make smoke-installed'));
  assert.match(make, /^ci: [^#]*\bsmoke-installed\b/m, 'make ci runs the installed-package smoke test');
}

test('ci only calls make targets so every check runs locally', () => {
  const make = readRepoText('Makefile');
  const steps = runSteps();
  assert.ok(steps.length > 10);
  const names = new Set(steps.map(step => step.name));
  assert.deepEqual([...CI_SETUP_STEPS].filter(name => !names.has(name)), [], 'drop setup steps test.yml no longer has');
  const checks = steps.filter(step => !CI_SETUP_STEPS.has(step.name ?? ''));
  assert.ok(checks.length > 6);
  for (const step of checks) assertTheStepRunsMake(step, make);
  assertCiRunsTheInstalledPackageSmokeTest(checks, make);
});

test('ci never cancels a main run and skips rust for other changes', () => {
  const workflow = readWorkflow('test.yml');
  assert.match(workflow, MAIN_RUNS_ARE_NEVER_CANCELLED, 'a newer push may cancel a PR run, never a main run: every main commit gets a verdict');
  const rust = sectionFrom(workflow, '\n  rust-lint:');
  const head = rust.slice(0, indexOf(rust, 'steps:'));
  assert.ok(head.includes('needs: [changes, test]'), 'the cross-OS Rust jobs start only after the Linux test job passes');
  assert.ok(head.includes("if: ${{ needs.changes.outputs.rust_os != '[]' }}"), 'Rust jobs skip docs-only changes');
  assert.ok(head.includes('os: ${{ fromJSON(needs.changes.outputs.rust_os) }}'), 'make ci-plan picks the runner OSes');
  assert.ok(sectionBetween(workflow, '\n  changes:', '\n  test:').includes('run: make ci-plan'));
  const benchmark = 'a benchmark nobody asserts on only spends runner time (tests/node/gates.test.js::performance under 50ms has the threshold)';
  assert.ok(!workflow.includes('- name: Run benchmark\n'), benchmark);
});
