import { cliText } from './lang.ts';

export interface Named {
  readonly names: readonly string[];
}

export class ArgumentError extends Error {
  constructor(option: Named | null, message: string) {
    super(option ? cliText('cli.args.argument', { names: option.names.join('/'), message }) : message);
  }
}

interface FlagOption extends Named {
  readonly nargs: 0;
  readonly action: 'help' | 'version';
}

interface StoreOption extends Named {
  readonly nargs: 1;
  readonly action: 'store';
  readonly dest: string;
}

export type ParserOption = FlagOption | StoreOption;
type PositionalNargs = 1 | '?' | '*' | 'parser';

export interface Positional {
  readonly dest: string;
  readonly nargs: PositionalNargs;
}

export type OptionTuple = readonly [option: ParserOption | null, name: string, sep: string | null, explicit: string | null];

interface SplitArgument {
  readonly arg: string;
  readonly prefix: string;
  readonly sep: string;
  readonly explicit: string;
}

const NARGS_PATTERN: Readonly<Record<PositionalNargs, string>> = { 1: '(-*A-*)', '?': '(-*A?-*)', '*': '(-*[A-]*)', parser: '(-*A[-AO]*)' };
const OPTION_NARGS_PATTERN: Readonly<Record<0 | 1, string>> = { 0: '()', 1: '([A])' };
const NEGATIVE_NUMBER = /^-\.?\d/;

function partition(text: string, separator: string): readonly [string, string, string] {
  const found = text.indexOf(separator);
  return found < 0 ? [text, '', ''] : [text.slice(0, found), separator, text.slice(found + separator.length)];
}

function splitArgument(arg: string): SplitArgument {
  const [prefix, sep, explicit] = partition(arg, '=');
  return { arg, prefix, sep, explicit };
}

const prefixTuple = (option: ParserOption | null, name: string, split: SplitArgument): OptionTuple => [option, name, split.sep || null, split.sep ? split.explicit : null];

function longOptionTuples(actions: ReadonlyMap<string, ParserOption>, arg: string): OptionTuple[] {
  const split = splitArgument(arg);
  return [...actions.keys()].filter(name => name.startsWith(split.prefix)).map(name => prefixTuple(actions.get(name) ?? null, name, split));
}

function shortOptionTuple(actions: ReadonlyMap<string, ParserOption>, split: SplitArgument, name: string): OptionTuple | null {
  const option = actions.get(name) ?? null;
  if (name === split.arg.slice(0, 2)) return [option, name, '', split.arg.slice(2)];
  return name.startsWith(split.prefix) ? prefixTuple(option, name, split) : null;
}

function shortOptionTuples(actions: ReadonlyMap<string, ParserOption>, arg: string): OptionTuple[] {
  const split = splitArgument(arg);
  return [...actions.keys()].map(name => shortOptionTuple(actions, split, name)).filter(tuple => tuple !== null);
}

export function remainingExplicit(rest: string): readonly [string | null, string | null] {
  if (!rest) return [null, null];
  return rest[0] === '=' ? ['=', rest.slice(1)] : ['', rest];
}

function optionTuples(actions: ReadonlyMap<string, ParserOption>, arg: string): OptionTuple[] {
  return arg[1] === '-' ? longOptionTuples(actions, arg) : shortOptionTuples(actions, arg);
}

function exactOptional(actions: ReadonlyMap<string, ParserOption>, arg: string): OptionTuple[] | null {
  const exact = actions.get(arg);
  if (exact) return [[exact, arg, null, null]];
  if (arg.length === 1) return [];
  const [name, sep, explicit] = partition(arg, '=');
  const option = actions.get(name);
  return sep && option ? [[option, name, sep, explicit]] : null;
}

function parseOptional(actions: ReadonlyMap<string, ParserOption>, arg: string): OptionTuple[] | null {
  if (!arg || arg[0] !== '-') return null;
  const exact = exactOptional(actions, arg);
  if (exact) return exact.length ? exact : null;
  const tuples = optionTuples(actions, arg);
  if (tuples.length) return tuples;
  if (NEGATIVE_NUMBER.test(arg) || arg.includes(' ')) return null;
  return [[null, arg, null, null]];
}

export interface ArgPattern {
  readonly pattern: string;
  readonly optionAt: ReadonlyMap<number, readonly OptionTuple[]>;
}

export function argPattern(actions: ReadonlyMap<string, ParserOption>, argv: readonly string[]): ArgPattern {
  const pattern: string[] = [];
  const optionAt = new Map<number, readonly OptionTuple[]>();
  let afterDoubleDash = false;
  argv.forEach((arg, position) => {
    if (afterDoubleDash || arg === '--') {
      pattern.push(afterDoubleDash ? 'A' : '-');
      afterDoubleDash = true;
      return;
    }
    const tuples = parseOptional(actions, arg);
    if (tuples) optionAt.set(position, tuples);
    pattern.push(tuples ? 'O' : 'A');
  });
  return { pattern: pattern.join(''), optionAt };
}

export function matchArgument(option: ParserOption, pattern: string): number {
  const match = pattern.match(new RegExp('^' + OPTION_NARGS_PATTERN[option.nargs]));
  if (!match) throw new ArgumentError(option, cliText('cli.args.expectedOne'));
  return (match[1] ?? '').length;
}

function groupLengths(match: RegExpMatchArray, pattern: string): number[] {
  const lengths = match.slice(1).map(group => group.length);
  const optionFollows = match[0].length < pattern.length && pattern[match[0].length] === 'O';
  while (optionFollows && lengths.length && !lengths[lengths.length - 1]) lengths.pop();
  return lengths;
}

export function matchPositionalsPartial(positionals: readonly Positional[], pattern: string): number[] {
  for (let count = positionals.length; count > 0; count--) {
    const match = pattern.match(new RegExp('^' + positionals.slice(0, count).map(positional => NARGS_PATTERN[positional.nargs]).join('')));
    if (match) return groupLengths(match, pattern);
  }
  return [];
}
