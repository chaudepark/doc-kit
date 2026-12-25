import { _CATALOG_BASE_LANGUAGE, _catalogHasLanguage, _catalogText, type CatalogParams } from './compiler-catalog.ts';
import { _escAttr } from './compiler-escape.ts';
import type { PageFrame } from './compiler-page.ts';
import { _readingMinutes } from './compiler-source.ts';

type PageChrome = {
  readingDepth: string; simpleView: string; fullView: string; terms: string; listen: string; readPageAloud: string; speechRate: string; speechNormal: string; print: string; lightTheme: string;
  readingAid: string; readingAidHint: string; speechVoice: string; speechPlayback: string; speechPrevious: string; speechPause: string; speechNext: string; speechStop: string;
  toggleLightTheme: string; textSize: string; overview: string; allOnOnePage: string; views: string; searchPage: string; searchResults: string;
  onThisPage: string; glossaryShortcut: string; seeInGlossary: string; glossaryUse: string; filterTerms: string; close: string; skipToMain: string;
  readingTime: (mins: number) => string;
  openGlossary: (count: number) => string;
  glossaryHeading: (count: number) => string;
};
type PageView = { meta: Readonly<Record<string, string>>; words: PageChrome; minsFull: number; minsSimple: number; defaultSimple: boolean };

