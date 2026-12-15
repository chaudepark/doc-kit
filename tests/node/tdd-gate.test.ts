import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOOKS, REPO, expectShell, isExecutable, repoText } from './gate-helpers.ts';
import { GATE, subject, tddRepo, touch, writeRepoFile } from './tdd-gate-repo.ts';

const IMPLEMENTATIONS = [
  'skills/doc-kit/scripts/dockit',
  'packages/cli/src/enhance.js',
  'packages/cli/studio/js/app.js',
  'packages/cli/studio/index.html',
  'packages/cli/cli/main.js',
  'packages/cli/bin/dockit.js',
  'scripts/ci-plan.js',
  'packages/cli/cli/schemas/args.ts',
  'scripts/ci-plan.ts',
  'scripts/hooks/tdd-gate.ts',
  'scripts/hooks/schemas/staged.ts',
];
const TESTS_OF_THE_COMPILERS = ['tests/fixtures/golden/x.json', 'tests/spec/01-x.md', 'tests/node/cli.test.js', 'tests/node/schemas.test.ts'];
const CONTRIBUTOR_TOOLS = ['CLAUDECODE', 'DOCKIT_PANE', 'ANTIGRAVITY_AGENT'];
const APP = 'packages/cli/studio/js/app.js';
const NODE_TEST = 'tests/node/schemas.test.ts';

async function stoppedThenCommitted(implementation: string): Promise<void> {
  const repo = await tddRepo();
  touch(repo, implementation);
  const says = [`TDD: implementation staged without its test: ${implementation}`];
  await expectShell(repo, `git commit -q -m x -- ${implementation}`, { code: 1, says, why: implementation });
  assert.equal(await subject(repo), 'start', implementation);
  touch(repo, NODE_TEST);
  await expectShell(repo, `git commit -q -m x -- ${implementation} ${NODE_TEST}`, { code: 0, why: implementation });
  assert.equal(await subject(repo), 'x', implementation);
}

test('implementation without its test is stopped and with it committed', async () => {
  await Promise.all(IMPLEMENTATIONS.map(stoppedThenCommitted));
});

test('a minified asset is built from its gated source and held by check drift', async () => {
  const repo = await tddRepo();
  touch(repo, 'packages/cli/assets/enhance.js');
  await expectShell(repo, 'git commit -q -m x -- packages/cli/assets/enhance.js', { code: 0 });
  assert.equal(await subject(repo), 'x');
});

async function committedWith(suite: string): Promise<void> {
  const repo = await tddRepo();
  touch(repo, APP, suite);
  await expectShell(repo, `git commit -q -m x -- ${APP} ${suite}`, { code: 0, why: suite });
}

test('any test suite spec or fixture counts as the test of the compilers', async () => {
  await Promise.all(TESTS_OF_THE_COMPILERS.map(committedWith));
});

test('a node test counts for the node cli but another file under tests node does not', async () => {
  const repo = await tddRepo();
  touch(repo, 'packages/cli/cli/main.js', 'tests/node/fixture.json');
  const stopped = 'git commit -q -m x -- packages/cli/cli/main.js tests/node/fixture.json';
  await expectShell(repo, stopped, { code: 1, says: ['tests/node/*.test.{js,ts}'] });
  touch(repo, 'tests/node/cli.test.js');
  await expectShell(repo, 'git commit -q -m x -- packages/cli/cli/main.js tests/node/cli.test.js', { code: 0 });
});

test('a test file outside tests node spec and fixtures is no test', async () => {
  const repo = await tddRepo();
  writeRepoFile(repo, 'tests/app.test.js', '// a test in the wrong folder\n');
  touch(repo, APP);
  await expectShell(repo, `git add -- tests/app.test.js && git commit -q -m x -- ${APP} tests/app.test.js`, { code: 1, says: ['tests/node/*.test.{js,ts}'] });
  assert.equal(await subject(repo), 'start');
});

test('only the named paths are judged', async () => {
  const repo = await tddRepo();
  touch(repo, APP, NODE_TEST);
  const why = "a test staged but left out of the commit is not the commit's test";
  await expectShell(repo, `git add -- ${NODE_TEST} && git commit -q -m x -- ${APP}`, { code: 1, why });
  assert.equal(await subject(repo), 'start');
});

const GATE_SOURCES = [GATE, ...globSync('scripts/hooks/**/*.ts', { cwd: REPO }).sort().map(rel => `${REPO}/${rel}`)];

async function stoppedWithout(variable: string): Promise<void> {
  const repo = await tddRepo();
  touch(repo, APP);
  await expectShell(repo, `unset ${variable}; git commit -q -m x -- ${APP}`, { code: 1, why: variable });
  const knowing = GATE_SOURCES.filter(source => readFileSync(source, 'utf-8').includes(variable));
  assert.deepEqual(knowing, [], `${variable}: the gate knows nothing of one contributor's tools`);
}

test('the gate judges everyone whatever the environment', async () => {
  assert.ok(GATE_SOURCES.length > 1, GATE_SOURCES.join(', '));
  await Promise.all(CONTRIBUTOR_TOOLS.map(stoppedWithout));
});

test('repository hooks run the gate', () => {
  assert.ok(isExecutable(GATE), '.githooks/tdd-gate must be executable');
  assert.match(repoText('.githooks/pre-commit'), /tdd-gate"? pre\b/);
  assert.match(repoText('.githooks/post-commit'), /tdd-gate"? post\b/);
  assert.ok(isExecutable(`${HOOKS}/post-commit`));
});
