import path from 'node:path';
import { diagnoseMd } from '../studio/js/compiler.js';
import { readText } from './io.js';

export const AGENT_BRIEF = `doc-kit brief (stdout is not a terminal, and the document has findings):
doc-kit makes pages anyone can read, people new to the topic included. A document is expected to use:
- a summary first: \`lead:\` in the frontmatter (one sentence), or a :::tldr block of 3 bullets right under the # title;
- :::glossary at the end, \`- Term: plain explanation\` for every term a newcomer may not know; each use of a term gets a ? balloon;
- :::deep around detail a first-time reader can skip (specs, edge cases, long tables or code). It hides nothing: the page gets a Simple | Full switch and each reader picks; :::simple holds a plain version shown in Simple;
- short paragraphs (1-3 sentences), lists, tables and :::steps instead of walls of text; :::note, :::warn and :::analogy where they help.
Below, each finding is \`file:line: what to fix\`, then a snippet to paste and fill in, in the document's language.
Fix them in the .md and run dockit again; dockit check <file.md> exits 1 until none remain.`;

const MARKDOWN_EXTS = ['.md', '.markdown'];
const say = line => process.stdout.write(line + '\n');
const clip = text => ([...text].length > 48 ? `${[...text].slice(0, 47).join('')}...` : text);
const termList = terms => terms.map(({ term, count }) => `${term} (${count}x)`).join(', ');
const countOf = n => `${n} finding${n === 1 ? '' : 's'}`;

const SAYS = {
  summary: () => 'no summary at the top: put the answer first, with `lead:` in the frontmatter or a :::tldr block under the title',
  heading: f => `heading level skips from h${f.from} to h${f.to} ("${f.text}"): use h${f.from + 1} here`,
  section: f => `section "${f.title}" is one long run of prose: split it with ### subheadings, a list or a table`,
  paragraph: () => 'paragraph too long: keep paragraphs to 1-3 sentences, or turn it into a list',
  alt: () => 'image without alt text: write what it shows, as ![what the image shows](file)',
  glossary: f => `frequent terms a newcomer may not know are not explained: ${termList(f.terms)}; define them in :::glossary`,
  depth: f => `long page without :::deep${f.title ? ` (the longest section is "${f.title}")` : ''}: wrap the detail in :::deep so readers can switch between Simple and Full`,
  template: f => `example text left from dockit new ("${clip(f.text)}"): replace it with this document's own content, or delete it`,
  'long-item': f => `list item ${f.width} characters wide: split it into shorter items, or move the detail into :::deep`,
};

const glossaryEntries = f => f.terms.map(({ term }) => `- ${term}: <what it is, in one plain sentence>`);

const FIXES = {
  summary: () => ({
    how: 'paste right under the # title (or put `lead: <the answer in one sentence>` in the frontmatter):',
    snippet: [':::tldr', '- <the answer or decision, in one line>', '- <what it means for the reader>', '- <what the reader does next, and by when>', ':::'],
  }),
  glossary: f => (f.glossaryLine
    ? { how: `add these entries to the :::glossary at line ${f.glossaryLine}; each use of a term then gets a ? balloon that explains it:`, snippet: glossaryEntries(f) }
    : { how: 'paste at the end of the document; each use of a term then gets a ? balloon that explains it:', snippet: [':::glossary', ...glossaryEntries(f), ':::'] }),
  depth: f => ({
    how: `:::deep hides nothing: it gives the page a Simple | Full switch and each reader picks. Full shows everything; Simple folds each :::deep block to a one-line bar the reader can open, and shows the :::simple blocks. Wrap the detail a first-time reader can skip (specs, edge cases, long tables or code${f.title ? `, e.g. in "${f.title}"` : ''}):`,
    snippet: [':::deep <title of the detail>', '<the detail, moved here unchanged>', ':::', ':::simple', '<the same point in one or two plain sentences>', ':::'],
  }),
  'long-item': () => ({
    how: 'split it into a short item with sub-items, or keep the point and move the detail into :::deep:',
    snippet: ['- <the point, in one line>', '  - <one detail>', '  - <another detail>'],
  }),
};

export const findingMessage = finding => SAYS[finding.code](finding);

export function shownPath(file) {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}

export const findingLine = (file, finding) => `${shownPath(file)}:${finding.line}: ${findingMessage(finding)}`;

export function findingBlock(file, finding) {
  const fix = FIXES[finding.code]?.(finding);
  if (!fix) return [findingLine(file, finding)];
  return [findingLine(file, finding), `  Fix: ${fix.how}`, '  ```md', ...fix.snippet.map(line => `  ${line}`), '  ```'];
}

const isMarkdown = file => MARKDOWN_EXTS.includes(path.extname(file).toLowerCase());

export function diagnoseFiles(files) {
  return files.filter(isMarkdown).map(file => ({ file, findings: diagnoseMd(readText(file)).findings })).filter(report => report.findings.length);
}

export function printAgentBrief(reports) {
  if (reports.length && !process.stdout.isTTY) say(AGENT_BRIEF);
}

export function printFindings(reports) {
  printAgentBrief(reports);
  for (const { file, findings } of reports) {
    for (const finding of findings) findingBlock(file, finding).forEach(say);
  }
}

export function printFindingsFooter(command, reports, built) {
  if (!reports.length) return;
  const total = reports.reduce((n, report) => n + report.findings.length, 0);
  const names = reports.map(report => shownPath(report.file)).join(', ');
  say(`dockit ${command}: ${countOf(total)} in ${names} (above); ${built}, but fix them in the .md and run dockit again`);
}
