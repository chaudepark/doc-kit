import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { REPO, commandExists, readRepoText, runCommand, scratchDirectory, uvRun } from './repository-helpers.ts';
import { oxlintCodes, ruffCodes } from './schemas/repository-json.ts';

const HAS_UV = commandExists('uv');
const OXLINT = `${REPO}/node_modules/.bin/oxlint`;
const NESTED_PYTHON = [
  'def drain(values):',
  '    for value in values:',
  '        if value:',
  '            while value:',
  '                value -= 1',
  '    return 0',
  '',
  '',
  'def sign(value):',
  '    if value:',
  '        return 1',
  '    else:',
  '        return 0',
  '',
].join('\n');
const NESTED_JS = [
  'function drain(values) { for (const v of values) { if (v) { while (v) { break; } } } return 0; }',
  'function sign(v) { if (v) { return 1; } else { return 0; } }',
  'function pick(a, b) { if (a) { return 1; } else { if (b) { return 2; } } return 3; }',
  '',
].join('\n');
const LINT_JS = /^lint-js: .*## .+\n(?:\t.*\n)*\t\$\(OXLINT\) --type-aware --disable-nested-config --deny-warnings \$\(JS_FILES\)$/m;

function sampleDirectory(name: string, source: string): string {
  const directory = scratchDirectory();
  fs.writeFileSync(path.join(directory, name), source, 'utf-8');
  return directory;
}

test('ruff flags deep nesting and else after return', { skip: !HAS_UV && 'uv runs the Python dev tools (make deps)' }, () => {
  const argv = ['ruff', 'check', '--no-cache', '--config', `${REPO}/pyproject.toml`, '--output-format', 'json', 'nested.py'];
  const ruff = uvRun(sampleDirectory('nested.py', NESTED_PYTHON), argv);
  assert.deepEqual(new Set(ruffCodes(ruff.stdout)), new Set(['PLR1702', 'RET505']), ruff.stderr);
});

test('oxlint flags deep nesting else after return and lonely if', context => {
  assert.match(readRepoText('Makefile'), LINT_JS);
  if (!fs.existsSync(OXLINT)) {
    context.skip('make deps installs oxlint');
    return;
  }
  const argv = ['-c', `${REPO}/.oxlintrc.json`, '-f', 'json', 'nested.js'];
  const oxlint = runCommand(OXLINT, argv, { cwd: sampleDirectory('nested.js', NESTED_JS) });
  const expected = new Set(['eslint(max-depth)', 'eslint(no-else-return)', 'eslint(no-lonely-if)']);
  assert.deepEqual(new Set(oxlintCodes(oxlint.stdout)), expected, oxlint.stderr);
});
