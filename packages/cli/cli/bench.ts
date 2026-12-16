import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { compileMd } from '../studio/js/compiler.ts';
import { type ArgValues, argText } from './args.ts';
import { checkPageHtml } from './check.ts';
import { loadKitCss } from './css.ts';
import { fail, readText } from './io.ts';
import { cliText } from './lang.ts';
import { ENHANCE_JS, localImageReader } from './page.ts';
import { baseName, isFile, parentOf, pyPath, resolvePath } from './paths.ts';
import { startTimer } from './text.ts';
import { REPO_ROOT, getVersion } from './version.ts';

interface BenchInput {
  readonly src: string;
  readonly raw: string;
  readonly kitCss: string;
}

interface InProcessTimes {
  readonly times: readonly number[];
  readonly lastPage: string;
}

const BENCH_RUNS = 100;
const BENCH_PROCESS_RUNS = 5;
const LAUNCHERS: readonly string[] = ['dockit.ts', 'dockit.js'].map(name => fileURLToPath(new URL(`../bin/${name}`, import.meta.url)));
const DOCKIT_BIN = LAUNCHERS.find(file => fs.existsSync(file)) ?? LAUNCHERS[1] ?? '';

const say = (line: string): boolean => process.stdout.write(line + '\n');
const ascending = (values: readonly number[]): number[] => [...values].sort((first, second) => first - second);
const sumOf = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function benchInput(inputArg: string | null): string {
  if (inputArg) return resolvePath(inputArg);
  const defaultSrc = `${REPO_ROOT}/apps/web/sample.md`;
  if (!isFile(defaultSrc)) throw fail(cliText('cli.bench.noInput'));
  return defaultSrc;
}

function buildAndCheckInProcess({ src, raw, kitCss }: BenchInput): string {
  const page = compileMd(raw, baseName(src), { kitCss, kitJs: ENHANCE_JS, readLocalImage: localImageReader(parentOf(src)) }).fullHtml;
  const problems = checkPageHtml(page, kitCss);
  if (problems.length) throw fail(cliText('cli.bench.checkFailed', { problems: problems.join('; ') }));
  return page;
}

function median(values: readonly number[]): number {
  const sorted = ascending(values);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2;
}

function timeOneDockitHtmlProcess(argv: readonly string[]): number {
  const timer = startTimer();
  const result = spawnSync(process.execPath, argv, { cwd: REPO_ROOT, encoding: 'utf-8' });
  const elapsed = timer();
  if (result.status !== 0) throw fail(cliText('cli.bench.htmlFailed', { error: (result.stderr ?? '').trim() }));
  return elapsed;
}

function timeDockitHtmlFromTheShell(src: string): number[] {
  const temporaryDirectory = fs.mkdtempSync(`${pyPath(os.tmpdir())}/tmp`);
  try {
    const argv = [DOCKIT_BIN, 'html', src, '-o', `${temporaryDirectory}/bench.html`];
    return Array.from({ length: BENCH_PROCESS_RUNS }, () => timeOneDockitHtmlProcess(argv));
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function timeInProcessBuilds(input: BenchInput): InProcessTimes {
  const times: number[] = [];
  let lastPage = '';
  for (let run = 0; run < BENCH_RUNS; run++) {
    const timer = startTimer();
    const page = buildAndCheckInProcess(input);
    times.push(timer());
    lastPage = page;
  }
  return { times, lastPage };
}

function benchReport(input: BenchInput, { times, lastPage }: InProcessTimes, runs: readonly number[]): string {
  const mean = sumOf(times) / times.length;
  return cliText('cli.bench.report', {
    version: getVersion(),
    runs: BENCH_RUNS,
    file: baseName(input.src),
    mean: mean.toFixed(2),
    median: median(times).toFixed(2),
    p95: (ascending(times)[Math.floor(times.length * 0.95) - 1] ?? Number.NaN).toFixed(2),
    throughput: (1000 / mean).toFixed(0),
    processMedian: median(runs).toFixed(0),
    processRuns: runs.length,
    cssKb: (Buffer.byteLength(input.kitCss, 'utf-8') / 1024).toFixed(2),
    htmlKb: (Buffer.byteLength(lastPage, 'utf-8') / 1024).toFixed(2),
  });
}

export function cmdBench(args: ArgValues): number {
  const src = benchInput(argText(args, 'input'));
  if (!isFile(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'bench', path: src }));
  const kitCss = loadKitCss();
  const input: BenchInput = { src, raw: readText(src), kitCss };
  const inProcess = timeInProcessBuilds(input);
  say(benchReport(input, inProcess, timeDockitHtmlFromTheShell(src)));
  return 0;
}
