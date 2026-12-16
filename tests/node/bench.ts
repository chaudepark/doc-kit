import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { getVersion } from '../../packages/cli/cli/version.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { askedToWriteInputs } from './schemas/run-environment.ts';

export interface BenchInput {
  readonly name: string;
  readonly file: string;
  readonly budgetMs: number | null;
}

export interface Measurements {
  readonly compile: number[];
  readonly calibration: number[];
}

interface TextMaker {
  readonly pick: <Item>(list: readonly Item[]) => Item;
  readonly between: (lowest: number, highest: number) => number;
  readonly words: (count: number) => string;
  readonly sentences: (lowest: number, highest: number) => string;
}

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const BENCH_DIR = `${REPO}/tests/fixtures/bench`;
export const FRAME_MS = 16;
export const REFERENCE_MACHINE = 'Apple M3, Node.js 26.15';
export const REFERENCE_CALIBRATION_MS = 1.8;
export const BENCH_INPUTS: readonly BenchInput[] = [
  { name: 'small', file: 'small.md.txt', budgetMs: null },
  { name: 'long lines', file: 'long-lines.md.txt', budgetMs: FRAME_MS },
  { name: 'many lines', file: 'many-lines.md.txt', budgetMs: FRAME_MS },
];
const MANY_LINES_REPEATS = 20;
const LONG_LINES_TARGET_CHARS = 150 * 1024;
const COMPILE_OPTIONS = { kitCss: loadKitCss(), kitJs: ENHANCE_JS };
const DOCKIT_JS = `${REPO}/packages/cli/bin/dockit.ts`;
const IMAGES_OF_SMALL = `${REPO}/docs/images`;
const FRONTMATTER_AND_BODY = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/;

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ('the a of and to in for with on by as that this which from across while under over between within each per their its '
  + 'model models agent agents evaluation benchmark latency throughput retrieval context window token tokens inference training dataset '
  + 'datasets deployment pipeline pipelines vendor vendors market adoption enterprise enterprises cost costs revenue margin growth '
  + 'regulation compliance privacy security risk risks governance policy audit framework frameworks architecture infrastructure cluster '
  + 'accelerator accelerators memory bandwidth cache storage network workload workloads customer customers analyst analysts report '
  + 'survey estimate estimates forecast scenario baseline variance median quartile signal evidence finding findings approach method '
  + 'methods result results trade-off constraint constraints integration integrations rollout migration operator operators region '
  + 'regions quarter fiscal annual capacity demand supply chain hardware software open-source proprietary licensing pricing tier tiers').split(' ');
const CODE_WORDS = ['p95_latency', 'max_tokens', 'kv_cache', 'batch_size', 'top_k', 'eval_harness', 'temperature=0.2', 'fp8', 'int4', 'RAG'];
const SOURCES = ['example.org/reports', 'example.com/research', 'example.net/papers', 'example.org/filings', 'example.com/benchmarks'];

function picker(random: () => number): <Item>(list: readonly Item[]) => Item {
  return <Item,>(list: readonly Item[]): Item => {
    const picked = list[Math.floor(random() * list.length)];
    if (picked === undefined) throw new RangeError('picked from an empty list');
    return picked;
  };
}

function flourishesOf(text: Omit<TextMaker, 'sentences'>): (() => string)[] {
  const { pick, between, words } = text;
  return [
    () => `**${words(between(2, 4))}**`,
    () => `\`${pick(CODE_WORDS)}\``,
    () => `[${words(between(2, 5))}](https://${pick(SOURCES)}/${between(100, 999)})`,
    () => `${between(2, 97)}%`,
    () => `— ${words(between(3, 6))} —`,
    () => `[${between(1, 60)}]`,
  ];
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function textMaker(random: () => number): TextMaker {
  const pick = picker(random);
  const between = (lowest: number, highest: number): number => lowest + Math.floor(random() * (highest - lowest + 1));
  const words = (count: number): string => Array.from({ length: count }, () => pick(WORDS)).join(' ');
  const flourishes = flourishesOf({ pick, between, words });
  const sentence = (): string => {
    const parts = [words(between(6, 14)), random() < 0.6 ? pick(flourishes)() : '', words(between(5, 12))].filter(Boolean);
    return capitalized(parts.join(' ')) + '.';
  };
  const sentences = (lowest: number, highest: number): string => Array.from({ length: between(lowest, highest) }, sentence).join(' ');
  return { pick, between, words, sentences };
}

function longLinesSection(text: TextMaker, number: number): string[] {
  const { between, words, sentences } = text;
  const lines = [`## ${number}. ${capitalized(words(between(3, 7)))}`, '', sentences(6, 12), ''];
  for (let i = between(3, 6); i > 0; i--) lines.push(`- **${words(between(1, 3))}**: ${sentences(3, 8)}`);
  lines.push(`  - ${sentences(2, 5)}`, '', sentences(5, 10), '');
  for (let i = 1; i <= between(2, 4); i++) lines.push(`${i}. ${sentences(3, 7)}`);
  lines.push('', '| Option | Evidence | Assessment |', '| --- | --- | --- |');
  for (let i = between(2, 4); i > 0; i--) lines.push(`| ${words(between(1, 3))} | ${sentences(1, 3)} | ${sentences(1, 2)} |`);
  lines.push('', `> ${sentences(2, 4)}`, '');
  return lines;
}

export function longLinesInput(): string {
  const text = textMaker(seededRandom(131));
  const lines = ['# Deep research report: synthetic benchmark input', '', `> ${text.sentences(4, 6)}`, ''];
  for (let number = 1; lines.join('\n').length < LONG_LINES_TARGET_CHARS; number++) lines.push(...longLinesSection(text, number));
  return lines.join('\n');
}

export function manyLinesInput(small: string): string {
  const [, frontmatter = '', body = ''] = FRONTMATTER_AND_BODY.exec(small) ?? [];
  return frontmatter + Array.from({ length: MANY_LINES_REPEATS }, () => body).join('\n');
}

export function generatedInputs(small: string): Record<string, string> {
  return { 'long-lines.md.txt': longLinesInput(), 'many-lines.md.txt': manyLinesInput(small) };
}

export const readBenchInput = (file: string): string => fs.readFileSync(`${BENCH_DIR}/${file}`, 'utf-8');

export function compileMs(raw: string): number {
  const started = performance.now();
  compileMd(raw, 'bench.md', COMPILE_OPTIONS);
  return performance.now() - started;
}

const CALIBRATION_TEXT = Array.from({ length: 1500 }, (_, item) => `- item ${item} with **bold ${item % 7}** and \`code_${item % 13}\` and [a link](https://example.org/${item}) & more`).join('\n');

const calibrationRound = (text: string): string =>
  text.split('\n').map(line => line.trim().replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`\n]+)`/g, '<code>$1</code>')).join('\n')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>').replace(/&(?!amp;)/g, '&amp;');

