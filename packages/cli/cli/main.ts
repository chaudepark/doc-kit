import { type ArgValues, type CommandLine, type Positional, type Subcommand, UsageExit, argText, parseCommandLine } from './args.ts';
import { cmdBench } from './bench.ts';
import { cmdCheck } from './doctor.ts';
import { HTML_SUFFIXES, MARKDOWN_SUFFIXES } from './files.ts';
import { cmdGuide } from './guide.ts';
import { parserHelp, parserUsage } from './help.ts';
import { cmdHtml, htmlOutputFor } from './html.ts';
import { CliExit, commandFailureText } from './io.ts';
import { cliText, isInteractive } from './lang.ts';
import { cmdMinify } from './maintainer.ts';
import { runMenu } from './menu.ts';
import { cmdNew } from './new.ts';
import { exists, pyPath, suffixOf } from './paths.ts';
import { cmdPdf } from './pdf.ts';
import { cmdPlayground } from './playground.ts';
import { cmdPreview } from './preview.ts';
import { cmdStudio } from './studio.ts';
import { getVersion } from './version.ts';

type CommandRunner = (args: ArgValues) => number | Promise<number>;

const USER_COMMANDS: readonly string[] = ['html', 'pdf', 'check', 'new', 'studio', 'preview', 'guide'];
const MAINTAINER_COMMANDS: readonly string[] = ['playground', 'minify', 'bench'];
const PATH_SUFFIXES: readonly string[] = [...MARKDOWN_SUFFIXES, ...HTML_SUFFIXES];

export const shortUsage = (): string => cliText('cli.usage.short');

const RUNS: ReadonlyMap<string, CommandRunner> = new Map<string, CommandRunner>([
  ['new', cmdNew],
  ['html', cmdHtml],
  ['pdf', cmdPdf],
  ['check', cmdCheck],
  ['studio', cmdStudio],
  ['preview', cmdPreview],
  ['guide', cmdGuide],
  ['playground', cmdPlayground],
  ['minify', cmdMinify],
  ['bench', cmdBench],
]);

const POSITIONALS: ReadonlyMap<string, Positional> = new Map<string, Positional>([
  ['new', { dest: 'name', nargs: '?' }],
  ['html', { dest: 'inputs', nargs: '*' }],
  ['pdf', { dest: 'input', nargs: '?' }],
  ['check', { dest: 'files', nargs: '*' }],
  ['studio', { dest: 'target', nargs: '?' }],
  ['preview', { dest: 'input', nargs: '?' }],
  ['minify', { dest: 'src', nargs: '?' }],
  ['bench', { dest: 'input', nargs: '?' }],
]);
const HAS_OUT_OPTION: readonly string[] = ['html', 'pdf', 'playground', 'minify'];

const subcommand = (name: string): Subcommand => ({
  prog: `dockit ${name}`,
  usage: parserUsage(name) ?? '',
  help: parserHelp(name),
  out: HAS_OUT_OPTION.includes(name),
  positional: POSITIONALS.get(name) ?? null,
});

function commandLine(): CommandLine {
  const commands = new Map([...RUNS.keys()].map(name => [name, subcommand(name)]));
  return { prog: 'dockit', usage: parserUsage('top') ?? '', help: parserHelp('top'), version: `dockit ${getVersion()}`, commands };
}

function failureMessage(command: string, error: unknown): string {
  if (error instanceof CliExit) return error.message;
  const text = commandFailureText(command, error);
  if (text === null) throw error;
  return text;
}

function runnerOf(command: string): CommandRunner {
  const run = RUNS.get(command);
  if (run === undefined) throw new RangeError(command);
  return run;
}

async function runCommand(command: string, args: ArgValues): Promise<number> {
  try {
    return await runnerOf(command)(args);
  } catch (error) {
    const message = failureMessage(command, error);
    if (message) process.stderr.write(message + '\n');
    return error instanceof CliExit ? error.code : 1;
  }
}

function parsedOrUsageExit(argv: readonly string[]): ArgValues | number {
  try {
    return parseCommandLine(commandLine(), argv);
  } catch (error) {
    if (!(error instanceof UsageExit)) throw error;
    process.stdout.write(error.stdout);
    process.stderr.write(error.stderr);
    return error.code;
  }
}

export async function dispatch(argv: readonly string[]): Promise<number> {
  const args = parsedOrUsageExit(argv);
  if (typeof args === 'number') return args;
  const command = argText(args, 'cmd');
  if (command === null) {
    process.stderr.write(shortUsage());
    return 2;
  }
  return runCommand(command, args);
}

const looksLikeAPath = (arg: string): boolean => exists(pyPath(arg)) || arg.includes('/') || arg.includes('\\') || PATH_SUFFIXES.includes(suffixOf(pyPath(arg)).toLowerCase());

function withoutArguments(): number | Promise<number> {
  if (isInteractive()) return runMenu({ run: dispatch, htmlOutputFor });
  process.stderr.write(shortUsage());
  return 2;
}

function unknownCommand(first: string): number {
  process.stderr.write(`${cliText('cli.error.unknownCommand', { command: first })}\n${shortUsage()}`);
  return 2;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [first] = argv;
  if (first === undefined) return withoutArguments();
  if (first === 'confluence') {
    process.stderr.write(cliText('cli.error.confluenceRemoved', { version: getVersion() }) + '\n');
    return 2;
  }
  const isCommand = first.startsWith('-') || [...USER_COMMANDS, ...MAINTAINER_COMMANDS].includes(first);
  if (isCommand) return dispatch(argv);
  if (looksLikeAPath(first)) return dispatch(['html', ...argv]);
  return unknownCommand(first);
}
