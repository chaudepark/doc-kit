import { parseArgs } from 'node:util';
import { commandArguments, parsedArguments } from './command-line.ts';

export type SmokeCommandLine = { readonly kind: 'help' } | { readonly kind: 'usage'; readonly message: string } | { readonly kind: 'smoke'; readonly distDir: string | undefined };

const smokeArguments = (argv: readonly string[]) =>
  parseArgs({ args: [...argv], options: { help: { type: 'boolean', short: 'h' }, 'dist-dir': { type: 'string' } } }).values;

export function smokeCommandLine(argv: readonly string[] = commandArguments()): SmokeCommandLine {
  const parsed = parsedArguments(() => smokeArguments(argv));
  if (!parsed.ok) return { kind: 'usage', message: parsed.message };
  return parsed.parsed.help ? { kind: 'help' } : { kind: 'smoke', distDir: parsed.parsed['dist-dir'] };
}
