import fs from 'node:fs';
import { compileMd } from '../studio/js/compiler.js';
import { decodeUtf8Sig, readText } from './io.js';
import { baseName, exists, isFile, joinPath, parentOf, resolvePath } from './paths.js';

export const ENHANCE_JS = readText(new URL('../assets/enhance.js', import.meta.url)).replace(/\n+$/, '');
export const PREVIEW_RELOAD_SCRIPT = "\n<script>new EventSource('/__events').onmessage=()=>location.reload();</script>";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function isInsideFolder(folder, file) {
  return file !== folder && file.startsWith(folder === '/' ? '/' : folder + '/');
}

function localImageFileRefusal(folder, file) {
  if (!isInsideFolder(folder, file)) return "it resolves outside the document's folder";
  if (!isFile(file)) return 'it is not a file';
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) return `it is larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`;
  return '';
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
  });
  printWarnings(baseName(src), page.warnings);
  return page.fullHtml;
}
