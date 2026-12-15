import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { REPO } from './run.js';

const OXLINT = `${REPO}/node_modules/.bin/oxlint`;
const TSC = `${REPO}/node_modules/.bin/tsc`;
const FIXTURES = 'tests/fixtures/lint';
const NEEDS_DEPS = !fs.existsSync(OXLINT) && 'make deps installs oxlint, oxlint-tsgolint and typescript';

const TYPESCRIPT_RULES = {
  'rules/explicit-any.ts': ['typescript(no-explicit-any)'],
  'rules/as-assertion.ts': ['typescript(consistent-type-assertions)'],
  'rules/as-narrowing-assertion.ts': ['typescript(consistent-type-assertions)', 'typescript(no-unsafe-type-assertion)'],
  'rules/angle-bracket-assertion.ts': ['typescript(consistent-type-assertions)'],
  'rules/double-assertion.ts': ['typescript(consistent-type-assertions)', 'typescript(no-unsafe-type-assertion)'],
  'rules/non-null-assertion.ts': ['typescript(no-non-null-assertion)'],
  'rules/ts-ignore.ts': ['typescript(ban-ts-comment)'],
  'rules/ts-expect-error.ts': ['typescript(ban-ts-comment)'],
  'rules/ts-nocheck.ts': ['typescript(ban-ts-comment)'],
  'rules/ts-check.ts': ['typescript(ban-ts-comment)'],
  'rules/explicit-module-boundary-types.ts': ['typescript(explicit-module-boundary-types)'],
  'rules/json-parse.ts': ['eslint(no-restricted-properties)'],
  'rules/storage-global.ts': ['eslint(no-restricted-globals)'],
  'rules/storage-property.ts': ['eslint(no-restricted-properties)'],
  'rules/process-argv.ts': ['eslint(no-restricted-properties)'],
  'rules/process-env.ts': ['eslint(no-restricted-properties)'],
  'rules/tauri-ipc.ts': ['eslint(no-restricted-properties)'],
  'rules/schemas/unsafe-assignment.ts': ['typescript(no-unsafe-assignment)'],
  'rules/schemas/unsafe-member-access.ts': ['typescript(no-unsafe-member-access)'],
  'rules/schemas/unsafe-call.ts': ['typescript(no-unsafe-call)'],
  'rules/schemas/unsafe-argument.ts': ['typescript(no-unsafe-argument)'],
  'rules/schemas/unsafe-return.ts': ['typescript(no-unsafe-return)'],
  'rules/unsafe-function-type.ts': ['typescript(no-unsafe-function-type)'],
  'rules/unsafe-declaration-merging.ts': ['typescript(no-unsafe-declaration-merging)'],
  'rules/unsafe-enum-comparison.ts': ['typescript(no-unsafe-enum-comparison)'],
  'rules/unsafe-unary-minus.ts': ['typescript(no-unsafe-unary-minus)'],
  'rules/max-lines-per-function.ts': ['eslint(max-lines-per-function)'],
  'rules/max-statements.ts': ['eslint(max-statements)'],
  'rules/max-params.ts': ['eslint(max-params)'],
  'rules/max-lines.ts': ['eslint(max-lines)'],
  'rules/id-length.ts': ['eslint(id-length)'],
  'rules/id-denylist.ts': ['eslint(id-denylist)'],
  'rules/id-length-two-letters.ts': ['eslint(id-length)'],
  'rules/id-denylist-abbreviation.ts': ['eslint(id-denylist)'],
  'rules/no-negated-condition.ts': ['eslint(no-negated-condition)'],
  'rules/no-nested-ternary.ts': ['eslint(no-nested-ternary)'],
  'rules/cycle-first.ts': ['import(no-cycle)'],
  'rules/cycle-second.ts': ['import(no-cycle)'],
};

