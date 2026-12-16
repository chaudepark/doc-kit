#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from './repository.ts';
import { versionOf } from './schemas/package-manifest.ts';
import { smokeCommandLine } from './schemas/smoke-command-line.ts';
import { smoke } from './smoke-dockit.ts';
import { OTHER_MANAGERS, smokeWith } from './smoke-managers.ts';
import { SmokeFailure, fail, must, programPath } from './smoke-process.ts';
import { copyProblems, tarballProblems, tarballsIn } from './smoke-tarball.ts';

interface SmokeRun {
  readonly scratch: string;
  readonly npm: string | null;
  readonly version: string;
  readonly distDir: string | null;
}

const PACKAGE_DIR = path.join(REPO, 'packages', 'cli');
export const BUILT_PACKAGE_DIR = path.join(PACKAGE_DIR, 'dist');

const PROG = 'smoke-installed.ts';
const USAGE = `usage: ${PROG} [-h] [--dist-dir DIST_DIR]\n`;
const HELP = `${USAGE}
Pack the npm package, install the tarball into a fresh prefix and run its
\`dockit\` outside the checkout.

options:
  -h, --help           show this help message and exit
  --dist-dir DIST_DIR  also keep the packed tarball here
`;

function requiredNpm(npm: string | null): string {
  if (!npm) fail('needs npm, which comes with Node.js (https://nodejs.org/)');
  return npm;
}

export function packCommand(outDir: string, npm: string | null, packageDir: string = BUILT_PACKAGE_DIR): string[] {
  return [requiredNpm(npm), 'pack', '--ignore-scripts', '--pack-destination', outDir, packageDir];
}

export function installCommand(tarball: string, prefix: string, npm: string): string[] {
  return [npm, 'install', '--global', '--prefix', prefix, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tarball];
}

function keepTarball(dist: string, distDir: string | null): void {
  if (!distDir) return;
  fs.mkdirSync(distDir, { recursive: true });
  for (const built of tarballsIn(dist)) fs.cpSync(path.join(dist, built), path.join(distDir, built), { preserveTimestamps: true });
}

async function packedTarball(dist: string, { scratch, npm }: SmokeRun): Promise<string> {
  if (!fs.existsSync(path.join(BUILT_PACKAGE_DIR, 'package.json'))) fail(`${BUILT_PACKAGE_DIR} holds no built package: run make package`);
  must(packCommand(dist, npm), { cwd: scratch });
  const listed = await tarballProblems(dist);
  const problems = listed.length > 0 ? listed : await copyProblems(dist);
  if (problems.length > 0) fail(['the packed tarball is wrong:', ...problems].join('\n  '));
  return path.join(dist, tarballsIn(dist)[0] ?? '');
}

function installedWithNpm(tarball: string, { scratch, npm }: SmokeRun): string {
  const prefix = path.join(scratch, 'prefix');
  must(installCommand(tarball, prefix, requiredNpm(npm)), { cwd: scratch });
  return path.join(prefix, 'bin', 'dockit');
}

async function smokeIn(smoked: SmokeRun): Promise<string[]> {
  const dist = path.join(smoked.scratch, 'dist');
  const work = path.join(smoked.scratch, 'work');
  fs.mkdirSync(dist);
  fs.mkdirSync(work);
  const tarball = await packedTarball(dist, smoked);
  await smoke(installedWithNpm(tarball, smoked), work, smoked.version);
  const others = OTHER_MANAGERS.map(manager => smokeWith(manager, { tarball, root: path.join(smoked.scratch, 'managers'), reference: work, version: smoked.version }));
  keepTarball(dist, smoked.distDir);
  return others;
}

async function smokeInScratch(version: string, distDir: string | null): Promise<string[] | null> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-smoke-'));
  try {
    return await smokeIn({ scratch, npm: programPath('npm'), version, distDir });
  } catch (error) {
    if (!(error instanceof SmokeFailure)) throw error;
    console.error(error.message);
    return null;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function smokeInstalled(distDirArgument: string | undefined): Promise<number> {
  const distDir = distDirArgument === undefined ? null : path.resolve(distDirArgument);
  const started = performance.now();
  const version = versionOf(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf-8'), 'packages/cli/package.json');
  const others = await smokeInScratch(version, distDir);
  if (others === null) return 1;
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  console.log(`ok: dockit ${version} packed, installed from its npm tarball into a fresh prefix and run outside the checkout (${seconds}s)`);
  console.log(`ok: the same tarball installed and ran \`dockit --version\` and \`dockit html\` with ${others.join(', ')}`);
  return 0;
}

export async function main(): Promise<number> {
  const commandLine = smokeCommandLine();
  if (commandLine.kind === 'help') process.stdout.write(HELP);
  if (commandLine.kind === 'usage') process.stderr.write(`${USAGE}${PROG}: error: ${commandLine.message}\n`);
  if (commandLine.kind !== 'smoke') return commandLine.kind === 'help' ? 0 : 2;
  return smokeInstalled(commandLine.distDir);
}

if (import.meta.main) process.exitCode = await main();
