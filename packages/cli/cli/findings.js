import path from 'node:path';
import { diagnoseMd, findingMessage, findingTerms } from '../studio/js/compiler.js';
import { i18nCount, i18nText } from '../studio/js/i18n.js';
import { readText } from './io.js';
import { cliCount, cliLang, cliText, usesColour, writesToAPerson } from './lang.js';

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

const MARKDOWN_EXTS = ['.md', '.markdown'];
const say = line => process.stdout.write(line + '\n');

const glossaryEntries = (lang, finding) => finding.terms.map(({ term }) => i18nText(lang, 'finding.glossary.entry', { term }));
const snippetLines = (lang, key) => i18nText(lang, key).split('\n');

const FIXES = {
  summary: lang => ({ how: i18nText(lang, 'finding.summary.how'), snippet: snippetLines(lang, 'finding.summary.snippet') }),
  glossary: (lang, f) => (f.glossaryLine
    ? { how: i18nText(lang, 'finding.glossary.howAt', { line: f.glossaryLine }), snippet: glossaryEntries(lang, f) }
    : { how: i18nText(lang, 'finding.glossary.howEnd'), snippet: [':::glossary', ...glossaryEntries(lang, f), ':::'] }),
  depth: (lang, f) => ({
    how: i18nText(lang, 'finding.depth.how', { example: f.title ? i18nText(lang, 'finding.depth.example', { title: f.title }) : '' }),
    snippet: snippetLines(lang, 'finding.depth.snippet'),
  }),
  'long-item': lang => ({ how: i18nText(lang, 'finding.long-item.how'), snippet: snippetLines(lang, 'finding.long-item.snippet') }),
};

export function shownPath(file) {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}

export const findingLine = (file, finding, lang = cliLang()) => `${shownPath(file)}:${finding.line}: ${findingMessage(lang, finding)}`;

export function findingBlock(file, finding, lang = cliLang()) {
  const fix = FIXES[finding.code]?.(lang, finding);
  if (!fix) return [findingLine(file, finding, lang)];
  return [findingLine(file, finding, lang), `  ${i18nText(lang, 'finding.fix', { how: fix.how })}`, '  ```md', ...fix.snippet.map(line => `  ${line}`), '  ```'];
}

const isMarkdown = file => MARKDOWN_EXTS.includes(path.extname(file).toLowerCase());

export function diagnoseFiles(files) {
  return files.filter(isMarkdown).map(file => ({ file, findings: diagnoseMd(readText(file)).findings })).filter(report => report.findings.length);
}

export const HUMAN_FINDING_ORDER = ['summary', 'glossary', 'two-meanings', 'depth', 'section', 'paragraph', 'long-item', 'heading', 'alt', 'template'];
const HUMAN_SNIPPET_INDENT = '    ';
const styled = (code, text, color) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = (text, color) => styled(1, text, color);
const dim = (text, color) => styled(2, text, color);

function humanSnippet(lang, group) {
  const fix = FIXES[group[0].code]?.(lang, group[0]);
  return fix ? fix.snippet : [];
}

const labelTerms = (lang, group) => (group[0].terms ? findingTerms(lang, group[0].terms) : group.map(finding => finding.term).filter(Boolean).join(i18nText(lang, 'finding.termSeparator')));

function humanGroupLines(lang, group, color) {
  const [first] = group;
  const numbers = group.map(finding => finding.line).join(i18nText(lang, 'cli.human.lineSeparator'));
  const label = i18nText(lang, `finding.${first.code}.label`, { terms: labelTerms(lang, group) });
  const line = i18nText(lang, 'cli.human.line', {
    label: bold(label, color),
    lines: dim(i18nCount(lang, 'cli.human.lines', group.length, { lines: numbers }), color),
    hint: i18nText(lang, `finding.${first.code}.hint`),
  });
  return [`  ${line}`, ...humanSnippet(lang, group).map(snippetLine => dim(HUMAN_SNIPPET_INDENT + snippetLine, color))];
}

const groupsInHumanOrder = findings => HUMAN_FINDING_ORDER.map(code => findings.filter(finding => finding.code === code)).filter(group => group.length);

export function humanFindingLines(file, findings, { lang, color }) {
  const count = findings.length ? i18nCount(lang, 'cli.human.count', findings.length) : i18nText(lang, 'cli.human.none');
  const header = bold(i18nText(lang, 'cli.human.header', { file, count }), color);
  return [header, ...groupsInHumanOrder(findings).flatMap(group => humanGroupLines(lang, group, color))];
}

export function printForAPerson(file, findings) {
  humanFindingLines(path.basename(file), findings, { lang: cliLang(), color: usesColour(process.stdout) }).forEach(say);
  if (findings.length) say(cliText('cli.human.studio', { file: shownPath(file) }));
}

const lacksStructure = finding => finding.code === 'summary' || finding.code === 'depth' || (finding.code === 'glossary' && finding.glossaryLine === null);
const needsBrief = reports => reports.some(report => report.findings.some(lacksStructure));

export function printAgentBrief(reports) {
  if (!reports.length || process.stdout.isTTY) return;
  say(needsBrief(reports) ? AGENT_BRIEF : GUIDE_POINTER);
}

export function printFindings(reports) {
  if (writesToAPerson()) return;
  printAgentBrief(reports);
  for (const { file, findings } of reports) {
    for (const finding of findings) findingBlock(file, finding).forEach(say);
  }
}

export function printFindingsFooter(command, reports, built) {
  if (writesToAPerson()) {
    for (const { file, findings } of reports) printForAPerson(file, findings);
    return;
  }
  if (!reports.length) return;
  const total = reports.reduce((n, report) => n + report.findings.length, 0);
  const names = reports.map(report => shownPath(report.file)).join(', ');
  say(cliText('cli.findings.footer', { command, count: cliCount('cli.findings.count', total), files: names, built: cliText(built) }));
}
