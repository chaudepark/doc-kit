import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import vitestConfig, { goldenSnapshotPath } from '../../vitest.config.ts';
import { strip } from '../../scripts/hooks/schemas/text.ts';
import { REPO, readRepoText, readWorkflowFile, runCommand, scratchDirectory } from './repository-helpers.ts';
import { commentViolations, oxlintRules, ruleMaximum } from './schemas/repository-json.ts';
import { readToml, tomlValue } from './schemas/rust-tools.ts';
import { scriptOf, usesOf } from './schemas/repository-workflows.ts';

const UNCOMMENT = `${REPO}/node_modules/.bin/uncomment`;
const ESCAPE_HATCH = '~' + 'keep';
const OXLINT_DIRECTIVE = '// oxlint' + '-disable-next-line max-depth';
const TYPE_DIRECTIVE = '// @ts' + '-expect-error: a string';
const TAGGED_AND_DOC_COMMENTS = ['/** Docstring. */', '// FIXME: removed', '// HACK: removed', '// XXX: removed'];
const COMMENTED_FILES: Readonly<Record<string, string>> = {
  'tooling.js': `${TAGGED_AND_DOC_COMMENTS.join('\n')}\n// TODO: kept\nexport const count = 0;\n`,
  'tdd-gate': '#!/bin/sh\n# plain\nexec node "$(dirname "$0")/gate.ts" "$@"\n',
  dockit: "#!/usr/bin/env node\n// plain\n// TODO: kept\nimport './main.js';\n",
  Makefile: 'help: ## Show help\n\t@echo help\n# plain\n',
  'app.js': `// plain\n// TODO: kept\n${OXLINT_DIRECTIVE}\nconst a = 1;\n`,
  'app.ts': `${TYPE_DIRECTIVE}\nexport const port: number = 'x';\n`,
};
const LEFTOVER_UNDER_GIT = '.git/worktrees/gone/leftover.js';
const FLAGGED = [
  ...TAGGED_AND_DOC_COMMENTS.map(excerpt => `tooling.js\t${excerpt}`),
  'app.js\t// plain',
  `app.js\t${OXLINT_DIRECTIVE}`,
  `app.ts\t${TYPE_DIRECTIVE}`,
  'Makefile\t# plain',
  'dockit\t// plain',
  'tdd-gate\t# plain',
].sort();
const MAKE_LINTS_COMMENTS = [
  /^UNCOMMENT := node_modules\/\.bin\/uncomment$/m,
  /^lint-comments: \$\(UNCOMMENT\) ## .+\n\t\$\(UNCOMMENT\) --check \$\(COMMENT_SCOPE\) \.$/m,
  /^COMMENT_SCOPE \?=$/m,
  /^lint: [^#]*\blint-comments\b/m,
];
const PRE_COMMIT_LINTS_EVERY_COMMENT = /^ {4}\.uncomment\.toml\|package\.json\|pnpm-lock\.yaml\|pnpm-workspace\.yaml\)\n {6}HAS_COMMENT_CONFIG=1$[\s\S]*^ {2}make lint-comments$/m;
const UNCOMMENT_KEEPS_ONLY_TODO = /^\[global\]\n(?:.+\n)*?preserve_patterns = \["TODO"\](?:\n|$)/;
const CLIPPY_LINTS = ['excessive_nesting', 'cognitive_complexity', 'collapsible_if', 'collapsible_else_if', 'redundant_else', 'needless_else'];

function flaggedComments(): string[] {
  const root = scratchDirectory();
  fs.copyFileSync(`${REPO}/.uncomment.toml`, path.join(root, '.uncomment.toml'));
  for (const [name, source] of Object.entries(COMMENTED_FILES)) fs.writeFileSync(path.join(root, name), source, 'utf-8');
  fs.mkdirSync(path.join(root, path.dirname(LEFTOVER_UNDER_GIT)), { recursive: true });
  fs.writeFileSync(path.join(root, LEFTOVER_UNDER_GIT), '// plain\nexport const left = 1;\n', 'utf-8');
  const uncomment = runCommand(UNCOMMENT, ['--check', '--format', 'json', '.'], { cwd: root });
  assert.equal(uncomment.status, 1, uncomment.stderr);
  return commentViolations(uncomment.stdout).map(violation => `${violation.path}\t${violation.excerpt}`);
}

