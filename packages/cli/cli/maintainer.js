import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { compileMd } from '../studio/js/compiler.js';
import { checkPageHtml } from './check.js';
import { auditWcagCss, loadKitCss, minifyCss } from './css.js';
import { guardOutputNotInput, resolveOutputPath } from './files.ts';
import { fail, readText, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { ENHANCE_JS, localImageReader } from './page.js';
import { baseName, isFile, parentOf, pyPath, resolvePath } from './paths.ts';
import { formatFixed, startTimer } from './text.ts';
import { KIT_CSS_PATH, REPO_ROOT, SRC_CSS_PATH, getVersion } from './version.ts';

const say = line => process.stdout.write(line + '\n');
export const isRepoCheckout = () => isFile(SRC_CSS_PATH);

function minifySource(srcArg) {
  if (srcArg) return pyPath(srcArg);
  if (isFile(SRC_CSS_PATH)) return SRC_CSS_PATH;
  throw fail(cliText('cli.minify.noInput'));
}

function minifyOutput(outArg, src) {
  if (outArg) return resolveOutputPath({ rawOut: outArg, defaultPath: KIT_CSS_PATH, defaultFilename: baseName(src), command: 'minify' });
  if (isRepoCheckout()) return KIT_CSS_PATH;
  throw fail(cliText('cli.minify.outRequired'));
}

export function cmdMinify(args) {
  const timer = startTimer();
  const src = minifySource(args.src);
  if (!isFile(src)) throw fail(cliText('cli.minify.sourceMissing', { path: src }));
  const out = minifyOutput(args.out, src);
  guardOutputNotInput(out, [src], 'minify');
  const raw = readText(src);
  const errors = auditWcagCss(raw);
  for (const error of errors) process.stderr.write(`${src}: ${error}\n`);
  if (errors.length) return 1;
  const minified = minifyCss(raw);
  fs.mkdirSync(parentOf(out), { recursive: true });
  writeText(out, minified + '\n');
  say(cliText('cli.minify.done', { file: baseName(src), path: out, kb: formatFixed([...minified].length / 1024, 1), ms: formatFixed(timer(), 2) }));
  return 0;
}

const BENCH_RUNS = 100;
const BENCH_PROCESS_RUNS = 5;
const LAUNCHERS = ['dockit.ts', 'dockit.js'].map(name => fileURLToPath(new URL(`../bin/${name}`, import.meta.url)));
const DOCKIT_BIN = LAUNCHERS.find(file => fs.existsSync(file)) ?? LAUNCHERS[1];

function benchInput(inputArg) {
  if (inputArg) return resolvePath(inputArg);
  const defaultSrc = `${REPO_ROOT}/apps/web/sample.md`;
  if (!isFile(defaultSrc)) throw fail(cliText('cli.bench.noInput'));
  return defaultSrc;
}

function buildAndCheckInProcess(src, raw, kitCss) {
  const page = compileMd(raw, baseName(src), { kitCss, kitJs: ENHANCE_JS, readLocalImage: localImageReader(parentOf(src)) }).fullHtml;
  return { page, problems: checkPageHtml(page, kitCss) };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function timeOneDockitHtmlProcess(argv) {
  const timer = startTimer();
  const result = spawnSync(process.execPath, argv, { cwd: REPO_ROOT, encoding: 'utf-8' });
  const elapsed = timer();
  if (result.status !== 0) throw fail(cliText('cli.bench.htmlFailed', { error: (result.stderr ?? '').trim() }));
  return elapsed;
}

function timeDockitHtmlFromTheShell(src) {
  const tempDir = fs.mkdtempSync(`${pyPath(os.tmpdir())}/tmp`);
  try {
    const argv = [DOCKIT_BIN, 'html', src, '-o', `${tempDir}/bench.html`];
    return Array.from({ length: BENCH_PROCESS_RUNS }, () => timeOneDockitHtmlProcess(argv));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function timeInProcessBuilds(src, raw, kitCss) {
  const times = [];
  let lastPage = '';
  for (let run = 0; run < BENCH_RUNS; run++) {
    const timer = startTimer();
    const { page, problems } = buildAndCheckInProcess(src, raw, kitCss);
    times.push(timer());
    if (problems.length) throw fail(cliText('cli.bench.checkFailed', { problems: problems.join('; ') }));
    lastPage = page;
  }
  return { times, lastPage };
}

export function cmdBench(args) {
  const src = benchInput(args.input);
  if (!isFile(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'bench', path: src }));
  const kitCss = loadKitCss();
  const { times, lastPage } = timeInProcessBuilds(src, readText(src), kitCss);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95) - 1];
  const runs = timeDockitHtmlFromTheShell(src);
  say(cliText('cli.bench.report', {
    version: getVersion(),
    runs: BENCH_RUNS,
    file: baseName(src),
    mean: formatFixed(mean, 2),
    median: formatFixed(median(times), 2),
    p95: formatFixed(p95, 2),
    throughput: formatFixed(1000 / mean, 0),
    processMedian: formatFixed(median(runs), 0),
    processRuns: runs.length,
    cssKb: formatFixed(Buffer.byteLength(kitCss, 'utf-8') / 1024, 2),
    htmlKb: formatFixed(Buffer.byteLength(lastPage, 'utf-8') / 1024, 2),
  }));
  return 0;
}
