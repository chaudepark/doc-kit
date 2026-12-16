import fs from 'node:fs';
import { type ArgValues, argText } from './args.ts';
import { minifyCss } from './css.ts';
import { guardOutputNotInput, resolveOutputPath } from './files.ts';
import { fail, readText, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { baseName, isFile, parentOf, pyPath } from './paths.ts';
import { startTimer } from './text.ts';
import { KIT_CSS_PATH, SRC_CSS_PATH } from './version.ts';
import { auditWcagCss } from './wcag.ts';

interface MinifyJob {
  readonly src: string;
  readonly out: string;
}

const say = (line: string): boolean => process.stdout.write(line + '\n');

export const isRepoCheckout = (): boolean => isFile(SRC_CSS_PATH);

function minifySource(srcArg: string | null): string {
  if (srcArg) return pyPath(srcArg);
  if (isFile(SRC_CSS_PATH)) return SRC_CSS_PATH;
  throw fail(cliText('cli.minify.noInput'));
}

function minifyOutput(outArg: string | null, src: string): string {
  if (outArg) return resolveOutputPath({ rawOut: outArg, defaultPath: KIT_CSS_PATH, defaultFilename: baseName(src), command: 'minify' });
  if (isRepoCheckout()) return KIT_CSS_PATH;
  throw fail(cliText('cli.minify.outRequired'));
}

function auditedSource(src: string): string | null {
  const raw = readText(src);
  const errors = auditWcagCss(raw);
  for (const error of errors) process.stderr.write(`${src}: ${error}\n`);
  return errors.length ? null : raw;
}

function minifyJob(args: ArgValues): MinifyJob {
  const src = minifySource(argText(args, 'src'));
  if (!isFile(src)) throw fail(cliText('cli.minify.sourceMissing', { path: src }));
  const out = minifyOutput(argText(args, 'out'), src);
  guardOutputNotInput(out, [src], 'minify');
  return { src, out };
}

export function cmdMinify(args: ArgValues): number {
  const timer = startTimer();
  const { src, out } = minifyJob(args);
  const raw = auditedSource(src);
  if (raw === null) return 1;
  const minified = minifyCss(raw);
  fs.mkdirSync(parentOf(out), { recursive: true });
  writeText(out, minified + '\n');
  say(cliText('cli.minify.done', { file: baseName(src), path: out, kb: ([...minified].length / 1024).toFixed(1), ms: timer().toFixed(2) }));
  return 0;
}
