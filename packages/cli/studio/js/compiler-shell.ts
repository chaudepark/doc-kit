import { _languageOf } from './compiler-catalog.ts';
import { _headerHtml, _metaOr, _openingReadingMinutes, _pageView, type PageChrome } from './compiler-chrome.ts';
import { _inlineScriptBodies, _offlinePageCsp } from './compiler-csp.ts';
import { _escAttr } from './compiler-escape.ts';
import type { Warning } from './compiler-lines.ts';
import type { PageFrame } from './compiler-page.ts';

type PageOptions = {
  readonly kitCss?: string;
  readonly kitJs?: string;
  readonly bookNav?: string;
  readonly enableToc?: boolean;
  readonly reloadScript?: string;
  readonly trustedScripts?: readonly string[];
};
type PageSettings = { kitCss: string; kitJs: string; bookNav: string; enableToc: boolean; reloadScript: string; trustedScripts: readonly string[] };
type ReadingMinutes = { full: number; simple: number; initial: number };
type CompiledPage = {
  fullHtml: string; lang: string; title: string; header: string; tocHtml: string; bodyHtml: string; mainHtml: string;
  readingMinutes: ReadingMinutes; sig: string; warnings: Warning[];
};
type PageShell = { readonly title: string; readonly lang: string; readonly header: string; readonly tocHtml: string; readonly mainHtml: string; readonly words: PageChrome; readonly depthAttr: string };
type PageBody = { readonly bodyHtml: string; readonly fileName: unknown };

