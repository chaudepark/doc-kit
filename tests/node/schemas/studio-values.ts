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

export function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${what} is not a list`);
  return Array.from(value, (item: unknown) => item);
}

export const fieldOfEach = (value: unknown, field: string): unknown[] => listOf(value, `a list of ${field}`).map(item => liveRecord(item, `an item with ${field}`)[field]);

function compiledPage(value: unknown): CompiledPage {
  const page = liveRecord(value, 'compileMd');
  return { bodyHtml: textOf(page['bodyHtml'], 'compileMd bodyHtml'), fullHtml: textOf(page['fullHtml'], 'compileMd fullHtml') };
}

export function studioCompilerOf(binding: (name: string) => unknown): StudioCompiler {
  const call = (name: string) => (markdown: string): unknown => structuredClone(callable(binding(name), name)(markdown));
  return { compileMd: markdown => compiledPage(call('compileMd')(markdown)), diagnoseMd: call('diagnoseMd'), splitFrontmatter: call('_splitFrontmatter') };
}

function methodOwner(value: unknown, method: string): object {
  if (typeof value === 'function' || isRecord(value)) return value;
  throw new TypeError(`the owner of ${method} is not an object`);
}

export function callMethod(value: unknown, method: string, args: readonly unknown[] = []): unknown {
  const target = methodOwner(value, method);
  const found: unknown = Reflect.get(target, method);
  if (typeof found !== 'function') throw new TypeError(`${method} is not a method`);
  const result: unknown = Reflect.apply(found, target, args);
  return result;
}

export function textsOf(value: unknown, what: string): string[] {
  return listOf(value, what).map(item => textOf(item, what));
}
