import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captured, escapeRegExp, nodeTestExists, pythonSuites, pythonTestExists, readRepoText, repoPathExists } from './repository-helpers.ts';
import { type Citation, type RulesIndexRow, citationOf, citedNames, reportingSection, rulesIndexRows, securityCitations } from './schemas/repository-citations.ts';

const REPORT_CHANNEL = 'https://github.com/chaudepark/doc-kit/security/advisories/new';
const AIR_GAP_CLAIM = /^- \*\*No network crates in the shipped desktop builds\*\*:([^\n]*)$/m;

function assertThePythonCheckExists(citation: Extract<Citation, { kind: 'python' }>, reference: string): void {
  const source = pythonSuites().get(citation.suite) ?? '';
  assert.ok(source.includes(`class ${citation.className}(`), reference);
  if (citation.method !== undefined) assert.ok(source.includes(`def ${citation.method}(`), reference);
}

function assertTheCitedCheckExists(reference: string): void {
  const citation = citationOf(reference);
  if (citation.kind === 'python') return assertThePythonCheckExists(citation, reference);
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
  assert.ok(claim.includes('`node scripts/check-airgap-deps.js`'), 'the claim names the check that holds it');
  const cited = securityCitations(security);
  assert.ok(cited.pythonTests.length + cited.nodeTests.length > 10);
  const suites = [...pythonSuites().values()].join('');
  assert.deepEqual(cited.pythonTests.filter(name => !pythonTestExists(suites, name)), [], 'SECURITY.md cites a test that does not exist');
  assert.deepEqual(cited.nodeTests.filter(node => !nodeTestExists(node.file, node.title)), [], 'SECURITY.md cites a node test that does not exist');
  for (const rel of cited.paths) assert.ok(repoPathExists(rel), `SECURITY.md names ${rel}, which does not exist`);
});

test('every rule in the index names a check that exists', () => {
  const rows = rulesIndexRows(readRepoText('CONTRIBUTING.md'));
  assert.ok(rows.length > 10);
  for (const row of rows) assertTheRowNamesItsChecks(row);
});
