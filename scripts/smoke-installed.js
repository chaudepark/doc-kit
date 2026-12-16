#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import zlib from 'node:zlib';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PACKAGE_DIR = path.join(REPO, 'packages', 'cli');
export const BUILT_PACKAGE_DIR = path.join(PACKAGE_DIR, 'dist');
const PACKAGE_NAME = 'doc-kit-studio';
export const TARBALL_HAS = [
  'package/package.json',
  'package/bin/dockit.js',
  'package/assets/kit.css',
  'package/studio/index.html',
  'package/studio/js/manifest.json',
  'package/studio/scripts.min.json',
  'package/assets/enhance.js',
  'package/docs/syntax.en.md',
  'package/docs/syntax.md',
];
export const SHIPPED_COPIES = Object.fromEntries(['syntax.en.md', 'syntax.md'].map(name => [`package/docs/${name}`, path.join(REPO, 'docs', name)]));
export const TARBALL_LACKS = ['.py', '/tests/', '/__pycache__/', '.map'];
export const OTHER_MANAGERS = ['pnpm', 'yarn', 'bun'];
const PLACEHOLDERS = ['__KIT_CSS__', '__KIT_JS__', '__STUDIO_CSS__', '__STUDIO_JS__', '__STUDIO_TOKEN__'];
const STUDIO_URL = /http:\/\/127\.0\.0\.1:(\d+)/;

const PROG = 'smoke-installed.js';
const USAGE = `usage: ${PROG} [-h] [--dist-dir DIST_DIR]\n`;
const HELP = `${USAGE}
Pack the npm package, install the tarball into a fresh prefix and run its
\`dockit\` outside the checkout.

options:
  -h, --help           show this help message and exit
  --dist-dir DIST_DIR  also keep the packed tarball here
`;
const OPTIONS = { help: { type: 'boolean', short: 'h' }, 'dist-dir': { type: 'string' } };

export class SmokeFailure extends Error {}

function fail(message) {
  throw new SmokeFailure(`smoke-installed: ${message}`);
}

const withoutNodeOptions = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_OPTIONS' && key !== 'NODE_PATH'));
const exitCode = result => result.status ?? -os.constants.signals[result.signal];
const exited = child => child.exitCode !== null || child.signalCode !== null;

