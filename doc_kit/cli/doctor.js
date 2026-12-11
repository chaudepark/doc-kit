import { diagnoseMd } from '../studio/js/compiler.js';
import { checkPageHtml } from './check.js';
import { loadKitCss } from './css.js';
import { HTML_EXTS, MD_EXTS } from './html.js';
import { needFile } from './interactive.js';
import { fail, readText } from './io.js';
import { baseName, exists, pyPath, resolvePath, suffixOf } from './paths.js';
import { formatFixed, startTimer } from './text.js';

const say = line => process.stdout.write(line + '\n');

export function reportMarkdown(file) {
  const timer = startTimer();
  const src = resolvePath(file);
  if (!exists(src)) throw fail(`dockit check: file not found: ${src}`);
  const { score, grade, findings, categories } = diagnoseMd(readText(src));
  say(`dockit check: ${baseName(src)} — Readability Score ${score}/100 (${grade}) in ${formatFixed(timer(), 2)}ms`);
  if (!findings.length) say('  ✓ No cognitive-load issues found. Crisp and scannable!');
  findings.forEach((finding, i) => say(`  [${categories[i]}] ${finding}`));
  return 0;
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

export async function cmdCheck(args) {
  const files = await filesToCheck(args);
  const tally = { kitCss: '', pages: 0, bad: 0 };
  const timer = startTimer();
  for (const f of files) {
    const file = pyPath(f);
    if (!isHtmlFile(file)) {
      reportMarkdown(f);
      continue;
    }
    tally.kitCss = tally.kitCss || loadKitCss();
    tally.pages += 1;
    tally.bad += checkPageFile(file, tally.kitCss) ? 1 : 0;
  }
  const elapsed = timer();
  if (tally.pages && !tally.bad) say(`ok (${tally.pages} page(s), dark+light WCAG AA + self-contained verified in ${formatFixed(elapsed, 2)}ms)`);
  return tally.bad ? 1 : 0;
}
