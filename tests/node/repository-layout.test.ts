import assert from 'node:assert/strict';
import { test } from 'node:test';
import { words } from '../../scripts/hooks/schemas/text.ts';
import { REPO, captured, readRepoText, runCommand, sectionBetween, trackedFiles } from './repository-helpers.ts';

const RETIRED_ROOTS = ['desktop', 'doc_kit', 'src', 'showcase'];
const MOVED_FILES = [
  'apps/desktop/src-tauri/Cargo.toml',
  'apps/desktop/README.md',
  'scripts/bundle-macos-app.js',
  'scripts/check-airgap-deps.js',
  'scripts/collect-release-assets.js',
  'packages/cli/package.json',
  'packages/cli/bin/dockit.ts',
  'packages/cli/src/kit.css',
  'packages/cli/assets/kit.css',
  'apps/web/sample.md',
  'apps/web/showcase/index.md',
];
const APT_INSTALL = /^\s*sudo apt-get install -y ([^\n]+)$/m;
const TAURI_CLI_VERSION = /^ {2}TAURI_CLI_VERSION: "(\S+)"$/m;
const TAURI_CLI_NAMED = /tauri-cli --version (\d+\.\d+\.\d+)/g;
const TDD_RULE_GLOB = /^\s*\{ glob: '([^']+)', pattern: \//gm;

const aptPackages = (rel: string): string[] => words(captured(readRepoText(rel), APT_INSTALL));

test('the repository is laid out in apps and packages issue 150', () => {
  const tracked = trackedFiles();
  const roots = new Set(tracked.map(rel => rel.split('/')[0]));
  assert.deepEqual(
    RETIRED_ROOTS.filter(name => roots.has(name)),
    [],
    'these moved: desktop/ to apps/desktop/ (its scripts/ to scripts/), doc_kit/ to packages/cli/, src/ to packages/cli/src/ and apps/web/, showcase/ to apps/web/',
  );
  for (const rel of MOVED_FILES) assert.ok(tracked.includes(rel), rel);
});

test('tauri cli version agrees everywhere', () => {
  const tauri = captured(readRepoText('.github/workflows/release.yml'), TAURI_CLI_VERSION);
  for (const rel of ['apps/desktop/README.md']) {
    const found = new Set([...readRepoText(rel).matchAll(TAURI_CLI_NAMED)].map(([, version]) => version));
    assert.ok(found.size > 0, `${rel} no longer names the tauri-cli version; drop this check with it`);
    assert.deepEqual([...found].filter(version => version !== tauri), [], `${rel} names a tauri-cli other than release.yml's ${tauri}`);
  }
});

test('contributing prerequisites name the linux packages ci installs', () => {
  const ciPackages = aptPackages('.github/workflows/test.yml');
  assert.deepEqual(aptPackages('.github/workflows/release.yml'), ciPackages, 'release.yml builds with the packages test.yml lints with');
  const prerequisites = sectionBetween(readRepoText('CONTRIBUTING.md'), '### Prerequisites', '### Local gates');
  assert.ok(prerequisites.includes(`sudo apt-get install ${ciPackages.join(' ')}`), "CONTRIBUTING's Linux prerequisites follow test.yml");
  for (const tool of ['Node.js', '`npm`', 'pnpm', 'Rust toolchain']) assert.ok(prerequisites.includes(tool), `make ci needs ${tool}; say so in Prerequisites`);
  assert.ok(!prerequisites.includes('Python'), 'make ci runs no Python: the dev tools come from pnpm-lock.yaml');
});

test('tdd gate table names every implementation glob the gate judges', () => {
  const gate = runCommand(`${REPO}/.githooks/tdd-gate`, ['table']);
  assert.equal(gate.status, 0, gate.stderr);
  assert.ok(gate.stdout.startsWith('| Implementation staged | Its test, in the same commit |'), gate.stdout);
  const globs = [...readRepoText('scripts/hooks/tdd-rules.ts').matchAll(TDD_RULE_GLOB)].map(([, glob = '']) => glob);
  assert.ok(globs.length > 5);
  assert.deepEqual(globs.filter(glob => !gate.stdout.includes(`\`${glob}\``)), [], 'CONTRIBUTING points at this table for the whole map');
});
