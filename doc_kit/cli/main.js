import { UsageExit, commandParser, parseCommandLine, subcommand } from './args.js';
import { cmdCheck } from './doctor.js';
import { PARSER_TEXT } from './help.js';
import { HTML_EXTS, MD_EXTS, cmdHtml, htmlOutputFor } from './html.js';
import { isInteractive, runMenu } from './interactive.js';
import { CliExit, UnicodeDecodeError, isOsError, osErrorMessage } from './io.js';
import { cmdBench, cmdMinify } from './maintainer.js';
import { cmdNew } from './new.js';
import { exists, pyPath, suffixOf } from './paths.js';
import { cmdPdf } from './pdf.js';
import { cmdPreview } from './preview.js';
import { cmdPlayground, cmdStudio } from './studio.js';
import { getVersion } from './version.js';

const USER_COMMANDS = ['html', 'pdf', 'check', 'new', 'studio', 'preview'];
const MAINTAINER_COMMANDS = ['playground', 'minify', 'bench'];

export const SHORT_USAGE = `usage: dockit <file.md>                     make guide.html next to guide.md
       dockit new [name.md]                 start a new document
       dockit html <file>  |  dockit pdf <file>  [-o OUT]
       dockit check <file>                  findings by line (.md) or page check (.html)
       dockit studio [folder]  |  dockit preview <file.md>
In a terminal, plain \`dockit\` opens a menu. More: dockit --help
`;

const RUNS = {
  new: cmdNew,
  html: cmdHtml,
  pdf: cmdPdf,
  check: cmdCheck,
  studio: cmdStudio,
  preview: cmdPreview,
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
  playground: null,
  minify: { dest: 'src', nargs: '?' },
  bench: { dest: 'input', nargs: '?' },
};
const HAS_OUT_OPTION = ['html', 'pdf', 'playground', 'minify'];

function buildParser() {
  const commands = new Map(Object.keys(RUNS).map(name => [name, subcommand({
    prog: `dockit ${name}`,
    usage: PARSER_TEXT[name].usage,
    help: PARSER_TEXT[name].help,
    out: HAS_OUT_OPTION.includes(name),
    positional: POSITIONALS[name],
  })]));
  return commandParser({ prog: 'dockit', usage: PARSER_TEXT.top.usage, help: PARSER_TEXT.top.help, version: `dockit ${getVersion()}`, commands });
}

function failureMessage(command, error) {
  if (error instanceof CliExit) return error.message;
  if (error instanceof UnicodeDecodeError) return `dockit ${command}: input is not UTF-8 text (${error.reason} at byte ${error.start}); save it as UTF-8`;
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
    process.stderr.write(SHORT_USAGE);
    return 2;
  }
  return runCommand(args);
}

function looksLikeAPath(arg) {
  return exists(pyPath(arg)) || arg.includes('/') || arg.includes('\\') || [...MD_EXTS, ...HTML_EXTS].includes(suffixOf(pyPath(arg)).toLowerCase());
}

function withoutArguments() {
  if (isInteractive()) return runMenu({ run: dispatch, htmlOutputFor });
  process.stderr.write(SHORT_USAGE);
  return 2;
}

export async function main(argv) {
  if (!argv.length) return withoutArguments();
  const first = argv[0];
  if (first === 'confluence') {
    process.stderr.write(`dockit: Confluence support was removed in doc-kit ${getVersion()}; doc-kit writes HTML (dockit html) and PDF (dockit pdf)\n`);
    return 2;
  }
  const isCommand = first.startsWith('-') || [...USER_COMMANDS, ...MAINTAINER_COMMANDS].includes(first);
  if (isCommand) return dispatch(argv);
  if (looksLikeAPath(first)) return dispatch(['html', ...argv]);
  process.stderr.write(`dockit: unknown command: ${first}\n${SHORT_USAGE}`);
  return 2;
}
