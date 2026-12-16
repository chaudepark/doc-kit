import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { REPO } from './run.ts';

const OXLINT = `${REPO}/node_modules/.bin/oxlint`;
const ESLINT = `${REPO}/node_modules/.bin/eslint`;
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
  'rules/ts-ignore.ts': ['typescript(ban-ts-comment)', 'eslint(no-warning-comments)'],
  'rules/ts-expect-error.ts': ['typescript(ban-ts-comment)', 'eslint(no-warning-comments)'],
  'rules/ts-nocheck.ts': ['typescript(ban-ts-comment)', 'eslint(no-warning-comments)'],
  'rules/ts-check.ts': ['typescript(ban-ts-comment)', 'eslint(no-warning-comments)'],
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
  'rules/id-length-type-parameter.ts': ['eslint(id-length)'],
  'rules/shorthand-default-name.ts': ['eslint(id-length)'],
  'rules/global-object-destructured.ts': ['eslint(no-restricted-properties)'],
  'rules/process-alias.ts': ['eslint(no-restricted-properties)'],
  'rules/return-only-type-parameter.ts': ['typescript(no-unnecessary-type-parameters)'],
  'rules/hex-escape.ts': ['unicorn(no-hex-escape)'],
  'rules/eval.ts': ['eslint(no-eval)'],
  'rules/new-function.ts': ['eslint(no-new-func)'],
};

const JAVASCRIPT_RULES = {
  'js/no-negated-condition.js': ['eslint(no-negated-condition)'],
  'js/no-nested-ternary.js': ['eslint(no-nested-ternary)'],
  'js/max-lines-per-function.js': ['eslint(max-lines-per-function)'],
  'js/cycle-first.js': ['import(no-cycle)'],
  'js/cycle-second.js': ['import(no-cycle)'],
  'js/eval.js': ['eslint(no-eval)'],
  'js/todo-type-directive.js': ['eslint(no-warning-comments)'],
};

const LAYER_RULES = {
  'apps/web/imports-a-script.ts': ['eslint(no-restricted-imports)'],
  'apps/web/reads-a-node-global.ts': ['eslint(no-restricted-globals)'],
  'apps/web/reads-local-storage.ts': ['eslint(no-restricted-globals)'],
  'packages/cli/src/imports-a-module.js': ['eslint(no-restricted-imports)'],
  'packages/cli/src/schemas/imports-a-page-module.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-node-built-in.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-the-cli.js': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-script.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-a-dependency.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-inside-a-vendored-library.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/reads-local-storage.ts': ['eslint(no-restricted-globals)'],
  'packages/cli/studio/js/reads-a-node-global.ts': ['eslint(no-restricted-globals)'],
  'packages/cli/src/reads-a-node-global.js': ['eslint(no-restricted-globals)'],
  'packages/cli/cli/todo-disable-directive.ts': ['eslint(no-warning-comments)'],
  'packages/cli/cli/imports-a-script.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-a-test.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-an-app.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-a-dependency.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-dynamically.js': ['eslint(no-restricted-imports)'],
  'packages/cli/bin/imports-a-script.js': ['eslint(no-restricted-imports)'],
  'scripts/imports-a-test.ts': ['eslint(no-restricted-imports)'],
  'scripts/imports-an-app.js': ['eslint(no-restricted-imports)'],
  'scripts/imports-a-dependency.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-zod-around-the-layer.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/studio/js/imports-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/schemas/imports-inside-zod.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/schemas/imports-the-cli.ts': ['eslint(no-restricted-imports)'],
  'scripts/imports-zod.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/requires-a-module.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-https-before-a-comment.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/re-exports-a-network-module.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-dns-dynamically.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/imports-http-outside-the-servers.js': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/schemas/imports-a-network-module.ts': ['eslint(no-restricted-imports)'],
  'packages/cli/cli/aliases-fetch.js': ['eslint(no-restricted-globals)'],
  'packages/cli/cli/fetches-with-a-space.js': ['eslint(no-restricted-globals)'],
  'packages/cli/cli/fetches-through-globalthis.js': ['eslint(no-restricted-properties)'],
  'packages/cli/cli/opens-a-websocket.ts': ['eslint(no-restricted-globals)'],
  'packages/cli/studio/js/opens-an-event-stream.js': ['eslint(no-restricted-globals)'],
  'packages/cli/studio/js/sends-a-beacon.js': ['eslint(no-restricted-properties)'],
  'packages/cli/studio/js/fetches-through-the-window.ts': ['eslint(no-restricted-properties)'],
  'packages/cli/studio/js/schemas/sends-a-request.ts': ['eslint(no-restricted-globals)'],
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

test.skipIf(NEEDS_DEPS)('every typescript rule fires on its bad sample and nothing fires on the good ones', () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['rules'], TYPESCRIPT_RULES);
  assert.ok(fixturesUnder('rules').includes('rules/good.ts'), 'as const, satisfies and typeof narrowing stay allowed');
});

