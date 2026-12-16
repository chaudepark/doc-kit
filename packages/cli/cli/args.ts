import { type ParseArgsOptionsConfig, parseArgs } from 'node:util';
import { quoted } from '../studio/js/compiler.ts';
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

export type ArgValue = string | readonly string[] | null;
export type ArgValues = Record<string, ArgValue>;

export function argText(args: ArgValues, name: string): string | null {
  const value = args[name];
  return typeof value === 'string' ? value : null;
}

export function argList(args: ArgValues, name: string): readonly string[] {
  const value = args[name];
  return typeof value === 'string' || value === null || value === undefined ? [] : value;
}

interface Usage {
  readonly prog: string;
  readonly usage: string;
  readonly help: string;
}

export interface Positional {
  readonly dest: string;
  readonly nargs: '?' | '*';
}

export interface Subcommand extends Usage {
  readonly out: boolean;
  readonly positional: Positional | null;
}

export interface CommandLine extends Usage {
  readonly version: string;
  readonly commands: ReadonlyMap<string, Subcommand>;
}

type Token = NonNullable<ReturnType<typeof parseArgs>['tokens']>[number];
type OptionToken = Extract<Token, { kind: 'option' }>;

interface Scanned {
  readonly positionals: string[];
  readonly unknown: string[];
  out: string | null;
}

interface CommandAt {
  readonly name: string | null;
  readonly rest: readonly string[];
  readonly unknown: readonly string[];
}

const HELP: ParseArgsOptionsConfig = { help: { type: 'boolean', short: 'h' } };
const TOP_OPTIONS: ParseArgsOptionsConfig = { ...HELP, version: { type: 'boolean', short: 'V' } };
const OUT_OPTIONS: ParseArgsOptionsConfig = { ...HELP, out: { type: 'string', short: 'o' } };
const MAX_POSITIONALS: Readonly<Record<Positional['nargs'], number>> = { '?': 1, '*': Infinity };

class ArgumentError extends Error {
  readonly where: Usage;

  constructor(where: Usage, message: string) {
    super(message);
    this.where = where;
  }
}

const tokensOf = (args: readonly string[], options: ParseArgsOptionsConfig): Token[] => parseArgs({ args: [...args], options, allowPositionals: true, strict: false, tokens: true }).tokens;

const shownOption = (token: OptionToken): string => (token.inlineValue && token.rawName.startsWith('--') ? `${token.rawName}=${token.value ?? ''}` : token.rawName);

function optionError(where: Usage, token: OptionToken, message: string): ArgumentError {
  const short = OUT_OPTIONS[token.name]?.short ?? TOP_OPTIONS[token.name]?.short ?? '';
  return new ArgumentError(where, cliText('cli.args.argument', { names: `-${short}/--${token.name}`, message }));
}

function flagOf(where: Usage, token: OptionToken): string {
  if (token.inlineValue) throw optionError(where, token, cliText('cli.args.ignoredExplicit', { value: quoted(token.value ?? '') }));
  return token.name;
}

const givenValue = (token: OptionToken): string | undefined => (token.inlineValue && !token.rawName.startsWith('--') ? token.value?.replace(/^=/, '') : token.value);

const isOptionLike = (token: OptionToken): boolean => !token.inlineValue && token.value !== undefined && token.value.length > 1 && token.value.startsWith('-');

function valueOf(where: Usage, token: OptionToken): string {
  const value = givenValue(token);
  if (value === undefined || isOptionLike(token)) throw optionError(where, token, cliText('cli.args.expectedOne'));
  return value;
}

function takeTopOption(line: CommandLine, token: OptionToken, unknown: string[]): void {
  if (!Object.hasOwn(TOP_OPTIONS, token.name)) {
    unknown.push(shownOption(token));
    return;
  }
  const name = flagOf(line, token);
  throw new UsageExit(name === 'help' ? line.help : `${line.version}\n`, '', 0);
}

function commandAt(line: CommandLine, argv: readonly string[]): CommandAt {
  const unknown: string[] = [];
  for (const token of tokensOf(argv, TOP_OPTIONS)) {
    if (token.kind === 'positional') return { name: token.value, rest: argv.slice(token.index + 1), unknown };
    if (token.kind === 'option') takeTopOption(line, token, unknown);
  }
  return { name: null, rest: [], unknown };
}

function takeSubcommandOption(command: Subcommand, token: OptionToken, scanned: Scanned): void {
  const options = command.out ? OUT_OPTIONS : HELP;
  if (!Object.hasOwn(options, token.name)) scanned.unknown.push(shownOption(token));
  else if (token.name === 'out') scanned.out = valueOf(command, token);
  else if (flagOf(command, token) === 'help') throw new UsageExit(command.help, '', 0);
}

function scanSubcommand(command: Subcommand, args: readonly string[]): Scanned {
  const scanned: Scanned = { positionals: [], unknown: [], out: null };
  const room = command.positional === null ? 0 : MAX_POSITIONALS[command.positional.nargs];
  for (const token of tokensOf(args, command.out ? OUT_OPTIONS : HELP)) {
    if (token.kind === 'positional') (scanned.positionals.length < room ? scanned.positionals : scanned.unknown).push(token.value);
    if (token.kind === 'option') takeSubcommandOption(command, token, scanned);
  }
  return scanned;
}

function invalidChoice(line: CommandLine, name: string): ArgumentError {
  const choices = [...line.commands.keys()];
  const closest = closeMatch(name, choices);
  const maybe = closest === null ? '' : cliText('cli.args.maybe', { name: quoted(closest) });
  return new ArgumentError(line, cliText('cli.args.invalidChoice', { name: quoted(name), maybe, choices: choices.map(quoted).join(', ') }));
}

const unrecognized = (line: CommandLine, extras: readonly string[]): ArgumentError => new ArgumentError(line, cliText('cli.args.unrecognized', { args: extras.join(' ') }));

function positionalValues(positional: Positional | null, given: readonly string[]): ArgValues {
  if (positional === null) return {};
  return { [positional.dest]: positional.nargs === '*' ? given : (given[0] ?? null) };
}

function parsedCommandLine(line: CommandLine, argv: readonly string[]): ArgValues {
  const top = commandAt(line, argv);
  if (top.name === null && top.unknown.length) throw unrecognized(line, top.unknown);
  if (top.name === null) return { cmd: null };
  const command = line.commands.get(top.name);
  if (!command) throw invalidChoice(line, top.name);
  const scanned = scanSubcommand(command, top.rest);
  const unrecognizedArgs = [...top.unknown, ...scanned.unknown];
  if (unrecognizedArgs.length) throw unrecognized(line, unrecognizedArgs);
  return { cmd: top.name, out: scanned.out, ...positionalValues(command.positional, scanned.positionals) };
}

export function parseCommandLine(line: CommandLine, argv: readonly string[]): ArgValues {
  try {
    return parsedCommandLine(line, argv);
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    throw new UsageExit('', `${error.where.usage}\n${cliText('cli.args.error', { prog: error.where.prog, message: error.message })}\n`, 2);
  }
}
