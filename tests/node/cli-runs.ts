import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { DOCKIT_JS, NO_BROWSER, REPO, type DockitRun } from './run.ts';
import type { EnvironmentOverrides } from './schemas/run-environment.ts';
import { environmentOver } from './schemas/run-environment.ts';

export interface TerminalFreeRun {
  readonly cwd?: string;
  readonly env?: EnvironmentOverrides;
}

export const USER_COMMANDS = ['html', 'pdf', 'check', 'new', 'studio', 'preview', 'guide'];
export const MAINTAINER_COMMANDS = ['playground', 'minify', 'bench'];
export const PACKAGE_DIR = `${REPO}/packages/cli`;
export const PLAIN_LLM_MD = `${REPO}/tests/fixtures/plain_llm.md`;
const WITHOUT_LOCALE: EnvironmentOverrides = { LC_ALL: undefined, LC_MESSAGES: undefined, LANG: undefined };

export const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);
export const sorted = (values: Iterable<string>): string[] => [...values].sort();
export const readRepo = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
export const write = (file: string, text: string): void => fs.writeFileSync(file, text, 'utf-8');
export const lineCount = (text: string): number => (text.trim() ? text.trim().split('\n').length : 0);

export function runWithoutTerminal(args: readonly string[], { cwd = REPO, env = {} }: TerminalFreeRun = {}): DockitRun {
  const result = spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: environmentOver({ ...WITHOUT_LOCALE, DOCKIT_BROWSER: NO_BROWSER, ...env }),
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
