import { WHITESPACE, nonEmptyLines, splitLines } from './text.ts';

export interface StagedChange {
  readonly status: string;
  readonly path: string;
}

export interface HunkRange {
  readonly start: number;
  readonly count: number;
}

const TEST_MODULE = new RegExp(`^[${WHITESPACE}]*#\\[cfg\\(test\\)\\]`);
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

function stagedChange(row: string): StagedChange {
  const tab = row.indexOf('\t');
  if (tab === -1) throw new Error(`git diff --name-status gave a row without a tab: ${row}`);
  return { status: row.slice(0, tab), path: row.slice(tab + 1) };
}

export const stagedChanges = (nameStatus: string): StagedChange[] => nonEmptyLines(nameStatus).map(stagedChange);

export const committedPaths = (nameOnly: string): string[] => nonEmptyLines(nameOnly);

function hunkRange(line: string): HunkRange[] {
  const found = HUNK.exec(line);
  if (found === null) return [];
  const [, start = '', count = '1'] = found;
  return [{ start: Number(start), count: Number(count) }];
}

export const hunkRanges = (diff: string): HunkRange[] => splitLines(diff).flatMap(hunkRange);

export function testModuleLine(source: string): number | undefined {
  const index = splitLines(source).findIndex(line => TEST_MODULE.test(line));
  return index === -1 ? undefined : index + 1;
}

export function statusPaths(porcelain: string): string[] {
  const entries = porcelain.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] ?? '';
    if (entry !== '') paths.push(entry.slice(3));
    if (entry.startsWith('R') || entry.startsWith('C')) i += 1;
  }
  return paths;
}