const JAVASCRIPT_RULES = {
  'js/no-negated-condition.js': ['eslint(no-negated-condition)'],
  'js/no-nested-ternary.js': ['eslint(no-nested-ternary)'],
  'js/max-lines-per-function.js': ['eslint(max-lines-per-function)'],
  'js/cycle-first.js': ['import(no-cycle)'],
  'js/cycle-second.js': ['import(no-cycle)'],
};

const LAYER_RULES = {
  'packages/cli/src/imports-a-module.js': ['eslint(no-restricted-imports)'],
  'packages/cli/src/schemas/imports-a-page-module.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-node-built-in.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-the-cli.js': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-script.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-dependency.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/reads-local-storage.ts': ['eslint(no-restricted-globals)'],
  'packages/cli/cli/imports-a-script.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-a-test.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-an-app.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-a-dependency.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-dynamically.js': ['eslint(no-restricted-imports)'],
  'packages/cli/bin/imports-a-script.js': ['eslint(no-restricted-imports)'],
  'scripts/imports-a-test.ts': ['eslint(no-restricted-imports)'],
  'scripts/imports-an-app.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-zod-around-the-layer.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/schemas/imports-inside-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/schemas/imports-the-cli.ts': ['eslint(no-restricted-imports)'],
  'scripts/imports-zod.js': ['eslint(no-restricted-imports)'],
};

const ZOD_ONLY_IN_SCHEMAS = /^Zod is imported only by a CLI schema module/;

const COMPILER_OPTIONS = {
  'strict.ts': 'TS7006',
  'use-unknown-in-catch-variables.ts': 'TS18046',
  'no-unchecked-indexed-access.ts': 'TS2322',
  'exact-optional-property-types.ts': 'TS2375',
  'no-implicit-override.ts': 'TS4114',
  'no-implicit-returns.ts': 'TS7030',
  'no-fallthrough-cases-in-switch.ts': 'TS7029',
  'no-property-access-from-index-signature.ts': 'TS4111',
  'no-unused-locals.ts': 'TS6133',
  'no-unused-parameters.ts': 'TS6133',
  'allow-unreachable-code.ts': 'TS7027',
  'allow-unused-labels.ts': 'TS7028',
  'erasable-syntax-only.ts': 'TS1294',
  'verbatim-module-syntax.ts': 'TS1484',
};

