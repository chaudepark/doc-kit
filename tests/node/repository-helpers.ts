import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nulSeparated } from './schemas/repository-text.ts';

export interface CommandRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

const COMMAND_TIMEOUT = 300_000;
const TEST_CALLS = ['test', 't.test', 'describe'];
const TEST_TITLE_QUOTES = ["'", '`'];
const PYTHON_SUITE = /^test\w*\.py$/;
const REGEXP_SYNTAX = /[.*+?^${}()|[\]\\/-]/g;
const madeDirectories: string[] = [];

after(() => {
  for (const made of madeDirectories) fs.rmSync(made, { recursive: true, force: true });
});

export const readRepoText = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf-8');

export const repoPathExists = (rel: string): boolean => fs.existsSync(path.join(REPO, rel));

export const escapeRegExp = (text: string): string => text.replace(REGEXP_SYNTAX, '\\$&');

export function scratchDirectory(): string {
  const made = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-repository-')));
  madeDirectories.push(made);
  return made;
}

export function runCommand(command: string, argv: readonly string[], options: CommandOptions = {}): CommandRun {
  const run = spawnSync(command, argv, { cwd: options.cwd ?? REPO, env: options.env, encoding: 'utf-8', timeout: COMMAND_TIMEOUT });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

export const commandExists = (command: string): boolean => spawnSync(command, ['--version'], { encoding: 'utf-8' }).error === undefined;

export const trackedFiles = (): string[] => nulSeparated(runCommand('git', ['ls-files', '-z']).stdout);

export function indexOf(text: string, marker: string, from = 0): number {
  const position = text.indexOf(marker, from);
  assert.notEqual(position, -1, `${marker} is missing`);
  return position;
}

export const sectionFrom = (text: string, start: string): string => text.slice(indexOf(text, start));

export const sectionBetween = (text: string, start: string, end: string): string => text.slice(indexOf(text, start), indexOf(text, end));

export function captured(text: string, pattern: RegExp): string {
  const found = pattern.exec(text);
  assert.ok(found, `${pattern} finds nothing`);
  return found[1] ?? '';
}

export function nodeTestExists(rel: string, title: string): boolean {
  const file = path.join(REPO, rel);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const source = fs.readFileSync(file, 'utf-8');
  return TEST_CALLS.some(call => TEST_TITLE_QUOTES.some(quote => source.includes(`${call}(${quote}${title}${quote}`)));
}

export function pythonSuites(): ReadonlyMap<string, string> {
  const names = fs.readdirSync(path.join(REPO, 'tests')).filter(name => PYTHON_SUITE.test(name)).sort();
  return new Map(names.map(name => [name, readRepoText(`tests/${name}`)]));
}

export const pythonTestExists = (suites: string, name: string): boolean => new RegExp(`\\b(?:def|class) ${name}\\(`).test(suites);

export const workflowFiles = (): string[] => fs.readdirSync(path.join(REPO, '.github/workflows')).filter(name => name.endsWith('.yml')).sort();

export const readWorkflow = (name: string): string => readRepoText(`.github/workflows/${name}`);

export const uvRun = (cwd: string, argv: readonly string[]): CommandRun =>
  runCommand('uv', ['run', '--project', REPO, '--locked', '--only-group', 'dev', '--python', '>=3.11', ...argv], { cwd });
