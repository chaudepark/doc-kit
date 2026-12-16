import { cssUrls } from './css.ts';
import type { Attributes } from './html-parser.ts';
import { cliText } from './lang.ts';

export interface StyleElement {
  readonly isKit: boolean;
  css: string;
}

interface ScriptElement {
  source: string;
}

export type InternalLink = readonly [target: string, line: number];
export type CardLink = readonly [target: string, title: string];

const SCRIPT_URL_SCHEME = /^(javascript|vbscript|livescript):/i;
const CONTROL_OR_SPACE_RUN = /[\u0000-\u001f ]+/g;
const HTML_SPACE_RUN = /[\t\n\f\r ]+/;
const TAGS_THAT_FETCH_THEIR_HREF: ReadonlySet<string> = new Set(['link', 'base', 'image', 'use', 'feimage']);
const FETCH_ATTRS: ReadonlySet<string> = new Set(['src', 'poster', 'background']);
const FORBIDDEN_TAGS: ReadonlySet<string> = new Set(['iframe', 'frame', 'object', 'embed']);
const URL_ATTRS: ReadonlySet<string> = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background']);

export function isInternalUri(uri: string): boolean {
  const lowered = uri.trim().toLowerCase();
  return !lowered || lowered.startsWith('#') || lowered.startsWith('data:');
}

const htmlWords = (text: string): string[] => text.split(HTML_SPACE_RUN).filter(word => word !== '');

const countExternalSrcsetCandidates = (srcset: string): number => srcset.split(',').map(part => htmlWords(part)[0] ?? '').filter(url => url && !isInternalUri(url)).length;

const textWithoutWhitespaceRuns = (fragments: readonly string[], removedMark: string): string => fragments.join('').replaceAll(removedMark, '').split(/\s+/).filter(Boolean).join(' ');

const isHrefTheTagFetches = (tag: string, name: string): boolean => (name === 'href' || name === 'xlink:href') && TAGS_THAT_FETCH_THEIR_HREF.has(tag);

function fetchesItsValue(tag: string, name: string, pointsOutside: boolean): boolean {
  if (name === 'ping') return true;
  const fetchesWhenPointingOutside = FETCH_ATTRS.has(name) || isHrefTheTagFetches(tag, name) || (name === 'action' && tag === 'form');
  return fetchesWhenPointingOutside && pointsOutside;
}

function lineCounter(text: string): (index: number) => number {
  let [line, counted] = [1, 0];
  return index => {
    for (let newline = text.indexOf('\n', counted); newline >= 0 && newline < index; newline = text.indexOf('\n', newline + 1)) line += 1;
    counted = Math.max(counted, index);
    return line;
  };
}

export class PageInspector {
  readonly styles: StyleElement[] = [];
  readonly scripts: ScriptElement[] = [];
  readonly ids = new Set<string>();
  readonly duplicateIds: string[] = [];
  readonly internalLinks: InternalLink[] = [];
  readonly inlineStyles: string[] = [];
  readonly externalFetches: string[] = [];
  readonly scriptMarkup: string[] = [];
  readonly cardLinks: CardLink[] = [];
  readonly nestedLinks: string[] = [];
  readonly viewHeadings = new Map<string, string>();
  readonly lineAt: (index: number) => number;
  line = 1;
  tagStart = -1;
  linkClosedAt: number | null = null;
  inStyle = false;
  inScript = false;
  inFigure = 0;
  openLinks = 0;
  cardTarget: string | null = null;
  capturesCardTitle = false;
  cardTitleText: string[] = [];
  viewId: string | null = null;
  capturesViewHeading = false;
  viewHeadingText: string[] = [];

  constructor(pageHtml: string) {
    this.lineAt = lineCounter(pageHtml);
  }

  located(message: string): string {
    return cliText('cli.page.atLine', { what: message, line: this.line });
  }

  onopentag(tag: string, attributes: Attributes, start: number): void {
    this.line = this.lineAt(start);
    this.tagStart = start;
    const classes: ReadonlySet<string> = new Set(htmlWords(attributes.get('class') || ''));
    this.recordElement(tag, attributes, classes);
    this.followLinksAndViews(tag, attributes, classes);
    this.enterStyleOrScript(tag, attributes);
  }

  recordElement(tag: string, attributes: Attributes, classes: ReadonlySet<string>): void {
    this.recordId(attributes);
    this.enterFigure(tag, classes);
    this.recordInlineStyle(tag, attributes);
    this.recordForbiddenTag(tag, attributes);
    for (const [name, value] of attributes) this.inspectAttribute(tag, name, value || '');
  }

  followLinksAndViews(tag: string, attributes: Attributes, classes: ReadonlySet<string>): void {
    this.recordInternalLink(tag, attributes, classes);
    this.enterLink(tag);
    this.startCardTitleCapture(classes);
    this.enterViewOrCaptureItsHeading(tag, attributes, classes);
  }

  recordId(attributes: Attributes): void {
    const elementId = attributes.get('id');
    if (!elementId) return;
    if (this.ids.has(elementId)) this.duplicateIds.push(this.located(elementId));
    this.ids.add(elementId);
  }

  enterFigure(tag: string, classes: ReadonlySet<string>): void {
    if (tag === 'figure' && (classes.has('dk-fig') || this.inFigure)) this.inFigure += 1;
  }

  recordInlineStyle(tag: string, attributes: Attributes): void {
    if (!this.inFigure && attributes.has('style')) this.inlineStyles.push(this.located(`<${tag} style=>`));
  }