function assertNoCommentIsMarkedToStay(): void {
  for (const pattern of MAKE_LINTS_COMMENTS) assert.match(readRepoText('Makefile'), pattern);
  const marked = runCommand('git', ['grep', '-l', '-F', ESCAPE_HATCH]).stdout.split(/\s+/).filter(name => name !== '');
  assert.deepEqual(marked, [], 'a comment is removed, not marked to stay');
}

function assertOxlintRefusesNesting(): void {
  const rules = oxlintRules(readRepoText('.oxlintrc.json'));
  assert.ok(ruleMaximum(rules['max-depth']) <= 2);
  assert.ok(ruleMaximum(rules['max-nested-callbacks']) <= 2);
  assert.ok(ruleMaximum(rules['complexity']) <= 8);
  assert.deepEqual(rules['no-else-return'], ['error', { allowElseIf: false }]);
  assert.equal(rules['no-lonely-if'], 'error');
}

function assertClippyRefusesNesting(): void {
  const cargo = readToml(`${REPO}/Cargo.toml`);
  for (const lint of CLIPPY_LINTS) assert.equal(tomlValue(cargo, ['workspace', 'lints', 'clippy', lint]), 'deny', lint);
  for (const rel of ['clippy.toml', 'apps/desktop/src-tauri/clippy.toml']) {
    const clippy = readToml(`${REPO}/${rel}`);
    assert.ok(Number(tomlValue(clippy, ['excessive-nesting-threshold'])) <= 3, rel);
    assert.ok(Number(tomlValue(clippy, ['cognitive-complexity-threshold'])) <= 10, rel);
  }
}

const ciRuns = (): Set<string> => new Set(readWorkflowFile('test.yml').jobs.flatMap(job => job.steps.flatMap(step => (step.run === undefined ? [] : [strip(step.run)]))));

test('lint comments keeps only todo', context => {
  assertNoCommentIsMarkedToStay();
  assert.match(readRepoText('.uncomment.toml'), UNCOMMENT_KEEPS_ONLY_TODO);
  context.skip(!fs.existsSync(UNCOMMENT), 'make deps installs uncomment');
  assert.deepEqual(flaggedComments().sort(), FLAGGED, 'a lint-disable or type directive is a comment too, and a leftover script under .git/ is not the code');
});

test('nesting and else after return are errors in every language', () => {
  assertOxlintRefusesNesting();
  assertClippyRefusesNesting();
});

test('pre commit and ci run the same gates', () => {
  const preCommit = readRepoText('.githooks/pre-commit');
  assert.ok(preCommit.includes('make lint-comments COMMENT_SCOPE=--staged'));
  assert.match(preCommit, PRE_COMMIT_LINTS_EVERY_COMMENT, 'a new uncomment version or config is run on every file');
  assert.ok(preCommit.includes('make lint-js JS_FILES="$JS_STAGED"'));
  const runs = ciRuns();
  assert.deepEqual(['make lint-comments', 'make lint-js'].filter(run => !runs.has(run)), []);
  const linting = readWorkflowFile('test.yml').jobs.filter(job => scriptOf(job).split('\n').includes('make lint-comments'));
  assert.equal(linting.length, 1);
  for (const job of linting) assert.ok(usesOf(job).some(uses => uses.startsWith('pnpm/action-setup@')), `${job.id}: pnpm installs uncomment`);
});

