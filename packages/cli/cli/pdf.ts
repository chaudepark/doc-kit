import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { type ArgValues, argText } from './args.ts';
import { findBrowser } from './browser.ts';
import { loadKitCss } from './css.ts';
import { HTML_SUFFIXES, MARKDOWN_SUFFIXES, guardOutputNotInput, resolveOutputPath } from './files.ts';
import { diagnoseFiles, printFindings, printFindingsFooter } from './findings.ts';
import { needFile, tellWritten } from './interactive.ts';
import { errorCodeOf, fail, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { buildMarkdownFile } from './page.ts';
import { isFile, joinPath, parentOf, pyPath, resolvePath, stemOf, suffixOf, withSuffix } from './paths.ts';
import { startTimer } from './text.ts';

interface PrintJob {
  readonly browser: string;
  readonly src: string;
  readonly out: string;
}

const BROWSER_TIMEOUT_MS = 60_000;
const PRINTABLE_EXTS: readonly string[] = [...MARKDOWN_SUFFIXES, ...HTML_SUFFIXES];

export function chromeArguments(profileDir: string, pdfPath: string, htmlFile: string): string[] {
  return [
    '--headless=new',
    '--disable-gpu',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-pdf-header-footer',
    `--print-to-pdf=${pdfPath}`,
    pathToFileURL(htmlFile).href,
  ];
}

const collapseSpace = (text: string): string => text.split(/\s+/).filter(Boolean).join(' ');

const wroteAPdf = (pdfPath: string): boolean => isFile(pdfPath) && fs.statSync(pdfPath).size > 0;

const howItEnded = (result: SpawnSyncReturns<string>): string => String(result.status ?? result.signal ?? errorCodeOf(result.error));

function browserFailure(result: SpawnSyncReturns<string>, pdfPath: string): string {
  if (errorCodeOf(result.error) === 'ETIMEDOUT') return cliText('cli.pdf.timeout', { seconds: BROWSER_TIMEOUT_MS / 1000 });
  if (result.status === 0 && wroteAPdf(pdfPath)) return '';
  const detail = [...collapseSpace(result.stderr ?? '')].slice(0, 200).join('') || cliText('cli.pdf.wroteNothing');
  return cliText('cli.pdf.browserFailed', { status: howItEnded(result), detail });
}

function printableHtmlFile(src: string, temporaryDirectory: string): string {
  if (HTML_SUFFIXES.includes(suffixOf(src).toLowerCase())) return src;
  const page = buildMarkdownFile(src, { kitCss: loadKitCss(), enableToc: false });
  const htmlFile = `${temporaryDirectory}/print.html`;
  writeText(htmlFile, page);
  return htmlFile;
}

function printInto(temporaryDirectory: string, { browser, src, out }: PrintJob): void {
  const htmlFile = printableHtmlFile(src, temporaryDirectory);
  const pdfPath = `${temporaryDirectory}/print.pdf`;
  const profileDir = `${temporaryDirectory}/browser-profile`;
  fs.mkdirSync(profileDir, { recursive: true });
  const result = spawnSync(browser, chromeArguments(profileDir, pdfPath, htmlFile), { encoding: 'utf-8', timeout: BROWSER_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  const failure = browserFailure(result, pdfPath);
  if (failure) throw fail(failure);
  fs.copyFileSync(pdfPath, out);
}

function printWithBrowser(job: PrintJob): void {
  const temporaryDirectory = fs.mkdtempSync(joinPath(pyPath(os.tmpdir()), 'tmp'));
  try {
    printInto(temporaryDirectory, job);
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

async function printJob(args: ArgValues): Promise<PrintJob> {
  const src = resolvePath(argText(args, 'input') || await needFile('pdf', PRINTABLE_EXTS, 'guide.md'));
  if (!isFile(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'pdf', path: src }));
  const out = resolvePath(resolveOutputPath({ rawOut: argText(args, 'out'), defaultPath: withSuffix(src, '.pdf'), defaultFilename: `${stemOf(src)}.pdf`, command: 'pdf' }));
  guardOutputNotInput(out, [src], 'pdf');
  const browser = findBrowser();
  if (!browser) throw fail(cliText('cli.pdf.noBrowser'));
  return { browser, src, out };
}

function reportExported({ src, out }: PrintJob, timer: () => number): void {
  const size = fs.statSync(out).size;
  const elapsed = timer();
  const reports = diagnoseFiles([src]);
  printFindings(reports);
  tellWritten(cliText('cli.pdf.exported', { path: out, kb: (size / 1024).toFixed(1), ms: elapsed.toFixed(0) }), out, size);
  printFindingsFooter('pdf', reports, 'cli.findings.builtPdf');
}

export async function cmdPdf(args: ArgValues): Promise<number> {
  const timer = startTimer();
  const job = await printJob(args);
  fs.mkdirSync(parentOf(job.out), { recursive: true });
  printWithBrowser(job);
  reportExported(job, timer);
  return 0;
}
