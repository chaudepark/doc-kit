import { pythonRepr } from '../studio/js/compiler.ts';
import { ArgumentError, type OptionTuple, type ParserOption, type Positional, argPattern, matchArgument, matchPositionalsPartial, remainingExplicit } from './arg-pattern.ts';
import { cliText } from './lang.ts';
import { closeMatch } from './similar.ts';

export class UsageExit extends Error {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;

  constructor(stdout: string, stderr: string, code: number) {
    super(stderr || stdout);
    this.stdout = stdout;
    this.stderr = stderr;
    this.code = code;
  }
}

export type ArgValue = string | readonly string[] | null | undefined;
export type ArgValues = Record<string, ArgValue>;

export interface Parser {
  readonly prog: string;
  readonly usage: string;
  readonly help: string;
  readonly version?: string;
  readonly options: readonly ParserOption[];
  readonly positionals: readonly Positional[];
  readonly defaults: ArgValues;
  readonly commands?: ReadonlyMap<string, Parser>;
  readonly onCommand?: (run: ParseRun, args: readonly string[]) => void;
}

type ResolvedTuple = readonly [option: ParserOption, name: string, sep: string | null, explicit: string | null];
type Take = readonly [option: ParserOption, args: readonly string[]];

interface Step {
  readonly take: Take;
  readonly stop?: number | undefined;
  readonly next?: ResolvedTuple | undefined;
}

const reprOf = (text: string): string => String(pythonRepr(text));

function optionStringActions(parser: Parser): Map<string, ParserOption> {
  const actions = new Map<string, ParserOption>();
  for (const option of parser.options) option.names.forEach(name => actions.set(name, option));
  return actions;
}


class ParseRun {
  readonly parser: Parser;
  readonly argv: readonly string[];
  readonly actions: ReadonlyMap<string, ParserOption>;
  readonly pattern: string;
  readonly optionAt: ReadonlyMap<number, readonly OptionTuple[]>;
  readonly positionals: Positional[];
  readonly extras: string[] = [];
  readonly values: ArgValues;

  constructor(parser: Parser, argv: readonly string[]) {
    this.parser = parser;
    this.argv = argv;
    this.actions = optionStringActions(parser);
    ({ pattern: this.pattern, optionAt: this.optionAt } = argPattern(this.actions, argv));
    this.positionals = [...parser.positionals];
    this.values = { ...parser.defaults };
  }

  takePositional(positional: Positional, args: readonly string[]): void {
    if (positional.nargs === 'parser') {
      this.parser.onCommand?.(this, args);
      return;
    }
    this.values[positional.dest] = positional.nargs === '*' ? args : (args[0] ?? null);
  }

  positionalArgs(positional: Positional, start: number, count: number): string[] {
    const args = this.argv.slice(start, start + count);
    const doubleDash = this.pattern.slice(start, start + count).indexOf('-');
    if (positional.nargs === 'parser' && this.pattern[start] === '-') return args.slice(1);
    if (doubleDash >= 0 && positional.nargs !== 'parser') args.splice(args.indexOf('--'), 1);
    return args;
  }

  consumePositionals(start: number): number {
    const counts = matchPositionalsPartial(this.positionals, this.pattern.slice(start));
    let next = start;
    counts.forEach((count, index) => {
      const positional = this.positionals[index];
      if (positional === undefined) return;
      const args = this.positionalArgs(positional, next, count);
      next += count;
      this.takePositional(positional, args);
    });
    this.positionals.splice(0, counts.length);
    return next;
  }

  explicitArgumentStep(start: number, [option, name, sep, explicit]: ResolvedTuple): Step {
    const value = explicit ?? '';
    if (matchArgument(option, 'A') === 1) return { take: [option, [value]], stop: start + 1 };
    if (name[1] === '-' || value === '' || sep || value[0] === '-') throw new ArgumentError(option, cliText('cli.args.ignoredExplicit', { value: reprOf(value) }));
    const nextName = '-' + value[0];
    const next = this.actions.get(nextName);
    if (!next) {
      this.extras.push('-' + value);
      return { take: [option, []], stop: start + 1 };
    }
    return { take: [option, []], next: [next, nextName, ...remainingExplicit(value.slice(1))] };
  }

  optionStep(start: number, tuple: ResolvedTuple): Step {
    if (tuple[3] !== null) return this.explicitArgumentStep(start, tuple);
    const count = matchArgument(tuple[0], this.pattern.slice(start + 1));
    return { take: [tuple[0], this.argv.slice(start + 1, start + 1 + count)], stop: start + 1 + count };
  }