test.skipIf(NEEDS_DEPS)('javascript gets the readability rules now and the size and naming rules only when ported', () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['js'], JAVASCRIPT_RULES);
  assert.ok(fixturesUnder('js').includes('js/good.js'), 'four parameters, eleven statements and JSON.parse still pass in JavaScript');
});

test.skipIf(NEEDS_DEPS)('no import crosses a layer boundary, in javascript and typescript', () => {
  assertEachBadSampleFiresItsRulesAndNothingElseFires(['apps', 'packages', 'scripts'], LAYER_RULES);
});

function zodRefusals(dirs) {
  const argv = ['-c', '.oxlintrc.json', '--disable-nested-config', '-f', 'json', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const { diagnostics } = JSON.parse(spawnSync(OXLINT, argv, { cwd: REPO, encoding: 'utf-8' }).stdout);
  return [...new Set(diagnostics.filter(({ help, message }) => ZOD_ONLY_IN_SCHEMAS.test(help ?? message)).map(({ filename }) => filename.replace(`${FIXTURES}/`, '')))].sort();
}

test.skipIf(NEEDS_DEPS)('zod is pinned exactly, vendored into packages/cli/vendor/zod, and imported only by a cli schema module, from its entry', () => {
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

test.skipIf(NEEDS_DEPS)('the tsconfig strictness options each refuse their bad sample', () => {
  const run = spawnSync(TSC, ['-p', `${FIXTURES}/tsc/tsconfig.json`, '--pretty', 'false'], { cwd: REPO, encoding: 'utf-8' });
  const found = [...run.stdout.matchAll(/^tests\/fixtures\/lint\/tsc\/([\w.-]+)\(\d+,\d+\): error (TS\d+):/gm)].map(([, file, code]) => [file, code]);
  assert.deepEqual(Object.fromEntries(found), COMPILER_OPTIONS, run.stdout);
  assert.equal(found.length, Object.keys(COMPILER_OPTIONS).length, run.stdout);
  assert.ok(fs.existsSync(`${REPO}/${FIXTURES}/tsc/good.ts`));
  const extended = JSON.parse(fs.readFileSync(`${REPO}/${FIXTURES}/tsc/tsconfig.json`, 'utf-8'));
  assert.deepEqual(Object.keys(extended).sort(), ['extends', 'include'], 'the samples are checked with the root tsconfig.json alone');
});

const SELECTOR_KEY = /^\[([\w-]+)\] /;

const ESLINT_RULES = {
  'rules/shorthand-name.ts': ['names/no-restricted-syntax[shorthand-name]'],
  'rules/shorthand-default-name.ts': ['names/no-restricted-syntax[shorthand-default-name]'],
  'rules/imported-name.ts': ['names/no-restricted-syntax[imported-name]'],
  'rules/label-name.ts': ['names/no-restricted-syntax[label-name]'],
  'rules/method-name.ts': ['names/no-restricted-syntax[method-name]'],
  'rules/loop-letter-parameter.ts': ['names/no-restricted-syntax[loop-letter-parameter]'],
  'rules/id-length-loop-letter.ts': ['names/no-restricted-syntax[loop-letter-variable]'],
  'rules/loop-letter-pattern.ts': ['names/no-restricted-syntax[loop-letter-pattern]'],
  'rules/underscore-used.ts': ['names/no-restricted-syntax[underscore]'],
  'rules/rest-pattern.ts': ['names/no-restricted-syntax[rest-pattern]'],
  'rules/id-denylist-abbreviation.ts': ['unicorn/name-replacements'],
  'rules/abbreviation-inside-a-name.ts': ['unicorn/name-replacements'],
  'rules/abbreviated-cfg.ts': ['unicorn/name-replacements'],
  'rules/hex-escape.ts': ['unicorn/prefer-literal-ascii'],
  'rules/unicode-escape.ts': ['unicorn/prefer-literal-ascii'],
  'rules/template-escape.ts': ['unicorn/prefer-literal-ascii'],
  'rules/regex-escape.ts': ['escapes/no-restricted-syntax[regex-printable-escape]'],
  'rules/overload.ts': ['declared-types/no-restricted-syntax[overload]'],
  'rules/method-overload.ts': ['declared-types/no-restricted-syntax[method-overload]'],
  'rules/call-signature-overload.ts': ['declared-types/no-restricted-syntax[call-signature-overload]'],
  'rules/ambient-declaration.ts': ['declared-types/no-restricted-syntax[ambient-declaration]'],
  'rules/declare-global.ts': ['declared-types/no-restricted-syntax[ambient-declaration]', 'declared-types/no-restricted-syntax[declare-global]'],
  'rules/definite-assignment.ts': ['declared-types/no-restricted-syntax[definite-assignment]'],
  'rules/dom-query-type-argument.ts': ['declared-types/no-restricted-syntax[dom-query-type-argument]'],
  'packages/cli/cli/hand-written-type-predicate.ts': ['outside-values/no-restricted-syntax[type-predicate]'],
  'packages/cli/cli/hand-written-assertion-function.ts': ['outside-values/no-restricted-syntax[type-predicate]'],
  'rules/json-parse.ts': ['outside-values/no-restricted-syntax[json-member]'],
  'rules/json-alias.ts': ['outside-values/no-restricted-syntax[json-value]'],
  'rules/global-object-alias.ts': ['outside-values/no-restricted-syntax[global-object]'],
  'rules/global-object-destructured.ts': ['outside-values/no-restricted-syntax[global-object]'],
  'rules/global-object-reflect.ts': ['outside-values/no-restricted-syntax[global-object]'],
  'rules/global-object-index.ts': ['outside-values/no-restricted-syntax[global-object-index]', 'outside-values/no-restricted-syntax[global-object]'],
  'rules/global-object-member.ts': ['outside-values/no-restricted-syntax[global-object-member]'],
  'rules/storage-property.ts': ['outside-values/no-restricted-syntax[global-object-member]'],
  'rules/tauri-ipc.ts': ['outside-values/no-restricted-syntax[global-object-member]'],
  'rules/window-name.ts': ['outside-values/no-restricted-syntax[global-object-member]'],
  'rules/default-view.ts': ['outside-values/no-restricted-syntax[default-view]'],
  'rules/outside-key.ts': ['outside-values/no-restricted-syntax[outside-key]'],
  'rules/template-key.ts': ['outside-values/no-restricted-syntax[template-key]'],
  'rules/process-alias.ts': ['outside-values/no-restricted-syntax[process-alias]'],
  'rules/process-passed.ts': ['outside-values/no-restricted-syntax[process-passed]'],
  'rules/process-argv.ts': ['outside-values/no-restricted-syntax[process-member]'],
  'rules/process-env.ts': ['outside-values/no-restricted-syntax[process-member]'],
  'rules/process-computed.ts': ['outside-values/no-restricted-syntax[process-member]'],
  'rules/process-import.ts': ['outside-values/no-restricted-syntax[process-import]'],
  'rules/message-event.ts': ['outside-values/no-restricted-syntax[outside-event]'],
  'rules/storage-event.ts': ['outside-values/no-restricted-syntax[outside-event]'],
  'rules/message-handler.ts': ['outside-values/no-restricted-syntax[outside-event-handler]'],
  'rules/location-hash.ts': ['outside-values/no-restricted-syntax[address]'],
  'rules/location-search.ts': ['outside-values/no-restricted-syntax[address]'],
  'rules/document-cookie.ts': ['outside-values/no-restricted-syntax[cookie]'],
  'packages/cli/src/reads-a-node-global-through-globalthis.ts': ['browser/no-restricted-syntax[node-global-member]', 'outside-values/no-restricted-syntax[global-object-member]'],
  'packages/cli/studio/js/schemas/top-level-state.ts': ['studio-schemas/no-restricted-syntax[top-level]'],
  'packages/cli/cli/requires-by-name.js': ['hidden-imports/no-restricted-syntax[require]'],
  'packages/cli/cli/requires-a-module.js': ['hidden-imports/no-restricted-syntax[create-require]'],
  'packages/cli/cli/imports-a-computed-name.js': ['hidden-imports/no-restricted-syntax[computed-import]'],
  'packages/cli/studio/js/fetches-another-host.js': ['studio-network/no-restricted-syntax[fetch-address]'],
  'packages/cli/studio/js/fetches-a-built-address.js': ['studio-network/no-restricted-syntax[fetch-address]'],
  'packages/cli/studio/js/aliases-fetch.js': ['studio-network/no-restricted-syntax[fetch-alias]'],
  'packages/cli/studio/js/sets-a-source.js': ['studio-network/no-restricted-syntax[src-assignment]'],
  'packages/cli/studio/js/sets-a-source-attribute.js': ['studio-network/no-restricted-syntax[src-assignment]'],
  'packages/cli/studio/js/stores-an-unknown-key.js': ['studio-network/no-restricted-syntax[storage-key]'],
  'packages/cli/studio/js/stores-by-a-computed-key.js': ['studio-network/no-restricted-syntax[storage-key]'],
  'packages/cli/studio/js/aliases-storage.js': ['studio-network/no-restricted-syntax[storage-alias]'],
  'packages/cli/studio/js/aliases-storage-through-the-window.js': ['studio-network/no-restricted-syntax[storage-alias]'],
  'packages/cli/studio/js/aliases-the-store-method.js': ['studio-network/no-restricted-syntax[storage-alias]'],
  'packages/cli/studio/js/schemas/holds-a-constant.ts': ['studio-schemas/no-restricted-syntax[top-level]'],
  'packages/cli/studio/js/schemas/exports-in-place.ts': ['studio-schemas/no-restricted-syntax[top-level]'],
  'packages/cli/cli/listens-on-every-interface.js': ['cli-network/no-restricted-syntax[listen-loopback]'],
  'packages/cli/cli/listens-on-a-host-option.js': ['cli-network/no-restricted-syntax[listen-loopback]'],
  'packages/cli/cli/listens-on-a-wider-address.js': ['cli-network/no-restricted-syntax[loopback-address]'],
  'scripts/hooks/knows-a-contributor-tool.ts': ['git-hooks/no-restricted-syntax[contributor-tool]'],
  'scripts/hooks/names-a-contributor-tool.ts': ['git-hooks/no-restricted-syntax[contributor-tool]'],
  'packages/cli/studio/js/sets-markup-from-data.js': ['no-unsanitized/property'],
  'packages/cli/studio/js/inserts-markup-from-data.js': ['no-unsanitized/method'],
  'packages/cli/src/joins-markup-from-data.js': ['no-unsanitized/property'],
  'rules/implied-eval.ts': ['no-implied-eval'],
  'js/implied-eval.js': ['no-implied-eval'],
  'rules/arguments.ts': ['prefer-rest-params'],
};

const ESLINT_GOOD_SAMPLES = [
  'rules/good.ts',
  'rules/outside-words-as-data.ts',
  'rules/control-and-non-ascii-escapes.ts',
  'rules/ambient.d.ts',
  'rules/schemas/reads-outside.ts',
  'packages/cli/schemas/settings.ts',
  'packages/cli/studio/js/schemas/settings.ts',
  'packages/cli/cli/imports-dynamically.js',
  'packages/cli/cli/loopback-server.js',
  'packages/cli/studio/js/fetches-the-api.js',
  'packages/cli/studio/js/stores-a-setting.js',
  'packages/cli/studio/js/sets-escaped-markup.js',
  'scripts/hooks/names-the-gate.ts',
];

function eslintFindings(dirs) {
  const argv = ['--config', 'eslint.config.js', '--format', 'json', '--no-warn-ignored', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const run = spawnSync(ESLINT, argv, { cwd: REPO, encoding: 'utf-8' });
  const found = {};
  for (const { filePath, messages } of JSON.parse(run.stdout)) {
    const rel = path.relative(`${REPO}/${FIXTURES}`, filePath);
    const rules = messages.map(({ ruleId, message }) => (ruleId ? ruleId + (SELECTOR_KEY.test(message) ? `[${message.match(SELECTOR_KEY)[1]}]` : '') : `unparsed: ${message}`));
    if (rules.length) found[rel] = [...new Set(rules)].sort();
  }
  return found;
}

const selectorIds = ({ group, selectors }) => selectors.map(({ key }) => `${group}/no-restricted-syntax[${key}]`);

test.skipIf(!fs.existsSync(ESLINT) && 'make deps installs eslint')('eslint holds what oxlint cannot: each selector and rule fires on its bad sample, and nothing fires on the good ones', async () => {
  const sorted = Object.fromEntries(Object.entries(ESLINT_RULES).map(([rel, rules]) => [rel, [...rules].sort()]));
  assert.deepEqual(eslintFindings(['rules', 'js', 'packages', 'scripts']), sorted);
  const fixtures = ['rules', 'js', 'packages', 'scripts'].flatMap(fixturesUnder);
  for (const rel of ESLINT_GOOD_SAMPLES) assert.ok(fixtures.includes(rel) && !(rel in ESLINT_RULES), `${rel} is a good sample`);
  const { SELECTOR_GROUPS } = await import('../../eslint.config.js');
  const expected = new Set(Object.values(ESLINT_RULES).flat());
  const selectors = SELECTOR_GROUPS.flatMap(selectorIds);
  assert.deepEqual(selectors.filter(selector => !expected.has(selector)), [], 'every selector has a bad sample');
  assert.equal(new Set(selectors).size, selectors.length, 'selector keys are unique');
});

test('code is .js or .ts only, which the rules and tsconfig.json match', () => {
  const everyFile = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf-8' }).stdout.split('\n');
  assert.deepEqual(everyFile.filter(rel => /\.(?:[cm][jt]s|[jt]sx)$/.test(rel)), []);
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
  for (const tool of ['oxlint', 'oxlint-tsgolint', 'eslint', 'typescript-eslint', 'eslint-plugin-unicorn']) assert.match(pinned[tool] ?? '', /^\d+\.\d+\.\d+$/, `${tool} is pinned to one exact version`);
  assert.match(pinned.typescript7 ?? '', /^npm:typescript@7\.\d+\.\d+$/, 'tsc is TypeScript 7, pinned to one exact version');
  assert.match(pinned.typescript ?? '', /^npm:@typescript\/typescript6@6\.\d+\.\d+$/, "the typescript package typescript-eslint parses with is TypeScript 6's API, pinned to one exact version");
});

test.skipIf(!fs.existsSync(ESLINT) && 'make deps installs eslint')('make lint-js runs eslint after oxlint, with eslint.config.js alone and no inline configuration', async () => {
  const make = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  assert.match(make, /^\t\$\(OXLINT\) .*\$\(JS_FILES\)\n\t\$\(ESLINT\) --config eslint\.config\.js --max-warnings 0 --no-warn-ignored \$\(JS_FILES\)$/m, 'a nested eslint.config.js cannot switch the rules off');
  const preCommit = fs.readFileSync(`${REPO}/.githooks/pre-commit`, 'utf-8');
  assert.match(preCommit, /\|\.oxlintrc\.json\|eslint\.config\.js\|tsconfig\.json\)\n\s+HAS_JS_CONFIG=1/, 'a change to eslint.config.js lints everything');
  const { default: config } = await import('../../eslint.config.js');
  assert.deepEqual(config.filter(entry => entry.linterOptions).map(entry => entry.linterOptions.noInlineConfig), [true], 'an eslint-disable comment switches nothing off');
  const version = spawnSync(`${REPO}/node_modules/.bin/tsc`, ['--version'], { encoding: 'utf-8' }).stdout;
  assert.match(version, /^Version 7\./, 'make typecheck runs TypeScript 7');
});
