import fs from 'node:fs';
import { type ArgValues, argList, argText } from './args.ts';
import { type Book, bookNavHtml, bookOf, markdownLinkTargets, outName } from './book.ts';
import { checkPageHtml } from './check.ts';
import { loadKitCss } from './css.ts';
import { HTML_SUFFIXES, MARKDOWN_SUFFIXES, guardOutputNotInput, normFilenameKey, refuseMarkdownOutput, resolveOutputPath } from './files.ts';
import { diagnoseFiles, printFindings, printFindingsFooter } from './findings.ts';
import { wrapFragment } from './fragment.ts';
import { needFile, tellWritten } from './interactive.ts';
import { fail, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { buildMarkdownFile } from './page.ts';
import { baseName, exists, isDir, isFile, joinPath, parentOf, pyPath, resolvePath, stemOf, suffixOf, withName } from './paths.ts';
import { startTimer } from './text.ts';

interface OutputPlan {
  readonly inputs: readonly string[];
  readonly mdInputs: readonly string[];
  readonly outDir: string | null;
  readonly many: boolean;
  readonly outArg: string | null;
}

interface Rendering {
  readonly kitCss: string;
  readonly book: Book;
}

type PlannedOutput = readonly [src: string, outPath: string];
type BuiltPage = readonly [outPath: string, page: string];
type SortKey = readonly [rank: number, name: string];

const FOLDER_INDEX_STEMS: readonly string[] = ['readme', 'index'];

const isHtmlInput = (file: string): boolean => HTML_SUFFIXES.includes(suffixOf(file).toLowerCase());

export function htmlOutputFor(src: string): string {
  return isHtmlInput(src) ? withName(src, `${stemOf(src)}.page.html`) : withName(src, outName(src));
}

const isVisibleMarkdownFile = (candidate: string): boolean => isFile(candidate) && MARKDOWN_SUFFIXES.includes(suffixOf(candidate).toLowerCase()) && !baseName(candidate).startsWith('.');

const sortKey = (candidate: string): SortKey => [FOLDER_INDEX_STEMS.includes(stemOf(candidate).toLowerCase()) ? 0 : 1, baseName(candidate).toLowerCase()];
const compareKeys = ([firstRank, firstName]: SortKey, [secondRank, secondName]: SortKey): number => firstRank - secondRank || (firstName < secondName ? -1 : Number(firstName > secondName));

function markdownFilesInFolderIndexFirst(folder: string): string[] {
  const files = fs.readdirSync(folder).map(name => joinPath(folder, name)).filter(isVisibleMarkdownFile);
  if (!files.length) throw fail(cliText('cli.html.noMarkdown', { folder }));
  return files.sort((first, second) => compareKeys(sortKey(first), sortKey(second))).map(resolvePath);
}

function existingInputFile(raw: string): string {
  const resolved = resolvePath(raw);
  if (!isFile(resolved)) throw fail(cliText('cli.error.fileNotFound', { command: 'html', path: resolved }));
  return resolved;
}

const inputFilesOf = (given: string): string[] => (isDir(given) ? markdownFilesInFolderIndexFirst(given) : [existingInputFile(given)]);

function sharedOutputDirectory(plan: Omit<OutputPlan, 'outDir'>): string | null {
  const { outArg, many, mdInputs } = plan;
  if (many && outArg) {
    const outDir = pyPath(outArg);
    if (exists(outDir) && !isDir(outDir)) throw fail(cliText('cli.error.outputDirIsFile', { command: 'html', path: outDir }));
    return outDir;
  }
  if (many && new Set(mdInputs.map(parentOf)).size > 1) throw fail(cliText('cli.html.differentFolders'));
  return null;
}

async function outputPlan(args: ArgValues): Promise<OutputPlan> {
  const given = argList(args, 'inputs');
  const raw = (given.length ? given : [await needFile('html', MARKDOWN_SUFFIXES, 'guide.md')]).map(pyPath);
  const inputs = raw.flatMap(inputFilesOf);
  const mdInputs = inputs.filter(file => !isHtmlInput(file));
  const planned = { inputs, mdInputs, many: inputs.length > 1 || raw.some(isDir), outArg: argText(args, 'out') };
  return { ...planned, outDir: sharedOutputDirectory(planned) };
}

function htmlOutputPath(src: string, { outDir, many, outArg }: OutputPlan): string {
  const defaultPath = htmlOutputFor(src);
  if (outDir !== null) return joinPath(outDir, baseName(defaultPath));
  if (many) return defaultPath;
  return resolveOutputPath({ rawOut: outArg, defaultPath, defaultFilename: baseName(defaultPath), command: 'html' });
}

function plannedOutput(src: string, plan: OutputPlan, sourceByOutputKey: Map<string, string>): PlannedOutput {
  const outPath = htmlOutputPath(src, plan);
  const key = normFilenameKey(joinPath(resolvePath(parentOf(outPath)), baseName(outPath)));
  const first = sourceByOutputKey.get(key);
  if (first !== undefined) throw fail(cliText('cli.html.collision', { name: baseName(outPath), first, second: src }));
  sourceByOutputKey.set(key, src);
  if (isDir(outPath)) throw fail(cliText('cli.error.outputIsDir', { command: 'html', path: outPath }));
  guardOutputNotInput(outPath, plan.inputs, 'html');
  refuseMarkdownOutput(outPath, 'html');
  return [src, outPath];
}

function planHtmlOutputs(plan: OutputPlan): PlannedOutput[] {
  const sourceByOutputKey = new Map<string, string>();
  return plan.inputs.map(src => plannedOutput(src, plan, sourceByOutputKey));
}

function renderHtmlOutput([src, outPath]: PlannedOutput, { kitCss, book }: Rendering): BuiltPage {
  if (isHtmlInput(src)) return [outPath, wrapFragment(src, kitCss)];
  const bookNav = book.chapters.length > 1 ? bookNavHtml(book, src) : '';
  return [outPath, buildMarkdownFile(src, { kitCss, bookFiles: markdownLinkTargets(src, outPath, book), bookNav })];
}

function writePages(outputs: readonly BuiltPage[]): void {
  for (const [outPath, page] of outputs) {
    fs.mkdirSync(parentOf(outPath), { recursive: true });
    writeText(outPath, page);
  }
}

function printPageProblems(outputs: readonly BuiltPage[], kitCss: string): number {
  let failed = false;
  for (const [outPath, page] of outputs) {
    const problems = checkPageHtml(page, kitCss);
    for (const problem of problems) process.stderr.write(`${outPath}: ${problem}\n`);
    failed = failed || problems.length > 0;
  }
  return failed ? 1 : 0;
}

function reportBuilt(outputs: readonly BuiltPage[], mdInputs: readonly string[], elapsed: number): void {
  const reports = diagnoseFiles(mdInputs);
  printFindings(reports);
  for (const [outPath, page] of outputs) {
    const size = Buffer.byteLength(page, 'utf-8');
    tellWritten(cliText('cli.html.built', { path: outPath, kb: (size / 1024).toFixed(1), ms: elapsed.toFixed(2) }), outPath, size);
  }
  printFindingsFooter('html', reports, outputs.length > 1 ? 'cli.findings.builtPages' : 'cli.findings.builtPage');
}

export async function cmdHtml(args: ArgValues): Promise<number> {
  const timer = startTimer();
  const kitCss = loadKitCss();
  const plan = await outputPlan(args);
  const planned = planHtmlOutputs(plan);
  const book = bookOf(plan.mdInputs);
  const outputs = planned.map(output => renderHtmlOutput(output, { kitCss, book }));
  writePages(outputs);
  const exitCode = printPageProblems(outputs, kitCss);
  reportBuilt(outputs, plan.mdInputs, timer());
  return exitCode;
}
