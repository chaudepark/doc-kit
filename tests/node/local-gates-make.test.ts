import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOOKS, REPO, expectRun, isExecutable, repoText, shell } from './gate-helpers.ts';
import { jobNamed, parseWorkflow, stepNamed } from './schemas/repository-workflows.ts';

const HOOK_NAMES = ['pre-commit', 'commit-msg', 'post-commit', 'pre-push', 'tdd-gate'];
const CHECK_HOOKS = 'make -s check-hooks';

const hooksPathSetTo = (value: string): Record<string, string> => ({
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'core.hooksPath',
  GIT_CONFIG_VALUE_0: value,
});

test('setup enables every hook and make ci refuses without them', async () => {
  const make = repoText('Makefile');
  assert.ok(make.includes('chmod +x .githooks/*'), 'make setup must enable every hook');
  assert.match(make, /^ci: check-hooks /m, 'make ci must start by checking the hooks');
  for (const hook of HOOK_NAMES) assert.ok(isExecutable(`${HOOKS}/${hook}`), `.githooks/${hook} must be executable in git`);
  expectRun(await shell(REPO, CHECK_HOOKS, hooksPathSetTo('elsewhere')), { code: 'nonzero', says: ['make setup'] });
  expectRun(await shell(REPO, CHECK_HOOKS, hooksPathSetTo('.githooks')), { code: 0 });
  const inCi = { CI: 'true', ...hooksPathSetTo('elsewhere') };
  expectRun(await shell(REPO, CHECK_HOOKS, inCi), { code: 0, why: 'CI clones run no hooks' });
});

test('lint commit checks the range ci was given', () => {
  const make = repoText('Makefile');
  assert.ok(make.includes('.githooks/commit-msg --range "$(COMMIT_RANGE)"'), 'lint-commit checks a range, not only the tip');
  const step = stepNamed(jobNamed(parseWorkflow(repoText('.github/workflows/test.yml')), 'test'), 'make lint-commit');
  const range = step.env['COMMIT_RANGE'] ?? '';
  assert.ok(range.includes('github.event.pull_request.base.sha'), range);
  assert.ok(range.includes('github.event.pull_request.head.sha'), "a PR checks its own commits, not GitHub's merge commit");
  assert.ok(range.includes('github.event.before'), range);
  assert.equal(step.run, 'make lint-commit');
});
