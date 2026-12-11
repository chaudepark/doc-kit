import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKitCss } from '../../packages/cli/cli/css.js';
import { ENHANCE_JS } from '../../packages/cli/cli/page.js';
import { getVersion } from '../../packages/cli/cli/version.js';
import { compileMd } from '../../packages/cli/studio/js/compiler.js';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const BENCH_DIR = `${REPO}/tests/fixtures/bench`;
export const FRAME_MS = 16;
export const REFERENCE_MACHINE = 'Apple M3, Node.js 26.15';
export const REFERENCE_CALIBRATION_MS = 1.8;
export const BENCH_INPUTS = [
  { name: 'small', file: 'small.md.txt', budgetMs: null },
  { name: 'long lines', file: 'long-lines.md.txt', budgetMs: FRAME_MS },
  { name: 'many lines', file: 'many-lines.md.txt', budgetMs: FRAME_MS },
];
const MANY_LINES_REPEATS = 20;
const LONG_LINES_TARGET_CHARS = 150 * 1024;
const COMPILE_OPTIONS = { kitCss: loadKitCss(), kitJs: ENHANCE_JS };
const DOCKIT_JS = `${REPO}/packages/cli/bin/dockit.js`;
const IMAGES_OF_SMALL = `${REPO}/docs/images`;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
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

function textMaker(random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const between = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
  const words = count => Array.from({ length: count }, () => pick(WORDS)).join(' ');
  const flourishes = [
    () => `**${words(between(2, 4))}**`,
    () => `\`${pick(CODE_WORDS)}\``,
    () => `[${words(between(2, 5))}](https://${pick(SOURCES)}/${between(100, 999)})`,
    () => `${between(2, 97)}%`,
    () => `— ${words(between(3, 6))} —`,
    () => `[${between(1, 60)}]`,
  ];
  const sentence = () => {
    const parts = [words(between(6, 14)), random() < 0.6 ? pick(flourishes)() : '', words(between(5, 12))].filter(Boolean);
    const text = parts.join(' ');
    return text[0].toUpperCase() + text.slice(1) + '.';
  };
  const sentences = (lo, hi) => Array.from({ length: between(lo, hi) }, sentence).join(' ');
  return { pick, between, words, sentences };
}

function longLinesSection(text, number) {
  const { between, words, sentences } = text;
  const lines = [`## ${number}. ${words(between(3, 7)).replace(/^./, c => c.toUpperCase())}`, '', sentences(6, 12), ''];
  for (let k = between(3, 6); k > 0; k--) lines.push(`- **${words(between(1, 3))}**: ${sentences(3, 8)}`);
  lines.push(`  - ${sentences(2, 5)}`, '', sentences(5, 10), '');
  for (let k = 1; k <= between(2, 4); k++) lines.push(`${k}. ${sentences(3, 7)}`);
  lines.push('', '| Option | Evidence | Assessment |', '| --- | --- | --- |');
  for (let k = between(2, 4); k > 0; k--) lines.push(`| ${words(between(1, 3))} | ${sentences(1, 3)} | ${sentences(1, 2)} |`);
  lines.push('', `> ${sentences(2, 4)}`, '');
  return lines;
}

export function longLinesInput() {
  const text = textMaker(seededRandom(131));
  const lines = ['# Deep research report: synthetic benchmark input', '', `> ${text.sentences(4, 6)}`, ''];
  for (let number = 1; lines.join('\n').length < LONG_LINES_TARGET_CHARS; number++) lines.push(...longLinesSection(text, number));
  return lines.join('\n');
}

export function manyLinesInput(small) {
  const [, frontmatter, body] = small.match(/^(---\n[\s\S]*?\n---\n)([\s\S]*)$/);
  return frontmatter + Array.from({ length: MANY_LINES_REPEATS }, () => body).join('\n');
}

export function generatedInputs(small) {
  return { 'long-lines.md.txt': longLinesInput(), 'many-lines.md.txt': manyLinesInput(small) };
}

export const readBenchInput = file => fs.readFileSync(`${BENCH_DIR}/${file}`, 'utf-8');

