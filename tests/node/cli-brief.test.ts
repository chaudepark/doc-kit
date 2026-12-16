import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { AGENT_BRIEF, GUIDE_POINTER } from '../../packages/cli/cli/findings.ts';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { PLAIN_LLM_MD, runWithoutTerminal, write } from './cli-runs.ts';
import { temporaryDirectory } from './run.ts';

const fenceAfter = (text: string, header: string): string => text.slice(text.indexOf(header)).split('\n  ```md\n')[1]?.split('\n  ```\n')[0] ?? '';
const FINDING_LINE = /^report\.md:\d+: /;

function assertTheBriefIsShortAndEnglish(stdout: string): void {
  assert.ok(stdout.startsWith(AGENT_BRIEF + '\n'), stdout);
  assert.ok(AGENT_BRIEF.split('\n').length <= 10, 'the brief stays short, so repeated runs stay cheap');
  assert.match(AGENT_BRIEF, /^[ -~\n]+$/, 'the brief is English');
  for (const feature of ['lead:', ':::tldr', ':::glossary', ':::deep', 'Simple | Full', 'hides nothing', ':::simple']) assert.ok(AGENT_BRIEF.includes(feature), feature);
}

function assertTheSnippets(stdout: string): void {
  assert.match(fenceAfter(stdout, 'report.md:1: no summary'), /^ {2}:::tldr\n {2}- <[^>]+>\n {2}- <[^>]+>\n {2}- <[^>]+>\n {2}:::$/);
  assert.equal(fenceAfter(stdout, 'report.md:1: frequent terms'), ['SSO', 'B2B', 'RBAC', 'CI', 'E2E'].map(term => `  - ${term}: <what it is, in one plain sentence>`).join('\n').replace(/^/, '  :::glossary\n') + '\n  :::', 'the glossary snippet names every term');
  assert.match(fenceAfter(stdout, 'long page without :::deep'), /^ {2}:::deep [^\n]+\n {2}<[^>]+>\n {2}:::\n {2}:::simple\n {2}<[^>]+>\n {2}:::$/);
}

function assertTheFooter(stdout: string): void {
  const [built, footer] = stdout.trimEnd().split('\n').slice(-2);
  assert.match(built ?? '', /^built \S+report\.html \([\d.]+ KB\) in [\d.]+ms$/);
  assert.equal(footer, 'dockit html: 8 findings in report.md (above); the page is built, but fix them in the .md and run dockit again');
}

function assertCheckListsTheSameFindings(dir: string, findings: readonly string[]): void {
  const checked = runWithoutTerminal(['check', 'report.md'], { cwd: dir });
  assert.equal(checked.code, 1);
  assert.ok(checked.stdout.startsWith(AGENT_BRIEF + '\n'), 'dockit check starts with the same brief');
  assert.equal(checked.stdout.split('\n').filter(line => FINDING_LINE.test(line)).join('\n'), findings.join('\n'));
}

function englishFindingsIn(stdout: string): string[] {
  const findings = stdout.split('\n').filter(line => FINDING_LINE.test(line));
  assert.equal(findings.length, 8, stdout);
  for (const line of findings) assert.match(line, /^[ -~]+$/, 'findings are English');
  return findings;
}

test('dockit html lists each finding with a snippet to paste, after a brief for agents, and still builds issue 134', () => {
  const dir = temporaryDirectory();
  fs.copyFileSync(PLAIN_LLM_MD, `${dir}/report.md`);
  const run = runWithoutTerminal(['html', 'report.md'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(fs.readFileSync(`${dir}/report.html`, 'utf-8'), buildMarkdownFile(PLAIN_LLM_MD, { kitCss: loadKitCss() }), 'the page is the same as without findings');
  assertTheBriefIsShortAndEnglish(run.stdout);
  const findings = englishFindingsIn(run.stdout);
  assertTheSnippets(run.stdout);
  assertTheFooter(run.stdout);
  assertCheckListsTheSameFindings(dir, findings);
});

const TOKEN_PARAGRAPH = 'The token settings follow';
type StructurePart = 'lead' | 'glossary' | 'deep';
const STRUCTURE: Readonly<Record<StructurePart, (markdown: string) => string>> = {
  lead: markdown => `---\nlead: The portal login moves to SSO by the end of February.\n---\n\n${markdown}`,
  glossary: markdown => `${markdown}\n:::glossary\n- SSO: one company account signs in everywhere\n- B2B: business customers\n- RBAC: roles decide access\n- CI: tests run on every change\n:::\n`,
  deep: markdown => markdown.replace(/^(The token settings follow.*)$/m, ':::deep Token settings\n$1\n:::'),
};
const structured = (markdown: string, missing = ''): string => Object.entries(STRUCTURE).filter(([part]) => part !== missing).reduce((text, [, add]) => add(text), markdown);
const stdoutOf = (args: readonly string[], cwd: string): string => runWithoutTerminal(args, { cwd }).stdout;

function assertOnlyThePointerShows(command: string, dir: string): void {
  const out = stdoutOf([command, 'report.md'], dir);
  assert.ok(out.startsWith(`${GUIDE_POINTER}\nreport.md:`), out);
  assert.ok(!out.includes('doc-kit brief'), out);
  assert.match(out, /^report\.md:\d+: paragraph too long/m, 'the findings stay');
  assert.match(out, /^report\.md:\d+: frequent terms .*E2E \(2x\)/m, 'a glossary that misses a term is a finding, not a reason for the brief');
}

function assertTheBriefShowsWithout(missing: string, plain: string, dir: string): void {
  write(`${dir}/${missing}.md`, structured(plain, missing));
  for (const command of ['html', 'check']) assert.ok(stdoutOf([command, `${missing}.md`], dir).startsWith(AGENT_BRIEF + '\n'), `${command} ${missing}.md`);
}

function writeTheStructuredReport(plain: string, dir: string): void {
  assert.ok(plain.includes(TOKEN_PARAGRAPH));
  assert.equal(GUIDE_POINTER.split('\n').length, 1);
  assert.ok(AGENT_BRIEF.includes(`\n${GUIDE_POINTER}\n`), 'the pointer is the brief\'s own line');
  write(`${dir}/report.md`, structured(plain));
}

function assertTermsOrOneUnstructuredFileBringTheBrief(dir: string): void {
  write(`${dir}/short.md`, '# Short\n\nOne B2B line and one more B2B line.\n\n## A\n\nText.\n');
  assert.ok(stdoutOf(['check', 'short.md'], dir).startsWith(AGENT_BRIEF + '\n'), 'terms with no glossary bring the brief');
  assert.ok(stdoutOf(['check', 'report.md', 'deep.md'], dir).startsWith(AGENT_BRIEF + '\n'), 'one file that lacks the structure is enough');
}

describe('the brief shows while the document lacks its structure, then only a pointer to dockit guide issue 145', () => {
  const dir = temporaryDirectory();
  const plain = fs.readFileSync(PLAIN_LLM_MD, 'utf-8');
  beforeAll(() => writeTheStructuredReport(plain, dir));
  for (const command of ['html', 'check']) test(`full structure: ${command}`, () => assertOnlyThePointerShows(command, dir));
  for (const missing of Object.keys(STRUCTURE)) test(`without ${missing}`, () => assertTheBriefShowsWithout(missing, plain, dir));
  afterAll(() => assertTermsOrOneUnstructuredFileBringTheBrief(dir));
});
