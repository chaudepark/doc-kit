import fs from 'node:fs';
import { escapeHtml } from '../studio/js/compiler.ts';
import { type ArgValues, argText } from './args.ts';
import { I18N_CATALOGS } from './catalogs.ts';
import { loadKitCss, minifyCss } from './css.ts';
import { guardOutputNotInput, resolveOutputPath } from './files.ts';
import { fail, readText, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { isRepoCheckout } from './maintainer.ts';
import { ENHANCE_JS } from './page.ts';
import { exists, isFile, joinPath, parentOf } from './paths.ts';
import { StudioAssetError, prebuiltStudioScripts, vendoredStylesheets } from './studio-scripts.ts';
import { startTimer } from './text.ts';
import { KIT_CSS_PATH, REPO_ROOT, SRC_CSS_PATH, STUDIO_DIR } from './version.ts';

const STUDIO_PLACEHOLDER = /__(STUDIO_TOKEN|STUDIO_CSS|STUDIO_JS|KIT_CSS|KIT_JS)__/g;

const say = (line: string): boolean => process.stdout.write(line + '\n');
const closeScriptSafely = (text: string): string => text.replace(/<\/script/gi, '<\\/script');

export function resolveStudioDir(studioDir: string = STUDIO_DIR): string | null {
  return isFile(joinPath(studioDir, 'index.html')) ? studioDir : null;
}

export const catalogsDeclaration = (): string => `const I18N_CATALOGS = ${JSON.stringify(I18N_CATALOGS)};\n`;

const bundleStudioJsIntoOneSharedScope = (studioDir: string): string => '(()=>{' + catalogsDeclaration() + prebuiltStudioScripts(studioDir).join(';') + '})();';

function studioCss(studioDir: string): string {
  const cssPath = joinPath(studioDir, 'styles/studio.css');
  if (!isFile(cssPath)) throw new StudioAssetError(cliText('cli.studio.stylesheetMissing'));
  return minifyCss(vendoredStylesheets() + readText(cssPath)).replace(/<\/style/gi, '<\\/style');
}

function kitCss(): string {
  if (!(exists(KIT_CSS_PATH) || exists(SRC_CSS_PATH))) throw new StudioAssetError(cliText('cli.studio.kitCssMissing'));
  return closeScriptSafely(loadKitCss());
}

function assetProducers(studioToken: string, studioDir: string): ReadonlyMap<string, () => string> {
  return new Map([
    ['STUDIO_TOKEN', () => escapeHtml(studioToken)],
    ['STUDIO_CSS', () => studioCss(studioDir)],
    ['STUDIO_JS', () => closeScriptSafely(bundleStudioJsIntoOneSharedScope(studioDir))],
    ['KIT_CSS', kitCss],
    ['KIT_JS', () => closeScriptSafely(ENHANCE_JS)],
  ]);
}

function studioTemplate(studioDir: string | null): string {
  const templatePath = studioDir === null ? null : joinPath(studioDir, 'index.html');
  if (templatePath === null || !isFile(templatePath)) throw new StudioAssetError(cliText('cli.studio.templateMissing', { path: templatePath || 'studio/index.html' }));
  return readText(templatePath);
}

const placeholdersIn = (template: string): string[] => [...new Set([...template.matchAll(STUDIO_PLACEHOLDER)].map(match => match[1] ?? ''))].sort();

export function buildPlaygroundHtml(studioToken = '', studioDir: string | null = resolveStudioDir()): string {
  const template = studioTemplate(studioDir);
  const producers = assetProducers(studioToken, studioDir ?? '');
  const inlinedAssetByPlaceholder = new Map(placeholdersIn(template).map(name => [name, producers.get(name)?.() ?? '']));
  return template.replace(STUDIO_PLACEHOLDER, (_, name: string) => inlinedAssetByPlaceholder.get(name) ?? '');
}

function playgroundOutput(rawOut: string | null): string {
  if (rawOut) return resolveOutputPath({ rawOut, defaultPath: 'playground.html', defaultFilename: 'playground.html', command: 'playground' });
  if (isRepoCheckout()) return joinPath(REPO_ROOT, 'docs/playground.html');
  throw fail(cliText('cli.playground.outRequired'));
}

function playgroundHtmlOrExit(): string {
  try {
    return buildPlaygroundHtml();
  } catch (error) {
    if (error instanceof StudioAssetError) throw fail(cliText('cli.playground.failed', { error: error.message }));
    throw error;
  }
}

export function cmdPlayground(args: ArgValues): number {
  const timer = startTimer();
  const out = playgroundOutput(argText(args, 'out'));
  const studioDir = resolveStudioDir();
  if (studioDir !== null) guardOutputNotInput(out, [joinPath(studioDir, 'index.html')], 'playground');
  const outHtml = playgroundHtmlOrExit();
  fs.mkdirSync(parentOf(out), { recursive: true });
  writeText(out, outHtml);
  const kilobytes = Buffer.byteLength(outHtml, 'utf-8') / 1024;
  say(cliText('cli.playground.built', { path: out, kb: kilobytes.toFixed(1), ms: timer().toFixed(2) }));
  return 0;
}
