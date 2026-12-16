import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'vitest';
import { HUMAN_FINDING_ORDER, humanFindingLines } from '../../packages/cli/cli/findings.ts';
import { type Finding, diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { i18nText } from '../../packages/cli/studio/js/i18n.ts';
import { NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.ts';
import { environmentWith } from './schemas/repository-environment.ts';

interface Place {
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

interface CliRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const ANSI = /\u001b\[/;
const A_TERMINAL = Object.assign(new PassThrough(), { isTTY: true });
const BOLD = '\u001b[1m';
const DIM = '\u001b[2m';
const LONG_PARAGRAPH = Array.from({ length: 8 }, (_, index) => `Sentence number ${index + 1} keeps going on about the setup in some detail.`).join(' ');
const MANY_FINDINGS_MD = [
  '# Guide',
  '',
  LONG_PARAGRAPH,
  '',
  '## Install',
  '',
  LONG_PARAGRAPH,
  '',
  '![](shot.png)',
  '',
  LONG_PARAGRAPH,
  '',
].join('\n');
const findingsOf = (markdown: string): readonly Finding[] => diagnoseMd(markdown).findings;
const LOCALE_AND_CI = ['LC_ALL', 'LC_MESSAGES', 'LANG', 'CI', 'NO_COLOR', 'FORCE_COLOR', 'NODE_DISABLE_COLORS'];

const ON_A_TERMINAL = `
import tty from 'node:tty';
process.stdout.isTTY = true;
process.stdout.getColorDepth = tty.WriteStream.prototype.getColorDepth;
process.stdin.isTTY = true;
const { main } = await import(${JSON.stringify(`${REPO}/packages/cli/cli/main.ts`)});
process.exitCode = await main(process.argv.slice(1));
`;

function onTerminal(args: readonly string[], { cwd, env = {} }: Place): CliRun {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', ON_A_TERMINAL, '--', ...args], {
    cwd,
    env: environmentWith({ TERM: 'xterm-256color', DOCKIT_BROWSER: NO_BROWSER, ...env }, LOCALE_AND_CI),
    input: '',
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function guideFolder(): string {
  const dir = temporaryDirectory('dockit-human-');
  fs.writeFileSync(`${dir}/guide.md`, MANY_FINDINGS_MD);
  return dir;
}

function assertTheParagraphsAreOneLine(lang: string, findings: readonly Finding[], paragraphs: readonly Finding[]): void {
  const lines = humanFindingLines('guide.md', findings, { lang });
  assert.equal(lines[0], `guide.md — ${i18nText(lang, 'cli.human.count.other', { count: findings.length })}`);
  const label = i18nText(lang, 'finding.paragraph.label');
  const grouped = lines.filter(line => line.includes(label));
  assert.equal(grouped.length, 1, lines.join('\n'));
  const numbers = paragraphs.map(finding => finding.line).join(i18nText(lang, 'cli.human.lineSeparator'));
  const [line = ''] = grouped;
  assert.ok(line.includes(i18nText(lang, 'cli.human.lines.other', { lines: numbers })), line);
  assert.ok(line.includes(i18nText(lang, 'finding.paragraph.hint')), line);
}

test('the person layout groups findings of one kind on one line with their line numbers', () => {
  const findings = findingsOf(MANY_FINDINGS_MD);
  const paragraphs = findings.filter(finding => finding.code === 'paragraph');
  assert.equal(paragraphs.length, 3, JSON.stringify(findings));
  for (const lang of ['ja', 'en']) assertTheParagraphsAreOneLine(lang, findings, paragraphs);
});

test('the person layout has no markdown fences, no backticks and no agent explanation', () => {
  const markdown = `${MANY_FINDINGS_MD}\n${'Use the AWS API. '.repeat(3)}\n\n${'x '.repeat(2000)}\n`;
  for (const lang of ['ja', 'en']) {
    const text = humanFindingLines('guide.md', findingsOf(markdown), { lang }).join('\n');
    assert.ok(!text.includes('`'), text);
    assert.ok(!text.includes(i18nText(lang, 'finding.depth.how', { example: '' }).slice(0, 20)), 'the long :::deep explanation stays for agents');
    assert.ok(!text.includes(i18nText(lang, 'finding.fix', { how: '' }).trim()), text);
  }
});

test('the person layout shows a paste snippet once per kind, indented', () => {
  const findings = [{ code: 'summary', line: 1 }, { code: 'long-item', line: 3, width: 700 }, { code: 'long-item', line: 9, width: 800 }];
  const lines = humanFindingLines('a.md', findings, { lang: 'en' });
  const snippet = i18nText('en', 'finding.long-item.snippet').split('\n');
  assert.equal(lines.filter(line => line === `    ${snippet[0] ?? ''}`).length, 1, lines.join('\n'));
  assert.ok(lines.includes(`    ${i18nText('en', 'finding.summary.snippet').split('\n')[0] ?? ''}`), lines.join('\n'));
});

test('the person layout names each abbreviation with two meanings issue 144', () => {
  const findings = [
    { code: 'two-meanings', line: 5, term: 'IAP', first: 'Identity-Aware Proxy', firstLine: 3, second: 'アプリ内課金' },
    { code: 'two-meanings', line: 9, term: 'CI', first: 'Continuous Integration', firstLine: 7, second: 'Customer Insight' },
  ];
  for (const lang of ['ja', 'en']) {
    const lines = humanFindingLines('a.md', findings, { lang });
    const label = i18nText(lang, 'finding.two-meanings.label', { terms: ['IAP', 'CI'].join(i18nText(lang, 'finding.termSeparator')) });
    assert.equal(lines.filter(line => line.includes(label)).length, 1, lines.join('\n'));
  }
});

test('the person layout puts the most useful kinds first', () => {
  assert.deepEqual(HUMAN_FINDING_ORDER, ['summary', 'glossary', 'two-meanings', 'depth', 'section', 'paragraph', 'long-item', 'heading', 'alt', 'template']);
  const findings = [{ code: 'alt', line: 2 }, { code: 'paragraph', line: 4 }, { code: 'summary', line: 1 }];
  const lines = humanFindingLines('a.md', findings, { lang: 'en' });
  const lineOf = (code: string): number => lines.findIndex(line => line.includes(i18nText('en', `finding.${code}.label`)));
  assert.ok(lineOf('summary') < lineOf('paragraph') && lineOf('paragraph') < lineOf('alt'), lines.join('\n'));
});

test('the person layout is bold for the message and dim for line numbers and snippets only when asked', () => {
  const findings = [{ code: 'summary', line: 1 }, { code: 'paragraph', line: 4 }];
  const plain = humanFindingLines('a.md', findings, { lang: 'en' }).join('\n');
  assert.doesNotMatch(plain, ANSI);
  const coloured = humanFindingLines('a.md', findings, { lang: 'en', stream: A_TERMINAL }).join('\n');
  assert.ok(coloured.includes(`${BOLD}${i18nText('en', 'finding.paragraph.label')}`), coloured);
  assert.ok(coloured.includes(`${DIM}${i18nText('en', 'cli.human.lines.one', { lines: 4 })}`), coloured);
  assert.ok(coloured.includes(`${DIM}    :::tldr`), coloured);
});

test('dockit check on a japanese terminal shows the person layout', () => {
  const cwd = guideFolder();
  const checked = onTerminal(['check', 'guide.md'], { cwd, env: { LANG: 'ja_JP.UTF-8', NO_COLOR: '1' } });
  assert.equal(checked.code, 1);
  const expected = humanFindingLines('guide.md', findingsOf(MANY_FINDINGS_MD), { lang: 'ja' });
  assert.ok(checked.stdout.startsWith(expected.join('\n') + '\n'), checked.stdout);
  assert.ok(checked.stdout.includes(i18nText('ja', 'cli.human.studio', { file: 'guide.md' })), checked.stdout);
  assert.doesNotMatch(checked.stdout, ANSI, 'NO_COLOR turns colour off');
  assert.doesNotMatch(checked.stdout, /```|`/);
  const coloured = onTerminal(['check', 'guide.md'], { cwd, env: { LANG: 'ja_JP.UTF-8' } });
  assert.match(coloured.stdout, ANSI);
});

test('dockit html on an english terminal shows the person layout after the page is built', () => {
  const cwd = guideFolder();
  const built = onTerminal(['html', 'guide.md'], { cwd, env: { LANG: 'en_US.UTF-8', NO_COLOR: '1' } });
  const expected = humanFindingLines('guide.md', findingsOf(MANY_FINDINGS_MD), { lang: 'en' });
  assert.ok(built.stdout.includes(expected.join('\n')), built.stdout);
  assert.doesNotMatch(built.stdout, /```/);
});

test('without a terminal or with CI set, findings keep the agent layout', () => {
  const cwd = guideFolder();
  const piped: CliRun = dockit(['check', 'guide.md'], { cwd, env: { LANG: 'ja_JP.UTF-8' } });
  for (const out of [piped, onTerminal(['check', 'guide.md'], { cwd, env: { LANG: 'ja_JP.UTF-8', CI: '1' } })]) {
    assert.match(out.stdout, /^guide\.md:\d+: /m);
    assert.doesNotMatch(out.stdout, ANSI);
    assert.ok(!out.stdout.includes(i18nText('en', 'cli.human.studio', { file: 'guide.md' })));
  }
});
