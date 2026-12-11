import fs from 'node:fs';
import { compileMd } from '../studio/js/compiler.js';
import { I18N_BASE_LANGUAGE, i18nLanguages, i18nTemplate } from '../studio/js/i18n.js';
import { decodeUtf8Sig, readText } from './io.js';
import { cliLang } from './lang.js';
import { baseName, exists, isFile, joinPath, parentOf, resolvePath } from './paths.js';

const READER_TEXT_LINES = [
  ['switchToDark', 'switchToLight'],
  ['hideDeepBlock', 'showDeepBlock'],
  ['readingTime'],
  ['simpleViewNotice'],
  ['fullViewNotice'],
  ['listen', 'stopListening', 'speechLang'],
  ['noSearchMatches'],
  ['copied'],
  ['checklistProgress'],
];
const READER_TEXT_PARAMS = { readingTime: ['mins'], simpleViewNotice: ['foldedCount'], checklistProgress: ['done', 'total'] };

const singleQuoted = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
const templateLiteral = text => '`' + text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/\{(\w+)\}/g, '${$1}') + '`';
const arrowParams = params => (params.length === 1 ? params[0] : `(${params.join(',')})`);

function readerTextEntry(lang, key) {
  const text = i18nTemplate(lang, `page.reader.${key}`);
  const params = READER_TEXT_PARAMS[key];
  return params ? `${key}:${arrowParams(params)}=>${templateLiteral(text)}` : `${key}:${singleQuoted(text)}`;
}

const readerTextObject = lang => `{\n${READER_TEXT_LINES.map(keys => keys.map(key => readerTextEntry(lang, key)).join(',') + ',').join('\n')}\n}`;

export function readerTextByPageLanguage() {
  const translated = i18nLanguages().filter(lang => lang !== I18N_BASE_LANGUAGE);
  return translated.map(lang => `rootElement.lang===${singleQuoted(lang)}?${readerTextObject(lang)}:`).join('') + readerTextObject(I18N_BASE_LANGUAGE);
}

export const ENHANCE_JS = readText(new URL('../assets/enhance.js', import.meta.url)).replace(/\n+$/, '').replace('__READER_TEXT__', () => readerTextByPageLanguage());
export const PREVIEW_RELOAD_SCRIPT = "\n<script>new EventSource('/__events').onmessage=()=>location.reload();</script>";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function isInsideFolder(folder, file) {
  return file !== folder && file.startsWith(folder === '/' ? '/' : folder + '/');
}

function localImageFileRefusal(folder, file) {
  if (!isInsideFolder(folder, file)) return { key: 'outsideFolder' };
  if (!isFile(file)) return { key: 'notAFile' };
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) return { key: 'tooLarge', params: { mb: MAX_IMAGE_BYTES / (1024 * 1024) } };
  return null;
}

export function localImageReader(documentFolder) {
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

export function printWarnings(fileName, warnings) {
  for (const warning of warnings) process.stderr.write(`dockit: warning: ${fileName}:${warning.line}: ${warning.message}\n`);
}

export function buildMarkdownFile(src, { kitCss, bookFiles = {}, bookNav = '', enableToc = true, devReload = false }) {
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