  recordForbiddenTag(tag: string, attributes: Attributes): void {
    if (FORBIDDEN_TAGS.has(tag)) {
      this.externalFetches.push(this.located(`<${tag}>`));
      return;
    }
    if (tag === 'meta' && (attributes.get('http-equiv') || '').toLowerCase() === 'refresh') this.externalFetches.push(this.located('<meta http-equiv=refresh>'));
  }

  inspectAttribute(tag: string, name: string, value: string): void {
    const isEventHandler = name.startsWith('on');
    if (isEventHandler) this.scriptMarkup.push(this.located(`<${tag} ${name}=>`));
    if (!isEventHandler && URL_ATTRS.has(name) && this.recordScriptUrl(tag, name, value)) return;
    this.recordExternalFetchAttribute(tag, name, value);
  }

  recordScriptUrl(tag: string, name: string, value: string): boolean {
    const scheme = SCRIPT_URL_SCHEME.exec(value.replace(CONTROL_OR_SPACE_RUN, ''))?.[1];
    if (scheme === undefined) return false;
    this.scriptMarkup.push(this.located(`<${tag} ${name}=${scheme.toLowerCase()}:>`));
    return true;
  }

  recordExternalFetchAttribute(tag: string, name: string, value: string): void {
    const location = this.located(`<${tag} ${name}>`);
    if (fetchesItsValue(tag, name, !isInternalUri(value))) {
      this.externalFetches.push(location);
      return;
    }
    if (name === 'style' && cssUrls(value).some(address => !isInternalUri(address))) {
      this.externalFetches.push(this.located(`<${tag} style=url()>`));
      return;
    }
    if (name === 'srcset' || name === 'imagesrcset') this.externalFetches.push(...Array.from({ length: countExternalSrcsetCandidates(value) }, () => location));
  }

  enterLink(tag: string): void {
    if (tag !== 'a') return;
    if (this.openLinks || this.linkClosedAt === this.tagStart) this.nestedLinks.push(this.located('<a> inside <a>'));
    this.openLinks += 1;
  }

  leaveLink(implied: boolean, start: number): void {
    this.openLinks = Math.max(0, this.openLinks - 1);
    if (implied) this.linkClosedAt = start;
  }

  recordInternalLink(tag: string, attributes: Attributes, classes: ReadonlySet<string>): void {
    if (tag !== 'a') return;
    const href = (attributes.get('href') || '').trim();
    if (!(href.startsWith('#') && href.length > 1)) return;
    this.internalLinks.push([href.slice(1), this.line]);
    if (classes.has('dk-card')) this.cardTarget = href.slice(1);
  }

  startCardTitleCapture(classes: ReadonlySet<string>): void {
    if (!this.cardTarget || !classes.has('dk-card-title')) return;
    this.capturesCardTitle = true;
    this.cardTitleText = [];
  }

  enterViewOrCaptureItsHeading(tag: string, attributes: Attributes, classes: ReadonlySet<string>): void {
    const viewId = attributes.get('id');
    if (tag === 'section' && classes.has('dk-view') && viewId) {
      this.viewId = viewId;
      return;
    }
    if (!this.viewId || tag !== 'h2' || this.viewHeadings.has(this.viewId)) return;
    this.capturesViewHeading = true;
    this.viewHeadingText = [];
  }

  enterStyleOrScript(tag: string, attributes: Attributes): void {
    if (tag === 'style') {
      this.styles.push({ isKit: attributes.has('data-doc-kit'), css: '' });
      this.inStyle = true;
    }
    if (tag === 'script') {
      this.inScript = true;
      this.scripts.push({ source: '' });
    }
  }

  onclosetag(tag: string, implied: boolean, start: number): void {
    if (tag === 'a') this.leaveLink(implied, start);
    if (tag === 'script') this.inScript = false;
    if (tag === 'style') {
      this.inStyle = false;
      return;
    }
    this.leaveFigureCardOrView(tag);
  }

  leaveFigureCardOrView(tag: string): void {
    if (tag === 'figure' && this.inFigure) {
      this.inFigure -= 1;
      return;
    }
    if (tag === 'h3' && this.capturesCardTitle) {
      this.finishCardTitle();
      return;
    }
    this.leaveCardOrView(tag);
  }

  leaveCardOrView(tag: string): void {
    if (tag === 'a' && this.cardTarget) {
      this.cardTarget = null;
      return;
    }
    if (tag === 'h2' && this.capturesViewHeading) {
      this.finishViewHeading();
      return;
    }
    if (tag === 'section' && this.viewId) this.viewId = null;
  }

  finishCardTitle(): void {
    this.capturesCardTitle = false;
    const title = textWithoutWhitespaceRuns(this.cardTitleText, '→');
    if (this.cardTarget) this.cardLinks.push([this.cardTarget, title]);
  }

  finishViewHeading(): void {
    this.capturesViewHeading = false;
    if (this.viewId) this.viewHeadings.set(this.viewId, textWithoutWhitespaceRuns(this.viewHeadingText, '#'));
  }

  ontext(text: string): void {
    const script = this.inScript ? this.scripts.at(-1) : undefined;
    const style = this.inStyle ? this.styles.at(-1) : undefined;
    if (script) script.source += text;
    if (style) style.css += text;
    if (this.capturesCardTitle) this.cardTitleText.push(text);
    if (this.capturesViewHeading) this.viewHeadingText.push(text);
  }
}
