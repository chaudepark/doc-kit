import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { strip } from '../../scripts/hooks/schemas/text.ts';
import { REPO, commandExists, readRepoText, readWorkflow, runCommand, scratchDirectory, uvRun } from './repository-helpers.ts';
import { commentViolations, oxlintRules, ruleMaximum } from './schemas/repository-json.ts';
import { integerSetting } from './schemas/repository-text.ts';
import { workflowSteps } from './schemas/repository-workflows.ts';

const HAS_UV = commandExists('uv');
const ESCAPE_HATCH = '~' + 'keep';
const OXLINT_DIRECTIVE = '// oxlint' + '-disable-next-line max-depth';
const TYPE_DIRECTIVE = '// @ts' + '-expect-error: a string';
const COMMENTED_PYTHON = [
  '#!/usr/bin/env python3',
  '# -*- coding: utf-8 -*-',
  '"""Docstring."""',
  'import os  # noqa: F401',
  'count = 0  # type: int',
  '# TODO: kept',
  '# FIXME: removed',
  '# HACK: removed',
  '# XXX: removed',
  '# plain',
  '',
].join('\n');
const COMMENTED_FILES: Readonly<Record<string, string>> = {
  'tooling.py': COMMENTED_PYTHON,
  'tdd-gate': '#!/bin/sh\n# plain\nexec node "$(dirname "$0")/gate.ts" "$@"\n',
  dockit: "#!/usr/bin/env node\n// plain\n// TODO: kept\nimport './main.js';\n",
  Makefile: 'help: ## Show help\n\t@echo help\n# plain\n',
  'app.js': `// plain\n// TODO: kept\n${OXLINT_DIRECTIVE}\nconst a = 1;\n`,
  'app.ts': `${TYPE_DIRECTIVE}\nexport const port: number = 'x';\n`,
};
const FLAGGED_PYTHON = ['"""Docstring."""', '# -*- coding: utf-8 -*-', '# noqa: F401', '# type: int', '# FIXME: removed', '# HACK: removed', '# XXX: removed', '# plain'];
const FLAGGED = [
  ...FLAGGED_PYTHON.map(excerpt => `tooling.py\t${excerpt}`),
  'app.js\t// plain',
  `app.js\t${OXLINT_DIRECTIVE}`,
  `app.ts\t${TYPE_DIRECTIVE}`,
  'Makefile\t# plain',
  'dockit\t// plain',
  'tdd-gate\t# plain',
].sort();
const MAKE_LINTS_COMMENTS = [
  /^lint-comments: .*## .+\n\t\$\(UV_RUN\) uncomment --check \$\(COMMENT_SCOPE\) \.$/m,
  /^COMMENT_SCOPE \?=$/m,
  /^lint: [^#]*\blint-comments\b/m,
];
const UNCOMMENT_KEEPS_ONLY_TODO = /^\[global\]\n(?:.+\n)*?preserve_patterns = \["TODO"\](?:\n|$)/;
const RUFF_RULES = ['RET505', 'RET506', 'RET507', 'RET508', 'SIM102', 'SIM108', 'PLR5501', 'PLR1702', 'C901', 'PLR0912'];
const RUFF_CEILINGS: Readonly<Record<string, number>> = { 'max-nested-blocks': 2, 'max-branches': 8, 'max-complexity': 8 };
const CLIPPY_LINTS = ['excessive_nesting', 'cognitive_complexity', 'collapsible_if', 'collapsible_else_if', 'redundant_else', 'needless_else'];

function flaggedComments(): string[] {
  const root = scratchDirectory();
  fs.copyFileSync(`${REPO}/.uncomment.toml`, path.join(root, '.uncomment.toml'));
  for (const [name, source] of Object.entries(COMMENTED_FILES)) fs.writeFileSync(path.join(root, name), source, 'utf-8');
  const uncomment = uvRun(root, ['uncomment', '--check', '--format', 'json', '.']);
  assert.equal(uncomment.status, 1, uncomment.stderr);
  return commentViolations(uncomment.stdout).map(violation => `${violation.path}\t${violation.excerpt}`);
}

function assertNoCommentIsMarkedToStay(): void {
  for (const pattern of MAKE_LINTS_COMMENTS) assert.match(readRepoText('Makefile'), pattern);
  const marked = runCommand('git', ['grep', '-l', '-F', ESCAPE_HATCH]).stdout.split(/\s+/).filter(name => name !== '');
  assert.deepEqual(marked, [], 'a comment is removed, not marked to stay');
}

function assertRuffRefusesNesting(): void {
  const pyproject = readRepoText('pyproject.toml');
  const select = /^select = \[(.*)\]$/m.exec(pyproject)?.[1] ?? '';
  for (const rule of RUFF_RULES) assert.ok(select.includes(`"${rule}"`), `ruff selects ${rule}`);
  assert.ok(pyproject.includes('explicit-preview-rules = true'), 'preview turns on PLR1702 alone');
  const found = Object.keys(RUFF_CEILINGS).map(key => [key, integerSetting(pyproject, key)] as const);
  assert.deepEqual(Object.fromEntries(found.filter(([key, value]) => value > (RUFF_CEILINGS[key] ?? 0))), {});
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
  const cargo = readRepoText('Cargo.toml');
  for (const lint of CLIPPY_LINTS) assert.match(cargo, new RegExp(`^${lint} = "deny"$`, 'm'));
  const clippy = readRepoText('clippy.toml');
  assert.ok(integerSetting(clippy, 'excessive-nesting-threshold') <= 3);
  assert.ok(integerSetting(clippy, 'cognitive-complexity-threshold') <= 10);
}

const ciRuns = (): Set<string> => new Set(workflowSteps(readWorkflow('test.yml')).flatMap(step => (step.run === undefined ? [] : [strip(step.run)])));

test('lint comments keeps only todo', context => {
  assertNoCommentIsMarkedToStay();
  assert.match(readRepoText('.uncomment.toml'), UNCOMMENT_KEEPS_ONLY_TODO);
  if (!HAS_UV) {
    context.skip('uv runs the Python dev tools (make deps)');
    return;
  }
  assert.deepEqual(flaggedComments().sort(), FLAGGED, 'a lint-disable, type or noqa directive is a comment too');
});

test('nesting and else after return are errors in every language', () => {
  assertRuffRefusesNesting();
  assertOxlintRefusesNesting();
  assertClippyRefusesNesting();
});

test('pre commit and ci run the same gates', () => {
  const preCommit = readRepoText('.githooks/pre-commit');
  assert.ok(preCommit.includes('make lint-comments COMMENT_SCOPE=--staged'));
  assert.ok(preCommit.includes('make lint-py PY_FILES="$PY_STAGED"'));
  assert.ok(preCommit.includes('make lint-js JS_FILES="$JS_STAGED"'));
  const runs = ciRuns();
  assert.deepEqual(['make lint-comments', 'make lint-py', 'make lint-js'].filter(run => !runs.has(run)), []);
});

const MAKE_RUNS_THE_NODE_TESTS: readonly (readonly [RegExp, string])[] = [
  [/^test: [^#]*\btest-node\b/m, 'make test, so make ci, runs the Node CLI tests'],
  [/^test-node: .*## .+\n\tnode --test \$\(NODE_TESTS\)$/m, 'a file list, since Node 22 and 24 read a directory as a module'],
  [/^NODE_TESTS := \$\(wildcard tests\/node\/\*\.test\.js tests\/node\/\*\.test\.ts\)$/m, 'JavaScript and TypeScript tests, listed only when they exist'],
  [/^JS_FILES \?= .*\bpackages\/cli\/cli packages\/cli\/bin scripts tests\/node$/m, 'the Node dev scripts are linted too'],
];

function assertPreCommitRunsAndLintsTheNodeSources(): void {
  const preCommit = readRepoText('.githooks/pre-commit');
  assert.ok(preCommit.includes('make test-node'));
  assert.ok(preCommit.includes('packages/cli/(studio/js|src|cli|bin)|scripts|tests/node'), 'the readable sources are linted, never the minified assets');
  assert.ok(preCommit.includes('|scripts/*.js|'), 'a staged dev script runs the Node tests');
}

test('make ci pre commit and ci run the node cli tests and lint its sources issue 132', () => {
  const make = readRepoText('Makefile');
  for (const [pattern, why] of MAKE_RUNS_THE_NODE_TESTS) assert.match(make, pattern, why);
  assert.ok(fs.statSync(`${REPO}/tests/node/parity.test.js`).isFile(), 'the golden outcomes of the CLI');
  assert.ok(ciRuns().has('make test-node'));
  assertPreCommitRunsAndLintsTheNodeSources();
});