const _pageChromeText = (lang: string, key: string, params?: CatalogParams): string => _catalogText(lang, `page.chrome.${key}`, params);
const _PAGE_CHROME_BY_LANGUAGE = new Map<string, PageChrome>();
const _pageChromeIn = (lang: string): PageChrome => ({
  readingDepth: _pageChromeText(lang, 'readingDepth'), simpleView: _pageChromeText(lang, 'simpleView'), fullView: _pageChromeText(lang, 'fullView'),
  terms: _pageChromeText(lang, 'terms'), listen: _pageChromeText(lang, 'listen'), readPageAloud: _pageChromeText(lang, 'readPageAloud'),
  speechRate: _pageChromeText(lang, 'speechRate'), speechNormal: _pageChromeText(lang, 'speechNormal'), print: _pageChromeText(lang, 'print'),
  lightTheme: _pageChromeText(lang, 'lightTheme'), toggleLightTheme: _pageChromeText(lang, 'toggleLightTheme'), textSize: _pageChromeText(lang, 'textSize'),
  overview: _pageChromeText(lang, 'overview'), allOnOnePage: _pageChromeText(lang, 'allOnOnePage'), views: _pageChromeText(lang, 'views'),
  searchPage: _pageChromeText(lang, 'searchPage'), searchResults: _pageChromeText(lang, 'searchResults'), onThisPage: _pageChromeText(lang, 'onThisPage'),
  glossaryShortcut: _pageChromeText(lang, 'glossaryShortcut'), seeInGlossary: _pageChromeText(lang, 'seeInGlossary'), glossaryUse: _pageChromeText(lang, 'glossaryUse'),
  filterTerms: _pageChromeText(lang, 'filterTerms'), close: _pageChromeText(lang, 'close'), skipToMain: _pageChromeText(lang, 'skipToMain'),
  readingAid: _pageChromeText(lang, 'readingAid'), readingAidHint: _pageChromeText(lang, 'readingAidHint'), speechVoice: _pageChromeText(lang, 'speechVoice'), speechPlayback: _pageChromeText(lang, 'speechPlayback'),
  speechPrevious: _pageChromeText(lang, 'speechPrevious'), speechPause: _pageChromeText(lang, 'speechPause'), speechNext: _pageChromeText(lang, 'speechNext'), speechStop: _pageChromeText(lang, 'speechStop'),
  readingTime: mins => _pageChromeText(lang, 'readingTime', { mins }),
  openGlossary: count => _pageChromeText(lang, 'openGlossary', { count }),
  glossaryHeading: count => _pageChromeText(lang, 'glossaryHeading', { count }),
});
function _pageChrome(lang: string): PageChrome {
  const shown = _catalogHasLanguage(lang) ? lang : _CATALOG_BASE_LANGUAGE;
  const known = _PAGE_CHROME_BY_LANGUAGE.get(shown);
  if (known) return known;
  const chrome = _pageChromeIn(shown);
  _PAGE_CHROME_BY_LANGUAGE.set(shown, chrome);
  return chrome;
}
const _metaOr = (meta: Readonly<Record<string, string>>, key: string, fallback: string): string => (Object.hasOwn(meta, key) ? (meta[key] ?? fallback) : fallback);
const _DEEP_BLOCK_OPENER = '<div class="dk-deep" data-deep>';
function _endOfDivWhoseContentStartsAt(markup: string, contentStart: number): number {
  const tags = /<div(?![\p{L}\p{N}_])|<\/div>/giu;
  tags.lastIndex = contentStart;
  let depth = 1;
  for (let tag = tags.exec(markup); tag; tag = tags.exec(markup)) {
    depth += tag[0].toLowerCase().startsWith('<div') ? 1 : -1;
    if (depth === 0) return tags.lastIndex;
  }
  return markup.length;
}
function _stripDeepBlocks(markup: string): string {
  const kept: string[] = [];
  let position = 0;
  while (position < markup.length) {
    const opener = markup.indexOf(_DEEP_BLOCK_OPENER, position);
    kept.push(markup.slice(position, opener < 0 ? markup.length : opener));
    position = opener < 0 ? markup.length : _endOfDivWhoseContentStartsAt(markup, opener + _DEEP_BLOCK_OPENER.length);
  }
  return kept.join('');
}
function _pageView(page: PageFrame, bodyHtml: string, lang: string): PageView {
  const minsFull = _readingMinutes(bodyHtml);
  return {
    meta: page.meta,
    words: _pageChrome(lang),
    minsFull,
    minsSimple: page.hasDeep ? _readingMinutes(_stripDeepBlocks(bodyHtml)) : minsFull,
    defaultSimple: page.hasDeep && _metaOr(page.meta, 'depth', 'full').toLowerCase() === 'simple',
  };
}
const _openingReadingMinutes = (view: PageView): number => (view.defaultSimple ? view.minsSimple : view.minsFull);
function _eyebrowHtml(view: PageView): string {
  const { meta, words, minsFull, minsSimple } = view;
  const badge = meta['badge'] ? `<span class="dk-badge">${_escAttr(meta['badge'])}</span>` : '';
  return `<div class="dk-eyebrow">${badge}<span class="dk-readtime" data-mins-full="${minsFull}" data-mins-simple="${minsSimple}">${words.readingTime(_openingReadingMinutes(view))}</span></div>`;
}
function _depthControlHtml(page: PageFrame, view: PageView): string {
  if (!page.hasDeep) return '';
  const { words, defaultSimple } = view;
  return `<div class="dk-seg" role="group" aria-label="${words.readingDepth}"><button type="button" data-set-depth="simple" aria-pressed="${defaultSimple}">${words.simpleView}</button><button type="button" data-set-depth="full" aria-pressed="${!defaultSimple}">${words.fullView}</button></div>`;
}
function _glossaryControlHtml(page: PageFrame, view: PageView): string {
  const count = page.gloss.length;
  if (!count) return '';
  return `<div class="dk-seg"><button type="button" data-open-glossary aria-expanded="false" aria-controls="dk-drawer" aria-label="${view.words.openGlossary(count)}" title="g">${view.words.terms}<span class="dk-count">${count}</span></button></div>`;
}
function _controlsHtml(page: PageFrame, view: PageView): string {
  const { words } = view;
  return `<div class="dk-controls">${_depthControlHtml(page, view)}${_glossaryControlHtml(page, view)}`
    + `<div class="dk-seg" role="group" aria-label="${words.textSize}"><button type="button" data-set-scale="md" aria-pressed="true" title="100%">A</button><button type="button" data-set-scale="lg" aria-pressed="false" title="115%">A+</button><button type="button" data-set-scale="xl" aria-pressed="false" title="130%">A++</button><button type="button" data-set-scale="xxl" aria-pressed="false" title="150%">A+++</button></div>`
    + `<div class="dk-seg"><button type="button" data-toggle-reading-aid aria-pressed="false" title="${words.readingAidHint}">${words.readingAid}</button></div>`
    + `<div class="dk-seg"><button type="button" data-speak-page aria-pressed="false" aria-label="${words.readPageAloud}">${words.listen}</button><button type="button" data-speech-rate title="${words.speechRate}">${words.speechNormal}</button><select data-speech-voice aria-label="${words.speechVoice}" hidden></select></div>`
    + `<div class="dk-seg dk-player" role="group" aria-label="${words.speechPlayback}" hidden><button type="button" data-speech-step="-1" aria-label="${words.speechPrevious}">←</button><button type="button" data-speech-pause aria-pressed="false">${words.speechPause}</button><button type="button" data-speech-step="1" aria-label="${words.speechNext}">→</button><button type="button" data-speech-stop>${words.speechStop}</button></div>`
    + `<div class="dk-seg"><button type="button" data-print-page>${words.print}</button></div>`
    + `<div class="dk-seg"><button type="button" data-toggle-theme aria-pressed="false" aria-label="${words.toggleLightTheme}">${words.lightTheme}</button></div></div>`;
}
function _viewTabsHtml(page: PageFrame, view: PageView): string {
  if (!page.views.length) return '';
  const { words } = view;
  const home = page.hasHome ? `<a class="dk-tab" href="#home">${words.overview}</a>` : '';
  const tabs = page.views.map(([id, title]) => `<a class="dk-tab" href="#${_escAttr(id)}">${_escAttr(title)}</a>`).join('');
  return `<nav class="dk-tabs" aria-label="${words.views}">${home}${tabs}<a class="dk-tab" href="#all">${words.allOnOnePage}</a></nav>`;
}
function _headerHtml(page: PageFrame, view: PageView, h1Html: string): string {
  const lead = view.meta['lead'] ? `<p class="dk-lead">${_escAttr(view.meta['lead'])}</p>` : '';
  return `<header class="dk-header"><div class="dk-topbar">${_eyebrowHtml(view)}${_controlsHtml(page, view)}</div>${h1Html}${lead}${_viewTabsHtml(page, view)}</header>`;
}

export { _headerHtml, _metaOr, _openingReadingMinutes, _pageView, type PageChrome, type PageView };