function run(cmd, { cwd, env = process.env }) {
  const result = spawnSync(cmd[0], cmd.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8', maxBuffer: 1 << 30 });
  if (result.error) throw result.error;
  return { returncode: exitCode(result), stdout: result.stdout, stderr: result.stderr };
}

function must(cmd, options) {
  const r = run(cmd, options);
  if (r.returncode) fail(`\`${cmd.join(' ')}\` exited ${r.returncode}\n${r.stdout}${r.stderr}`);
  return r;
}

function isExecutable(file) {
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function which(name, dirs = (process.env.PATH ?? '').split(path.delimiter)) {
  return dirs.map(dir => path.join(dir, name)).find(isExecutable) ?? null;
}

export function packCommand(outDir, npm, packageDir = BUILT_PACKAGE_DIR) {
  if (!npm) fail('needs npm, which comes with Node.js (https://nodejs.org/)');
  return [npm, 'pack', '--ignore-scripts', '--pack-destination', outDir, packageDir];
}

export function installCommand(tarball, prefix, npm) {
  return [npm, 'install', '--global', '--prefix', prefix, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tarball];
}

export function installPlan(manager, exe, tarball, home) {
  if (manager === 'pnpm') {
    const binDirs = [path.join(home, 'bin'), home];
    const env = { PNPM_HOME: home, PATH: [...binDirs, process.env.PATH ?? ''].join(path.delimiter) };
    return { command: [exe, 'add', '--global', '--offline', `--config.cache-dir=${path.join(home, 'cache')}`, tarball], env, binDirs };
  }
  if (manager === 'yarn') {
    const folders = ['--prefix', path.join(home, 'prefix'), '--global-folder', path.join(home, 'global'), '--cache-folder', path.join(home, 'cache')];
    const flags = ['--offline', '--ignore-scripts', '--non-interactive', '--no-progress'];
    return { command: [exe, 'global', 'add', ...folders, ...flags, tarball], env: { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }, binDirs: [path.join(home, 'prefix', 'bin')] };
  }
  return { command: [exe, 'add', '--global', tarball], env: { BUN_INSTALL: home }, binDirs: [path.join(home, 'bin')] };
}

export function skipReason(manager, exe, version) {
  if (!exe) return `${manager} is not on PATH`;
  if (manager === 'yarn' && !version.startsWith('1.')) return `yarn ${version} has no global install (yarn 1 has)`;
  return null;
}

function managerVersion(exe, cwd) {
  return run([exe, '--version'], { cwd, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } }).stdout.trim();
}

const cString = (block, start, length) => {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString('utf-8');
};

const paxPath = data => /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf-8'))?.[1] ?? null;

function headerName(header) {
  const name = cString(header, 0, 100);
  const prefix = cString(header, 257, 6) === 'ustar' ? cString(header, 345, 155) : '';
  return prefix ? `${prefix}/${name}` : name;
}

function member(tar, at) {
  const header = tar.subarray(at, at + 512);
  const size = parseInt(cString(header, 124, 12).trim() || '0', 8);
  const data = tar.subarray(at + 512, at + 512 + size);
  return { header, type: String.fromCharCode(header[156] || 48), data, next: at + 512 + Math.ceil(size / 512) * 512 };
}

const atEnd = (tar, at) => at + 512 > tar.length || tar.subarray(at, at + 512).every(byte => byte === 0);
const longNameOf = (entry, previous) => {
  if (entry.type === 'g') return previous;
  return entry.type === 'x' ? paxPath(entry.data) : cString(entry.data, 0, entry.data.length);
};

export function tarEntries(file) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const entries = new Map();
  let longName = null;
  for (let at = 0; !atEnd(tar, at);) {
    const entry = member(tar, at);
    at = entry.next;
    if ('xgL'.includes(entry.type)) {
      longName = longNameOf(entry, longName);
      continue;
    }
    const name = longName ?? headerName(entry.header);
    entries.set(entry.type === '5' ? name.replace(/\/+$/, '') : name, entry.data);
    longName = null;
  }
  return entries;
}

const tarballsIn = dist => fs.readdirSync(dist).filter(name => name.endsWith('.tgz')).sort();

export function tarballProblems(dist) {
  const tarballs = tarballsIn(dist);
  if (tarballs.length !== 1) return [`expected one npm tarball in ${dist}, found ${JSON.stringify(tarballs)}`];
  const entries = tarEntries(path.join(dist, tarballs[0]));
  const names = [...entries.keys()];
  const manifest = entries.has('package/package.json') ? JSON.parse(entries.get('package/package.json').toString('utf-8')) : {};
  return [
    ...TARBALL_HAS.filter(name => !entries.has(name)).map(name => `tarball lacks ${name}`),
    ...TARBALL_LACKS.filter(part => names.some(name => name.includes(part))).map(part => `tarball ships ${part}`),
    ...names.filter(name => name.endsWith('.ts')).map(name => `tarball ships TypeScript ${name}`),
    ...['scripts', 'dependencies'].filter(key => Object.hasOwn(manifest, key)).map(key => `package.json declares ${key}`),
    ...(manifest.name === PACKAGE_NAME ? [] : [`package.json names ${JSON.stringify(manifest.name)}, not ${PACKAGE_NAME}`]),
  ];
}

export function copyProblems(dist, copies = SHIPPED_COPIES) {
  const entries = tarEntries(path.join(dist, tarballsIn(dist)[0]));
  return Object.entries(copies)
    .filter(([name, source]) => entries.has(name) && !entries.get(name).equals(fs.readFileSync(source)))
    .map(([name, source]) => `tarball's ${name} differs from ${source}; run make build`);
}

async function waitForStudioPort(studio, log) {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const found = STUDIO_URL.exec(fs.readFileSync(log, 'utf-8'));
    if (found) return Number(found[1]);
    if (exited(studio) || performance.now() > deadline) fail(`dockit studio did not start:\n${fs.readFileSync(log, 'utf-8')}`);
    await sleep(100);
  }
}

