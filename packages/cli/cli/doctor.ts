import { diagnoseMd } from '../studio/js/compiler.ts';
import { type ArgValues, argList } from './args.ts';
import { checkPageHtml } from './check.ts';
import { loadKitCss } from './css.ts';
import { HTML_SUFFIXES, MARKDOWN_SUFFIXES } from './files.ts';
import { diagnoseFiles, findingBlock, printAgentBrief, printForAPerson } from './findings.ts';
import { needFile } from './interactive.ts';
import { fail, readText } from './io.ts';
import { cliCount, cliText, writesToAPerson } from './lang.ts';
import { baseName, exists, pyPath, resolvePath, suffixOf } from './paths.ts';
import { startTimer } from './text.ts';

interface CheckTally {
  kitCss: string;
  pages: number;
  bad: number;
  findings: number;
}

const say = (line: string): boolean => process.stdout.write(line + '\n');

const countOf = (count: number): string => (count ? cliCount('cli.findings.count', count) : cliText('cli.check.noFindings'));

export function reportMarkdown(file: string): number {
  const timer = startTimer();
  const src = resolvePath(file);
  if (!exists(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'check', path: src }));
  const { findings } = diagnoseMd(readText(src));
  if (writesToAPerson()) {
    printForAPerson(src, findings);
    return findings.length;
  }
  for (const finding of findings) findingBlock(src, finding).forEach(say);
  say(cliText('cli.check.done', { file: baseName(src), count: countOf(findings.length), ms: timer().toFixed(2) }));
  return findings.length;
}

function checkPageFile(file: string, kitCss: string): boolean {
  const problems = checkPageHtml(readText(file), kitCss);
  for (const problem of problems) process.stderr.write(`${file}: ${problem}\n`);
  return problems.length > 0;
}

const isHtmlFile = (file: string): boolean => HTML_SUFFIXES.includes(suffixOf(file).toLowerCase());

async function filesToCheck(args: ArgValues): Promise<readonly string[]> {
  const files = argList(args, 'files');
  return files.length ? files : [await needFile('check', [...MARKDOWN_SUFFIXES, ...HTML_SUFFIXES], 'guide.md')];
}

function checkOne(given: string, tally: CheckTally): void {
  const file = pyPath(given);
  if (!isHtmlFile(file)) {
    tally.findings += reportMarkdown(given);
    return;
  }
  tally.kitCss = tally.kitCss || loadKitCss();
  tally.pages += 1;
  tally.bad += checkPageFile(file, tally.kitCss) ? 1 : 0;
}

export async function cmdCheck(args: ArgValues): Promise<number> {
  const files = await filesToCheck(args);
  const tally: CheckTally = { kitCss: '', pages: 0, bad: 0, findings: 0 };
  printAgentBrief(diagnoseFiles(files.map(resolvePath).filter(exists)));
  const timer = startTimer();
  for (const file of files) checkOne(file, tally);
  const elapsed = timer();
  if (tally.pages && !tally.bad) say(cliText('cli.check.pagesOk', { count: tally.pages, ms: elapsed.toFixed(2) }));
  return tally.bad || tally.findings ? 1 : 0;
}
