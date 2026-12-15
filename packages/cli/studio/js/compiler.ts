import { _renderBlocks, _renderLineSequence } from './compiler-blocks.ts';
import { _CATALOG_BASE_LANGUAGE, _languageOf, newDocumentTemplate } from './compiler-catalog.ts';
import { _inlineScriptBodies } from './compiler-csp.ts';
import { diagnoseMd } from './compiler-doctor.ts';
import { _PAGE_IDS, _escAttr, _makeSlugger, _pythonRepr, _unescapeHtml, type BookFiles } from './compiler-escape.ts';
import { type Finding, findingMessage, findingTerms, findingText } from './compiler-findings.ts';
import type { LocalImageReader } from './compiler-image.ts';
import { _glossaryEntries, _glossaryNames, _glossaryTermPattern, _numbered, _warn, _warningText } from './compiler-lines.ts';
import { _balloonWords } from './compiler-meanings.ts';
import { _pageWords, type GlossaryItem, type Page, type PageFrame } from './compiler-page.ts';
import { _assemblePage, type CompiledPage, type PageOptions } from './compiler-shell.ts';
import { _isJa, _splitFrontmatter } from './compiler-source.ts';

type CompileOptions = PageOptions & { readonly bookFiles?: BookFiles; readonly readLocalImage?: LocalImageReader | null; readonly messageLang?: string };
type AllowedValues = readonly [string, readonly string[]];

const _FRONTMATTER_ALLOWED_VALUES: readonly AllowedValues[] = [['toc', ['auto', 'true', 'false']], ['depth', ['simple', 'full']]];
function _warnAboutUnknownFrontmatterValue(page: Page, keyLines: Readonly<Record<string, number>>, [key, allowed]: AllowedValues): void {
  const value = page.meta[key];
  if (value === undefined || !Object.hasOwn(page.meta, key) || allowed.includes(value.toLowerCase())) return;
  _warn(page, keyLines[key] ?? NaN, _warningText(page, 'frontmatterValue', { key, value: _pythonRepr(value), choices: allowed.slice(0, -1).join(', '), last: allowed[allowed.length - 1] ?? '' }));
}
function _addGlossaryItem(page: Page, names: readonly string[], item: GlossaryItem): void {
  page.gloss.push(item);
  page.terms[item.id] = { title: item.term, desc: item.desc, href: '#' + item.id };
  _balloonWords(names).forEach(word => page.byWord.set(word, item));
}
function _collectGlossary(page: Page): void {
  const glossaryId = _makeSlugger();
  for (const { head, desc } of _glossaryEntries(page.lines)) {
    const names = _glossaryNames(head), term = names[0];
    if (term === undefined || !desc) continue;
    _addGlossaryItem(page, names, { id: 'glossary-' + glossaryId(term), term, aliases: names.slice(1), desc });
  }
}
const _glossarySearchEntry = (item: GlossaryItem): Page['search'][number] => ({ title: item.term, sub: item.desc.slice(0, 100), href: '#' + item.id, q: [item.term, ...item.aliases, item.desc].join(' ').toLowerCase() });
function _newPage(raw: string, { bookFiles = {}, readLocalImage = null, messageLang = _CATALOG_BASE_LANGUAGE }: CompileOptions = {}): Page {
  const { meta, body, keyLines, bodyLine } = _splitFrontmatter(raw);
  const japanese = _isJa(body);
  const page: Page = {
    meta, ja: japanese, words: _pageWords(_languageOf(japanese)), lines: _numbered(body.split('\n'), bodyLine), bookFiles, readLocalImage,
    gloss: [], byWord: new Map(), terms: {}, glossRe: null,
    seenSec: new Set(), headings: [], search: [], slug: _makeSlugger(_PAGE_IDS),
    h1: null, hasDeep: false, hasHome: false, views: [], secNum: 0, chkSeq: 0, tipSeq: 0, pendingSearch: null,
    nesting: 0, warnings: [], line: bodyLine, messageLang, renderBlocks: lines => _renderBlocks(page, lines),
  };
  for (const allowed of _FRONTMATTER_ALLOWED_VALUES) _warnAboutUnknownFrontmatterValue(page, keyLines, allowed);
  _collectGlossary(page);
  page.glossRe = _glossaryTermPattern(page.byWord);
  page.gloss.forEach(item => page.search.push(_glossarySearchEntry(item)));
  return page;
}
function compileMd(raw: string, fileName = '', options: CompileOptions = {}): CompiledPage {
  const page = _newPage(raw, options);
  const bodyHtml = _renderLineSequence(page, page.lines, true);
  page.warnings.sort((earlier, later) => earlier.line - later.line);
  return _assemblePage(page, { bodyHtml, fileName }, options);
}
type FragmentPage = { readonly title: string; readonly lang: string };
function pageAroundFragment(bodyHtml: string, { title, lang }: FragmentPage, options: PageOptions = {}): CompiledPage {
  const page: PageFrame = { meta: { title, lang }, h1: null, ja: false, hasDeep: false, hasHome: false, views: [], headings: [], search: [], terms: {}, gloss: [], warnings: [] };
  return _assemblePage(page, { bodyHtml, fileName: '' }, { ...options, enableToc: false, trustedScripts: _inlineScriptBodies(bodyHtml) });
}

export { compileMd, diagnoseMd, type Finding, findingMessage, findingTerms, findingText, newDocumentTemplate, pageAroundFragment, _pythonRepr as pythonRepr, _isJa as isJapanese, _splitFrontmatter as splitFrontmatter, _unescapeHtml as unescapeHtml, _escAttr as escapeHtml };