async function exitWithin(child, ms) {
  if (exited(child)) return true;
  return Promise.race([once(child, 'exit').then(() => true), sleep(ms, false, { ref: false })]);
}

async function stopStudio(studio) {
  studio.kill('SIGTERM');
  if (await exitWithin(studio, 5000)) return;
  studio.kill('SIGKILL');
  if (!exited(studio)) await once(studio, 'exit');
}

async function getPage(port) {
  const request = http.get({ host: '127.0.0.1', port, path: '/', agent: false, timeout: 10_000 });
  request.on('timeout', () => request.destroy(new Error('timed out')));
  const [response] = await once(request, 'response');
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf-8');
}

async function studioServesItsTokenPage(dockit, work, env) {
  const log = path.join(work, 'studio.log');
  const out = fs.openSync(log, 'w');
  const studio = spawn(dockit, ['studio', '.'], { cwd: work, env, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  try {
    const page = await getPage(await waitForStudioPort(studio, log));
    if (!/<meta name="dk-studio-token" content="[^"]+">/.test(page)) fail('dockit studio served a page without its token');
  } finally {
    await stopStudio(studio);
  }
}

function checkListsTheTemplateText(dockit, work, env) {
  const checked = run([dockit, 'check', 'smoke.md'], { cwd: work, env });
  if (checked.returncode !== 1 || !checked.stdout.includes('smoke.md:')) {
    fail(`dockit check should list the example text dockit new left and exit 1, exited ${checked.returncode}\n${checked.stdout}`);
  }
}

function guidePrintsTheEnglishSyntaxGuide(dockit, work, env) {
  const guide = must([dockit, 'guide'], { cwd: work, env }).stdout;
  if (guide !== fs.readFileSync(path.join(REPO, 'docs', 'syntax.en.md'), 'utf-8')) fail('dockit guide, piped, should print docs/syntax.en.md');
}

function maintainerCommandsFailCleanly(dockit, work, env) {
  for (const maintainerOnly of ['bench', 'minify', 'playground']) {
    const r = run([dockit, maintainerOnly], { cwd: work, env });
    if (r.returncode === 0 || r.stderr.includes('    at ')) {
      fail(`dockit ${maintainerOnly} outside a checkout should fail without a stack trace, exited ${r.returncode}\n${r.stderr}`);
    }
  }
}

function versionAndUsage(dockit, work, env, version) {
  const shown = must([dockit, '--version'], { cwd: work, env }).stdout.trim();
  if (shown !== `dockit ${version}`) fail(`dockit --version says ${JSON.stringify(shown)}, packages/cli/package.json says ${version}`);
  const usage = run([dockit], { cwd: work, env });
  if (usage.returncode !== 2 || !usage.stderr.includes('dockit html')) {
    fail(`dockit with no arguments should print usage and exit 2, exited ${usage.returncode}\n${usage.stderr}`);
  }
}

export async function smoke(dockit, work, version) {
  const env = withoutNodeOptions();
  const dockitOk = (...args) => must([dockit, ...args], { cwd: work, env });
  versionAndUsage(dockit, work, env, version);
  dockitOk('new', 'smoke.md');
  dockitOk('smoke.md');
  if (!fs.statSync(path.join(work, 'smoke.html'), { throwIfNoEntry: false })?.isFile()) fail('dockit smoke.md wrote no smoke.html');
  dockitOk('html', 'smoke.md', '-o', 'smoke-o.html');
  dockitOk('check', 'smoke.html');
  checkListsTheTemplateText(dockit, work, env);
  dockitOk('playground', '-o', 'smoke-pg.html');
  const playground = fs.readFileSync(path.join(work, 'smoke-pg.html'), 'utf-8');
  const left = PLACEHOLDERS.filter(placeholder => playground.includes(placeholder));
  if (left.length) fail(`dockit playground left placeholders ${JSON.stringify(left)}`);
  guidePrintsTheEnglishSyntaxGuide(dockit, work, env);
  dockitOk('bench', 'smoke.md');
  await studioServesItsTokenPage(dockit, work, env);
  maintainerCommandsFailCleanly(dockit, work, env);
}

function installedDockit(manager, plan, work, version) {
  const dockit = which('dockit', plan.binDirs);
  if (!dockit) fail(`${manager} installed no dockit into ${JSON.stringify(plan.binDirs)}`);
  const env = withoutNodeOptions();
  const shown = must([dockit, '--version'], { cwd: work, env }).stdout.trim();
  if (shown !== `dockit ${version}`) fail(`dockit --version from the ${manager} install says ${JSON.stringify(shown)}, not dockit ${version}`);
  return { dockit, env };
}

export function smokeWith(manager, tarball, root, reference, version) {
  const exe = which(manager);
  const home = path.join(root, manager, 'home');
  const work = path.join(root, manager, 'work');
  fs.mkdirSync(work, { recursive: true });
  const shownVersion = exe ? managerVersion(exe, work) : '';
  const reason = skipReason(manager, exe, shownVersion);
  if (reason) return `skipped ${manager}: ${reason}`;
  const plan = installPlan(manager, exe, tarball, home);
  must(plan.command, { cwd: work, env: { ...process.env, ...plan.env } });
  const { dockit, env } = installedDockit(manager, plan, work, version);
  must([dockit, 'new', 'smoke.md'], { cwd: work, env });
  must([dockit, 'html', 'smoke.md'], { cwd: work, env });
  if (!fs.readFileSync(path.join(work, 'smoke.html')).equals(fs.readFileSync(path.join(reference, 'smoke.html')))) {
    fail(`dockit html from the ${manager} install wrote another page than the npm install`);
  }
  return `${manager} ${shownVersion}`;
}

function keepTarball(dist, distDir) {
  if (!distDir) return;
  fs.mkdirSync(distDir, { recursive: true });
  for (const built of tarballsIn(dist)) fs.cpSync(path.join(dist, built), path.join(distDir, built), { preserveTimestamps: true });
}

async function smokeIn(tmp, npm, version, distDir) {
  const [dist, work, prefix] = ['dist', 'work', 'prefix'].map(name => path.join(tmp, name));
  fs.mkdirSync(dist);
  fs.mkdirSync(work);
  if (!fs.existsSync(path.join(BUILT_PACKAGE_DIR, 'package.json'))) fail(`${BUILT_PACKAGE_DIR} holds no built package: run make package`);
  must(packCommand(dist, npm), { cwd: tmp });
  const listed = tarballProblems(dist);
  const problems = listed.length ? listed : copyProblems(dist);
  if (problems.length) fail(['the packed tarball is wrong:', ...problems].join('\n  '));
  const tarball = path.join(dist, tarballsIn(dist)[0]);
  must(installCommand(tarball, prefix, npm), { cwd: tmp });
  await smoke(path.join(prefix, 'bin', 'dockit'), work, version);
  const others = OTHER_MANAGERS.map(manager => smokeWith(manager, tarball, path.join(tmp, 'managers'), work, version));
  keepTarball(dist, distDir);
  return others;
}

function parsedCommandLine(argv) {
  try {
    const { values } = parseArgs({ args: argv, options: OPTIONS });
    if (values.help) process.stdout.write(HELP);
    return values.help ? { code: 0 } : values;
  } catch (error) {
    if (!error.code?.startsWith('ERR_PARSE_ARGS_')) throw error;
    process.stderr.write(`${USAGE}${PROG}: error: ${error.message}\n`);
    return { code: 2 };
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parsedCommandLine(argv);
  if ('code' in args) return args.code;
  const distDir = args['dist-dir'] === undefined ? null : path.resolve(args['dist-dir']);
  const started = performance.now();
  const version = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf-8')).version;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-smoke-'));
  let others;
  try {
    others = await smokeIn(tmp, which('npm'), version, distDir);
  } catch (error) {
    if (!(error instanceof SmokeFailure)) throw error;
    console.error(error.message);
    return 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  console.log(`ok: dockit ${version} packed, installed from its npm tarball into a fresh prefix and run outside the checkout (${seconds}s)`);
  console.log(`ok: the same tarball installed and ran \`dockit --version\` and \`dockit html\` with ${others.join(', ')}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