function _searchHtml(page: PageFrame, words: PageChrome): string {
  if (!page.search.length) return '';
  return '<div class="dk-search-wrap"><svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg>'
    + `<input id="dk-search" class="dk-search" type="search" placeholder="${words.searchPage}" autocomplete="off" aria-label="${words.searchPage}">`
    + `<div id="dk-search-res" class="dk-search-results" role="region" aria-label="${words.searchResults}"></div></div>`;
}
function _showsToc(page: PageFrame, enableToc: boolean): boolean {
  const setting = _metaOr(page.meta, 'toc', 'auto').toLowerCase();
  const wanted = setting === 'true' || (setting === 'auto' && page.headings.filter(([level]) => level === 2).length >= 2);
  return enableToc && wanted && !page.views.length && page.headings.length > 0;
}
function _tocHtml(page: PageFrame, words: PageChrome, enableToc: boolean): string {
  if (!_showsToc(page, enableToc)) return '';
  const items = page.headings.map(([level, slug, text]) => `<li><a${level === 3 ? ' class="dk-toc-sub"' : ''} href="#${_escAttr(slug)}">${_escAttr(text)}</a></li>`).join('');
  const count = page.gloss.length;
  const glossary = count ? `<button type="button" class="dk-toc-gloss" data-open-glossary aria-expanded="false" aria-controls="dk-drawer"><span>${words.glossaryShortcut}</span><span class="dk-count">${count}</span></button>` : '';
  return `<aside class="dk-toc" aria-label="${words.onThisPage}">${_searchHtml(page, words)}<p class="dk-toc-title">${words.onThisPage}</p><ol>${items}</ol>${glossary}</aside>`;
}
function _balloonHtml(page: PageFrame, words: PageChrome): string {
  if (!Object.keys(page.terms).length) return '';
  return `<div class="dk-balloon-pop" id="dk-balloon" role="tooltip"><span class="dk-balloon-term" id="dk-balloon-t"></span><div id="dk-balloon-b"></div><a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>${words.seeInGlossary}</a></div>`;
}
function _glossaryDrawerHtml(page: PageFrame, words: PageChrome): string {
  const count = page.gloss.length;
  if (!count) return '';
  return '<div class="dk-drawer-backdrop" id="dk-drawer-bg" aria-hidden="true"></div>\n'
    + '<aside class="dk-drawer" id="dk-drawer" role="dialog" aria-modal="true" aria-labelledby="dk-drawer-h">'
    + `<div class="dk-drawer-head"><div><h2 class="dk-drawer-title" id="dk-drawer-h">${words.glossaryHeading(count)}</h2><p class="dk-drawer-sub">${words.glossaryUse}</p></div>`
    + `<button type="button" class="dk-btn dk-btn-xs" data-close-glossary aria-label="${words.close}">✕</button></div>`
    + `<div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="${words.filterTerms}" autocomplete="off" aria-label="${words.filterTerms}"></div>`
    + '<dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>';
}
function _dataIslandHtml(page: PageFrame): string {
  if (!Object.keys(page.terms).length && !page.search.length && !page.gloss.length) return '';
  const island = JSON.stringify({ terms: page.terms, search: page.search, glossary: page.gloss }).replace(/</g, '\\u003c');
  return `<script id="dk-data" type="application/json">${island}</` + 'script>\n';
}
function _pageSignature(page: PageFrame, lang: string, tocHtml: string): string {
  return `${lang}:${page.hasDeep ? 1 : 0}:${tocHtml ? 1 : 0}:${Object.keys(page.terms).length}:${page.gloss.length}`;
}
function _fileStem(fileName: unknown): string {
  const base = String(fileName || '').split(/[/\\]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}
function _moveFirstH1IntoHeader(bodyHtml: string, title: string): { h1Html: string; mainHtml: string } {
  const heading = bodyHtml.match(/\s*(<h1\b[^>]*>[\s\S]*?<\/h1>)\s*/);
  if (!heading) return { h1Html: title ? `<h1>${_escAttr(title)}</h1>` : '', mainHtml: bodyHtml };
  const start = heading.index ?? 0;
  return { h1Html: heading[1] ?? '', mainHtml: bodyHtml.slice(0, start) + (start ? '\n' : '') + bodyHtml.slice(start + heading[0].length) };
}
const _RELOAD_STREAM_CSP = "; connect-src 'self'";
const _bookNavAt = (bookNav: string, placement: string): string => bookNav.replaceAll('class="dk-book"', `class="dk-book ${placement}"`);
const _PAGE_DEFAULTS: PageSettings = { kitCss: '', kitJs: '', bookNav: '', enableToc: true, reloadScript: '', trustedScripts: [] };
function _fullHtml(page: PageFrame, shell: PageShell, settings: PageSettings): string {
  const { kitCss, kitJs, bookNav, reloadScript, trustedScripts } = settings;
  const csp = _offlinePageCsp([kitJs, ..._inlineScriptBodies(reloadScript), ...trustedScripts]) + (reloadScript ? _RELOAD_STREAM_CSP : '');
  return `<!doctype html>\n<html lang="${_escAttr(shell.lang)}"${shell.depthAttr}>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">\n<title>${_escAttr(shell.title)}</title>\n<style data-doc-kit>${kitCss}</style>\n</head>\n<body>\n`
    + `<a class="dk-skip" href="#all">${shell.words.skipToMain}</a>\n<div class="dk-progress" aria-hidden="true"></div>\n<div class="${shell.tocHtml ? 'dk-shell dk-shell-toc' : 'dk-shell'}">\n${_bookNavAt(bookNav, 'dk-book-top')}\n${shell.header}\n${shell.tocHtml}\n`
    + `<main class="dk-main" id="all" tabindex="-1">\n${shell.mainHtml}\n</main>\n${_bookNavAt(bookNav, 'dk-book-bottom')}\n</div>\n${_balloonHtml(page, shell.words)}\n${_glossaryDrawerHtml(page, shell.words)}\n<div class="dk-live" id="dk-live" role="status" aria-live="polite"></div>\n`
    + `${_dataIslandHtml(page)}<script>${kitJs}</` + `script>${reloadScript}\n</body>\n</html>\n`;
}
function _assemblePage(page: PageFrame, { bodyHtml, fileName }: PageBody, options: PageOptions): CompiledPage {
  const settings: PageSettings = { ..._PAGE_DEFAULTS, ...options };
  const title = page.meta['title'] || page.h1 || _fileStem(fileName) || 'doc-kit';
  const lang = page.meta['lang'] || _languageOf(page.ja);
  const view = _pageView(page, bodyHtml, lang);
  const { h1Html, mainHtml } = _moveFirstH1IntoHeader(bodyHtml, title);
  const header = _headerHtml(page, view, h1Html);
  const tocHtml = _tocHtml(page, view.words, settings.enableToc);
  const fullHtml = _fullHtml(page, { title, lang, header, tocHtml, mainHtml, words: view.words, depthAttr: view.defaultSimple ? ' data-depth="simple"' : '' }, settings);
  const readingMinutes = { full: view.minsFull, simple: view.minsSimple, initial: _openingReadingMinutes(view) };
  return { fullHtml, lang, title, header, tocHtml, bodyHtml, mainHtml, readingMinutes, sig: _pageSignature(page, lang, tocHtml), warnings: page.warnings };
}

export { _assemblePage, type CompiledPage, type PageOptions };