  takeSteps(start: number, first: ResolvedTuple): number {
    const taken: Take[] = [];
    let next: ResolvedTuple | undefined = first;
    let stop = start + 1;
    while (next) {
      const step = this.optionStep(start, next);
      taken.push(step.take);
      next = step.next;
      stop = step.stop ?? stop;
    }
    taken.forEach(([option, args]) => this.takeOption(option, args));
    return stop;
  }

  consumeOptional(start: number): number {
    const tuples = this.optionAt.get(start) ?? [];
    if (tuples.length > 1) throw new ArgumentError(null, cliText('cli.args.ambiguous', { option: this.argv[start] ?? '', matches: tuples.map(tuple => tuple[1]).join(', ') }));
    const [option, name, sep, explicit] = tuples[0] ?? [null, '', null, null];
    if (option) return this.takeSteps(start, [option, name, sep, explicit]);
    this.extras.push(this.argv[start] ?? '');
    return start + 1;
  }

  takeOption(option: ParserOption, args: readonly string[]): void {
    if (option.action !== 'store') throw new UsageExit(option.action === 'help' ? this.parser.help : `${this.parser.version}\n`, '', 0);
    this.values[option.dest] = args[0];
  }

  nextOptionIndex(start: number, last: number): number {
    let next = start;
    while (next <= last && !this.optionAt.has(next)) next++;
    return next;
  }

  advance(start: number, last: number): number {
    const next = this.nextOptionIndex(start, last);
    const consumed = start === next ? start : this.consumePositionals(start);
    if (consumed > start) return consumed;
    this.extras.push(...this.argv.slice(start, next));
    return this.consumeOptional(next);
  }

  run(): ParseResult {
    const last = this.optionAt.size ? Math.max(...this.optionAt.keys()) : -1;
    let start = 0;
    while (start <= last) start = this.advance(start, last);
    const stop = this.consumePositionals(start);
    this.extras.push(...this.argv.slice(stop));
    return { values: this.values, extras: this.extras };
  }
}

interface ParseResult {
  readonly values: ArgValues;
  readonly extras: readonly string[];
}

function usageError(parser: Parser, error: Error): UsageExit {
  return new UsageExit('', `${parser.usage}\n${cliText('cli.args.error', { prog: parser.prog, message: error.message })}\n`, 2);
}

function parseKnown(parser: Parser, argv: readonly string[]): ParseResult {
  try {
    return new ParseRun(parser, argv).run();
  } catch (error) {
    if (error instanceof ArgumentError) throw usageError(parser, error);
    throw error;
  }
}

function invalidChoice(choices: readonly string[], name: string): ArgumentError {
  const closest = closeMatch(name, choices);
  const maybe = closest === null ? '' : cliText('cli.args.maybe', { name: reprOf(closest) });
  return new ArgumentError({ names: ['<command>'] }, cliText('cli.args.invalidChoice', { name: reprOf(name), maybe, choices: choices.map(reprOf).join(', ') }));
}

export interface CommandParserSpec {
  readonly prog: string;
  readonly usage: string;
  readonly help: string;
  readonly version: string;
  readonly commands: ReadonlyMap<string, Parser>;
}

export function commandParser({ prog, usage, help, version, commands }: CommandParserSpec): Parser {
  const onCommand = (run: ParseRun, args: readonly string[]): void => {
    const [name = ''] = args;
    const command = commands.get(name);
    if (!command) throw invalidChoice([...commands.keys()], name);
    const known = parseKnown(command, args.slice(1));
    Object.assign(run.values, known.values, { cmd: name });
    run.extras.push(...known.extras);
  };
  return {
    prog, usage, help, version, commands, onCommand,
    options: [{ names: ['-h', '--help'], nargs: 0, action: 'help' }, { names: ['-V', '--version'], nargs: 0, action: 'version' }],
    positionals: [{ dest: 'cmd', nargs: 'parser' }],
    defaults: { cmd: null },
  };
}

export interface SubcommandSpec {
  readonly prog: string;
  readonly usage: string;
  readonly help: string;
  readonly out?: boolean;
  readonly positional?: Positional | null;
}

export function subcommand({ prog, usage, help, out = false, positional = null }: SubcommandSpec): Parser {
  const options: ParserOption[] = [{ names: ['-h', '--help'], nargs: 0, action: 'help' }];
  if (out) options.push({ names: ['-o', '--out'], nargs: 1, action: 'store', dest: 'out' });
  const positionals = positional ? [positional] : [];
  const defaults = { out: null, ...(positional ? { [positional.dest]: positional.nargs === '*' ? [] : null } : {}) };
  return { prog, usage, help, options, positionals, defaults };
}

export function parseCommandLine(parser: Parser, argv: readonly string[]): ArgValues {
  const { values, extras } = parseKnown(parser, argv);
  if (extras.length) throw usageError(parser, new ArgumentError(null, cliText('cli.args.unrecognized', { args: extras.join(' ') })));
  return values;
}
