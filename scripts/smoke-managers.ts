import fs from 'node:fs';
import path from 'node:path';
import { environmentWith, programSearchPath } from './schemas/environment.ts';
import { fail, must, programPath, run, withoutNodeOptions } from './smoke-process.ts';

export interface InstallPlan {
  readonly command: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly binDirs: readonly string[];
}

export interface InstallPlace {
  readonly program: string;
  readonly tarball: string;
  readonly home: string;
}

export interface ManagerSmoke {
  readonly tarball: string;
  readonly root: string;
  readonly reference: string;
  readonly version: string;
}

export const OTHER_MANAGERS = ['pnpm', 'yarn', 'bun'];

function pnpmPlan({ program, tarball, home }: InstallPlace): InstallPlan {
  const binDirs = [path.join(home, 'bin'), home];
  const env = { PNPM_HOME: home, PATH: [...binDirs, programSearchPath()].join(path.delimiter) };
  return { command: [program, 'add', '--global', '--offline', `--config.cache-dir=${path.join(home, 'cache')}`, tarball], env, binDirs };
}

function yarnPlan({ program, tarball, home }: InstallPlace): InstallPlan {
  const folders = ['--prefix', path.join(home, 'prefix'), '--global-folder', path.join(home, 'global'), '--cache-folder', path.join(home, 'cache')];
  const flags = ['--offline', '--ignore-scripts', '--non-interactive', '--no-progress'];
  return { command: [program, 'global', 'add', ...folders, ...flags, tarball], env: { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }, binDirs: [path.join(home, 'prefix', 'bin')] };
}

export function installPlan(manager: string, place: InstallPlace): InstallPlan {
  if (manager === 'pnpm') return pnpmPlan(place);
  if (manager === 'yarn') return yarnPlan(place);
  return { command: [place.program, 'add', '--global', place.tarball], env: { BUN_INSTALL: place.home }, binDirs: [path.join(place.home, 'bin')] };
}

export function skipReason(manager: string, program: string | null, version: string): string | null {
  if (!program) return `${manager} is not on PATH`;
  if (manager === 'yarn' && !version.startsWith('1.')) return `yarn ${version} has no global install (yarn 1 has)`;
  return null;
}

const managerVersion = (program: string, cwd: string): string => run([program, '--version'], { cwd, env: environmentWith({ COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }) }).stdout.trim();

function installedDockit(manager: string, plan: InstallPlan, { work, version }: { readonly work: string; readonly version: string }): string {
  const dockit = programPath('dockit', plan.binDirs) ?? fail(`${manager} installed no dockit into ${JSON.stringify(plan.binDirs)}`);
  const shown = must([dockit, '--version'], { cwd: work, env: withoutNodeOptions() }).stdout.trim();
  if (shown !== `dockit ${version}`) fail(`dockit --version from the ${manager} install says ${JSON.stringify(shown)}, not dockit ${version}`);
  return dockit;
}

function installAndRun(manager: string, plan: InstallPlan, { root, reference, version }: ManagerSmoke): void {
  const work = path.join(root, manager, 'work');
  must(plan.command, { cwd: work, env: environmentWith(plan.env) });
  const dockit = installedDockit(manager, plan, { work, version });
  const env = withoutNodeOptions();
  must([dockit, 'new', 'smoke.md'], { cwd: work, env });
  must([dockit, 'html', 'smoke.md'], { cwd: work, env });
  if (!fs.readFileSync(path.join(work, 'smoke.html')).equals(fs.readFileSync(path.join(reference, 'smoke.html')))) {
    fail(`dockit html from the ${manager} install wrote another page than the npm install`);
  }
}

export function smokeWith(manager: string, smoked: ManagerSmoke): string {
  const program = programPath(manager);
  const work = path.join(smoked.root, manager, 'work');
  fs.mkdirSync(work, { recursive: true });
  const shownVersion = program ? managerVersion(program, work) : '';
  const reason = skipReason(manager, program, shownVersion);
  if (reason !== null || program === null) return `skipped ${manager}: ${reason}`;
  installAndRun(manager, installPlan(manager, { program, tarball: smoked.tarball, home: path.join(smoked.root, manager, 'home') }), smoked);
  return `${manager} ${shownVersion}`;
}
