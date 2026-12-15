import { git } from './git.ts';
import { committedPaths, statusPaths } from './schemas/staged.ts';

const changedPaths = (diffArguments: readonly string[]): string[] =>
  committedPaths(git(['-c', 'core.quotePath=false', 'diff', '--name-only', ...diffArguments]));

export function partlyStagedPaths(): string[] {
  const staged = new Set(changedPaths(['--cached']));
  return changedPaths([]).filter(changed => staged.has(changed));
}

export const uncommittedPaths = (): string[] => statusPaths(git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));

export function reportPaths(heading: string, paths: readonly string[], advice: string): number {
  const lines = [heading, ...paths.map(entry => `  - ${entry}`), advice];
  process.stderr.write(`${lines.join('\n')}\n`);
  return 1;
}
