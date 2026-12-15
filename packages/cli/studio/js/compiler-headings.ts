import { _escAttr, _unescapeHtml } from './compiler-escape.ts';
import { _inlineTitle } from './compiler-inline.ts';
import type { Page } from './compiler-page.ts';
import { _HEADING_RE, _groupOf } from './compiler-source.ts';

type Block = { readonly html: string; readonly next: number };
type BlockCursor = { readonly lines: string[]; readonly index: number; readonly trimmed: string; readonly top: boolean };
type SectionHeading = { readonly level: number; readonly rendered: string; readonly plain: string; readonly top: boolean };

function _listHeading(page: Page, { level, plain }: SectionHeading, slug: string): void {
  const entry = { title: plain, sub: '', href: '#' + slug, q: plain.toLowerCase() };
  page.headings.push([level, slug, plain]);
  page.search.push(entry);
  page.pendingSearch = entry;
}
function _chapterNumber(page: Page, isChapter: boolean, plain: string): string {
  if (!isChapter || /^\d+[.)\s]/.test(plain)) return '';
  page.secNum++;
  return `<span class="dk-sec-num" aria-hidden="true">${String(page.secNum).padStart(2, '0')}</span>`;
}
const _isTocLevel = (level: number): boolean => level === 2 || level === 3;
const _speakButton = (page: Page, aria: string): string => `<button type="button" class="dk-speak-sec" data-speak-section aria-pressed="false" aria-label="${page.words.readAloud(aria)}">${page.words.listen}</button>`;
function _sectionHeadingHtml(page: Page, heading: SectionHeading): string {
  const { level, rendered, plain, top } = heading;
  const slug = page.slug(plain);
  const isChapter = top && level === 2;
  if (top && _isTocLevel(level)) _listHeading(page, heading, slug);
  const chapter = _chapterNumber(page, isChapter, plain);
  const aria = _escAttr(plain);
  const anchor = _isTocLevel(level) ? `<a class="dk-anchor" href="#${slug}" aria-label="${page.words.linkTo(aria)}">#</a>` : '';
  const speak = isChapter ? _speakButton(page, aria) : '';
  return `<h${level} id="${slug}">${chapter}${rendered}${anchor}${speak}</h${level}>`;
}
function _headingHtml(page: Page, { index, trimmed, top }: BlockCursor): Block | null {
  const heading = trimmed.match(_HEADING_RE);
  if (!heading) return null;
  const level = _groupOf(heading, 1).length;
  if (level === 2) page.seenSec.clear();
  const rendered = _inlineTitle(page, _groupOf(heading, 2).trim());
  const plain = _unescapeHtml(rendered.replace(/<[^>]+>/g, '')).trim();
  if (level !== 1 || page.h1 !== null) return { html: _sectionHeadingHtml(page, { level, rendered, plain, top }), next: index + 1 };
  page.h1 = plain;
  return { html: `<h1>${rendered}</h1>`, next: index + 1 };
}

export { _headingHtml, type Block, type BlockCursor };
