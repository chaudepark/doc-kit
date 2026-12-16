import fs from 'node:fs';
import { escapeHtml, isJapanese, splitFrontmatter } from '../studio/js/compiler.ts';
import type { BookFiles } from '../studio/js/compiler-escape.ts';
import { i18nText } from '../studio/js/i18n.ts';
import { readText } from './io.ts';
import { baseName, isFile, joinPath, parentOf, resolvePath, stemOf, withSuffix } from './paths.ts';

export interface Book {
  readonly chapters: readonly string[];
  readonly titles: ReadonlyMap<string, string>;
}

const CHAPTER_HEADING = /(?<![^\n])#[ \t]+([^\n]+)/;

export const outName = (mdPath: string): string => (baseName(mdPath).toLowerCase() === 'readme.md' ? 'index.html' : baseName(withSuffix(mdPath, '.html')));

function chapterTitle(mdPath: string): string {
  const { meta, body } = splitFrontmatter(readText(mdPath));
  const heading = CHAPTER_HEADING.exec(body)?.[1];
  return meta['title'] || (heading === undefined ? stemOf(mdPath) : heading.trim());
}

export function bookOf(mdInputs: readonly string[]): Book {
  return { chapters: mdInputs, titles: new Map(mdInputs.length > 1 ? mdInputs.map(chapter => [chapter, chapterTitle(chapter)]) : []) };
}

const chapterTitleIn = ({ titles }: Book, chapter: string): string => escapeHtml(titles.get(chapter) ?? '');

function chapterLinks(book: Book, src: string, lang: string): readonly [previous: string, contents: string, next: string] {
  const { chapters } = book;
  const index = chapters.indexOf(src);
  const previous = index > 0 ? chapters[index - 1] : undefined;
  const next = index < chapters.length - 1 ? chapters[index + 1] : undefined;
  const first = chapters[0] ?? src;
  return [
    previous ? `<a href="${outName(previous)}">← ${chapterTitleIn(book, previous)}</a>` : '<span></span>',
    index > 0 ? `<a href="${outName(first)}">${i18nText(lang, 'page.book.contents')}</a>` : '',
    next ? `<a href="${outName(next)}">${chapterTitleIn(book, next)} →</a>` : '<span></span>',
  ];
}

export function bookNavHtml(book: Book, src: string): string {
  const lang = isJapanese(readText(src)) ? 'ja' : 'en';
  return `<nav class="dk-book" aria-label="${i18nText(lang, 'page.book.chapters')}">${chapterLinks(book, src, lang).join('')}</nav>`;
}

const markdownLinksPointedAtTheirPages = (mdPaths: readonly string[]): BookFiles => Object.fromEntries(mdPaths.map(file => [baseName(file), outName(file)]));

function markdownFilesBeside(src: string): string[] {
  const folder = parentOf(src);
  return fs.readdirSync(folder).filter(name => name.endsWith('.md')).map(name => joinPath(folder, name)).filter(isFile);
}

export function markdownLinkTargets(src: string, outPath: string, book: Book): BookFiles {
  if (book.chapters.length > 1) return markdownLinksPointedAtTheirPages(book.chapters);
  if (resolvePath(parentOf(outPath)) !== parentOf(src)) return markdownLinksPointedAtTheirPages(markdownFilesBeside(src));
  return {};
}
