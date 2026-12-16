import { type Mock, vitest } from 'vitest';
import { liveRecord } from './schemas/studio-values.ts';
import type { DesktopInvoke, Studio } from './studio-dom.ts';

export interface WritableFile {
  readonly write: (chunk: unknown) => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface FileHandle {
  readonly name: string;
  readonly writes: unknown[];
  readonly getFile: () => Promise<{ readonly name: string; readonly text: () => Promise<string> }>;
  readonly createWritable: () => Promise<WritableFile>;
}

export type Answer = (args: unknown) => unknown;

export interface AnsweringDesktop {
  readonly invoke: Mock<DesktopInvoke>;
  readonly answers: Map<string, Answer>;
}

export function fileHandle(name: string, text: string): FileHandle {
  const writes: unknown[] = [];
  return {
    name,
    writes,
    getFile: async () => ({ name, text: async () => text }),
    createWritable: async () => ({
      write: async chunk => {
        writes.push(chunk);
      },
      close: async () => undefined,
    }),
  };
}

export const appStateOf = (studio: Studio): Record<string, unknown> => liveRecord(studio.binding('appState'), 'appState');

export function desktopAnswering(entries: readonly (readonly [string, Answer])[]): AnsweringDesktop {
  const answers = new Map<string, Answer>(entries);
  const invoke = vitest.fn<DesktopInvoke>(async (command, args) => {
    const answer = answers.get(command);
    return answer ? answer(args) : null;
  });
  return { invoke, answers };
}

export const propertyOf = (value: unknown, field: string): unknown => (typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined);
