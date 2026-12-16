import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captured, escapeRegExp, nodeTestExists, readRepoText, repoPathExists } from './repository-helpers.ts';
import { type RulesIndexRow, citationOf, citedNames, reportingSection, rulesIndexRows, securityCitations } from './schemas/repository-citations.ts';

const REPORT_CHANNEL = 'https://github.com/chaudepark/doc-kit/security/advisories/new';
const AIR_GAP_CLAIM = /^- \*\*No network crates in the shipped desktop builds\*\*:([^\n]*)$/m;

function assertTheCitedCheckExists(reference: string): void {
  const citation = citationOf(reference);
  if (citation.kind === 'stray') return assert.fail(`${reference} names no test in tests/node`);
  if (citation.kind === 'node') return assert.ok(nodeTestExists(citation.file, citation.title), `${reference} names no node test`);
  if (citation.kind === 'make') return assert.match(readRepoText('Makefile'), new RegExp(`^${escapeRegExp(citation.target)}:`, 'm'), reference);
  assert.ok(repoPathExists(citation.path), `${reference} does not exist`);
}

function assertTheRowNamesItsChecks(row: RulesIndexRow): void {
  assert.equal(row.cells.length, 2, row.line);
  const heldBy = row.cells[1] ?? '';
  const references = citedNames(heldBy);
  assert.ok(references.length > 0 || heldBy === 'judgment', `a rule names its check or says judgment: ${row.line}`);
  for (const reference of references) assertTheCitedCheckExists(reference);
}

test('security md names the report channel and claims only what checks hold', () => {
  const security = readRepoText('SECURITY.md');
  assert.ok(reportingSection(security).includes(REPORT_CHANNEL), 'private vulnerability reporting');
  const claim = captured(security, AIR_GAP_CLAIM);
  assert.ok(claim.includes('`deny.toml`') && claim.includes('`clippy.toml`'), 'the claim names the checks that hold it');
  const cited = securityCitations(security);
  assert.ok(cited.nodeTests.length > 10);
  assert.deepEqual(cited.strayTests, [], 'SECURITY.md cites a test outside tests/node');
  assert.deepEqual(cited.nodeTests.filter(node => !nodeTestExists(node.file, node.title)), [], 'SECURITY.md cites a node test that does not exist');
  for (const rel of cited.paths) assert.ok(repoPathExists(rel), `SECURITY.md names ${rel}, which does not exist`);
});

test('every rule in the index names a check that exists', () => {
  const rows = rulesIndexRows(readRepoText('CONTRIBUTING.md'));
  assert.ok(rows.length > 10);
  for (const row of rows) assertTheRowNamesItsChecks(row);
});

test('a cited test is a node test and nothing else', () => {
  const security = '`tests/node/a.test.ts::a title` `test.py::TestRelease.test_tag` `test_tag` `TestRelease` `scripts/x.ts::fn` `:::view`';
  const cited = securityCitations(security);
  assert.deepEqual(cited.nodeTests, [{ file: 'tests/node/a.test.ts', title: 'a title' }]);
  assert.deepEqual(cited.strayTests, ['test.py::TestRelease.test_tag', 'test_tag', 'TestRelease', 'scripts/x.ts::fn']);
  assert.deepEqual(citationOf('tests/node/a.test.ts::a title'), { kind: 'node', file: 'tests/node/a.test.ts', title: 'a title' });
  for (const reference of cited.strayTests) assert.deepEqual(citationOf(reference), { kind: 'stray', reference });
  assert.deepEqual(citationOf('make lint-js'), { kind: 'make', target: 'lint-js' });
  assert.deepEqual(citationOf('.githooks/tdd-gate'), { kind: 'path', path: '.githooks/tdd-gate' });
});
