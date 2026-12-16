import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { buildPlaygroundHtml } from '../../packages/cli/cli/playground.ts';
import { readJsonRecord, textAt } from './schemas/release-repo.ts';
import { pathAndHome } from './schemas/run-environment.ts';

export type CommandLine = readonly [string, ...string[]];

export interface OutcomeSpec {
  readonly argv: readonly string[] | ((cwd: string) => readonly string[]);
  readonly setup?: (cwd: string) => void;
  readonly env?: Readonly<Record<string, string>>;
  readonly cli?: CommandLine;
}

export interface Outcome {
  readonly cwd: string;
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly files: Readonly<Record<string, string>>;
}

interface ProcessRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface RunRequest {
  readonly cli: CommandLine;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const NODE_CLI: CommandLine = [process.execPath, `${REPO}/packages/cli/bin/dockit.ts`];
const CORPUS_FIXTURE = `${REPO}/tests/fixtures/corpus`;
const VERSION = textAt(readJsonRecord('packages/cli/package.json'), 'version');
const LONGEST_INLINE_TEXT = 2048;
const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-cli-')));
const FAKE_BROWSER = `${SCRATCH}/fake-browser.mjs`;
const PARALLEL = Math.max(2, os.availableParallelism());
const TIMING = /\bin [0-9]+(?:\.[0-9]+)?ms\b/g;
const SIZE_OF_A_FILE = /(?<!\S)(\S+) \(([0-9]+\.[0-9]) KB\)/g;
const KIT_CSS = loadKitCss();
const PLAYGROUND = buildPlaygroundHtml();
export const CORPUS = `${SCRATCH}/corpus`;

fs.writeFileSync(FAKE_BROWSER, `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const argv = process.argv.slice(2);
const printTo = argv.find(arg => arg.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
const temporaryDirectory = path.dirname(printTo);
fs.copyFileSync(fileURLToPath(argv[argv.length - 1]), printTo);
fs.writeFileSync('browser-args.json', JSON.stringify(argv.map(arg => arg.replaceAll(temporaryDirectory, '<TMP>')), null, 1));
`, { mode: 0o755 });

afterAll(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

export const trackedFiles = (pattern: string): string[] => execFileSync('git', ['ls-files', '-z', '--', pattern], { cwd: REPO, encoding: 'utf-8' }).split('\0').filter(Boolean).sort();

function filesBelow(dir: string, prefix = ''): string[] {
  return fs.readdirSync(`${dir}/${prefix}`, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? filesBelow(dir, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
}

function placeInCorpus(from: string, rel: string): void {
  fs.mkdirSync(path.dirname(`${CORPUS}/${rel}`), { recursive: true });
  fs.copyFileSync(from, `${CORPUS}/${rel}`);
}

export function corpusMarkdown(): string[] {
  if (fs.existsSync(CORPUS)) return filesBelow(CORPUS).filter(rel => rel.endsWith('.md')).sort();
  for (const rel of filesBelow(CORPUS_FIXTURE)) placeInCorpus(`${CORPUS_FIXTURE}/${rel}`, rel.replace(/\.txt$/, ''));
  for (const rel of trackedFiles('docs/images/*')) placeInCorpus(`${REPO}/${rel}`, rel);
  for (const rel of trackedFiles('tests/*.md')) placeInCorpus(`${REPO}/${rel}`, rel);
  return corpusMarkdown();
}

function run(request: RunRequest): Promise<ProcessRun> {
  const [command, ...leading] = request.cli;
  return new Promise(resolve => {
    const child = spawn(command, [...leading, ...request.argv], {
      cwd: request.cwd,
      env: { ...pathAndHome(), CI: '1', LANG: 'C', DOCKIT_BROWSER: FAKE_BROWSER, ...request.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [], errors: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('close', code => {
      resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(errors).toString() });
    });
  });
}

function sizeOf(file: string): string | null {
  try {
    return (fs.statSync(file).size / 1024).toFixed(1);
  } catch {
    return null;
  }
}

const sizesChecked = (text: string, cwd: string): string =>
  text.replace(SIZE_OF_A_FILE, (whole, named: string, size: string) => (sizeOf(path.resolve(cwd, named)) === size ? `${named} (<SIZE OF THE FILE> KB)` : whole));
const withoutAssets = (text: string): string => (text === PLAYGROUND ? '<STUDIO PLAYGROUND BUNDLE>' : text.replaceAll(KIT_CSS, '<KIT CSS>').replaceAll(ENHANCE_JS, '<ENHANCE JS>'));
const normalize = (text: string, cwd: string): string => text.replaceAll(cwd, '<CWD>').replaceAll(CORPUS, '<CORPUS>').replaceAll(REPO, '<REPO>').replace(TIMING, 'in <T>ms');
const withoutVersion = (text: string): string => text.replaceAll(`dockit ${VERSION}`, 'dockit <VERSION>').replaceAll(`doc-kit ${VERSION}`, 'doc-kit <VERSION>');

function fileContent(file: string, cwd: string): string {
  const bytes = fs.readFileSync(file);
  try {
    return normalize(sizesChecked(withoutAssets(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), cwd), cwd);
  } catch {
    return 'base64:' + bytes.toString('base64');
  }
}

function filesUnder(dir: string, cwd: string, prefix = ''): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name, full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, filesUnder(full, cwd, rel + '/'));
    else found[rel] = entry.isSymbolicLink() ? `-> ${fs.readlinkSync(full)}` : fileContent(full, cwd);
  }
  return found;
}

let caseNumber = 0;

function caseDirectory(spec: OutcomeSpec): string {
  caseNumber += 1;
  const cwd = `${SCRATCH}/case-${caseNumber}`;
  fs.mkdirSync(cwd, { recursive: true });
  spec.setup?.(cwd);
  return cwd;
}

async function outcome(spec: OutcomeSpec): Promise<Outcome> {
  const cwd = caseDirectory(spec);
  const argv = typeof spec.argv === 'function' ? spec.argv(cwd) : spec.argv;
  const result = await run({ cli: spec.cli ?? NODE_CLI, argv, cwd, env: spec.env ?? {} });
  const printed = (text: string): string => withoutVersion(normalize(sizesChecked(text, cwd), cwd));
  return { cwd, code: result.code, stdout: printed(result.stdout), stderr: printed(result.stderr), files: filesUnder(cwd, cwd) };
}

async function settle<Case, Result>(work: (item: Case) => Promise<Result>, item: Case, collected: { results: Result[]; failures: string[] }): Promise<void> {
  try {
    collected.results.push(await work(item));
  } catch (error) {
    collected.failures.push(error instanceof Error ? error.message : String(error));
  }
}

export async function inPool<Case, Result>(cases: readonly Case[], work: (item: Case) => Promise<Result>): Promise<Result[]> {
  const queue = [...cases];
  const collected: { results: Result[]; failures: string[] } = { results: [], failures: [] };
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await settle(work, next, collected);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (collected.failures.length > 0) assert.fail(`${collected.failures.length} of ${cases.length} cases failed:\n\n${collected.failures.join('\n\n')}`);
  return collected.results;
}

const digest = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')} (${Buffer.byteLength(text)} bytes)`;
const compactText = (text: string): string => (text.length > LONGEST_INLINE_TEXT ? digest(text) : text);
const compactFiles = (files: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).sort(([left], [right]) => (left < right ? -1 : 1)).map(([name, text]) => [name, compactText(text)]));
const compact = (found: Outcome): Omit<Outcome, 'cwd'> => ({ code: found.code, stdout: compactText(found.stdout), stderr: compactText(found.stderr), files: compactFiles(found.files) });

export async function recordedOutcome(name: string, spec: OutcomeSpec): Promise<Outcome> {
  const found = await outcome(spec);
  expect.soft(compact(found)).toMatchSnapshot(name);
  return found;
}

export const copy = (from: string, target: string): void => {
  fs.copyFileSync(`${REPO}/${from}`, target);
};
export const write = (file: string, text: string): void => {
  fs.writeFileSync(file, text);
};
