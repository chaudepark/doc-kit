import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadKitCss } from '../../packages/cli/cli/css.js';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { buildPlaygroundHtml } from '../../packages/cli/cli/studio.js';
import { formatFixed } from '../../packages/cli/cli/text.ts';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const NODE_CLI = [process.execPath, `${REPO}/packages/cli/bin/dockit.ts`];
const GOLDEN_DIR = `${REPO}/tests/fixtures/golden/cli-outcomes`;
const CORPUS_FIXTURE = `${REPO}/tests/fixtures/corpus`;
const VERSION = JSON.parse(fs.readFileSync(`${REPO}/packages/cli/package.json`, 'utf-8')).version;
const UPDATING = process.env.DOCKIT_UPDATE_GOLDEN === '1';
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

afterAll(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));

export const trackedFiles = pattern => execFileSync('git', ['ls-files', '-z', '--', pattern], { cwd: REPO, encoding: 'utf-8' }).split('\0').filter(Boolean).sort();

function filesBelow(dir, prefix = '') {
  return fs.readdirSync(`${dir}/${prefix}`, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? filesBelow(dir, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
}

function placeInCorpus(from, rel) {
  fs.mkdirSync(path.dirname(`${CORPUS}/${rel}`), { recursive: true });
  fs.copyFileSync(from, `${CORPUS}/${rel}`);
}

export function corpusMarkdown() {
  if (fs.existsSync(CORPUS)) return filesBelow(CORPUS).filter(rel => rel.endsWith('.md')).sort();
  for (const rel of filesBelow(CORPUS_FIXTURE)) placeInCorpus(`${CORPUS_FIXTURE}/${rel}`, rel.replace(/\.txt$/, ''));
  for (const rel of trackedFiles('docs/images/*')) placeInCorpus(`${REPO}/${rel}`, rel);
  for (const rel of trackedFiles('tests/*.md')) placeInCorpus(`${REPO}/${rel}`, rel);
  return corpusMarkdown();
}

function run(cli, argv, cwd, env) {
  return new Promise(resolve => {
    const child = spawn(cli[0], [...cli.slice(1), ...argv], {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', LANG: 'C', DOCKIT_BROWSER: FAKE_BROWSER, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = [], err = [];
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('close', code => resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
  });
}

function sizeOf(file) {
  try {
    return formatFixed(fs.statSync(file).size / 1024, 1);
  } catch {
    return null;
  }
}

const sizesChecked = (text, cwd) => text.replace(SIZE_OF_A_FILE, (whole, named, kb) => (sizeOf(path.resolve(cwd, named)) === kb ? `${named} (<SIZE OF THE FILE> KB)` : whole));
const withoutAssets = text => (text === PLAYGROUND ? '<STUDIO PLAYGROUND BUNDLE>' : text.replaceAll(KIT_CSS, '<KIT CSS>').replaceAll(ENHANCE_JS, '<ENHANCE JS>'));
const normalize = (text, cwd) => text.replaceAll(cwd, '<CWD>').replaceAll(CORPUS, '<CORPUS>').replaceAll(REPO, '<REPO>').replace(TIMING, 'in <T>ms');
const withoutVersion = text => text.replaceAll(`dockit ${VERSION}`, 'dockit <VERSION>').replaceAll(`doc-kit ${VERSION}`, 'doc-kit <VERSION>');

function fileContent(file, cwd) {
  const bytes = fs.readFileSync(file);
  try {
    return normalize(sizesChecked(withoutAssets(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), cwd), cwd);
  } catch {
    return 'base64:' + bytes.toString('base64');
  }
}

function filesUnder(dir, cwd, prefix = '') {
  const found = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name, full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(found, filesUnder(full, cwd, rel + '/'));
    else found[rel] = entry.isSymbolicLink() ? `-> ${fs.readlinkSync(full)}` : fileContent(full, cwd);
  }
  return found;
}

let caseNumber = 0;

async function outcome({ argv, setup = () => {}, env = {}, cli = NODE_CLI }) {
  caseNumber += 1;
  const cwd = `${SCRATCH}/case-${caseNumber}`;
  fs.mkdirSync(cwd, { recursive: true });
  setup(cwd);
  const argvFor = typeof argv === 'function' ? argv : () => argv;
  const result = await run(cli, argvFor(cwd), cwd, env);
  const printed = text => withoutVersion(normalize(sizesChecked(text, cwd), cwd));
  return { cwd, code: result.code, stdout: printed(result.stdout), stderr: printed(result.stderr), files: filesUnder(cwd, cwd) };
}

async function settle(work, item, results, failures) {
  try {
    results.push(await work(item));
  } catch (error) {
    failures.push(error.message);
  }
}

export async function inPool(cases, work) {
  const queue = [...cases], results = [], failures = [];
  const worker = async () => {
    while (queue.length) await settle(work, queue.shift(), results, failures);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (failures.length) assert.fail(`${failures.length} of ${cases.length} cases differ:\n\n${failures.join('\n\n')}`);
  return results;
}

const digest = text => `sha256:${createHash('sha256').update(text).digest('hex')} (${Buffer.byteLength(text)} bytes)`;
const compactText = text => (text.length > LONGEST_INLINE_TEXT ? digest(text) : text);
const compactFiles = files => Object.fromEntries(Object.keys(files).sort().map(name => [name, compactText(files[name])]));
const compact = found => ({ code: found.code, stdout: compactText(found.stdout), stderr: compactText(found.stderr), files: compactFiles(found.files) });
const clip = value => JSON.stringify(value)?.slice(0, 600);

function differences(golden, found) {
  const fields = ['code', 'stdout', 'stderr'].filter(key => golden[key] !== found[key]).map(key => `  ${key}: golden ${clip(golden[key])}\n  ${key}: node   ${clip(found[key])}`);
  const names = [...new Set([...Object.keys(golden.files), ...Object.keys(found.files)])].sort();
  const files = names.filter(name => golden.files[name] !== found.files[name]).map(name => `  file ${name}: golden ${clip(golden.files[name])}\n  file ${name}: node   ${clip(found.files[name])}`);
  return [...fields, ...files];
}

function compareWithGolden(golden, name, found) {
  assert.ok(Object.hasOwn(golden, name), `${name}: no golden outcome (DOCKIT_UPDATE_GOLDEN=1 records it)`);
  const differ = differences(golden[name], found);
  if (differ.length) assert.fail(`${name}: the Node CLI differs from its golden outcome\n${differ.join('\n')}`);
}

function finishGroup(file, golden, seen) {
  const sorted = Object.fromEntries(Object.keys(seen).sort().map(name => [name, seen[name]]));
  if (UPDATING) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(sorted, null, 1) + '\n');
    return;
  }
  assert.deepEqual(Object.keys(sorted), Object.keys(golden).sort(), `${path.relative(REPO, file)}: the cases run are the cases recorded`);
}

export function goldenOutcomes(group) {
  const file = `${GOLDEN_DIR}/${group}.json`;
  const golden = UPDATING ? {} : JSON.parse(fs.readFileSync(file, 'utf-8'));
  const seen = {};
  return {
    async same(name, spec) {
      const found = await outcome(spec);
      seen[name] = compact(found);
      if (!UPDATING) compareWithGolden(golden, name, seen[name]);
      return found;
    },
    finish: () => finishGroup(file, golden, seen),
  };
}

export const copy = (from, to) => fs.copyFileSync(`${REPO}/${from}`, to);
export const write = (file, text) => fs.writeFileSync(file, text);
