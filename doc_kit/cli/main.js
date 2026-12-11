import { UsageExit, commandParser, parseCommandLine, subcommand } from './args.js';
import { cmdCheck } from './doctor.js';
import { cmdGuide } from './guide.js';
import { parserHelp, parserUsage } from './help.js';
import { HTML_EXTS, MD_EXTS, cmdHtml, htmlOutputFor } from './html.js';
import { isInteractive, runMenu } from './interactive.js';
import { CliExit, UnicodeDecodeError, decodeReasonText, isOsError, osErrorMessage } from './io.js';
import { cliText } from './lang.js';
import { cmdBench, cmdMinify } from './maintainer.js';
import { cmdNew } from './new.js';
import { exists, pyPath, suffixOf } from './paths.js';
import { cmdPdf } from './pdf.js';
import { cmdPreview } from './preview.js';
import { cmdPlayground, cmdStudio } from './studio.js';
import { getVersion } from './version.js';

const USER_COMMANDS = ['html', 'pdf', 'check', 'new', 'studio', 'preview', 'guide'];
const MAINTAINER_COMMANDS = ['playground', 'minify', 'bench'];

export const shortUsage = () => cliText('cli.usage.short');

const RUNS = {
  new: cmdNew,
  html: cmdHtml,
  pdf: cmdPdf,
  check: cmdCheck,
  studio: cmdStudio,
  preview: cmdPreview,
  guide: cmdGuide,
  playground: cmdPlayground,
  minify: cmdMinify,
  bench: cmdBench,
};

const POSITIONALS = {
  new: { dest: 'name', nargs: '?' },
  html: { dest: 'inputs', nargs: '*' },
  pdf: { dest: 'input', nargs: '?' },
  check: { dest: 'files', nargs: '*' },
  studio: { dest: 'target', nargs: '?' },
  preview: { dest: 'input', nargs: '?' },
  guide: null,
  playground: null,
  minify: { dest: 'src', nargs: '?' },
  bench: { dest: 'input', nargs: '?' },
};
const HAS_OUT_OPTION = ['html', 'pdf', 'playground', 'minify'];

function buildParser() {
  const commands = new Map(Object.keys(RUNS).map(name => [name, subcommand({
    prog: `dockit ${name}`,
    usage: parserUsage(name),
    help: parserHelp(name),
    out: HAS_OUT_OPTION.includes(name),
    positional: POSITIONALS[name],
  })]));
  return commandParser({ prog: 'dockit', usage: parserUsage('top'), help: parserHelp('top'), version: `dockit ${getVersion()}`, commands });
}

function failureMessage(command, error) {
  if (error instanceof CliExit) return error.message;
  if (error instanceof UnicodeDecodeError) return cliText('cli.error.notUtf8', { command, reason: decodeReasonText(error.reason), start: error.start });
  if (isOsError(error)) return osErrorMessage(command, error);
  throw error;
}

async function runCommand(args) {
  try {
    return await RUNS[args.cmd](args);
  } catch (error) {
    const message = failureMessage(args.cmd, error);
    if (message) process.stderr.write(message + '\n');
    return error instanceof CliExit ? error.code : 1;
  }
}

function parsedOrUsageExit(argv) {
  try {
    return parseCommandLine(buildParser(), argv);
  } catch (error) {
    if (!(error instanceof UsageExit)) throw error;
    process.stdout.write(error.stdout);
    process.stderr.write(error.stderr);
    return error.code;
  }
}

export async function dispatch(argv) {
  const args = parsedOrUsageExit(argv);
  if (typeof args === 'number') return args;
  if (args.cmd === null) {
    process.stderr.write(shortUsage());
    return 2;
  }
  return runCommand(args);
}

function looksLikeAPath(arg) {
  return exists(pyPath(arg)) || arg.includes('/') || arg.includes('\\') || [...MD_EXTS, ...HTML_EXTS].includes(suffixOf(pyPath(arg)).toLowerCase());
}

function withoutArguments() {
  if (isInteractive()) return runMenu({ run: dispatch, htmlOutputFor });
  process.stderr.write(shortUsage());
  return 2;
}

export async function main(argv) {
  if (!argv.length) return withoutArguments();
  const first = argv[0];
  if (first === 'confluence') {
    process.stderr.write(cliText('cli.error.confluenceRemoved', { version: getVersion() }) + '\n');
    return 2;
  }
  const isCommand = first.startsWith('-') || [...USER_COMMANDS, ...MAINTAINER_COMMANDS].includes(first);
  if (isCommand) return dispatch(argv);
  if (looksLikeAPath(first)) return dispatch(['html', ...argv]);
  process.stderr.write(`${cliText('cli.error.unknownCommand', { command: first })}\n${shortUsage()}`);
  return 2;
}
