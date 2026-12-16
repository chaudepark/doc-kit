import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'vitest';
import { FIXTURES, OXLINT, type RulesBySample, TSC, fixturesUnder, repoText, sortedRules } from './code-rules-samples.ts';
import { REPO } from './run.ts';
import { jsonKeys, oxlintDiagnostics, tsconfigInclude } from './schemas/lint-reports.ts';
import { packageManifest } from './schemas/repository-json.ts';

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

const COMPILER_OPTIONS: Readonly<Record<string, string>> = {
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

const fixtureRel = (filename: string): string => filename.replace(`${FIXTURES}/`, '');

function lintedCodes(dirs: readonly string[]): Record<string, string[]> {
  const argv = ['-c', '.oxlintrc.json', '--disable-nested-config', '--type-aware', '-f', 'json', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const run = spawnSync(OXLINT, argv, { cwd: REPO, encoding: 'utf-8' });
  const codes: Record<string, string[]> = {};
  for (const { filename, code } of oxlintDiagnostics(run.stdout)) {
    const rel = fixtureRel(filename);
    codes[rel] = [...new Set([...(codes[rel] ?? []), code])].sort();
  }
  return codes;
}

function assertEachBadSampleFiresItsRulesAndNothingElseFires(dirs: readonly string[], expected: RulesBySample): void {
  assert.deepEqual(lintedCodes(dirs), sortedRules(expected));
  const good = dirs.flatMap(fixturesUnder).filter(rel => !(rel in expected));
  assert.ok(good.length > 0, `${dirs.join(',')} hold good samples too`);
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

function zodRefusals(dirs: readonly string[]): string[] {
  const argv = ['-c', '.oxlintrc.json', '--disable-nested-config', '-f', 'json', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const diagnostics = oxlintDiagnostics(spawnSync(OXLINT, argv, { cwd: REPO, encoding: 'utf-8' }).stdout);
  return [...new Set(diagnostics.filter(({ help, message }) => ZOD_ONLY_IN_SCHEMAS.test(help ?? message)).map(({ filename }) => fixtureRel(filename)))].sort();
}

test.skipIf(NEEDS_DEPS)('zod is pinned exactly, vendored into packages/cli/vendor/zod, and imported only by a cli schema module, from its entry', () => {
  assert.match(packageManifest(repoText('package.json')).devDependencies['zod'] ?? '', /^\d+\.\d+\.\d+$/, 'zod is pinned to one exact version');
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

const compilerErrors = (stdout: string): Array<[string, string]> =>
  [...stdout.matchAll(/^tests\/fixtures\/lint\/tsc\/(?<file>[\w.-]+)\(\d+,\d+\): error (?<code>TS\d+):/gm)].map(found => [found.groups?.['file'] ?? '', found.groups?.['code'] ?? '']);

test.skipIf(NEEDS_DEPS)('the tsconfig strictness options each refuse their bad sample', () => {
  const run = spawnSync(TSC, ['-p', `${FIXTURES}/tsc/tsconfig.json`, '--pretty', 'false'], { cwd: REPO, encoding: 'utf-8' });
  const found = compilerErrors(run.stdout);
  assert.deepEqual(Object.fromEntries(found), COMPILER_OPTIONS, run.stdout);
  assert.equal(found.length, Object.keys(COMPILER_OPTIONS).length, run.stdout);
  assert.ok(fs.existsSync(`${REPO}/${FIXTURES}/tsc/good.ts`));
  assert.deepEqual(jsonKeys(repoText(`${FIXTURES}/tsc/tsconfig.json`), 'the samples tsconfig.json').sort(), ['extends', 'include'], 'the samples are checked with the root tsconfig.json alone');
});

test('code is .js or .ts only, which the rules and tsconfig.json match', () => {
  const everyFile = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf-8' }).stdout.split('\n');
  assert.deepEqual(everyFile.filter(rel => /\.(?:[cm][jt]s|[jt]sx)$/.test(rel)), []);
});

function typecheckPathspecs(make: string): string[] {
  const sources = /^TS_SOURCES = .*$/m.exec(make)?.[0] ?? '';
  return [...sources.matchAll(/'(?<spec>[^']+)'/g)].map(found => (found.groups?.['spec'] ?? '').replace('*.ts', '**/*.ts'));
}

function assertThePinnedToolchain(): void {
  const pinned = packageManifest(repoText('package.json')).devDependencies;
  for (const tool of ['oxlint', 'oxlint-tsgolint', 'eslint', 'typescript-eslint', 'eslint-plugin-unicorn']) assert.match(pinned[tool] ?? '', /^\d+\.\d+\.\d+$/, `${tool} is pinned to one exact version`);
  assert.match(pinned['typescript7'] ?? '', /^npm:typescript@7\.\d+\.\d+$/, 'tsc is TypeScript 7, pinned to one exact version');
  assert.match(pinned['typescript'] ?? '', /^npm:@typescript\/typescript6@6\.\d+\.\d+$/, "the typescript package typescript-eslint parses with is TypeScript 6's API, pinned to one exact version");
}

test('make lint, make ci and pre-commit run the type-aware lint and the type check', () => {
  const make = repoText('Makefile');
  assert.match(make, /^lint: [^#]*\blint-js typecheck\b/m);
  assert.match(make, /^\t\$\(OXLINT\) --type-aware --disable-nested-config --deny-warnings \$\(JS_FILES\)$/m, 'a nested .oxlintrc.json cannot switch the rules off');
  assert.match(make, /^typecheck: .*## .+\n\t@if \[ -z "\$\(TS_SOURCES\)" \]; .*\n\t\$\(TSC\) -p tsconfig\.json$/m);
  assert.deepEqual(typecheckPathspecs(make), tsconfigInclude(repoText('tsconfig.json')), 'make typecheck looks where tsconfig.json includes');
  const preCommit = repoText('.githooks/pre-commit');
  assert.match(preCommit, /\*\.ts\|tsconfig\.json\|package\.json\|pnpm-lock\.yaml\)\n\s+HAS_TS=1/);
  assert.match(preCommit, /if \[ "\$HAS_TS" -eq 1 \]; then\n\s+echo .*\n\s+make typecheck\n/);
  assert.match(repoText('.github/workflows/test.yml'), /^\s+run: make typecheck$/m);
  assertThePinnedToolchain();
});
