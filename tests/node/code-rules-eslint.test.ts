import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { ESLINT, FIXTURES, type RulesBySample, fixturesUnder, repoText, sortedRules } from './code-rules-samples.ts';
import { REPO } from './run.ts';
import { type EslintMessage, eslintResults } from './schemas/lint-reports.ts';

const NEEDS_ESLINT = !fs.existsSync(ESLINT) && 'make deps installs eslint';
const SELECTOR_KEY = /^\[(?<key>[\w-]+)\] /;

const ESLINT_RULES: RulesBySample = {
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

interface SelectorGroup {
  readonly group: string;
  readonly selectors: ReadonlyArray<{ readonly key: string }>;
}

function ruleOf({ ruleId, message }: EslintMessage): string {
  if (ruleId === null) return `unparsed: ${message}`;
  const key = SELECTOR_KEY.exec(message)?.groups?.['key'];
  return key === undefined ? ruleId : `${ruleId}[${key}]`;
}

function eslintFindings(dirs: readonly string[]): Record<string, string[]> {
  const argv = ['--config', 'eslint.config.js', '--format', 'json', '--no-warn-ignored', ...dirs.map(dir => `${FIXTURES}/${dir}`)];
  const run = spawnSync(ESLINT, argv, { cwd: REPO, encoding: 'utf-8' });
  const found: Record<string, string[]> = {};
  for (const { filePath, messages } of eslintResults(run.stdout)) {
    const rules = messages.map(ruleOf);
    if (rules.length > 0) found[path.relative(`${REPO}/${FIXTURES}`, filePath)] = [...new Set(rules)].sort();
  }
  return found;
}

const selectorIds = ({ group, selectors }: SelectorGroup): string[] => selectors.map(({ key }) => `${group}/no-restricted-syntax[${key}]`);

test.skipIf(NEEDS_ESLINT)('eslint holds what oxlint cannot: each selector and rule fires on its bad sample, and nothing fires on the good ones', async () => {
  assert.deepEqual(eslintFindings(['rules', 'js', 'packages', 'scripts']), sortedRules(ESLINT_RULES));
  const fixtures = ['rules', 'js', 'packages', 'scripts'].flatMap(fixturesUnder);
  for (const rel of ESLINT_GOOD_SAMPLES) assert.ok(fixtures.includes(rel) && !(rel in ESLINT_RULES), `${rel} is a good sample`);
  const { SELECTOR_GROUPS } = await import('../../eslint.config.js');
  const expected = new Set(Object.values(ESLINT_RULES).flat());
  const selectors = SELECTOR_GROUPS.flatMap(selectorIds);
  assert.deepEqual(selectors.filter(selector => !expected.has(selector)), [], 'every selector has a bad sample');
  assert.equal(new Set(selectors).size, selectors.length, 'selector keys are unique');
});

test.skipIf(NEEDS_ESLINT)('make lint-js runs eslint after oxlint, with eslint.config.js alone and no inline configuration', async () => {
  const make = repoText('Makefile');
  assert.match(make, /^\t\$\(OXLINT\) .*\$\(JS_FILES\)\n\t\$\(ESLINT\) --config eslint\.config\.js --max-warnings 0 --no-warn-ignored \$\(JS_FILES\)$/m, 'a nested eslint.config.js cannot switch the rules off');
  const preCommit = repoText('.githooks/pre-commit');
  assert.match(preCommit, /\|\.oxlintrc\.json\|eslint\.config\.js\|tsconfig\.json\)\n\s+HAS_JS_CONFIG=1/, 'a change to eslint.config.js lints everything');
  const { default: config } = await import('../../eslint.config.js');
  const inlineSwitches = config.flatMap(entry => ('linterOptions' in entry ? [entry.linterOptions.noInlineConfig] : []));
  assert.deepEqual(inlineSwitches, [true], 'an eslint-disable comment switches nothing off');
  const version = spawnSync(`${REPO}/node_modules/.bin/tsc`, ['--version'], { encoding: 'utf-8' }).stdout;
  assert.match(version, /^Version 7\./, 'make typecheck runs TypeScript 7');
});
