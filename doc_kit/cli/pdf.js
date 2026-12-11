import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { loadKitCss } from './css.js';
import { guardOutputNotInput, resolveOutputPath } from './files.js';
import { diagnoseFiles, printFindings, printFindingsFooter } from './findings.js';
import { needFile, tellWritten } from './interactive.js';
import { fail, writeText } from './io.js';
import { buildMarkdownFile } from './page.js';
import { exists, isDir, isFile, joinPath, parentOf, pyPath, resolvePath, stemOf, suffixOf, withSuffix } from './paths.js';
import { PY_SPACE, formatFixed, startTimer } from './text.js';

const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BROWSERS_ON_PATH = ['chromium', 'google-chrome', 'chromium-browser', 'msedge'];
const BROWSER_TIMEOUT_MS = 60_000;
const PRINTABLE_EXTS = ['.md', '.markdown', '.html', '.htm'];
const URI_SAFE_BYTE = /[A-Za-z0-9_.~/-]/;

function isExecutableFile(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return !isDir(file);
  } catch {
    return false;
  }
}

export function which(name) {
  if (name.includes('/')) return isExecutableFile(name) ? name : null;
  const dirs = (process.env.PATH ?? '').split(':').map(dir => dir || '.');
  const found = dirs.map(dir => `${dir}/${name}`).find(isExecutableFile);
  return found ?? null;
}

function browserFromEnvironment(chosen) {
  const found = which(chosen);
  if (!found) throw fail(`dockit pdf: DOCKIT_BROWSER is set but is not a runnable browser: ${chosen}`);
  return found;
}

export function findBrowser() {
  const chosen = process.env.DOCKIT_BROWSER;
  if (chosen) return browserFromEnvironment(chosen);
  return BROWSERS.find(exists) ?? BROWSERS_ON_PATH.map(which).find(Boolean) ?? null;
}

export function fileUri(absolute) {
  const bytes = Buffer.from(absolute, 'utf-8');
  return 'file://' + [...bytes].map(b => (URI_SAFE_BYTE.test(String.fromCharCode(b)) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0'))).join('');
}

export function chromeArguments(profileDir, pdfPath, htmlFile) {
  return [
    '--headless=new',
    '--disable-gpu',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-pdf-header-footer',
    `--print-to-pdf=${pdfPath}`,
    fileUri(htmlFile),
  ];
}

const collapseSpace = text => text.split(new RegExp(`[${PY_SPACE}]+`)).filter(Boolean).join(' ');

const wroteAPdf = pdfPath => isFile(pdfPath) && fs.statSync(pdfPath).size > 0;

function browserFailure(result, pdfPath) {
  if (result.error?.code === 'ETIMEDOUT') return `dockit pdf: browser did not finish within ${BROWSER_TIMEOUT_MS / 1000} s, no PDF written`;
  if (result.status === 0 && wroteAPdf(pdfPath)) return '';
  const detail = [...collapseSpace(result.stderr ?? '')].slice(0, 200).join('') || 'it wrote no PDF';
  return `dockit pdf: browser failed (${result.status ?? 'None'}), no PDF written: ${detail}`;
}

function printableHtmlFile(src, tempDir) {
  if (['.html', '.htm'].includes(suffixOf(src).toLowerCase())) return src;
  const page = buildMarkdownFile(src, { kitCss: loadKitCss(), enableToc: false });
  const htmlFile = `${tempDir}/print.html`;
  writeText(htmlFile, page);
  return htmlFile;
}

function printWithBrowser(browser, src, out) {
  const tempDir = fs.mkdtempSync(joinPath(pyPath(os.tmpdir()), 'tmp'));
  try {
    const htmlFile = printableHtmlFile(src, tempDir);
    const pdfPath = `${tempDir}/print.pdf`, profileDir = `${tempDir}/browser-profile`;
    fs.mkdirSync(profileDir, { recursive: true });
    const result = spawnSync(browser, chromeArguments(profileDir, pdfPath, htmlFile), { encoding: 'utf-8', timeout: BROWSER_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    const failure = browserFailure(result, pdfPath);
    if (failure) throw fail(failure);
    fs.copyFileSync(pdfPath, out);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function cmdPdf(args) {
  const timer = startTimer();
  const src = resolvePath(args.input || await needFile('pdf', PRINTABLE_EXTS, 'guide.md'));
  if (!isFile(src)) throw fail(`dockit pdf: file not found: ${src}`);
  const out = resolvePath(resolveOutputPath(args.out, withSuffix(src, '.pdf'), `${stemOf(src)}.pdf`, 'pdf'));
  guardOutputNotInput(out, [src], 'pdf');
  const browser = findBrowser();
  if (!browser) throw fail('dockit pdf: no Chromium-family browser found (install Chrome/Brave/Edge/Chromium or set DOCKIT_BROWSER)');
  fs.mkdirSync(parentOf(out), { recursive: true });
  printWithBrowser(browser, src, out);
  const size = fs.statSync(out).size;
  const elapsed = timer();
  const reports = diagnoseFiles([src]);
  printFindings(reports);
  tellWritten(`exported ${out} (${formatFixed(size / 1024, 1)} KB) in ${formatFixed(elapsed, 0)}ms`, out, size);
  printFindingsFooter('pdf', reports, 'the PDF is built');
  return 0;
}
