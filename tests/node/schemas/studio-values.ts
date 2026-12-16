import { runInContext } from 'node:vm';
import type { Window } from 'happy-dom';

export interface CompiledPage {
  readonly bodyHtml: string;
  readonly fullHtml: string;
}

export interface StudioCompiler {
  readonly compileMd: (markdown: string) => CompiledPage;
  readonly diagnoseMd: (markdown: string) => unknown;
  readonly splitFrontmatter: (markdown: string) => unknown;
}

export type Callable = (...args: readonly unknown[]) => unknown;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function contextValue(name: string, view: Window): unknown {
  const value: unknown = runInContext(name, view);
  return value;
}

export function callable(value: unknown, what: string): Callable {
  if (typeof value !== 'function') throw new TypeError(`${what} is not a function`);
  return (...args) => {
    const result: unknown = Reflect.apply(value, undefined, args);
    return result;
  };
}

export function liveRecord(value: unknown, what: string): Record<string, unknown> {
  if (isRecord(value)) return value;
  throw new TypeError(`${what} is not an object`);
}

export function textOf(value: unknown, what: string): string {
  if (typeof value === 'string') return value;
  throw new TypeError(`${what} is not a string`);
}

function compiledPage(value: unknown): CompiledPage {
  const page = liveRecord(value, 'compileMd');
  return { bodyHtml: textOf(page['bodyHtml'], 'compileMd bodyHtml'), fullHtml: textOf(page['fullHtml'], 'compileMd fullHtml') };
}

export function studioCompilerOf(binding: (name: string) => unknown): StudioCompiler {
  const call = (name: string) => (markdown: string): unknown => structuredClone(callable(binding(name), name)(markdown));
  return { compileMd: markdown => compiledPage(call('compileMd')(markdown)), diagnoseMd: call('diagnoseMd'), splitFrontmatter: call('_splitFrontmatter') };
}
