import { spawnSync } from 'node:child_process';
import { strip } from './schemas/text.ts';

export interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export class GitFailure extends Error {
  readonly stderr: string;

  constructor(gitArguments: readonly string[], stderr: string) {
    super(`git ${gitArguments.join(' ')} failed: ${stderr}`);
    this.stderr = stderr;
  }
}

const OUTPUT_LIMIT = 1024 ** 3;

export function tryGit(gitArguments: readonly string[]): GitRun {
  const run = spawnSync('git', gitArguments, { encoding: 'utf-8', maxBuffer: OUTPUT_LIMIT });
  return { ok: run.status === 0, stdout: run.stdout, stderr: run.stderr };
}

export function git(gitArguments: readonly string[]): string {
  const run = tryGit(gitArguments);
  if (run.ok) return run.stdout;
  throw new GitFailure(gitArguments, run.stderr);
}

export const gitPath = (name: string): string => strip(git(['rev-parse', '--git-path', name]));
