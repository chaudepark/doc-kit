import { diagnoseMd } from '../studio/js/compiler.js';
import { checkPageHtml } from './check.js';
import { diagnoseFiles, findingBlock, printAgentBrief, printForAPerson } from './findings.js';
import { loadKitCss } from './css.js';
import { HTML_EXTS, MD_EXTS } from './html.js';
import { needFile } from './interactive.js';
import { fail, readText } from './io.js';
import { cliCount, cliText, writesToAPerson } from './lang.js';
import { baseName, exists, pyPath, resolvePath, suffixOf } from './paths.js';
import { formatFixed, startTimer } from './text.js';

const say = line => process.stdout.write(line + '\n');

const countOf = n => (n ? cliCount('cli.findings.count', n) : cliText('cli.check.noFindings'));

export function reportMarkdown(file) {
  const timer = startTimer();
  const src = resolvePath(file);
  if (!exists(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'check', path: src }));
  const { findings } = diagnoseMd(readText(src));
  if (writesToAPerson()) {
    printForAPerson(src, findings);
    return findings.length;
  }
  for (const finding of findings) findingBlock(src, finding).forEach(say);
  say(cliText('cli.check.done', { file: baseName(src), count: countOf(findings.length), ms: formatFixed(timer(), 2) }));
  return findings.length;
}

function checkPageFile(file, kitCss) {
  const problems = checkPageHtml(readText(file), kitCss);
  for (const problem of problems) process.stderr.write(`${file}: ${problem}\n`);
  return problems.length > 0;
}

const isHtmlFile = file => HTML_EXTS.includes(suffixOf(file).toLowerCase());

async function filesToCheck(args) {
  return args.files.length ? args.files : [await needFile('check', [...MD_EXTS, ...HTML_EXTS], 'guide.md')];
}

function checkOne(f, tally) {
  const file = pyPath(f);
  if (!isHtmlFile(file)) {
    tally.findings += reportMarkdown(f);
    return;
  }
  tally.kitCss = tally.kitCss || loadKitCss();
  tally.pages += 1;
  tally.bad += checkPageFile(file, tally.kitCss) ? 1 : 0;
}

export async function cmdCheck(args) {
  const files = await filesToCheck(args);
  const tally = { kitCss: '', pages: 0, bad: 0, findings: 0 };
  printAgentBrief(diagnoseFiles(files.map(resolvePath).filter(exists)));
  const timer = startTimer();
  for (const f of files) checkOne(f, tally);
  const elapsed = timer();
  if (tally.pages && !tally.bad) say(cliText('cli.check.pagesOk', { count: tally.pages, ms: formatFixed(elapsed, 2) }));
  return tally.bad || tally.findings ? 1 : 0;
}