export function calibrationMs(): number {
  const started = performance.now();
  let text = CALIBRATION_TEXT;
  for (let round = 0; round < 3; round++) text = calibrationRound(text);
  return performance.now() - started;
}

export function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? Number.NaN;
}
export const median = (values: readonly number[]): number => percentile(values, 0.5);

export function measureInterleaved(raw: string, { warmup = 10, rounds = 30 } = {}): Measurements {
  for (let round = 0; round < warmup; round++) {
    calibrationMs();
    compileMs(raw);
  }
  const compile: number[] = [], calibration: number[] = [];
  for (let round = 0; round < rounds; round++) {
    calibration.push(calibrationMs());
    compile.push(compileMs(raw));
  }
  return { compile, calibration };
}

export const slowdownOf = (calibrationMedian: number): number => Math.max(1, calibrationMedian / REFERENCE_CALIBRATION_MS);

function timedHtmlRun(source: string, dir: string, file: string): number {
  const started = performance.now();
  const result = spawnSync(process.execPath, [DOCKIT_JS, 'html', source, '-o', `${dir}/out.html`], { cwd: dir, encoding: 'utf-8' });
  const elapsed = performance.now() - started;
  if (result.status !== 0) throw new Error(`dockit html ${file} failed: ${result.stderr}`);
  return elapsed;
}

function dockitHtmlMs(dir: string, file: string, runs: number): number {
  const source = `${dir}/${file.replace(/\.txt$/, '')}`;
  fs.copyFileSync(`${BENCH_DIR}/${file}`, source);
  return median(Array.from({ length: runs }, () => timedHtmlRun(source, dir, file)));
}

const milliseconds = (value: number): string => `${value.toFixed(2)} ms`;
const kilobytes = (text: string): string => `${(Buffer.byteLength(text, 'utf-8') / 1024).toFixed(1)} KB`;

function budgetCell(input: BenchInput, compileMedian: number, slowdown: number): string {
  if (!input.budgetMs) return '-';
  const budget = input.budgetMs * slowdown;
  if (compileMedian >= budget) process.exitCode = 1;
  return `${milliseconds(budget)} ${compileMedian < budget ? 'ok' : 'OVER'}`;
}

function benchRow(input: BenchInput, dir: string): string[] {
  const raw = readBenchInput(input.file);
  const { compile, calibration } = measureInterleaved(raw, { warmup: 20, rounds: 100 });
  const compileMedian = median(compile), slowdown = slowdownOf(median(calibration));
  return [input.name, kilobytes(raw), String(raw.split('\n').length), milliseconds(compileMedian), milliseconds(percentile(compile, 0.9)), budgetCell(input, compileMedian, slowdown), milliseconds(dockitHtmlMs(dir, input.file, 10))];
}

function table(rows: readonly (readonly string[])[]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map(row => (row[column] ?? '').length)));
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  ').trimEnd()).join('\n');
}

function benchReport(dir: string): string {
  const header = ['input', 'size', 'lines', 'compileMd median', 'p90', 'budget', 'dockit html median'];
  const rows = BENCH_INPUTS.map(input => benchRow(input, dir));
  return `doc-kit ${getVersion()} bench, Node.js ${process.versions.node}, ${os.cpus()[0]?.model ?? os.arch()}\n`
    + `a budget grows by how much slower than ${milliseconds(REFERENCE_CALIBRATION_MS)} (${REFERENCE_MACHINE}) a calibration loop runs between the compiles\n\n`
    + `${table([header, ...rows])}\n`;
}

function printBench(): void {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-bench-')));
  try {
    fs.cpSync(IMAGES_OF_SMALL, `${dir}/images`, { recursive: true });
    process.stdout.write(benchReport(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeInputs(): void {
  for (const [file, text] of Object.entries(generatedInputs(readBenchInput('small.md.txt')))) fs.writeFileSync(`${BENCH_DIR}/${file}`, text);
}

if (import.meta.main) {
  const run = askedToWriteInputs() ? writeInputs : printBench;
  run();
}
