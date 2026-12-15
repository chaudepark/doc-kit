import { readFileSync } from 'node:fs';
import { splitLines, words } from './text.ts';

export const ZERO_OBJECT_NAME = '0'.repeat(40);

export interface RefUpdate {
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export interface CommitObject {
  readonly signed: boolean;
  readonly subject: string;
}

const SIGNATURE_HEADERS = ['gpgsig ', 'gpgsig-sha256 '];

function refUpdate(fields: readonly string[]): RefUpdate[] {
  const [, localSha, remoteRef, remoteSha] = fields;
  if (fields.length !== 4 || localSha === undefined || remoteRef === undefined || remoteSha === undefined) return [];
  if (localSha === ZERO_OBJECT_NAME) return [];
  return [{ localSha, remoteRef, remoteSha }];
}

export const parseRefUpdates = (text: string): RefUpdate[] => splitLines(text).flatMap(line => refUpdate(words(line)));

export const readRefUpdates = (): RefUpdate[] => parseRefUpdates(readFileSync(0, 'utf-8'));

export const objectNames = (listing: string): string[] => words(listing);

export function parseCommitObject(raw: string): CommitObject {
  const blankLine = raw.indexOf('\n\n');
  const header = blankLine === -1 ? raw : raw.slice(0, blankLine);
  const body = blankLine === -1 ? '' : raw.slice(blankLine + 2);
  const signed = splitLines(header).some(line => SIGNATURE_HEADERS.some(name => line.startsWith(name)));
  return { signed, subject: splitLines(body)[0] ?? '' };
}
