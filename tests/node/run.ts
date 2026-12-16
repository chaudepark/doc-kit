import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { type EnvironmentOverrides, environmentOver } from './schemas/run-environment.ts';

export interface DockitRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DockitOptions {
  readonly cwd?: string;
  readonly env?: EnvironmentOverrides;
  readonly input?: string;
}

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const DOCKIT_JS = `${REPO}/packages/cli/bin/dockit.ts`;
export const NO_BROWSER = `${REPO}/tests/no-browser-in-tests`;

const madeDirectories: string[] = [];

afterAll(() => {
  for (const made of madeDirectories) fs.rmSync(made, { recursive: true, force: true });
});

export function temporaryDirectory(prefix = 'dockit-test-'): string {
  const made = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  madeDirectories.push(made);
  return made;
}

export function dockit(args: readonly string[], options: DockitOptions = {}): DockitRun {
  const result = spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd: options.cwd ?? REPO,
    env: environmentOver({ DOCKIT_BROWSER: NO_BROWSER, ...options.env }),
    input: options.input ?? '',
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
