import { _escAttr, _rewriteLink } from './compiler-escape.ts';
import { _CARD_LINK_HEADING_RE, _inlineTitle } from './compiler-inline.ts';
import { _linesOfCodeFences, _numbered, _sourceLine } from './compiler-lines.ts';
import type { Page } from './compiler-page.ts';
import { _groupOf } from './compiler-source.ts';

type Directive = { readonly kind: string; readonly arg: string; readonly inner: string[] };
type DirectiveRenderer = (page: Page, directive: Directive) => string;
type Subsection = { heading: string; lines: string[] };
type Subsections = { intro: string[]; sections: Subsection[] };
type Card = { readonly head: string; readonly tag: string; readonly lines: string[] };

function _addSubsectionLine(split: Subsections, inner: readonly string[], [position, line, fenced]: readonly [number, string, boolean]): void {
  const heading = fenced ? null : line.trim().match(/^###\s+(.+)$/);
  const current = split.sections.at(-1);
  if (heading) split.sections.push({ heading: _groupOf(heading, 1).trim(), lines: _numbered([], _sourceLine(inner, position + 1)) });
  else if (current) current.lines.push(line);
  else split.intro.push(line);
}
function _sectionsBySubheading(inner: readonly string[]): Subsections {
  const split: Subsections = { intro: _numbered([], _sourceLine(inner, 0)), sections: [] }, inFence = _linesOfCodeFences(inner);
  for (const [position, line] of inner.entries()) _addSubsectionLine(split, inner, [position, line, Boolean(inFence[position])]);
  return split;
}
const _isCardTag = (heading: string, offset: number): boolean => !heading.startsWith('[') || (heading.includes('](') && offset > heading.indexOf(')'));
function _cardHeadAndTag(heading: string): Pick<Card, 'head' | 'tag'> {
  const tagMatch = heading.match(/\s+\[([^\]]+)\]$/);
  if (!tagMatch || !_isCardTag(heading, tagMatch.index ?? 0)) return { head: heading, tag: '' };
  return { head: heading.slice(0, tagMatch.index).trim(), tag: _groupOf(tagMatch, 1).trim() };
}
function _cardHeadingHtml(page: Page, head: string): string {
  const step = head.match(/^(\d+)\.\s+(.+)$/);
  return step ? `<span class="dk-badge dk-badge-step">${_groupOf(step, 1)}</span><span>${_inlineTitle(page, _groupOf(step, 2))}</span>` : _inlineTitle(page, head);
}
const _HAS_LINK = /<a\b/;
function _renderCard(page: Page, { head, tag, lines }: Card): string {
  const link = head.match(_CARD_LINK_HEADING_RE), bodyHtml = page.renderBlocks(lines);
  const grp = tag ? ` data-group="${_escAttr(tag)}"` : '', pill = tag ? `<span class="dk-badge">${_escAttr(tag)}</span>` : '';
  if (link && !_HAS_LINK.test(bodyHtml)) {
    return `<a class="dk-card"${grp} href="${_escAttr(_rewriteLink(_groupOf(link, 2).trim(), page.bookFiles))}"><h3 class="dk-card-title"><span>${_inlineTitle(page, _groupOf(link, 1))}</span><span class="dk-card-arrow" aria-hidden="true">→</span></h3>${pill}${bodyHtml}</a>`;
  }
  return `<div class="dk-card"${grp}><h3 class="dk-card-title">${_cardHeadingHtml(page, head)}</h3>${pill}${bodyHtml}</div>`;
}
function _cardFilters(page: Page, groups: readonly string[]): string {
  const filters = [`<button type="button" class="dk-filter-btn" data-filter="all" aria-pressed="true">${page.words.filterAll}</button>`,
    ...groups.map(group => `<button type="button" class="dk-filter-btn" data-filter="${_escAttr(group)}" aria-pressed="false">${_escAttr(group)}</button>`)];
  return `<div class="dk-filters" role="group" aria-label="${page.words.filterGroup}">${filters.join('')}</div>`;
}
function _renderCards(page: Page, { arg, inner }: Directive): string {
  const cls = arg.toLowerCase().split(/\s+/).includes('2') ? 'dk-cards dk-cards-2' : 'dk-cards';
  const { intro, sections } = _sectionsBySubheading(inner);
  const cards = sections.map(({ heading, lines }) => ({ ..._cardHeadAndTag(heading), lines }));
  const groups = [...new Set(cards.map(card => card.tag).filter(Boolean))];
  const html = cards.map(card => _renderCard(page, card)).join('');
  if (groups.length < 2) return `${page.renderBlocks(intro)}<div class="${cls}">${html}</div>`;
  const filters = _cardFilters(page, groups);
  return `${page.renderBlocks(intro)}<div data-filter-scope>${filters}<div class="${cls}">${html}</div></div>`;
}

export { _renderCards, _sectionsBySubheading, type Directive, type DirectiveRenderer };
