import { existsSync, rmSync } from 'node:fs';
import { git, gitPath, tryGit } from './git.ts';
import { type TddGateCommand, tddGateCommand } from './schemas/command-line.ts';
import { type HunkRange, committedPaths, hunkRanges, stagedChanges, testModuleLine } from './schemas/staged.ts';
import { SUITES, SUITES_TEXT, type TestKind, table, testKindOf } from './tdd-rules.ts';

const REFACTOR_MARK = 'tdd-refactor';
const CONCLUDING_HEADS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];
const WRITE_THE_TEST_FIRST =
  'Write the failing test first, see it fail, then commit it with the change. A behaviour-preserving refactor: ' +
  `touch "$(git rev-parse --git-path ${REFACTOR_MARK})" (cleared after the commit). CONTRIBUTING.md, Test-first (TDD).`;

const concluding = (): boolean => CONCLUDING_HEADS.some(head => existsSync(gitPath(head)));

const lastChangedLine = (hunk: HunkRange): number => (hunk.count === 0 ? hunk.start : hunk.start + hunk.count - 1);

function rustTestsChanged(path: string): boolean {
  const staged = tryGit(['show', `:${path}`]);
  if (!staged.ok) return false;
  const moduleLine = testModuleLine(staged.stdout);
  if (moduleLine === undefined) return false;
  const diff = git(['diff', '--cached', '-U0', '--no-color', '--', path]);
  return hunkRanges(diff).some(hunk => lastChangedLine(hunk) >= moduleLine);
}

const TEST_FOUND: Readonly<Record<TestKind, (path: string, suitesStaged: boolean) => boolean>> = {
  suites: (_, suitesStaged) => suitesStaged,
  rust: path => rustTestsChanged(path),
  'rust-or-suites': (path, suitesStaged) => suitesStaged || rustTestsChanged(path),
};

const ITS_TEST: Readonly<Record<TestKind, string>> = {
  suites: `a change to ${SUITES_TEXT}`,
  rust: 'a change inside its #[cfg(test)] module',
  'rust-or-suites': `a change inside its #[cfg(test)] module, or to ${SUITES_TEXT}`,
};

function missingTestStop(path: string, suitesStaged: boolean): string[] {
  const kind = testKindOf(path);
  if (kind === undefined || TEST_FOUND[kind](path, suitesStaged)) return [];
  return [`TDD: implementation staged without its test: ${path} (its test: ${ITS_TEST[kind]})`];
}

function refactorStops(every: readonly string[]): string[] {
  const tests = every.filter(path => path.startsWith('tests/'));
  if (tests.length === 0) return [];
  return [
    `TDD: a refactoring (.git/${REFACTOR_MARK}) changes no test, but these are staged: ${tests.join(', ')}. ` +
      `Commit the refactoring alone, or rm "$(git rev-parse --git-path ${REFACTOR_MARK})" if the behaviour is meant to change.`,
  ];
}

function preCommitStops(): string[] {
  if (concluding()) return [];
  const changes = stagedChanges(git(['-c', 'core.quotePath=false', 'diff', '--cached', '--name-status', '--no-renames']));
  const every = changes.map(change => change.path);
  if (existsSync(gitPath(REFACTOR_MARK))) return refactorStops(every);
  const suitesStaged = every.some(path => SUITES.test(path));
  const kept = changes.filter(change => !change.status.startsWith('D')).map(change => change.path);
  const stops = kept.flatMap(path => missingTestStop(path, suitesStaged));
  return stops.length === 0 ? stops : [...stops, WRITE_THE_TEST_FIRST];
}

function clearTheMarkAfterAnImplementation(): void {
  const taken = committedPaths(git(['-c', 'core.quotePath=false', 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', 'HEAD']));
  if (taken.some(path => testKindOf(path) !== undefined)) rmSync(gitPath(REFACTOR_MARK), { force: true });
}

function reportedStops(stops: readonly string[]): number {
  for (const stop of stops) process.stderr.write(`pre-commit: ${stop}\n`);
  return stops.length === 0 ? 0 : 1;
}

function exitCode(command: TddGateCommand): number {
  switch (command) {
    case 'table':
      process.stdout.write(table());
      return 0;
    case 'pre':
      return reportedStops(preCommitStops());
    case 'post':
      clearTheMarkAfterAnImplementation();
      return 0;
    case 'usage':
      process.stderr.write('usage: tdd-gate pre|post|table\n');
      return 2;
  }
}

process.exitCode = exitCode(tddGateCommand());
