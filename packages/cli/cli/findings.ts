import path from 'node:path';
import { diagnoseMd, findingMessage, findingTerms } from '../studio/js/compiler.js';
import { readText } from './io.ts';
import { cliCount, cliLang, cliText, countIn, textIn, usesColour, writesToAPerson } from './lang.ts';
import { type Finding, diagnosedFindings } from './schemas/compiler.ts';

export const GUIDE_POINTER = 'Full syntax (every directive and frontmatter key): dockit guide, or npx -y doc-kit-studio guide without an install.';

export const AGENT_BRIEF = `doc-kit brief (stdout is not a terminal, and the document has findings):
doc-kit makes pages anyone can read, people new to the topic included. A document is expected to use:
- a summary first: \`lead:\` in the frontmatter (one sentence), or a :::tldr block of 3 bullets right under the # title;
- :::glossary at the end, \`- Term: plain explanation\` for every term a newcomer may not know; each use of a term gets a ? balloon;
- :::deep around detail a first-time reader can skip (specs, edge cases, long tables or code). It hides nothing: the page gets a Simple | Full switch and each reader picks; :::simple holds a plain version shown in Simple;
- short paragraphs (1-3 sentences), lists, tables and :::steps instead of walls of text; :::note, :::warn and :::analogy where they help.
Full syntax (every directive and frontmatter key): dockit guide, or npx -y doc-kit-studio guide without an install.
Below, each finding is \`file:line: what to fix\`, then a snippet to paste and fill in, in the document's language.
Fix them in the .md and run dockit again; dockit check <file.md> exits 1 until none remain.`;

export interface FindingsReport {
  readonly file: string;
  readonly findings: readonly Finding[];
}

export interface HumanStyle {
  readonly lang: string;
  readonly color: boolean;
}

interface Fix {
  readonly how: string;
  readonly snippet: readonly string[];
}

const MARKDOWN_EXTS: readonly string[] = ['.md', '.markdown'];
const say = (line: string): boolean => process.stdout.write(line + '\n');

const glossaryEntries = (lang: string, finding: Finding): string[] => (finding.terms ?? []).map(({ term }) => textIn(lang, 'finding.glossary.entry', { term }));
const snippetLines = (lang: string, key: string): string[] => textIn(lang, key).split('\n');

const glossaryFix = (lang: string, finding: Finding): Fix => (finding.glossaryLine
  ? { how: textIn(lang, 'finding.glossary.howAt', { line: finding.glossaryLine }), snippet: glossaryEntries(lang, finding) }
  : { how: textIn(lang, 'finding.glossary.howEnd'), snippet: [':::glossary', ...glossaryEntries(lang, finding), ':::'] });

const depthFix = (lang: string, finding: Finding): Fix => ({
  how: textIn(lang, 'finding.depth.how', { example: finding.title ? textIn(lang, 'finding.depth.example', { title: finding.title }) : '' }),
  snippet: snippetLines(lang, 'finding.depth.snippet'),
});

const FIXES: ReadonlyMap<string, (lang: string, finding: Finding) => Fix> = new Map([
  ['summary', (lang: string): Fix => ({ how: textIn(lang, 'finding.summary.how'), snippet: snippetLines(lang, 'finding.summary.snippet') })],
  ['glossary', glossaryFix],
  ['depth', depthFix],
  ['long-item', (lang: string): Fix => ({ how: textIn(lang, 'finding.long-item.how'), snippet: snippetLines(lang, 'finding.long-item.snippet') })],
]);

const fixFor = (lang: string, finding: Finding): Fix | undefined => FIXES.get(finding.code)?.(lang, finding);

export function shownPath(file: string): string {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}

export const findingLine = (file: string, finding: Finding, lang: string = cliLang()): string => `${shownPath(file)}:${finding.line}: ${String(findingMessage(lang, finding))}`;

export function findingBlock(file: string, finding: Finding, lang: string = cliLang()): string[] {
  const fix = fixFor(lang, finding);
  if (!fix) return [findingLine(file, finding, lang)];
  return [findingLine(file, finding, lang), `  ${textIn(lang, 'finding.fix', { how: fix.how })}`, '  ```md', ...fix.snippet.map(line => `  ${line}`), '  ```'];
}