export function compileMs(raw) {
  const t0 = performance.now();
  compileMd(raw, 'bench.md', COMPILE_OPTIONS);
  return performance.now() - t0;
}

const CALIBRATION_TEXT = Array.from({ length: 1500 }, (_, i) => `- item ${i} with **bold ${i % 7}** and \`code_${i % 13}\` and [a link](https://example.org/${i}) & more`).join('\n');
export function calibrationMs() {
  const t0 = performance.now();
  let text = CALIBRATION_TEXT;
  for (let round = 0; round < 3; round++) {
    text = text.split('\n').map(line => line.trim().replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`\n]+)`/g, '<code>$1</code>')).join('\n');
    text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>').replace(/&(?!amp;)/g, '&amp;');
  }
  return performance.now() - t0;
}

export function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}
export const median = values => percentile(values, 0.5);

export function measureInterleaved(raw, { warmup = 10, rounds = 30 } = {}) {
  for (let k = 0; k < warmup; k++) {
    calibrationMs();
    compileMs(raw);
  }
  const compile = [], calibration = [];
  for (let k = 0; k < rounds; k++) {
    calibration.push(calibrationMs());
    compile.push(compileMs(raw));
  }
  return { compile, calibration };
}

export const slowdownOf = calibrationMedian => Math.max(1, calibrationMedian / REFERENCE_CALIBRATION_MS);

function dockitHtmlMs(dir, file, runs) {
  const src = `${dir}/${file.replace(/\.txt$/, '')}`;
  fs.copyFileSync(`${BENCH_DIR}/${file}`, src);
  const times = [];
  for (let k = 0; k < runs; k++) {
    const t0 = performance.now();
    const result = spawnSync(process.execPath, [DOCKIT_JS, 'html', src, '-o', `${dir}/out.html`], { cwd: dir, encoding: 'utf-8' });
    times.push(performance.now() - t0);
    if (result.status !== 0) throw new Error(`dockit html ${file} failed: ${result.stderr}`);
  }
  return median(times);
}

const ms = value => `${value.toFixed(2)} ms`;
const kb = text => `${(Buffer.byteLength(text, 'utf-8') / 1024).toFixed(1)} KB`;

function budgetCell(input, compileMedian, slowdown) {
  if (!input.budgetMs) return '-';
  const budget = input.budgetMs * slowdown;
  if (compileMedian >= budget) process.exitCode = 1;
  return `${ms(budget)} ${compileMedian < budget ? 'ok' : 'OVER'}`;
}

function benchRow(input, dir) {
  const raw = readBenchInput(input.file);
  const { compile, calibration } = measureInterleaved(raw, { warmup: 20, rounds: 100 });
  const compileMedian = median(compile), slowdown = slowdownOf(median(calibration));
  return [input.name, kb(raw), String(raw.split('\n').length), ms(compileMedian), ms(percentile(compile, 0.9)), budgetCell(input, compileMedian, slowdown), ms(dockitHtmlMs(dir, input.file, 10))];
}

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)));
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd()).join('\n');
}

function printBench() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-bench-')));
  try {
    fs.cpSync(IMAGES_OF_SMALL, `${dir}/images`, { recursive: true });
    const header = ['input', 'size', 'lines', 'compileMd median', 'p90', 'budget', 'dockit html median'];
    const rows = BENCH_INPUTS.map(input => benchRow(input, dir));
    process.stdout.write(`doc-kit ${getVersion()} bench, Node.js ${process.versions.node}, ${os.cpus()[0]?.model ?? os.arch()}\n`
      + `a budget grows by how much slower than ${ms(REFERENCE_CALIBRATION_MS)} (${REFERENCE_MACHINE}) a calibration loop runs between the compiles\n\n`
      + `${table([header, ...rows])}\n`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeInputs() {
  for (const [file, text] of Object.entries(generatedInputs(readBenchInput('small.md.txt')))) fs.writeFileSync(`${BENCH_DIR}/${file}`, text);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = process.argv.includes('--write-inputs') ? writeInputs : printBench;
  run();
}
