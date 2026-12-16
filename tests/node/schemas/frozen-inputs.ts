import fs from 'node:fs';
import { liveRecord, textOf, textsOf } from './studio-values.ts';

export interface NestingLimits {
  readonly MAX_NESTING_DEPTH: number;
  readonly NESTING_TOO_DEEP_WARNING: string;
}

function frozenInput(path: string): unknown {
  const parsed: unknown = JSON.parse(fs.readFileSync(path, 'utf-8'));
  return parsed;
}

export function nestingLimits(path: string): NestingLimits {
  const limits = liveRecord(frozenInput(path), path);
  const depth = limits['MAX_NESTING_DEPTH'];
  if (typeof depth !== 'number') throw new TypeError(`${path} MAX_NESTING_DEPTH is not a number`);
  return { MAX_NESTING_DEPTH: depth, NESTING_TOO_DEEP_WARNING: textOf(limits['NESTING_TOO_DEEP_WARNING'], `${path} NESTING_TOO_DEEP_WARNING`) };
}

export const entityNames = (path: string): string[] => textsOf(frozenInput(path), path);

export const specMeta = (path: string): Readonly<Record<string, unknown>> => liveRecord(frozenInput(path), path);