const isMarkdown = (file: string): boolean => MARKDOWN_EXTS.includes(path.extname(file).toLowerCase());

export function diagnoseFiles(files: readonly string[]): FindingsReport[] {
  return files.filter(isMarkdown).map(file => ({ file, findings: diagnosedFindings(diagnoseMd(readText(file))) })).filter(report => report.findings.length);
}

export const HUMAN_FINDING_ORDER: readonly string[] = ['summary', 'glossary', 'two-meanings', 'depth', 'section', 'paragraph', 'long-item', 'heading', 'alt', 'template'];
const HUMAN_SNIPPET_INDENT = '    ';
const styled = (code: number, text: string, color: boolean): string => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = (text: string, color: boolean): string => styled(1, text, color);
const dim = (text: string, color: boolean): string => styled(2, text, color);

const humanSnippet = (lang: string, first: Finding): readonly string[] => fixFor(lang, first)?.snippet ?? [];

function labelTerms(lang: string, first: Finding, group: readonly Finding[]): string {
  if (first.terms) return String(findingTerms(lang, first.terms));
  return group.map(finding => finding.term).filter(Boolean).join(textIn(lang, 'finding.termSeparator'));
}

function humanGroupLines(group: readonly Finding[], { lang, color }: HumanStyle): string[] {
  const [first] = group;
  if (first === undefined) return [];
  const numbers = group.map(finding => finding.line).join(textIn(lang, 'cli.human.lineSeparator'));
  const label = textIn(lang, `finding.${first.code}.label`, { terms: labelTerms(lang, first, group) });
  const line = textIn(lang, 'cli.human.line', {
    label: bold(label, color),
    lines: dim(countIn(lang, 'cli.human.lines', { count: group.length, lines: numbers }), color),
    hint: textIn(lang, `finding.${first.code}.hint`),
  });
  return [`  ${line}`, ...humanSnippet(lang, first).map(snippetLine => dim(HUMAN_SNIPPET_INDENT + snippetLine, color))];
}

const groupsInHumanOrder = (findings: readonly Finding[]): Finding[][] => HUMAN_FINDING_ORDER.map(code => findings.filter(finding => finding.code === code)).filter(group => group.length);

export function humanFindingLines(file: string, findings: readonly Finding[], style: HumanStyle): string[] {
  const { lang, color } = style;
  const count = findings.length ? countIn(lang, 'cli.human.count', { count: findings.length }) : textIn(lang, 'cli.human.none');
  const header = bold(textIn(lang, 'cli.human.header', { file, count }), color);
  return [header, ...groupsInHumanOrder(findings).flatMap(group => humanGroupLines(group, style))];
}

export function printForAPerson(file: string, findings: readonly Finding[]): void {
  humanFindingLines(path.basename(file), findings, { lang: cliLang(), color: usesColour(process.stdout) }).forEach(say);
  if (findings.length) say(cliText('cli.human.studio', { file: shownPath(file) }));
}

const lacksStructure = (finding: Finding): boolean => finding.code === 'summary' || finding.code === 'depth' || (finding.code === 'glossary' && finding.glossaryLine === null);
const needsBrief = (reports: readonly FindingsReport[]): boolean => reports.some(report => report.findings.some(lacksStructure));

export function printAgentBrief(reports: readonly FindingsReport[]): void {
  if (!reports.length || process.stdout.isTTY) return;
  say(needsBrief(reports) ? AGENT_BRIEF : GUIDE_POINTER);
}

export function printFindings(reports: readonly FindingsReport[]): void {
  if (writesToAPerson()) return;
  printAgentBrief(reports);
  for (const { file, findings } of reports) {
    for (const finding of findings) findingBlock(file, finding).forEach(say);
  }
}

export function printFindingsFooter(command: string, reports: readonly FindingsReport[], built: string): void {
  if (writesToAPerson()) {
    for (const { file, findings } of reports) printForAPerson(file, findings);
    return;
  }
  if (!reports.length) return;
  const total = reports.reduce((sum, report) => sum + report.findings.length, 0);
  const names = reports.map(report => shownPath(report.file)).join(', ');
  say(cliText('cli.findings.footer', { command, count: cliCount('cli.findings.count', total), files: names, built: cliText(built) }));
}
