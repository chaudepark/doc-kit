import assert from 'node:assert/strict';
import { type ExecFileException, execFile } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { inheritedEnvironment } from './schemas/gate-environment.ts';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const HOOKS = `${REPO}/.githooks`;

export interface ShellRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface Expected {
  readonly code: number | 'nonzero';
  readonly says?: readonly string[];
  readonly why?: string;
}

const ISOLATED_GIT = {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_SYSTEM: devNull,
};
const SHELL_TIMEOUT_MS = 120_000;
const made: string[] = [];

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

export function temporaryDirectory(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'dockit-gates-')));
  made.push(dir);
  return dir;
}

function exitStatus(failure: ExecFileException | null): number {
  if (failure === null) return 0;
  return typeof failure.code === 'number' ? failure.code : -1;
}

export function shell(cwd: string, line: string, extra: Readonly<Record<string, string>> = {}): Promise<ShellRun> {
  const env = { ...inheritedEnvironment(), ...ISOLATED_GIT, ...extra };
  return new Promise(resolve => {
    execFile('sh', ['-c', line], { cwd, env, encoding: 'utf-8', timeout: SHELL_TIMEOUT_MS }, (failure, stdout, stderr) =>
      resolve({ code: exitStatus(failure), stdout, stderr }),
    );
  });
}

export function expectRun(run: ShellRun, expected: Expected): void {
  const context = `${expected.why ?? ''}\n${run.stderr}`;
  if (expected.code === 'nonzero') assert.notEqual(run.code, 0, context);
  else assert.equal(run.code, expected.code, context);
  for (const text of expected.says ?? []) assert.ok(run.stderr.includes(text), `stderr lacks ${text}: ${run.stderr}`);
}

export async function expectShell(cwd: string, line: string, expected: Expected): Promise<ShellRun> {
  const run = await shell(cwd, line);
  expectRun(run, expected);
  return run;
}

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export const repoText = (rel: string): string => readFileSync(`${REPO}/${rel}`, 'utf-8');

export function installHook(repo: string, hook: string, line: string): void {
  writeFileSync(`${repo}/.git/hooks/${hook}`, `#!/bin/sh\n${line}\n`, { encoding: 'utf-8', mode: 0o755 });
}
