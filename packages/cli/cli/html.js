import fs from 'node:fs';
import { escapeHtml, isJapanese, pageAroundFragment, splitFrontmatter } from '../studio/js/compiler.ts';
import { i18nText } from '../studio/js/i18n.ts';
import { checkPageHtml, parseHtml } from './check.js';
import { diagnoseFiles, printFindings, printFindingsFooter } from './findings.ts';
import { loadKitCss } from './css.js';
import { guardOutputNotInput, normFilenameKey, refuseMarkdownOutput, resolveOutputPath } from './files.ts';
import { needFile, tellWritten } from './interactive.js';
import { CliExit, fail, readText, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { ENHANCE_JS, buildMarkdownFile } from './page.ts';
import { absolutePath, baseName, exists, isDir, isFile, joinPath, parentOf, pyPath, resolvePath, stemOf, suffixOf, withName, withSuffix } from './paths.ts';
import { startTimer } from './text.ts';

export const MD_EXTS = ['.md', '.markdown'];
export const HTML_EXTS = ['.html', '.htm'];
const FOLDER_INDEX_STEMS = ['readme', 'index'];

const isHtmlInput = p => HTML_EXTS.includes(suffixOf(p).toLowerCase());

export const outName = mdPath => (baseName(mdPath).toLowerCase() === 'readme.md' ? 'index.html' : baseName(withSuffix(mdPath, '.html')));

export function htmlOutputFor(src) {
  return isHtmlInput(src) ? withName(src, `${stemOf(src)}.page.html`) : withName(src, outName(src));
}

const isVisibleMarkdownFile = candidate => isFile(candidate) && MD_EXTS.includes(suffixOf(candidate).toLowerCase()) && !baseName(candidate).startsWith('.');

const sortKey = candidate => [FOLDER_INDEX_STEMS.includes(stemOf(candidate).toLowerCase()) ? 0 : 1, baseName(candidate).toLowerCase()];
const compareKeys = (a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : Number(a[1] > b[1]));

function markdownFilesInFolderIndexFirst(folder) {
  const files = fs.readdirSync(folder).map(name => joinPath(folder, name)).filter(isVisibleMarkdownFile);
  if (!files.length) throw fail(cliText('cli.html.noMarkdown', { folder }));
  return files.sort((a, b) => compareKeys(sortKey(a), sortKey(b))).map(resolvePath);
}

function existingInputFile(raw) {
  const resolved = resolvePath(raw);
  if (!isFile(resolved)) throw fail(cliText('cli.error.fileNotFound', { command: 'html', path: resolved }));
  return resolved;
}

function expandHtmlInputs(raw) {
  const files = [];
  let hadDir = false;
  for (const item of raw) {
    const p = pyPath(item);
    if (!isDir(p)) {
      files.push(existingInputFile(p));
      continue;
    }
    hadDir = true;
    files.push(...markdownFilesInFolderIndexFirst(p));
  }
  return { files, hadDir };
}

const WHOLE_PAGE = /<!doctype[\t\n\f\r ]+html|<html[\t\n\f\r >]/i;
const HIDDEN_FROM_THE_TITLE = new Set(['style', 'script', 'svg']);

function fragmentTitle(body) {
  const title = { inH1: false, hidden: 0, done: false, text: [] };
  parseHtml(body, {
    onopentag: tag => {
      if (HIDDEN_FROM_THE_TITLE.has(tag)) title.hidden += 1;
      if (tag === 'h1' && !title.hidden) title.inH1 = true;
    },
    onclosetag: tag => {
      if (HIDDEN_FROM_THE_TITLE.has(tag)) title.hidden -= 1;
      if (tag === 'h1' && title.inH1) title.done = true;
    },
    ontext: text => title.inH1 && !title.hidden && !title.done && title.text.push(text),
  });
  return title.text.join('').trim();
}

function wrapFragment(src, kitCss) {
  const body = readText(src);
  if (WHOLE_PAGE.test(body)) {
    process.stderr.write(cliText('cli.html.wholePage', { file: baseName(src) }) + '\n');
    throw new CliExit('', 2);
  }
  const title = fragmentTitle(body);
  if (!title) throw fail(cliText('cli.html.noTitle', { file: baseName(src) }));
  return pageAroundFragment(body.trim(), { title, lang: isJapanese(body) ? 'ja' : 'en' }, { kitCss, kitJs: ENHANCE_JS }).fullHtml;
}

function sharedOutputDirectory(outArg, many, mdInputs) {
  if (many && outArg) {
    const outDir = pyPath(outArg);
    if (exists(outDir) && !isDir(outDir)) throw fail(cliText('cli.error.outputDirIsFile', { command: 'html', path: outDir }));
    return outDir;
  }
  if (many && new Set(mdInputs.map(parentOf)).size > 1) throw fail(cliText('cli.html.differentFolders'));
  return null;
}

function htmlOutputPath(src, outDir, many, outArg) {
  const defaultPath = htmlOutputFor(src);
  if (outDir !== null) return joinPath(outDir, baseName(defaultPath));
  if (many) return defaultPath;
  return resolveOutputPath({ rawOut: outArg, defaultPath, defaultFilename: baseName(defaultPath), command: 'html' });
}

function planHtmlOutputs(inputs, outDir, many, outArg) {
  const sourceByOutputKey = new Map();
  return inputs.map(src => {
    const outPath = htmlOutputPath(src, outDir, many, outArg);
    const key = normFilenameKey(joinPath(resolvePath(parentOf(outPath)), baseName(outPath)));
    if (sourceByOutputKey.has(key)) throw fail(cliText('cli.html.collision', { name: baseName(outPath), first: sourceByOutputKey.get(key), second: src }));
    sourceByOutputKey.set(key, src);
    if (isDir(outPath)) throw fail(cliText('cli.error.outputIsDir', { command: 'html', path: outPath }));
    guardOutputNotInput(outPath, inputs, 'html');
    refuseMarkdownOutput(outPath, 'html');
    return [src, outPath];
  });
}

const CHAPTER_HEADING = /(?<![^\n])#[ \t]+([^\n]+)/;

function chapterTitle(mdPath) {
  const { meta, body } = splitFrontmatter(readText(mdPath));
  const h1 = body.match(CHAPTER_HEADING);
  return meta.title || (h1 ? h1[1].trim() : stemOf(mdPath));
}

function bookNavHtml(src, mdInputs, titles) {
  const idx = mdInputs.indexOf(src);
  const lang = isJapanese(readText(src)) ? 'ja' : 'en';
  const prev = idx > 0 ? mdInputs[idx - 1] : null;
  const next = idx < mdInputs.length - 1 ? mdInputs[idx + 1] : null;
  const prevHtml = prev ? `<a href="${outName(prev)}">← ${escapeHtml(titles.get(prev))}</a>` : '<span></span>';
  const tocHtml = idx > 0 ? `<a href="${outName(mdInputs[0])}">${i18nText(lang, 'page.book.contents')}</a>` : '';
  const nextHtml = next ? `<a href="${outName(next)}">${escapeHtml(titles.get(next))} →</a>` : '<span></span>';
  return `<nav class="dk-book" aria-label="${i18nText(lang, 'page.book.chapters')}">${prevHtml}${tocHtml}${nextHtml}</nav>`;
}

const markdownLinksPointedAtTheirPages = mdPaths => Object.fromEntries(mdPaths.map(p => [baseName(p), outName(p)]));

function markdownFilesBeside(src) {
  const folder = parentOf(src);
  return fs.readdirSync(folder).filter(name => name.endsWith('.md')).map(name => joinPath(folder, name)).filter(isFile);
}

function markdownLinkTargets(src, outPath, mdInputs, isBook) {
  if (isBook) return markdownLinksPointedAtTheirPages(mdInputs);
  if (resolvePath(parentOf(outPath)) !== parentOf(src)) return markdownLinksPointedAtTheirPages(markdownFilesBeside(src));
  return {};
}

function renderHtmlOutput(src, outPath, kitCss, mdInputs, titles) {
  if (isHtmlInput(src)) return wrapFragment(src, kitCss);
  const isBook = mdInputs.length > 1;
  const bookNav = isBook ? bookNavHtml(src, mdInputs, titles) : '';
  return buildMarkdownFile(src, { kitCss, bookFiles: markdownLinkTargets(src, outPath, mdInputs, isBook), bookNav });
}

function printPageProblems(outputs, kitCss) {
  let failed = false;
  for (const [outPath, page] of outputs) {
    const problems = checkPageHtml(page, kitCss);
    for (const problem of problems) process.stderr.write(`${outPath}: ${problem}\n`);
    failed = failed || problems.length > 0;
  }
  return failed ? 1 : 0;
}

export async function cmdHtml(args) {
  const timer = startTimer();
  const kitCss = loadKitCss();
  const raw = args.inputs.length ? args.inputs : [await needFile('html', MD_EXTS, 'guide.md')];
  const { files: inputs, hadDir } = expandHtmlInputs(raw);
  const mdInputs = inputs.filter(p => !isHtmlInput(p));
  const many = inputs.length > 1 || hadDir;
  const outDir = sharedOutputDirectory(args.out, many, mdInputs);
  const planned = planHtmlOutputs(inputs, outDir, many, args.out);
  const titles = new Map(mdInputs.length > 1 ? mdInputs.map(p => [p, chapterTitle(p)]) : []);
  const outputs = planned.map(([src, outPath]) => [outPath, renderHtmlOutput(src, outPath, kitCss, mdInputs, titles)]);
  for (const [outPath, page] of outputs) {
    fs.mkdirSync(parentOf(outPath), { recursive: true });
    writeText(outPath, page);
  }
  const rc = printPageProblems(outputs, kitCss);
  const elapsed = timer();
  const reports = diagnoseFiles(mdInputs);
  printFindings(reports);
  for (const [outPath, page] of outputs) {
    const size = Buffer.byteLength(page, 'utf-8');
    tellWritten(cliText('cli.html.built', { path: outPath, kb: (size / 1024).toFixed(1), ms: elapsed.toFixed(2) }), outPath, size);
  }
  printFindingsFooter('html', reports, outputs.length > 1 ? 'cli.findings.builtPages' : 'cli.findings.builtPage');
  return rc;
}
