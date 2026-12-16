import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { REPO } from './repository.ts';
import { exited, fail, must, run, withoutNodeOptions } from './smoke-process.ts';

export interface InstalledDockit {
  readonly dockit: string;
  readonly work: string;
  readonly env: NodeJS.ProcessEnv;
}

const PLACEHOLDERS = ['__KIT_CSS__', '__KIT_JS__', '__STUDIO_CSS__', '__STUDIO_JS__', '__STUDIO_TOKEN__'];
const STUDIO_URL = /http:\/\/127\.0\.0\.1:(\d+)/;
const STUDIO_TOKEN = /<meta name="dk-studio-token" content="[^"]+">/;

const runDockit = ({ dockit, work, env }: InstalledDockit, dockitArguments: readonly string[]): ReturnType<typeof run> => run([dockit, ...dockitArguments], { cwd: work, env });
const mustDockit = ({ dockit, work, env }: InstalledDockit, dockitArguments: readonly string[]): ReturnType<typeof must> => must([dockit, ...dockitArguments], { cwd: work, env });

async function waitForStudioPort(studio: ChildProcess, log: string): Promise<number> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const found = STUDIO_URL.exec(fs.readFileSync(log, 'utf-8'));
    if (found !== null) return Number(found[1]);
    if (exited(studio) || performance.now() > deadline) fail(`dockit studio did not start:\n${fs.readFileSync(log, 'utf-8')}`);
    await sleep(100);
  }
}

async function exitWithin(child: ChildProcess, milliseconds: number): Promise<boolean> {
  if (exited(child)) return true;
  return Promise.race([once(child, 'exit').then(() => true), sleep(milliseconds, false, { ref: false })]);
}

async function stopStudio(studio: ChildProcess): Promise<void> {
  studio.kill('SIGTERM');
  if (await exitWithin(studio, 5000)) return;
  studio.kill('SIGKILL');
  if (!exited(studio)) await once(studio, 'exit');
}

async function getPage(port: number): Promise<string> {
  const request = http.get({ host: '127.0.0.1', port, path: '/', agent: false, timeout: 10_000 });
  request.on('timeout', () => request.destroy(new Error('timed out')));
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    request.once('response', resolve);
    request.once('error', reject);
  });
  return text(response);
}

async function studioServesItsTokenPage({ dockit, work, env }: InstalledDockit): Promise<void> {
  const log = path.join(work, 'studio.log');
  const out = fs.openSync(log, 'w');
  const studio = spawn(dockit, ['studio', '.'], { cwd: work, env, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  try {
    const page = await getPage(await waitForStudioPort(studio, log));
    if (!STUDIO_TOKEN.test(page)) fail('dockit studio served a page without its token');
  } finally {
    await stopStudio(studio);
  }
}

function checkListsTheTemplateText(installed: InstalledDockit): void {
  const checked = runDockit(installed, ['check', 'smoke.md']);
  if (checked.returncode !== 1 || !checked.stdout.includes('smoke.md:')) {
    fail(`dockit check should list the example text dockit new left and exit 1, exited ${checked.returncode}\n${checked.stdout}`);
  }
}

function guidePrintsTheEnglishSyntaxGuide(installed: InstalledDockit): void {
  const guide = mustDockit(installed, ['guide']).stdout;
  if (guide !== fs.readFileSync(path.join(REPO, 'docs', 'syntax.en.md'), 'utf-8')) fail('dockit guide, piped, should print docs/syntax.en.md');
}

function maintainerCommandsFailCleanly(installed: InstalledDockit): void {
  for (const maintainerOnly of ['bench', 'minify', 'playground']) {
    const result = runDockit(installed, [maintainerOnly]);
    if (result.returncode === 0 || result.stderr.includes('    at ')) {
      fail(`dockit ${maintainerOnly} outside a checkout should fail without a stack trace, exited ${result.returncode}\n${result.stderr}`);
    }
  }
}

function versionAndUsage(installed: InstalledDockit, version: string): void {
  const shown = mustDockit(installed, ['--version']).stdout.trim();
  if (shown !== `dockit ${version}`) fail(`dockit --version says ${JSON.stringify(shown)}, packages/cli/package.json says ${version}`);
  const usage = runDockit(installed, []);
  if (usage.returncode !== 2 || !usage.stderr.includes('dockit html')) {
    fail(`dockit with no arguments should print usage and exit 2, exited ${usage.returncode}\n${usage.stderr}`);
  }
}

function writesPages(installed: InstalledDockit): void {
  mustDockit(installed, ['new', 'smoke.md']);
  mustDockit(installed, ['smoke.md']);
  if (!fs.statSync(path.join(installed.work, 'smoke.html'), { throwIfNoEntry: false })?.isFile()) fail('dockit smoke.md wrote no smoke.html');
  mustDockit(installed, ['html', 'smoke.md', '-o', 'smoke-o.html']);
  mustDockit(installed, ['check', 'smoke.html']);
}

function playgroundFillsItsPlaceholders(installed: InstalledDockit): void {
  mustDockit(installed, ['playground', '-o', 'smoke-pg.html']);
  const playground = fs.readFileSync(path.join(installed.work, 'smoke-pg.html'), 'utf-8');
  const left = PLACEHOLDERS.filter(placeholder => playground.includes(placeholder));
  if (left.length > 0) fail(`dockit playground left placeholders ${JSON.stringify(left)}`);
}

export async function smoke(dockit: string, work: string, version: string): Promise<void> {
  const installed = { dockit, work, env: withoutNodeOptions() };
  versionAndUsage(installed, version);
  writesPages(installed);
  checkListsTheTemplateText(installed);
  playgroundFillsItsPlaceholders(installed);
  guidePrintsTheEnglishSyntaxGuide(installed);
  mustDockit(installed, ['bench', 'smoke.md']);
  await studioServesItsTokenPage(installed);
  maintainerCommandsFailCleanly(installed);
}
