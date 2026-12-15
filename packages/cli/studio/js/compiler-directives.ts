import { _renderCards, _sectionsBySubheading, type Directive, type DirectiveRenderer } from './compiler-cards.ts';
import { _PAGE_IDS, _escAttr, _unescapeHtml } from './compiler-escape.ts';
import { _flowDiagram, _flowRows } from './compiler-flow-graph.ts';
import { _inline, _inlineTitle } from './compiler-inline.ts';
import { _glossaryNames, _linesOfCodeFences, _numbered, _sourceLine, _splitGlossaryEntry } from './compiler-lines.ts';
import { _isListItem, _parseList } from './compiler-lists.ts';
import type { Page } from './compiler-page.ts';
import { _HR_RE, _groupOf, _lineAt } from './compiler-source.ts';

const _CALLOUT_VARIANTS: Readonly<Record<string, string>> = { 'info': 'info', note: 'info', tip: 'info', warn: 'warn', warning: 'warn', danger: 'danger', ok: 'ok' };
function _renderCallout(page: Page, { arg, inner, kind }: Directive): string {
  const variant = _CALLOUT_VARIANTS[kind] ?? '';
  return `<div class="dk-callout dk-callout-${variant}" role="note"><p class="dk-callout-title">${_inlineTitle(page, arg || (page.words.calloutTitles[variant] ?? ''))}</p>${page.renderBlocks(inner)}</div>`;
}
function _renderTldr(page: Page, { arg, inner }: Directive): string {
  const title = arg || page.words.tldrTitle;
  return `<section class="dk-tldr" aria-label="${_escAttr(title)}"><p class="dk-tldr-title">${_inlineTitle(page, title)}</p>${page.renderBlocks(inner)}</section>`;
}
function _renderAnalogy(page: Page, { arg, inner }: Directive): string {
  const title = arg || page.words.analogyTitle;
  return `<aside class="dk-analogy" aria-label="${_escAttr(title)}"><p class="dk-analogy-title">${_inlineTitle(page, title)}</p>${page.renderBlocks(inner)}</aside>`;
}
function _renderSimple(page: Page, { arg, inner }: Directive): string {
  page.hasDeep = true;
  return `<div class="dk-simple"><p class="dk-simple-title">${_inlineTitle(page, arg || page.words.simpleTitle)}</p>${page.renderBlocks(inner)}</div>`;
}
function _renderDeep(page: Page, { arg, inner }: Directive): string {
  page.hasDeep = true;
  return `<div class="dk-deep" data-deep><div class="dk-deep-bar"><span class="dk-deep-label">${_inlineTitle(page, arg || page.words.deepTitle)}</span><button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">${page.words.showDeep}</button></div><div class="dk-deep-body">${page.renderBlocks(inner)}</div></div>`;
}
function _renderDetails(page: Page, { arg, inner }: Directive): string {
  return `<details><summary>${_inlineTitle(page, arg || page.words.detailsTitle)}</summary><div class="dk-details-body">${page.renderBlocks(inner)}</div></details>`;
}
function _renderFlow(page: Page, { arg, inner }: Directive): string {
  const rows = _flowRows(inner);
  if (!rows.length) return '';
  const aria = _escAttr(arg || page.words.flowDiagram);
  return `<figure class="dk-flow" role="img" aria-label="${aria}">${_flowDiagram(rows)}${arg ? `<figcaption>${_inlineTitle(page, arg)}</figcaption>` : ''}</figure>`;
}
type StepsScan = { readonly page: Page; readonly inner: string[]; readonly parts: string[]; pending: string[] };
function _stepsList(scan: StepsScan, start: number): number {
  scan.parts.push(scan.page.renderBlocks(scan.pending));
  const [listHtml, next] = _parseList(scan.page, scan.inner, start);
  scan.pending = _numbered([], _sourceLine(scan.inner, next));
  scan.parts.push(listHtml.replace(/^<(?:ol|ul)\b([^>]*)>([\s\S]*)<\/(?:ol|ul)>$/, '<ol class="dk-steps"$1>$2</ol>'));
  return next;
}
function _renderSteps(page: Page, { inner }: Directive): string {
  const scan: StepsScan = { page, inner, parts: [], pending: _numbered([], _sourceLine(inner, 0)) }, inFence = _linesOfCodeFences(inner);
  let row = 0;
  while (row < inner.length) {
    const isStep = !inFence[row] && _isListItem(_lineAt(inner, row));
    if (!isStep) scan.pending.push(_lineAt(inner, row));
    row = isStep ? _stepsList(scan, row) : row + 1;
  }
  scan.parts.push(page.renderBlocks(scan.pending));
  return scan.parts.join('');
}
function _glossaryItemHtml(page: Page, names: readonly string[], desc: string): string {
  const name = names[0] ?? '', known = page.byWord.get(name);
  const gid = known ? known.id : 'glossary-' + page.slug(name);
  const alias = names.length > 1 ? ` <span class="dk-note">(${_escAttr(names.slice(1).join(' / '))})</span>` : '';
  return `<div class="dk-glossary-item" id="${_escAttr(gid)}"><dt>${_escAttr(name)}${alias}</dt><dd>${_inlineTitle(page, desc)}</dd></div>`;
}
function _glossaryRow(page: Page, line: string): string {
  const entry = _splitGlossaryEntry(line);
  const names = entry ? _glossaryNames(entry.head) : [];
  return names.length && entry?.desc ? _glossaryItemHtml(page, names, entry.desc) : '';
}
function _renderGlossary(page: Page, { inner }: Directive): string {
  return `<dl class="dk-glossary">${inner.map(line => _glossaryRow(page, line)).join('')}</dl>`;
}
function _beforeAfterLabels(page: Page, arg: string): readonly [string, string] {
  if (!arg.includes('|')) return page.words.beforeAfter;
  const divider = arg.indexOf('|');
  return [arg.slice(0, divider).trim(), arg.slice(divider + 1).trim()];
}
function _splitAtFirstRule(inner: string[]): readonly [string[], string[]] {
  const inFence = _linesOfCodeFences(inner);
  const rule = inner.findIndex((line, position) => !inFence[position] && _HR_RE.test(line.trim()));
  if (rule < 0) return [inner, _numbered([], _sourceLine(inner, inner.length))];
  return [_numbered(inner.slice(0, rule), _sourceLine(inner, 0)), _numbered(inner.slice(rule + 1), _sourceLine(inner, rule + 1))];
}
function _renderBeforeAfter(page: Page, { arg, inner }: Directive): string {
  const [before, after] = _beforeAfterLabels(page, arg);
  const [beforeLines, afterLines] = _splitAtFirstRule(inner);
  return `<div class="dk-ba"><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(before)}</span>${page.renderBlocks(beforeLines)}</div><span class="dk-ba-to" aria-hidden="true">→</span><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(after)}</span>${page.renderBlocks(afterLines)}</div></div>`;
}
function _renderPicker(page: Page, { arg, inner }: Directive): string {
  const title = arg || page.words.pickerTitle;
  const { intro, sections } = _sectionsBySubheading(inner);
  const tabs = sections.map(({ heading }, position) => `<button type="button" class="dk-picker-btn" role="tab" data-pick="${position}" aria-selected="${position === 0}">${_inlineTitle(page, heading)}</button>`);
  const panels = sections.map(({ lines }, position) => `<div class="dk-picker-panel" role="tabpanel" data-panel="${position}"${position === 0 ? '' : ' hidden'}>${page.renderBlocks(lines)}</div>`);
  return `<section class="dk-picker" data-picker aria-label="${_escAttr(title)}"><p class="dk-picker-title">${_inlineTitle(page, title)}</p>${page.renderBlocks(intro)}<div class="dk-picker-tabs" role="tablist">${tabs.join('')}</div>${panels.join('')}</section>`;
}
function _renderLeadParagraph(page: Page, { inner, kind }: Directive): string {
  return `<p class="${kind === 'how' ? 'dk-how' : 'dk-lead'}">${_inline(page, inner.map(line => line.trim()).filter(Boolean).join(' '))}</p>`;
}
function _renderVals(page: Page, { arg, inner }: Directive): string {
  return `<div class="${/few/i.test(arg) ? 'dk-vals dk-vals-few' : 'dk-vals'}">${page.renderBlocks(inner)}</div>`;
}
function _renderHome(page: Page, { inner }: Directive): string {
  page.hasHome = true;
  return `<div class="dk-home" id="home">${page.renderBlocks(inner)}</div>`;
}
function _viewTitle(body: string, vid: string): string {
  const heading = body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/);
  return heading ? _unescapeHtml(_groupOf(heading, 1).replace(/<[^>]+>/g, '')).replace(/#/g, '').trim() : vid;
}
function _renderView(page: Page, { arg, inner }: Directive): string {
  const named = arg.trim().toLowerCase().replace(/[^\p{L}\p{N}\x5f-]+/gu, '-').replace(/^-+|-+$/g, '') || 'view';
  const vid = _PAGE_IDS.includes(named) ? `${named}-2` : named;
  page.seenSec.clear();
  const body = page.renderBlocks(inner);
  page.views.push([vid, _viewTitle(body, vid)]);
  return `<section class="dk-view" id="${_escAttr(vid)}"><a class="dk-btn dk-btn-ghost" href="#home"><span class="dk-ico-back" aria-hidden="true">←</span><span>${page.words.back}</span></a>${body}</section>`;
}
const _renderSection: DirectiveRenderer = (page, { inner }) => `<section>${page.renderBlocks(inner)}</section>`;
const _renderUnknownDirective: DirectiveRenderer = (page, { inner }) => page.renderBlocks(inner);
const _DIRECTIVE_RENDERERS: Readonly<Record<string, DirectiveRenderer>> = {
  'info': _renderCallout, note: _renderCallout, warn: _renderCallout, warning: _renderCallout, danger: _renderCallout, ok: _renderCallout, tip: _renderCallout,
  tldr: _renderTldr, summary: _renderTldr,
  analogy: _renderAnalogy,
  simple: _renderSimple,
  deep: _renderDeep,
  details: _renderDetails,
  flow: _renderFlow,
  steps: _renderSteps,
  glossary: _renderGlossary,
  ba: _renderBeforeAfter,
  picker: _renderPicker,
  cards: _renderCards,
  lead: _renderLeadParagraph, abstract: _renderLeadParagraph, how: _renderLeadParagraph,
  vals: _renderVals,
  home: _renderHome,
  view: _renderView,
  section: _renderSection,
};
const _isKnownDirective = (kind: string): boolean => Object.hasOwn(_DIRECTIVE_RENDERERS, kind);
const _directiveRenderer = (kind: string): DirectiveRenderer => (_isKnownDirective(kind) ? (_DIRECTIVE_RENDERERS[kind] ?? _renderUnknownDirective) : _renderUnknownDirective);

export { _directiveRenderer, _isKnownDirective };