const MAKE_RUNS_THE_NODE_TESTS: readonly (readonly [RegExp, string])[] = [
  [/^test: [^#]*\btest-node\b/m, 'make test, so make ci, runs the Node CLI tests'],
  [/^test-node: \$\(VITEST\) .*## .+\n\t\$\(VITEST\) run --tagsFilter=timing-budget --maxWorkers=1\n\t\$\(VITEST\) run --tagsFilter='!timing-budget'$/m, 'Vitest runs the files vitest.config.ts includes, installed first: the timing budgets alone, one at a time, then the rest in parallel'],
  [/^VITEST := node_modules\/\.bin\/vitest$/m, 'the Vitest the lockfile pins'],
  [/^JS_FILES \?= .*\bpackages\/cli\/cli packages\/cli\/bin scripts tests\/node$/m, 'the Node dev scripts are linted too'],
];

function assertPreCommitRunsAndLintsTheNodeSources(): void {
  const preCommit = readRepoText('.githooks/pre-commit');
  assert.ok(preCommit.includes('make test-node'));
  assert.ok(preCommit.includes('packages/cli/(studio/js|src|cli|bin)|scripts|tests/node'), 'the readable sources are linted, never the minified assets');
  assert.ok(preCommit.includes('|scripts/*.ts|'), 'a staged dev script runs the Node tests');
}

test('make ci pre commit and ci run the node cli tests and lint its sources issue 132', () => {
  const make = readRepoText('Makefile');
  for (const [pattern, why] of MAKE_RUNS_THE_NODE_TESTS) assert.match(make, pattern, why);
  assert.ok(fs.statSync(`${REPO}/tests/node/parity.test.ts`).isFile(), 'the golden outcomes of the CLI');
  assert.ok(ciRuns().has('make test-node'));
  assertPreCommitRunsAndLintsTheNodeSources();
});

const GOLDEN = `${REPO}/tests/fixtures/golden`;
const testFileOfTheSnapshot = (name: string): string => `${REPO}/tests/node/${name.replace(/\.snap$/, '')}`;
const isASnapshotOfATestFile = (name: string): boolean => name.endsWith('.snap') && fs.existsSync(testFileOfTheSnapshot(name));

test('the goldens are vitest snapshots in tests/fixtures/golden, one file per test file, and a missing, changed or obsolete one fails every run until make update-snapshots rewrites it', () => {
  const config = vitestConfig.test ?? {};
  assert.equal(config.update, 'none', 'no run writes a snapshot, and an obsolete one fails the run, as in CI');
  assert.equal(config.resolveSnapshotPath, goldenSnapshotPath);
  assert.equal(goldenSnapshotPath(`${REPO}/tests/node/x.test.ts`, '.snap'), `${GOLDEN}/x.test.ts.snap`);
  assert.deepEqual(fs.readdirSync(GOLDEN).filter(name => !isASnapshotOfATestFile(name)), [], 'a snapshot file whose test file is gone');
  assert.match(readRepoText('Makefile'), /^update-snapshots: \$\(VITEST\) ## .+\n\t\$\(VITEST\) run --update=all\b/m);
});

test('make test-node runs the javascript and typescript tests in forked workers, at most half the cores, each with a capped heap, and retries only the timing budgets', () => {
  const config = vitestConfig.test ?? {};
  assert.deepEqual(config.include, ['tests/node/*.test.ts']);
  assert.equal(config.pool, 'forks', 'process.chdir, child processes and servers need a process of their own');
  assert.equal(config.maxWorkers, '50%', 'seven files at once peak at 2.7 GB on an 8-core Mac, four at 1.8 GB in about the same time');
  assert.ok(config.execArgv?.some(argument => /^--max-old-space-size=\d+$/.test(argument)), 'a runaway test fails its worker, not the machine');
  assert.equal(config.retry, undefined, 'a test fails on its first failure');
  assert.deepEqual(config.tags?.filter(tag => tag.retry !== undefined).map(tag => tag.name), ['timing-budget']);
  assert.equal(config.strictTags, true, 'a misspelt tag fails rather than running without its retries');
});
