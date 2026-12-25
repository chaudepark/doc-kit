import fs from 'node:fs';
import { compileMd } from '../studio/js/compiler.ts';
import type { BookFiles } from '../studio/js/compiler-escape.ts';
import type { LocalImageReader } from '../studio/js/compiler-image.ts';
import { I18N_BASE_LANGUAGE, i18nLanguages, i18nTemplate } from '../studio/js/i18n.ts';
import { decodeUtf8Sig, readText } from './io.ts';
import { cliLang } from './lang.ts';
import { baseName, exists, isFile, joinPath, parentOf, resolvePath } from './paths.ts';

type ReaderTexts = Readonly<Record<string, string>>;

interface ImageRefusal {
  readonly key: string;
  readonly params?: { readonly mb: number };
}

interface PageWarning {
  readonly line: number;
  readonly message: string;
}

export interface MarkdownBuild {
  readonly kitCss: string;
  readonly bookFiles?: BookFiles;
  readonly bookNav?: string;
  readonly enableToc?: boolean;
  readonly devReload?: boolean;
}

const READER_TEXT_KEYS: readonly string[] = ['switchToDark', 'switchToLight', 'hideDeepBlock', 'showDeepBlock', 'readingTime', 'simpleViewNotice', 'fullViewNotice', 'listen', 'stopListening', 'speechLang', 'noSearchMatches', 'copied', 'checklistProgress', 'speechSlow', 'speechNormal', 'speechFast', 'searchMatches', 'speechThen'];
const READER_TEXT_LITERAL = /(['"`])__READER_TEXT__\1/;

const singleQuoted = (text: string): string => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

const readerTextsIn = (lang: string): ReaderTexts => Object.fromEntries(READER_TEXT_KEYS.map(key => [key, i18nTemplate(lang, `page.reader.${key}`)]));

export function readerTextByPageLanguage(): string {
  const translated = i18nLanguages().filter(lang => lang !== I18N_BASE_LANGUAGE);
  const byLanguage = Object.fromEntries(translated.map(lang => [lang, readerTextsIn(lang)]));
  return singleQuoted(JSON.stringify({ byLanguage, fallback: readerTextsIn(I18N_BASE_LANGUAGE) }));
}

export const withReaderText = (pageScript: string): string => pageScript.replace(READER_TEXT_LITERAL, () => readerTextByPageLanguage());

export const ENHANCE_JS = withReaderText(readText(new URL('../assets/enhance.js', import.meta.url)).replace(/\n+$/, ''));
export const PREVIEW_RELOAD_SCRIPT = "\n<script>new EventSource('/__events').onmessage=()=>location.reload();</script>";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function isInsideFolder(folder: string, file: string): boolean {
  return file !== folder && file.startsWith(folder === '/' ? '/' : folder + '/');
}

function localImageFileRefusal(folder: string, file: string): ImageRefusal | null {
  if (!isInsideFolder(folder, file)) return { key: 'outsideFolder' };
  if (!isFile(file)) return { key: 'notAFile' };
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) return { key: 'tooLarge', params: { mb: MAX_IMAGE_BYTES / (1024 * 1024) } };
  return null;
}

export function localImageReader(documentFolder: string): LocalImageReader {
  const folder = resolvePath(documentFolder);
  return target => {
    const file = resolvePath(joinPath(folder, target));
    if (!exists(file)) return null;
    const refusal = localImageFileRefusal(folder, file);
    if (refusal) return { refusal };
    const bytes = new Uint8Array(fs.readFileSync(file));
    return { bytes, text: () => decodeUtf8Sig(bytes) };
  };
}

export function printWarnings(fileName: string, warnings: readonly PageWarning[]): void {
  for (const warning of warnings) process.stderr.write(`dockit: warning: ${fileName}:${warning.line}: ${warning.message}\n`);
}

export function buildMarkdownFile(src: string, { kitCss, bookFiles = {}, bookNav = '', enableToc = true, devReload = false }: MarkdownBuild): string {
  const raw = readText(src);
  const page = compileMd(raw, baseName(src), {
    kitCss,
    kitJs: ENHANCE_JS,
    bookFiles,
    bookNav,
    enableToc,
    reloadScript: devReload ? PREVIEW_RELOAD_SCRIPT : '',
    readLocalImage: localImageReader(parentOf(src)),
    messageLang: cliLang(),
  });
  printWarnings(baseName(src), page.warnings);
  return page.fullHtml;
}
