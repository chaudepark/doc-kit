import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { REPO } from './run.js';

const STYLELINT = `${REPO}/node_modules/.bin/stylelint`;
const FIXTURES = 'tests/fixtures/stylelint';
const NEEDS_DEPS = !fs.existsSync(STYLELINT) && 'make deps installs stylelint';
const SITE_COLOURS = ['color-no-hex', 'color-named', 'function-disallowed-list', 'csstools/value-no-unknown-custom-properties'];

const CSS_RULES = {
  'is-active.css': ['selector-disallowed-list'],
  'toc-nowrap-in-media.css': ['rule-selector-property-disallowed-list'],
  'toc-ellipsis.css': ['rule-selector-property-disallowed-list'],
  'row-header-nowrap.css': ['rule-selector-property-disallowed-list'],
  'side-name-nowrap.css': ['rule-selector-property-disallowed-list'],
  'side-folder-uppercase.css': ['rule-selector-property-disallowed-list'],
  'negative-order.css': ['declaration-property-value-disallowed-list'],
  'hex/apps/web/site.css': ['color-no-hex'],
  'named/apps/web/site.css': ['color-named'],
  'rgb/apps/web/site.css': ['function-disallowed-list'],
  'mix/apps/web/site.css': ['function-disallowed-list'],
  'unknown-token/apps/web/site.css': ['csstools/value-no-unknown-custom-properties'],
  'inline-disable/apps/web/site.css': ['color-no-hex'],
};
const GOOD_SAMPLES = ['good.css', 'good-site/apps/web/site.css'];

function stylelintFindings(files, config = 'stylelint.config.ts') {
  const run = spawnSync(STYLELINT, ['--config', config, '--ignore-disables', '--formatter', 'json', ...files], { cwd: REPO, encoding: 'utf-8' });
  const found = {};
  for (const { source, warnings } of JSON.parse(run.stderr || run.stdout)) {
    if (warnings.length) found[path.relative(`${REPO}/${FIXTURES}`, source)] = [...new Set(warnings.map(({ rule }) => rule))].sort();
  }
  return found;
}

test.skipIf(NEEDS_DEPS)('stylelint holds the css rules: each fires on its bad sample, inline disables too, and nothing fires on the good ones', async () => {
  assert.deepEqual(stylelintFindings([`${FIXTURES}/**/*.css`]), CSS_RULES);
  for (const rel of GOOD_SAMPLES) assert.ok(fs.existsSync(`${REPO}/${FIXTURES}/${rel}`) && !(rel in CSS_RULES), `${rel} is a good sample`);
  const { default: config } = await import('../../stylelint.config.ts');
  const configured = [...Object.keys(config.rules), ...config.overrides.flatMap(override => Object.keys(override.rules))];
  const proven = new Set(Object.values(CSS_RULES).flat());
  assert.deepEqual(configured.filter(rule => !proven.has(rule)), [], 'every configured rule has a bad sample');
  assert.deepEqual(SITE_COLOURS.filter(rule => !configured.includes(rule)), []);
});

test.skipIf(NEEDS_DEPS)('the css of the product and the site passes stylelint', () => {
  const make = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  const files = make.match(/^CSS_FILES \?= (.+)$/m)[1].split(' ');
  const css = spawnSync('git', ['ls-files', '*.css', ':!:tests/fixtures/**', ':!:packages/cli/vendor/**'], { cwd: REPO, encoding: 'utf-8' }).stdout.split('\n').filter(rel => rel !== '' && rel !== 'packages/cli/assets/kit.css');
  assert.deepEqual(css.filter(rel => !files.includes(rel)), [], 'every CSS source is linted (the built assets/kit.css and the vendored libraries\' stylesheets are held by make check-drift, the samples under tests/fixtures/ by the test above)');
  assert.deepEqual(stylelintFindings(files), {});
});

test('make lint, make ci, ci and pre-commit run stylelint, with stylelint.config.ts alone and no inline disable', () => {
  const make = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  assert.match(make, /^lint: [^#]*\blint-css\b/m);
  assert.match(make, /^ci: [^#]*\blint\b/m);
  assert.match(make, /^lint-css: \$\(STYLELINT\) ## .+\n\t\$\(STYLELINT\) --config stylelint\.config\.ts --ignore-disables --max-warnings 0 \$\(CSS_FILES\)$/m);
  const preCommit = fs.readFileSync(`${REPO}/.githooks/pre-commit`, 'utf-8');
  assert.match(preCommit, /\|stylelint\.config\.ts\)\n\s+HAS_CSS_CONFIG=1/);
  assert.match(preCommit, /if \[ "\$HAS_CSS_CONFIG" -eq 1 \]; then\n\s+echo .*\n\s+make lint-css\nelif \[ -n "\$CSS_STAGED" \]; then\n\s+echo .*\n\s+make lint-css CSS_FILES="\$CSS_STAGED"\nfi/);
  assert.match(fs.readFileSync(`${REPO}/.github/workflows/test.yml`, 'utf-8'), /^\s+run: make lint-css$/m);
  const pinned = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies;
  for (const tool of ['stylelint', 'stylelint-value-no-unknown-custom-properties', 'postcss']) assert.match(pinned[tool] ?? '', /^\d+\.\d+\.\d+$/, `${tool} is pinned to one exact version`);
});
