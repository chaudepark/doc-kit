import { _escAttr, _escDocText, _rawHtmlSafe, _rewriteLink, _unescapeHtml } from './compiler-escape.ts';
import { _imageHtml } from './compiler-image.ts';
import { _INLINE_HTML_KEPT_WHEN_SAFE, _plainPhText, _restorePh, _subLazyPairs } from './compiler-markup.ts';
import type { Page } from './compiler-page.ts';
import { _CODE_BREAK_RE, _CODE_SPAN_RE } from './compiler-table.ts';

type InlineStyle = { readonly linkGlossary: boolean; readonly codeHtml: (code: string) => string };
type InlineRun = { readonly page: Page; readonly style: InlineStyle; readonly held: string[]; readonly hold: (html: string) => string };
type InlineStep = (text: string, run: InlineRun) => string;
type TermButton = { readonly key: string; readonly label: string; readonly clean: string; readonly desc: string; readonly href: string };

const _LINK_DEST = String.raw`\(((?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"\n]*)")?\)`;
const _linkRe = (head: string, tail: string, flags = ''): RegExp => new RegExp(head + _LINK_DEST + tail, flags);
const _BLOCK_IMAGE_RE = _linkRe(String.raw`^!\[([^\]]*)\]`, '$');
const _CARD_LINK_HEADING_RE = _linkRe(String.raw`^\[([^\]]+)\]`, '$');
const _INLINE_IMAGE_RE = _linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g');
const _INLINE_BUTTON_RE = _linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(btn-primary|btn)\}`, 'g');
const _INLINE_LINK_RE = _linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g');
const _titleAttr = (title: string | undefined): string => (title ? ` title="${title}"` : '');

function _termButton(page: Page, term: TermButton): string {
  if (!(term.key in page.terms)) page.terms[term.key] = { title: term.clean, desc: term.desc, href: term.href };
  return `<button type="button" class="dk-term" data-term="${_escAttr(term.key)}" aria-label="${page.words.explainTerm(_escAttr(term.clean))}" aria-expanded="false">${term.label}<span class="dk-help" aria-hidden="true">?</span></button>`;
}
function _tipBalloon(run: InlineRun, label: string, desc: string): string {
  run.page.tipSeq++;
  return _termButton(run.page, { key: 'tip-' + run.page.tipSeq, label, clean: _plainPhText(label, run.held, 'I'), desc: _plainPhText(desc, run.held, 'I'), href: '' });
}
function _glossaryBalloonOnce(run: InlineRun, word: string): string {
  const item = run.page.byWord.get(word);
  if (!item || run.page.seenSec.has(item.id)) return word;
  run.page.seenSec.add(item.id);
  return run.hold(_termButton(run.page, { key: item.id, label: word, clean: word, desc: item.desc, href: '#' + item.id }));
}
function _linkGlossaryTerms(run: InlineRun, text: string, glossary: RegExp): string {
  return text.split(/(\u0000I\d+\u0000)/g).map((segment, position) => (
    position % 2 === 1 ? segment : segment.replace(glossary, word => _glossaryBalloonOnce(run, word))
  )).join('');
}
const _linkHref = (page: Page, url: string): string => _escAttr(_rewriteLink(_unescapeHtml(url.trim()), page.bookFiles));
const _buttonClass = (variant: string): string => (variant === 'btn-primary' ? 'dk-btn dk-btn-primary' : 'dk-btn');
const _inlineCodeHtml = (code: string): string => `<code>${_escAttr(code)}</code>`;
const _tableCodeHtml = (code: string): string => `<code>${_escAttr(code).replace(_CODE_BREAK_RE, '$1<wbr>')}</code>`;

const _stripNul: InlineStep = text => (text.includes('\u0000') ? text.replace(/\u0000/g, '') : text);
const _holdCode: InlineStep = (text, run) => (text.includes('`') ? text.replace(_CODE_SPAN_RE, (_: string, code: string) => run.hold(run.style.codeHtml(code))) : text);
const _holdSafeHtml: InlineStep = (text, run) => (text.includes('<') ? _subLazyPairs(text, _INLINE_HTML_KEPT_WHEN_SAFE, html => (_rawHtmlSafe(html) ? run.hold(html) : html)) : text);
const _escapeText: InlineStep = text => _escDocText(text);
const _holdRuby: InlineStep = (text, run) => (text.includes('{') ? text.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, (_: string, base: string, reading: string) => run.hold(`<ruby>${base}<rp>(</rp><rt>${reading}</rt><rp>)</rp></ruby>`)) : text);
const _holdKbd: InlineStep = (text, run) => (text.includes('[[') ? text.replace(/\[\[([^\[\]]+)\]\]/g, (_: string, key: string) => run.hold(`<kbd class="dk-kbd">${key}</kbd>`)) : text);
const _TIP_RE = /\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g;
const _holdTip: InlineStep = (text, run) => (text.includes('{tip=') ? text.replace(_TIP_RE, (_: string, ...groups: (string | undefined)[]) => run.hold(_tipBalloon(run, groups[0] ?? '', groups[1] || groups[2] || ''))) : text);
const _inlineImage = (run: InlineRun, alt: string, url: string): string => run.hold(_imageHtml(run.page, { alt: _plainPhText(alt, run.held, 'I'), target: _unescapeHtml(url.trim()), block: false }));
const _holdImage: InlineStep = (text, run) => (text.includes('![') ? text.replace(_INLINE_IMAGE_RE, (_: string, alt: string, url: string) => _inlineImage(run, alt, url)) : text);
const _buttonHtml = (run: InlineRun, link: readonly [string, string, string | undefined], variant: string): string => run.hold(`<a class="${_buttonClass(variant)}" href="${_linkHref(run.page, link[1])}"${_titleAttr(link[2])}>${link[0]}</a>`);
const _holdButton: InlineStep = (text, run) => (text.includes('{.btn') ? text.replace(_INLINE_BUTTON_RE, (_: string, ...groups: (string | undefined)[]) => _buttonHtml(run, [groups[0] ?? '', groups[1] ?? '', groups[2]], groups[3] ?? '')) : text);
const _holdBadge: InlineStep = (text, run) => (text.includes('{.badge}') ? text.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_: string, label: string) => run.hold(`<span class="dk-badge">${label}</span>`)) : text);
const _linkHtml = (run: InlineRun, [label, url, title]: readonly [string, string, string | undefined]): string => run.hold(`<a${label.trim() === url.trim() ? ' class="dk-url"' : ''} href="${_linkHref(run.page, url)}"${_titleAttr(title)}>${label}</a>`);
const _holdLink: InlineStep = (text, run) => (text.includes('](') ? text.replace(_INLINE_LINK_RE, (_: string, ...groups: (string | undefined)[]) => _linkHtml(run, [groups[0] ?? '', groups[1] ?? '', groups[2]])) : text);
const _holdGlossary: InlineStep = (text, run) => (run.style.linkGlossary && run.page.glossRe ? _linkGlossaryTerms(run, text, run.page.glossRe) : text);
const _hasDash = (text: string): boolean => text.includes('---') || text.includes('—');
const _holdDash: InlineStep = (text, run) => (_hasDash(text) ? text.replace(/(?:^|\s)(?:---|—)(?:\s|$)/g, () => run.hold('<span class="dk-dash" aria-hidden="true">—</span>')) : text);
const _enDash: InlineStep = text => (text.includes('--') ? text.replace(/(?<=\d)--(?=\d)/g, '–').replace(/\s--\s/g, ' – ') : text);
const _markText: InlineStep = text => (text.includes('==') ? text.replace(/==(.+?)==/g, '<mark class="dk-mark">$1</mark>') : text);
const _emphasis = (text: string): string => text.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
const _emphasize: InlineStep = text => (text.includes('*') ? _emphasis(text) : text);
const _strike: InlineStep = text => (text.includes('~~') ? text.replace(/~~(.+?)~~/g, '<del>$1</del>') : text);
const _INLINE_STEPS: readonly InlineStep[] = [_stripNul, _holdCode, _holdSafeHtml, _escapeText, _holdRuby, _holdKbd, _holdTip, _holdImage, _holdButton, _holdBadge, _holdLink, _holdGlossary, _holdDash, _enDash, _markText, _emphasize, _strike];

const _BODY_INLINE: InlineStyle = { linkGlossary: true, codeHtml: _inlineCodeHtml };
const _TITLE_INLINE: InlineStyle = { linkGlossary: false, codeHtml: _inlineCodeHtml };
const _TABLE_INLINE: InlineStyle = { linkGlossary: false, codeHtml: _tableCodeHtml };
function _inlineRun(page: Page, style: InlineStyle): InlineRun {
  const held: string[] = [];
  const hold = (html: string): string => {
    held.push(html);
    return `\u0000I${held.length - 1}\u0000`;
  };
  return { page, style, held, hold };
}
function _inline(page: Page, text: string, style: InlineStyle = _BODY_INLINE): string {
  const run = _inlineRun(page, style);
  let marked = text;
  for (const step of _INLINE_STEPS) marked = step(marked, run);
  return _restorePh(marked, run.held, 'I');
}
const _inlineTitle = (page: Page, text: string): string => _inline(page, text, _TITLE_INLINE);
const _tableCellHtml = (page: Page, text: string): string => _inline(page, text, _TABLE_INLINE);

export { _BLOCK_IMAGE_RE, _CARD_LINK_HEADING_RE, _inline, _inlineTitle, _tableCellHtml };
