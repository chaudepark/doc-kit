import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fail } from './io.ts';
import { cliText } from './lang.ts';
import { exists, isDir } from './paths.ts';
import { environmentVariables } from './schemas/environment.ts';

type Opener = readonly [command: string, args: readonly string[]];

const BROWSERS: readonly string[] = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BROWSERS_ON_PATH: readonly string[] = ['chromium', 'google-chrome', 'chromium-browser', 'msedge'];

function isExecutableFile(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return !isDir(file);
  } catch {
    return false;
  }
}

const searchPath = (): string[] => (environmentVariables()['PATH'] ?? '').split(path.delimiter);

export function which(name: string, dirs: readonly string[] = searchPath()): string | null {
  if (path.basename(name) !== name) return isExecutableFile(name) ? name : null;
  return dirs.map(dir => path.resolve(dir, name)).find(isExecutableFile) ?? null;
}

function browserFromEnvironment(chosen: string): string {
  const found = which(chosen);
  if (!found) throw fail(cliText('cli.pdf.badBrowser', { browser: chosen }));
  return found;
}

export function findBrowser(): string | null {
  const chosen = environmentVariables()['DOCKIT_BROWSER'];
  if (chosen) return browserFromEnvironment(chosen);
  return BROWSERS.find(exists) ?? BROWSERS_ON_PATH.map(name => which(name)).find(Boolean) ?? null;
}

function openerFor(target: string): Opener {
  if (process.platform === 'darwin') return ['open', [target]];
  if (process.platform === 'win32') return ['cmd', ['/c', 'start', '', target]];
  return ['xdg-open', [target]];
}

export function openInDefaultApp(target: string): void {
  const [command, args] = openerFor(target);
  spawn(command, args, { stdio: 'ignore', detached: true }).unref();
}

export function openInBrowser(url: string, appWindow = false): void {
  const browser = appWindow ? findBrowser() : null;
  if (!browser) {
    openInDefaultApp(url);
    return;
  }
  spawn(browser, [`--app=${url}`], { stdio: 'ignore' }).unref();
}
