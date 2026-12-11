import { diagnoseMd } from '../studio/js/compiler.js';
import { checkPageHtml } from './check.js';
import { diagnoseFiles, findingBlock, printAgentBrief } from './findings.js';
import { loadKitCss } from './css.js';
import { HTML_EXTS, MD_EXTS } from './html.js';
import { needFile } from './interactive.js';
import { fail, readText } from './io.js';
import { baseName, exists, pyPath, resolvePath, suffixOf } from './paths.js';
import { formatFixed, startTimer } from './text.js';

const say = line => process.stdout.write(line + '\n');

const countOf = n => (n ? `${n} finding${n === 1 ? '' : 's'}` : 'no findings');

export function reportMarkdown(file) {
  const timer = startTimer();
  const src = resolvePath(file);
  if (!exists(src)) throw fail(`dockit check: file not found: ${src}`);
  const { findings } = diagnoseMd(readText(src));
  for (const finding of findings) findingBlock(src, finding).forEach(say);
  say(`dockit check: ${baseName(src)} — ${countOf(findings.length)} in ${formatFixed(timer(), 2)}ms`);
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
  if (tally.pages && !tally.bad) say(`ok (${tally.pages} page(s), dark+light WCAG AA + self-contained verified in ${formatFixed(elapsed, 2)}ms)`);
  return tally.bad || tally.findings ? 1 : 0;
}
