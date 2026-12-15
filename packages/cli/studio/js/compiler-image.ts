import type { CatalogParams } from './compiler-catalog.ts';
import { _escAttr, _escText, _pythonRepr, _rawHtmlSafe } from './compiler-escape.ts';
import { _warn, _warningText, type WarningContext } from './compiler-lines.ts';

type ImageRefusal = { readonly key: string; readonly params?: CatalogParams | undefined };
type LocalImage = { readonly refusal: ImageRefusal } | { readonly refusal?: undefined; readonly bytes: Uint8Array; readonly text: () => string };
type LocalImageReader = (target: string) => LocalImage | null | undefined;
type ImageContext = WarningContext & { readLocalImage: LocalImageReader | null };
type ImageRef = { readonly alt: string; readonly target: string; readonly block: boolean };
type ImageFile = { readonly bytes: Uint8Array; readonly text: () => string };
type ImageSignature = readonly [string, number, readonly number[]];

const _IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'];
function _localImageRefusal(target: string): ImageRefusal | null {
  const path = target.split(/[?#]/)[0] ?? '';
  if (/^(?:[/\\~]|[A-Za-z]:)/.test(path)) return { key: 'absolutePath' };
  if (path.split(/[/\\]/).includes('..')) return { key: 'parentFolder' };
  if (!_IMAGE_EXTENSIONS.some(extension => path.toLowerCase().endsWith(extension))) return { key: 'extension', params: { extensions: _IMAGE_EXTENSIONS.join(', ') } };
  return null;
}
const _hasUrlScheme = (target: string): boolean => /^[A-Za-z][A-Za-z0-9+.-]+:/.test(target);
function _scriptSafeImageSource(target: string): string {
  const runsScript = /^(?:javascript|vbscript|file):|^data:(?!image\/)/i.test(target.replace(/[\u0000-\u001f\s]+/g, '')) || target.includes('\u0000');
  return runsScript ? '#' : target;
}
function _altTextInPlaceOfImage(image: ImageRef): string {
  const text = _escText(image.alt);
  if (!image.block) return text;
  return text ? `<p>${text}</p>` : '';
}
function _imageRefusal(target: string, source: string): ImageRefusal | null {
  return source !== '#' && !_hasUrlScheme(target) ? _localImageRefusal(target) : null;
}
function _refusedImage(context: ImageContext, image: ImageRef, refusal: ImageRefusal): string {
  _warn(context, context.line, _warningText(context, 'imageNotEmbedded', { target: _pythonRepr(image.target), reason: _warningText(context, `image.${refusal.key}`, refusal.params) }));
  return _altTextInPlaceOfImage(image);
}

const _bytesStartWith = (bytes: Uint8Array, offset: number, signature: readonly number[]): boolean => signature.every((byte, position) => bytes[offset + position] === byte);
const _asciiBytes = (text: string): number[] => [...text].map(char => char.charCodeAt(0));
const _IMAGE_SIGNATURES: readonly ImageSignature[] = [
  ['image/png', 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['image/jpeg', 0, [0xff, 0xd8, 0xff]],
  ['image/gif', 0, _asciiBytes('GIF87a')],
  ['image/gif', 0, _asciiBytes('GIF89a')],
];
const _isWebp = (bytes: Uint8Array): boolean => _bytesStartWith(bytes, 0, _asciiBytes('RIFF')) && _bytesStartWith(bytes, 8, _asciiBytes('WEBP'));
const _isAvif = (bytes: Uint8Array): boolean => _bytesStartWith(bytes, 4, _asciiBytes('ftyp')) && ['avif', 'avis'].some(brand => _bytesStartWith(bytes, 8, _asciiBytes(brand)));
function _strictUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
function _looksLikeSvg(bytes: Uint8Array): boolean {
  const head = _strictUtf8(bytes.subarray(0, 4096));
  if (head === null || head.includes('\u0000')) return false;
  return /^<svg[\s>]/.test(head.replace(/^(?:\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*/i, ''));
}
function _sniffImageMime(bytes: Uint8Array): string | null {
  const signature = _IMAGE_SIGNATURES.find(([, offset, magic]) => _bytesStartWith(bytes, offset, magic));
  if (signature) return signature[0];
  if (_isWebp(bytes)) return 'image/webp';
  if (_isAvif(bytes)) return 'image/avif';
  return _looksLikeSvg(bytes) ? 'image/svg+xml' : null;
}
function _svgMarkupWhenSafe(file: ImageFile): string | null {
  const text = file.text();
  return _rawHtmlSafe(text) ? text.replace(/<\?xml[^>]*\?>/g, '').replace(/\u0000/g, '').trim() : null;
}
const _optionalFigcaption = (alt: string): string => (alt ? `<figcaption>${_escText(alt)}</figcaption>` : '');
function _inlineSvgImage(svg: string, image: ImageRef): string {
  return image.block ? `<figure class="dk-fig" role="img" aria-label="${_escAttr(image.alt)}">${svg}${_optionalFigcaption(image.alt)}</figure>` : svg;
}
const _BASE64_CHUNK_BYTES = 0x8000;
function _base64Of(bytes: Uint8Array): string {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let start = 0; start < bytes.length; start += _BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(start, start + _BASE64_CHUNK_BYTES));
  }
  return btoa(binary);
}
function _dataUriImage(bytes: Uint8Array, mime: string, image: ImageRef): string {
  const img = `<img src="data:${mime};base64,${_base64Of(bytes)}" alt="${_escAttr(image.alt)}">`;
  return image.block ? `<figure class="dk-fig">${img}${_optionalFigcaption(image.alt)}</figure>` : img;
}
function _embeddedImage(context: ImageContext, image: ImageRef, file: LocalImage): string {
  if (file.refusal) return _refusedImage(context, image, file.refusal);
  const mime = _sniffImageMime(file.bytes);
  if (!mime) return _refusedImage(context, image, { key: 'notAnImage' });
  const svg = mime === 'image/svg+xml' ? _svgMarkupWhenSafe(file) : null;
  return svg === null ? _dataUriImage(file.bytes, mime, image) : _inlineSvgImage(svg, image);
}
function _localImageFile(context: ImageContext, target: string, source: string): LocalImage | null | undefined {
  if (!context.readLocalImage || source === '#' || _hasUrlScheme(target)) return null;
  return context.readLocalImage(target);
}
function _imageHtml(context: ImageContext, image: ImageRef): string {
  const source = _scriptSafeImageSource(image.target);
  const refusal = _imageRefusal(image.target, source);
  if (refusal) return _refusedImage(context, image, refusal);
  const file = _localImageFile(context, image.target, source);
  if (file) return _embeddedImage(context, image, file);
  const img = `<img src="${_escAttr(source)}" alt="${_escAttr(image.alt)}">`;
  return image.block ? `<figure class="dk-fig">${img}<figcaption>${_escText(image.alt)}</figcaption></figure>` : img;
}

export { _imageHtml, type ImageContext, type LocalImageReader };
