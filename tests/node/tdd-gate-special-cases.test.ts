import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { expectShell } from './gate-helpers.ts';
import { RUST, RUST_SOURCE, subject, tddRepo, touch, writeRepoFile } from './tdd-gate-repo.ts';

const APP = 'packages/cli/studio/js/app.js';
const NODE_TEST = 'tests/node/schemas.test.ts';
const CHANGED_RUST = RUST_SOURCE.replace('    1\n}', '    1 + 0\n}');
const DIVERGING_BRANCHES = [
  'git checkout -q -b side',
  `printf 'side\\n' > ${APP} && git commit -q --no-verify -am side`,
  'git checkout -q main',
  `printf 'main\\n' > ${APP} && git commit -q --no-verify -am main`,
];

test('docs styles and deletions pass', async () => {
  const repo = await tddRepo();
  touch(repo, 'docs/syntax.md', 'packages/cli/studio/styles/studio.css');
  await expectShell(repo, 'git commit -q -m docs -- docs/syntax.md packages/cli/studio/styles/studio.css', { code: 0 });
  await expectShell(repo, 'git rm -q scripts/ci-plan.js && git commit -q -m gone -- scripts/ci-plan.js', { code: 0 });
  assert.equal(await subject(repo), 'gone');
});

test('rust change needs a change in its own test module', async () => {
  const repo = await tddRepo();
  writeRepoFile(repo, RUST, CHANGED_RUST);
  await expectShell(repo, `git commit -q -m x -- ${RUST}`, { code: 1, says: ['#[cfg(test)]'] });
  writeRepoFile(repo, RUST, CHANGED_RUST.replace('f_is_one', 'f_is_still_one'));
  await expectShell(repo, `git commit -q -m x -- ${RUST}`, { code: 0 });
});

async function markedForRefactoring(): Promise<string> {
  const repo = await tddRepo();
  await expectShell(repo, 'touch "$(git rev-parse --git-path tdd-refactor)"', { code: 0 });
  assert.ok(existsSync(`${repo}/.git/tdd-refactor`), 'the mark lives in .git/, never in the work tree or a commit');
  assert.equal((await expectShell(repo, 'git status --porcelain', { code: 0 })).stdout, '');
  return repo;
}

test('refactor mark allows no test forbids test changes and is cleared after commit', async () => {
  const repo = await markedForRefactoring();
  touch(repo, APP, NODE_TEST);
  await expectShell(repo, `git commit -q -m x -- ${APP} ${NODE_TEST}`, { code: 1, says: ['refactoring', NODE_TEST] });
  await expectShell(repo, `git commit -q -m refactor -- ${APP}`, { code: 0 });
  const why = 'post-commit must clear the mark so the next change starts with a test';
  assert.ok(!existsSync(`${repo}/.git/tdd-refactor`), why);
  touch(repo, APP);
  await expectShell(repo, `git commit -q -m x -- ${APP}`, { code: 1 });
});

test('concluding a merge is not judged', async () => {
  const repo = await tddRepo();
  for (const step of DIVERGING_BRANCHES) await expectShell(repo, step, { code: 0, why: step });
  await expectShell(repo, 'git merge -q side', { code: 'nonzero', why: 'expected a conflict' });
  const conclude = `printf 'both\\n' > ${APP} && git add ${APP} && git commit -q --no-edit`;
  await expectShell(repo, conclude, { code: 0 });
});
