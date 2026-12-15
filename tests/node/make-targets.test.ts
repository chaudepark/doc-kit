import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitLines } from '../../scripts/hooks/schemas/text.ts';
import { commandExists, escapeRegExp, readRepoText, readWorkflow, runCommand, scratchDirectory } from './repository-helpers.ts';
import { environmentWith } from './schemas/repository-environment.ts';
import { packageManifest } from './schemas/repository-json.ts';
import { devDependencyGroup } from './schemas/repository-text.ts';
import { workflowJobs } from './schemas/repository-workflows.ts';

const HAS_UV = commandExists('uv');
const MAKE_PINS_NO_TOOL = /\b(uvx|npx)\b|@\d+\.\d+/;
const MAKE_INSTALLS_FROM_THE_LOCKFILES = [
  /^setup: deps\b/m,
  /^deps: .*## .+\n\tuv sync --locked --only-group dev\b.*\n\tpnpm install --frozen-lockfile$/m,
  /^UV_RUN := uv run --locked --only-group dev\b/m,
  /^lint-py: .*\n\t\$\(UV_RUN\) ruff check\b/m,
];
const PYTHON_DEV_TOOLS = ['ruff', 'uncomment'];

function assertThePythonToolsAreLocked(): void {
  const devGroup = devDependencyGroup(readRepoText('pyproject.toml'));
  const uvLock = readRepoText('uv.lock');
  for (const tool of PYTHON_DEV_TOOLS) {
    assert.ok(devGroup.includes(`"${tool}==`), `pyproject.toml pins ${tool}`);
    assert.ok(uvLock.includes(`name = "${tool}"`), `uv.lock holds ${tool}`);
  }
}

function assertTheNodeToolsAreLocked(): void {
  const manifest = packageManifest(readRepoText('package.json'));
  assert.match(manifest.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
  const pnpmLock = readRepoText('pnpm-lock.yaml');
  for (const tool of manifest.devDependencies) {
    assert.match(pnpmLock, new RegExp(`^ {2,}'?${escapeRegExp(tool)}'?:`, 'm'), "a scoped package's key is quoted in YAML");
  }
}

test('dev tools come from the lockfiles', () => {
  const make = readRepoText('Makefile');
  assert.doesNotMatch(make, MAKE_PINS_NO_TOOL, 'the lockfiles pin the tools, not the Makefile');
  for (const pattern of MAKE_INSTALLS_FROM_THE_LOCKFILES) assert.match(make, pattern);
  assertThePythonToolsAreLocked();
  assertTheNodeToolsAreLocked();
  assert.ok(splitLines(readRepoText('.gitignore')).includes('node_modules/'));
});

test('every job that runs check drift sets up pnpm for the minifier', () => {
  const make = readRepoText('Makefile');
  assert.match(make, /^build: \$\(OXC_MINIFY\) ##/m, 'make build minifies the page and Studio scripts with oxc-minify');
  const jobs = ['test.yml', 'release.yml'].flatMap(name => workflowJobs(readWorkflow(name)));
  const drifting = jobs.filter(job => job.body.includes('check-drift'));
  assert.equal(drifting.length, 2, 'test.yml and release.yml each run make check-drift once');
  for (const job of drifting) assert.ok(job.body.includes('pnpm/action-setup@'), job.name);
});

test('uv lock holds without anyones personal uv config', { skip: !HAS_UV && 'uv is not installed' }, () => {
  const env = environmentWith({ XDG_CONFIG_HOME: scratchDirectory() }, ['UV_EXCLUDE_NEWER']);
  const lock = runCommand('uv', ['lock', '--check'], { env });
  assert.equal(lock.status, 0, lock.stderr);
});
