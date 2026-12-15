import { readFileSync } from 'node:fs';
import { splitLines, strip, stripStart } from './text.ts';

export interface CommitMessage {
  readonly header: string;
  readonly separatedFromBody: boolean;
}

export function parseCommitMessage(raw: string): CommitMessage {
  const lines = splitLines(raw).filter(line => !stripStart(line).startsWith('#'));
  return { header: strip(lines[0] ?? ''), separatedFromBody: strip(lines[1] ?? '') === '' };
}

export const readCommitMessageFile = (path: string): CommitMessage => parseCommitMessage(readFileSync(path, 'utf-8'));
