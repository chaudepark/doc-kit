import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { test } from 'node:test';
import { firstGroup, sliceFrom } from './release-helpers.ts';
import { cargoLockVersions, cargoWorkspaceVersion } from './schemas/release-cargo.ts';
import {
  REPO,
  type JsonRecord,
  readJsonRecord,
  readRepoText,
  recordAt,
  recordsAt,
  repoFileExists,
  textAt,
} from './schemas/release-repo.ts';

const MARKETPLACE_ENTRY = '.claude-plugin/marketplace.json plugins[0]';
const CURSOR_KEYS = ['name', 'version', 'description', 'author', 'license', 'repository', 'homepage', 'keywords'];

function agentManifests(): Record<string, JsonRecord> {
  const marketplace = readJsonRecord('.claude-plugin/marketplace.json');
  const [entry] = recordsAt(marketplace, 'plugins');
  return {
    '.claude-plugin/plugin.json': readJsonRecord('.claude-plugin/plugin.json'),
    '.cursor-plugin/plugin.json': readJsonRecord('.cursor-plugin/plugin.json'),
    'gemini-extension.json': readJsonRecord('gemini-extension.json'),
    [MARKETPLACE_ENTRY]: { ...entry, marketplace: textAt(marketplace, 'name') },
  };
}

function skillName(): string {
  const skill = readRepoText('skills/doc-kit/SKILL.md');
  return firstGroup(/^name: (\S+)$/m, skill.split('\n---\n')[0] ?? '');
}

const manifestAt = (manifests: Record<string, JsonRecord>, rel: string): JsonRecord => recordAt(manifests, rel);

test('manifests and lockfile match', () => {
  const cargoVersion = cargoWorkspaceVersion();
  assert.match(cargoVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(repoFileExists('packages/cli/version.py'), false, 'the Python package is retired; packages/cli/package.json is the package');
  assert.equal(readJsonRecord('.claude-plugin/plugin.json')['version'], cargoVersion);
  assert.equal(readJsonRecord('packages/cli/package.json')['version'], cargoVersion);
  const lockVersions = cargoLockVersions(new Set(['dockit-core', 'doc-kit-studio']));
  assert.deepEqual(lockVersions, { 'dockit-core': cargoVersion, 'doc-kit-studio': cargoVersion });
});

function assertOneVersionNameAndDescription(manifests: Record<string, JsonRecord>): void {
  const versioned = Object.entries(manifests).filter(([, manifest]) => !('marketplace' in manifest));
  assert.equal(new Set(versioned.map(([, manifest]) => textAt(manifest, 'version'))).size, 1, JSON.stringify(versioned));
  assert.equal('version' in manifestAt(manifests, MARKETPLACE_ENTRY), false, 'plugin.json alone holds the version');
  const all = Object.entries(manifests);
  assert.deepEqual([...new Set(all.map(([, manifest]) => textAt(manifest, 'name')))], [skillName()]);
  const descriptions = Object.fromEntries(all.map(([rel, manifest]) => [rel, textAt(manifest, 'description')]));
  assert.equal(new Set(Object.values(descriptions)).size, 1, JSON.stringify(descriptions));
}

test('every agent manifest names the same plugin description and skill folder issue 139', () => {
  const manifests = agentManifests();
  assertOneVersionNameAndDescription(manifests);
  const skillDirs = globSync('skills/*/SKILL.md', { cwd: REPO }).map(rel => rel.replace(/\/SKILL\.md$/, ''));
  assert.deepEqual(skillDirs, [`skills/${skillName()}`]);
  for (const [rel, manifest] of Object.entries(manifests)) {
    assert.equal('skills' in manifest, false, `${rel}: every agent finds the skill in skills/ by default`);
  }
  const cursor = manifestAt(manifests, '.cursor-plugin/plugin.json');
  assert.deepEqual(Object.keys(cursor).filter(key => !CURSOR_KEYS.includes(key)), []);
  assert.deepEqual(Object.keys(recordAt(cursor, 'author')), ['name'], "Cursor's schema allows only name and email for the author");
  assert.match(textAt(manifestAt(manifests, 'gemini-extension.json'), 'name'), /^[a-z0-9-]+$/);
});

function expectedInstallLines(): string[] {
  const entry = manifestAt(agentManifests(), MARKETPLACE_ENTRY);
  const repo = firstGroup(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)\.git$/, textAt(recordAt(entry, 'source'), 'url'));
  const pluginId = `${textAt(entry, 'name')}@${textAt(entry, 'marketplace')}`;
  return [
    `claude plugin marketplace add ${repo}`,
    `claude plugin install ${pluginId}`,
    `codex plugin marketplace add ${repo}`,
    `codex plugin add ${pluginId}`,
    `copilot plugin marketplace add ${repo}`,
    `copilot plugin install ${pluginId}`,
    `gemini extensions install https://github.com/${repo}\``,
    `gh skill install ${repo} ${skillName()} --agent`,
  ];
}

test('the readme install lines name what the manifests say issue 139', () => {
  const expected = expectedInstallLines();
  for (const readme of ['README.md', 'README.ja.md']) {
    const text = readRepoText(readme);
    for (const line of expected) assert.ok(text.includes(line), `${readme}: ${line}`);
    const rows = sliceFrom(text, 'claude plugin install');
    const listed = [...rows.matchAll(/^\| [^|]+ \| `(\w+) /gm)].map(([, agent]) => agent);
    assert.deepEqual(listed.slice(0, 4), ['codex', 'copilot', 'gemini', 'gh'], `${readme} has one row per agent`);
  }
});
