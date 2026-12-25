import { _catalogText, type CatalogParams } from './compiler-catalog.ts';
import type { BookFiles, Slugger } from './compiler-escape.ts';
import type { ImageContext } from './compiler-image.ts';

type Term = { title: string; desc: string; href: string };
type SearchEntry = { title: string; sub: string; href: string; q: string };
type GlossaryItem = { id: string; term: string; aliases: string[]; desc: string };
type Heading = readonly [number, string, string];
type PageView = readonly [string, string];
type PageWords = {
  explainTerm: (term: string) => string;
  flowDiagram: string;
  filterAll: string;
  filterGroup: string;
  checklistDone: string;
  calloutTitles: Readonly<Record<string, string>>;
  tldrTitle: string;
  analogyTitle: string;
  simpleTitle: string;
  deepTitle: string;
  showDeep: string;
  detailsTitle: string;
  beforeAfter: readonly [string, string];
  pickerTitle: string;
  back: string;
  copy: string;
  linkTo: (heading: string) => string;
  readAloud: (heading: string) => string;
  listen: string;
};
type PageFrame = {
  meta: Readonly<Record<string, string>>;
  h1: string | null;
  ja: boolean;
  hasDeep: boolean;
  hasHome: boolean;
  views: PageView[];
  headings: Heading[];
  search: SearchEntry[];
  terms: Record<string, Term>;
  gloss: GlossaryItem[];
  warnings: ImageContext['warnings'];
};
type Page = PageFrame & ImageContext & {
  words: PageWords;
  lines: string[];
  bookFiles: BookFiles;
  byWord: Map<string, GlossaryItem>;
  glossRe: RegExp | null;
  seenSec: Set<string>;
  slug: Slugger;
  secNum: number;
  chkSeq: number;
  tipSeq: number;
  flowSeq: number;
  pendingSearch: SearchEntry | null;
  renderBlocks: (lines: string[]) => string;
};

const _pageBodyText = (lang: string, key: string, params?: CatalogParams): string => _catalogText(lang, `page.body.${key}`, params);
const _PAGE_WORDS_BY_LANGUAGE = new Map<string, PageWords>();
const _pageWordsIn = (lang: string): PageWords => ({
  explainTerm: term => _pageBodyText(lang, 'explainTerm', { term }),
  flowDiagram: _pageBodyText(lang, 'flowDiagram'),
  filterAll: _pageBodyText(lang, 'filterAll'),
  filterGroup: _pageBodyText(lang, 'filterGroup'),
  checklistDone: _pageBodyText(lang, 'checklistDone'),
  calloutTitles: Object.fromEntries(['info', 'warn', 'danger', 'ok'].map(variant => [variant, _pageBodyText(lang, `callout.${variant}`)])),
  tldrTitle: _pageBodyText(lang, 'tldrTitle'),
  analogyTitle: _pageBodyText(lang, 'analogyTitle'),
  simpleTitle: _pageBodyText(lang, 'simpleTitle'),
  deepTitle: _pageBodyText(lang, 'deepTitle'),
  showDeep: _pageBodyText(lang, 'showDeep'),
  detailsTitle: _pageBodyText(lang, 'detailsTitle'),
  beforeAfter: [_pageBodyText(lang, 'before'), _pageBodyText(lang, 'after')],
  pickerTitle: _pageBodyText(lang, 'pickerTitle'),
  back: _pageBodyText(lang, 'back'),
  copy: _pageBodyText(lang, 'copy'),
  linkTo: heading => _pageBodyText(lang, 'linkTo', { heading }),
  readAloud: heading => _pageBodyText(lang, 'readAloud', { heading }),
  listen: _pageBodyText(lang, 'listen'),
});
function _pageWords(lang: string): PageWords {
  const known = _PAGE_WORDS_BY_LANGUAGE.get(lang);
  if (known) return known;
  const words = _pageWordsIn(lang);
  _PAGE_WORDS_BY_LANGUAGE.set(lang, words);
  return words;
}

export { _pageWords, type GlossaryItem, type Page, type PageFrame, type PageWords, type SearchEntry };