const TYPE_PREDICATE = /\)\s*:\s*(?:asserts\s+[\w$]+|[\w$]+\s+is\s)/;
const JSON_BUT_STRINGIFY = /\bJSON\b(?!\s*\.\s*stringify\b)/;
const IMPORT_THE_RULES_CANNOT_SEE = /\bimport\s*\(\s*(?!['"])|\brequire\s*\(|\bcreateRequire\b/;
const LINT_OR_TYPE_DIRECTIVE = /\b(?:eslint|oxlint)-(?:disable|enable)\b|@ts-(?:ignore|expect-error|nocheck|check)\b/;
const LOOP_LETTER_BOUND_OUTSIDE_A_FOR_HEADER = /(?<!\bfor\s*\(\s*)\b(?:let|const|var)\s+[ij]\b|\(([^()]*[(,]\s*)?[ij]\s*(?::[^,()]+)?[,)][^()]*\)?\s*(?::[^=]+)?=>|\bfunction\b[^(]*\([^)]*\b[ij]\b\s*[,:)]|(?<![\w$.])[ij]\s*=>/;
const UNDERSCORE_TOKEN = /(?<![\w$.])_(?![\w$])/g;
const UNDERSCORE_AS_A_PARAMETER = /[(,[]\s*$/;
const UNDERSCORE_END_OF_A_PARAMETER = /^\s*[,):\]]/;
const underscoreReadAsAValue = {
  test: source => [...source.matchAll(UNDERSCORE_TOKEN)].some(({ index }) => {
    const before = source.slice(0, index), after = source.slice(index + 1);
    return !(UNDERSCORE_AS_A_PARAMETER.test(before) && UNDERSCORE_END_OF_A_PARAMETER.test(after));
  }),
};
const isTypeScriptOutsideSchemas = rel => rel.endsWith('.ts') && !rel.split('/').includes('schemas');
const anySource = () => true;
const runsInTheBrowser = rel => /(?:^|\/)packages\/cli\/(?:studio\/js|src)\//.test(rel);
const NODE_GLOBAL = /(?<![\w$.'"`])(?:process|Buffer|require|__dirname|__filename|global|setImmediate)(?![\w$])/;
const isTypeScript = rel => rel.endsWith('.ts');
const isShippedOrScript = rel => !rel.startsWith('tests/');
const MESSAGE_EVENT = /addEventListener\(\s*['"`]message['"`]|\bonmessage\b/;

const SCANS = [
  { finding: 'type predicate outside schemas', appliesTo: isTypeScriptOutsideSchemas, pattern: TYPE_PREDICATE },
  { finding: 'JSON outside schemas', appliesTo: isTypeScriptOutsideSchemas, pattern: JSON_BUT_STRINGIFY },
  { finding: '`_` read as a value', appliesTo: isTypeScript, pattern: underscoreReadAsAValue },
  { finding: '`i` or `j` bound outside a for header', appliesTo: isTypeScript, pattern: LOOP_LETTER_BOUND_OUTSIDE_A_FOR_HEADER },
  { finding: 'a Node global in code that runs in the browser', appliesTo: runsInTheBrowser, pattern: NODE_GLOBAL },
  { finding: 'a message event outside schemas', appliesTo: isTypeScriptOutsideSchemas, pattern: MESSAGE_EVENT },
  { finding: 'an import the lint cannot see', appliesTo: isShippedOrScript, pattern: IMPORT_THE_RULES_CANNOT_SEE },
  { finding: 'a lint or type directive, which a TODO would keep past make lint-comments', appliesTo: anySource, pattern: LINT_OR_TYPE_DIRECTIVE },
];

function fixturesUnder(dir) {
  return fs.readdirSync(`${REPO}/${FIXTURES}/${dir}`, { recursive: true }).map(String).filter(name => /\.[jt]s$/.test(name)).map(name => `${dir}/${name}`);
}

function lintedCodes(dirs) {
  const argv = ['-c', '.oxlintrc.json', '--disable-nested-config', '--type-aware', '-f', 'json', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const run = spawnSync(OXLINT, argv, { cwd: REPO, encoding: 'utf-8' });
  const codes = {};
  for (const { filename, code } of JSON.parse(run.stdout).diagnostics) {
    const rel = filename.replace(`${FIXTURES}/`, '');
    codes[rel] = [...new Set([...(codes[rel] ?? []), code])].sort();
  }
  return codes;
}

function assertEachBadSampleFiresItsRulesAndNothingElseFires(dirs, expected) {
  const codes = lintedCodes(dirs);
  const sorted = Object.fromEntries(Object.entries(expected).map(([rel, rules]) => [rel, [...rules].sort()]));
  assert.deepEqual(codes, sorted);
  const good = dirs.flatMap(fixturesUnder).filter(rel => !(rel in expected));
  assert.ok(good.length > 0, `${dirs} hold good samples too`);
}

test('every typescript rule fires on its bad sample and nothing fires on the good ones', { skip: NEEDS_DEPS }, () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['rules'], TYPESCRIPT_RULES);
  assert.ok(fixturesUnder('rules').includes('rules/good.ts'), 'as const, satisfies and typeof narrowing stay allowed');
});

test('javascript gets the readability rules now and the size and naming rules only when ported', { skip: NEEDS_DEPS }, () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['js'], JAVASCRIPT_RULES);
  assert.ok(fixturesUnder('js').includes('js/good.js'), 'four parameters, eleven statements and JSON.parse still pass in JavaScript');
});

test('no import crosses a layer boundary, in javascript and typescript', { skip: NEEDS_DEPS }, () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['packages', 'scripts'], LAYER_RULES);
});

function zodRefusals(dirs) {
  const argv = ['-c', '.oxlintrc.json', '--disable-nested-config', '-f', 'json', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const { diagnostics } = JSON.parse(spawnSync(OXLINT, argv, { cwd: REPO, encoding: 'utf-8' }).stdout);
  return [...new Set(diagnostics.filter(({ help, message }) => ZOD_ONLY_IN_SCHEMAS.test(help ?? message)).map(({ filename }) => filename.replace(`${FIXTURES}/`, '')))].sort();
}

test('zod is pinned exactly, vendored into packages/cli/vendor/zod, and imported only by a cli schema module, from its entry', { skip: NEEDS_DEPS }, () => {
  assert.match(JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies.zod ?? '', /^\d+\.\d+\.\d+$/, 'zod is pinned to one exact version');
  assert.deepEqual(zodRefusals(['packages', 'scripts']), [
    'packages/cli/cli/imports-a-dependency.js',
    'packages/cli/cli/imports-zod-around-the-layer.ts',
    'packages/cli/cli/imports-zod.ts',
    'packages/cli/studio/js/imports-a-dependency.ts',
    'packages/cli/studio/js/imports-zod.ts',
    'scripts/imports-zod.js',
  ], 'every layer refuses Zod by its own rule, even where the layer lets ../packages/ or ./ through');
  assert.ok(fixturesUnder('packages').includes('packages/cli/cli/schemas/reads-with-zod.ts'), 'a CLI schema module imports ../../vendor/zod/index.js');
  assert.ok(!('packages/cli/cli/schemas/reads-with-zod.ts' in LAYER_RULES));
  assert.ok(fs.existsSync(`${REPO}/packages/cli/vendor/zod/index.js`) && fs.existsSync(`${REPO}/packages/cli/vendor/zod/index.d.ts`), 'make build vendors the code and the types');
});

test('the tsconfig strictness options each refuse their bad sample', { skip: NEEDS_DEPS }, () => {
  const run = spawnSync(TSC, ['-p', `${FIXTURES}/tsc/tsconfig.json`, '--pretty', 'false'], { cwd: REPO, encoding: 'utf-8' });
  const found = [...run.stdout.matchAll(/^tests\/fixtures\/lint\/tsc\/([\w.-]+)\(\d+,\d+\): error (TS\d+):/gm)].map(([, file, code]) => [file, code]);
  assert.deepEqual(Object.fromEntries(found), COMPILER_OPTIONS, run.stdout);
  assert.equal(found.length, Object.keys(COMPILER_OPTIONS).length, run.stdout);
  assert.ok(fs.existsSync(`${REPO}/${FIXTURES}/tsc/good.ts`));
  const extended = JSON.parse(fs.readFileSync(`${REPO}/${FIXTURES}/tsc/tsconfig.json`, 'utf-8'));
  assert.deepEqual(Object.keys(extended).sort(), ['extends', 'include'], 'the samples are checked with the root tsconfig.json alone');
});

function scanFindings(rel, source) {
  return SCANS.filter(scan => scan.appliesTo(rel) && scan.pattern.test(source)).map(scan => scan.finding);
}

function scanFindingsOfFile(rel) {
  return scanFindings(rel, fs.readFileSync(`${REPO}/${rel}`, 'utf-8')).map(finding => `${rel}: ${finding}`);
}

const SCAN_SAMPLES = {
  'packages/cli/cli/hand-written-type-predicate.ts': ['type predicate outside schemas'],
  'packages/cli/cli/hand-written-assertion-function.ts': ['type predicate outside schemas'],
  'packages/cli/cli/requires-a-module.js': ['an import the lint cannot see'],
  'packages/cli/cli/imports-a-computed-name.js': ['an import the lint cannot see'],
  'packages/cli/cli/imports-dynamically.js': [],
  'packages/cli/cli/todo-disable-directive.ts': ['a lint or type directive, which a TODO would keep past make lint-comments'],
  'rules/json-parse.ts': ['JSON outside schemas'],
  'packages/cli/studio/js/reads-a-node-global.ts': ['a Node global in code that runs in the browser'],
  'packages/cli/src/reads-a-node-global.js': ['a Node global in code that runs in the browser'],
  'rules/message-event.ts': ['a message event outside schemas'],
  'rules/underscore-used.ts': ['`_` read as a value'],
  'rules/id-length-loop-letter.ts': ['`i` or `j` bound outside a for header'],
  'packages/cli/schemas/settings.ts': [],
  'packages/cli/studio/js/schemas/settings.ts': [],
  'rules/good.ts': [],
};

test('hand-written type predicates and JSON parsing live in schema modules, and no require or lint directive gets past the rules', () => {
  for (const [rel, expected] of Object.entries(SCAN_SAMPLES)) {
    assert.deepEqual(scanFindings(rel, fs.readFileSync(`${REPO}/${FIXTURES}/${rel}`, 'utf-8')), expected, rel);
  }
  assert.match(fs.readFileSync(`${REPO}/${FIXTURES}/packages/cli/schemas/settings.ts`, 'utf-8'), TYPE_PREDICATE, 'the schema sample is exempt by its path');
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'packages/cli', 'scripts', 'tests/node', '*.ts'], { cwd: REPO, encoding: 'utf-8' });
  const sources = listed.stdout.split('\n').filter(rel => /\.[jt]s$/.test(rel) && !rel.startsWith(`${FIXTURES}/`) && !rel.startsWith('packages/cli/vendor/'));
  assert.ok(sources.length > 30, sources.join(', '));
  const found = sources.flatMap(scanFindingsOfFile);
  assert.deepEqual(found, []);
  const everyFile = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf-8' }).stdout.split('\n');
  assert.deepEqual(everyFile.filter(rel => /\.(?:[cm][jt]s|[jt]sx)$/.test(rel)), [], 'code is .js or .ts, which the rules and tsconfig.json match');
});

test('make lint, make ci and pre-commit run the type-aware lint and the type check', () => {
  const make = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  assert.match(make, /^lint: [^#]*\blint-js typecheck\b/m);
  assert.match(make, /^\t\$\(OXLINT\) --type-aware --disable-nested-config --deny-warnings \$\(JS_FILES\)$/m, 'a nested .oxlintrc.json cannot switch the rules off');
  assert.match(make, /^typecheck: .*## .+\n\t@if \[ -z "\$\(TS_SOURCES\)" \]; .*\n\t\$\(TSC\) -p tsconfig\.json$/m);
  const include = JSON.parse(fs.readFileSync(`${REPO}/tsconfig.json`, 'utf-8')).include;
  const pathspecs = [...make.match(/^TS_SOURCES = .*$/m)[0].matchAll(/'([^']+)'/g)].map(([, spec]) => spec.replace('*.ts', '**/*.ts'));
  assert.deepEqual(pathspecs, include, 'make typecheck looks where tsconfig.json includes');
  const preCommit = fs.readFileSync(`${REPO}/.githooks/pre-commit`, 'utf-8');
  assert.match(preCommit, /\*\.ts\|tsconfig\.json\|package\.json\|pnpm-lock\.yaml\)\n\s+HAS_TS=1/);
  assert.match(preCommit, /if \[ "\$HAS_TS" -eq 1 \]; then\n\s+echo .*\n\s+make typecheck\n/);
  const workflow = fs.readFileSync(`${REPO}/.github/workflows/test.yml`, 'utf-8');
  assert.match(workflow, /^\s+run: make typecheck$/m);
  const pinned = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies;
  for (const tool of ['oxlint', 'oxlint-tsgolint', 'typescript']) assert.match(pinned[tool] ?? '', /^\d+\.\d+\.\d+$/, `${tool} is pinned to one exact version`);
});
