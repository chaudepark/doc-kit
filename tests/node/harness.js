import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const PYTHON = process.env.PYTHON || 'python3';
export const NODE_CLI = [process.execPath, `${REPO}/doc_kit/bin/dockit.js`];
export const PYTHON_CLI = [PYTHON, '-m', 'doc_kit'];
const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-parity-')));
const FAKE_BROWSER = `${SCRATCH}/fake-browser.mjs`;
const PARALLEL = Math.max(2, os.availableParallelism());
const TIMING = /\bin [0-9]+(?:\.[0-9]+)?ms\b/g;

fs.writeFileSync(FAKE_BROWSER, `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const argv = process.argv.slice(2);
const printTo = argv.find(arg => arg.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
const tempDir = path.dirname(printTo);
fs.copyFileSync(fileURLToPath(argv[argv.length - 1]), printTo);
fs.writeFileSync('browser-args.json', JSON.stringify(argv.map(arg => arg.replaceAll(tempDir, '<TMP>')), null, 1));
`, { mode: 0o755 });

after(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));

export const trackedFiles = pattern => execFileSync('git', ['ls-files', '-z', '--', pattern], { cwd: REPO, encoding: 'utf-8' }).split('\0').filter(Boolean);
function run(cli, argv, cwd, env) {
  return new Promise(resolve => {
    const child = spawn(cli[0], [...cli.slice(1), ...argv], {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: REPO, CI: '1', LANG: 'C', DOCKIT_BROWSER: FAKE_BROWSER, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = [], err = [];
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('close', code => resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
  });
}

const normalize = (text, cwd) => text.replaceAll(cwd, '<CWD>').replace(TIMING, 'in <T>ms');

function fileContent(file, cwd) {
  const bytes = fs.readFileSync(file);
  try {
    return normalize(new TextDecoder('utf-8', { fatal: true }).decode(bytes), cwd);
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

async function outcome(cli, side, argv, setup, env) {
  const cwd = `${SCRATCH}/case-${caseNumber}-${side}`;
  fs.mkdirSync(cwd, { recursive: true });
  setup(cwd);
  const result = await run(cli, argv(cwd), cwd, env);
  return { code: result.code, stdout: normalize(result.stdout, cwd), stderr: normalize(result.stderr, cwd), files: filesUnder(cwd, cwd) };
}

async function bothSides({ argv, setup = () => {}, env = {}, python: pythonCli = PYTHON_CLI, node: nodeCli = NODE_CLI }) {
  caseNumber += 1;
  const argvFor = typeof argv === 'function' ? argv : () => argv;
  const [python, node] = await Promise.all([outcome(pythonCli, 'py', argvFor, setup, env), outcome(nodeCli, 'node', argvFor, setup, env)]);
  return { python, node };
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

const clip = value => JSON.stringify(value)?.slice(0, 600);

function differences(python, node) {
  const fields = ['code', 'stdout', 'stderr'].filter(key => python[key] !== node[key]).map(key => `  ${key}: python ${clip(python[key])}\n  ${key}: node   ${clip(node[key])}`);
  const names = [...new Set([...Object.keys(python.files), ...Object.keys(node.files)])].sort();
  const files = names.filter(name => python.files[name] !== node.files[name]).map(name => `  file ${name}: python ${clip(python.files[name])}\n  file ${name}: node   ${clip(node.files[name])}`);
  return [...fields, ...files];
}

export async function assertSame(name, spec) {
  const { python, node } = await bothSides(spec);
  const found = differences(python, node);
  if (found.length) assert.fail(`${name}: the Node and Python CLIs differ\n${found.join('\n')}`);
  return python;
}

export const copy = (from, to) => fs.copyFileSync(`${REPO}/${from}`, to);
export const write = (file, text) => fs.writeFileSync(file, text);
