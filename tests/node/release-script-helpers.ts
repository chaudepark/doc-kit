import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, vitest } from 'vitest';
import { REPO } from './run.ts';
import { gitVariableNames } from './schemas/process-environment.ts';

export const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');

const ISOLATED_GIT: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};

export function isolateGitInEveryTest(): void {
  beforeEach(() => {
    for (const name of gitVariableNames()) vitest.stubEnv(name, undefined);
    for (const [name, value] of Object.entries(ISOLATED_GIT)) vitest.stubEnv(name, value);
  });
}

export const read = (file: string): string => fs.readFileSync(file, 'utf-8');

export const git = (cwd: string, ...gitArguments: string[]): string => {
  const run = spawnSync('git', gitArguments, { cwd, encoding: 'utf-8' });
  assert.equal(run.status, 0, `git ${gitArguments.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
};

export const runScript = (name: string, args: readonly string[]): SpawnSyncReturns<string> => spawnSync(process.execPath, [`${REPO}/scripts/${name}`, ...args], { cwd: REPO, encoding: 'utf-8' });

export function copyIntoRepo(dst: string, rels: readonly string[]): void {
  for (const rel of rels) {
    fs.mkdirSync(path.dirname(path.join(dst, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), path.join(dst, rel));
  }
}
