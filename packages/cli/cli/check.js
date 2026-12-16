import { Parser } from '../vendor/htmlparser2/index.js';
import { auditWcagCss, cssUrls, importsAStylesheet, purpleColors } from './css.js';
import { cliText } from './lang.ts';
import { closeMatch } from './similar.ts';

export function parseHtml(html, handler) {
  const parser = new Parser({
    onopentag: (tag, attributes) => handler.onopentag?.(tag, new Map(Object.entries(attributes)), parser.startIndex),
    onclosetag: (tag, implied) => handler.onclosetag?.(tag, implied, parser.startIndex),
    ontext: text => handler.ontext?.(text),
  });
  parser.end(html);
}

function lineCounter(text) {
  let [line, counted] = [1, 0];
  return index => {
    for (let newline = text.indexOf('\n', counted); newline >= 0 && newline < index; newline = text.indexOf('\n', newline + 1)) line += 1;
    counted = Math.max(counted, index);
    return line;
  };
}

const NOT_AFTER_JS_NAME = '(?<![\\p{ID_Continue}$])';
const NOT_BEFORE_JS_NAME = '(?![\\p{ID_Continue}$])';
const NETWORK_JS = new RegExp(
  `${NOT_AFTER_JS_NAME}(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)\\s*\\(|${NOT_AFTER_JS_NAME}new\\s+(?:XMLHttpRequest|WebSocket|EventSource)${NOT_BEFORE_JS_NAME}`,
  'u',
);
const SCRIPT_URL_SCHEME = /^(javascript|vbscript|livescript):/i;
const CONTROL_OR_SPACE_RUN = /[\x00-\x20]+/g;
const HTML_SPACE_RUN = /[\t\n\f\r ]+/;
const TAGS_THAT_FETCH_THEIR_HREF = new Set(['link', 'base', 'image', 'use', 'feimage']);
const SHOWN_LOCATIONS_PER_PROBLEM = 5;
const SHOWN_ADDRESS_CHARACTERS = 40;
const FETCH_ATTRS = new Set(['src', 'poster', 'background']);
const FORBIDDEN_TAGS = new Set(['iframe', 'frame', 'object', 'embed']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background']);

function isInternalUri(uri) {
  const u = uri.trim().toLowerCase();
  return !u || u.startsWith('#') || u.startsWith('data:');
}

const htmlWords = text => text.split(HTML_SPACE_RUN).filter(word => word !== '');

const countExternalSrcsetCandidates = srcset => srcset.split(',').map(part => htmlWords(part)[0] ?? '').filter(url => url && !isInternalUri(url)).length;

const textWithoutWhitespaceRuns = (fragments, removedMark) => fragments.join('').replaceAll(removedMark, '').split(/\s+/).filter(Boolean).join(' ');

class PageInspector {
  constructor(pageHtml) {
    this.lineAt = lineCounter(pageHtml);
    this.line = 1;
    this.tagStart = -1;
    this.linkClosedAt = null;
    this.styles = [];
    this.inStyle = false;
    this.inScript = false;
    this.scripts = [];
    this.inFig = 0;
    this.ids = new Set();
    this.duplicateIds = [];
    this.internalLinks = [];
    this.inlineStyles = [];
    this.externalFetches = [];
    this.scriptMarkup = [];
    this.cardLinks = [];
    this.openLinks = 0;
    this.nestedLinks = [];
    this.viewHeadings = new Map();
    this.cardTarget = null;
    this.captureCard = false;
    this.cardBuf = [];
    this.viewId = null;
    this.captureH2 = false;
    this.h2Buf = [];
  }

  located(message) {
    return cliText('cli.page.atLine', { what: message, line: this.line });
  }

  onopentag(tag, attributes, start) {
    this.line = this.lineAt(start);
    this.tagStart = start;
    const classes = new Set(htmlWords(attributes.get('class') || ''));
    this.recordId(attributes);
    this.enterFigure(tag, classes);
    this.recordInlineStyle(tag, attributes);
    this.recordForbiddenTag(tag, attributes);
    for (const [name, value] of attributes) this.inspectAttribute(tag, name, value || '');
    this.recordInternalLink(tag, attributes, classes);
    this.enterLink(tag);
    this.startCardTitleCapture(classes);
    this.enterViewOrCaptureItsHeading(tag, attributes, classes);
    this.enterStyleOrScript(tag, attributes);
  }

  recordId(attributes) {
    const elementId = attributes.get('id');
    if (!elementId) return;
    if (this.ids.has(elementId)) this.duplicateIds.push(this.located(elementId));
    this.ids.add(elementId);
  }

  enterFigure(tag, classes) {
    if (tag === 'figure' && (classes.has('dk-fig') || this.inFig)) this.inFig += 1;
  }

  recordInlineStyle(tag, attributes) {
    if (!this.inFig && attributes.has('style')) this.inlineStyles.push(this.located(`<${tag} style=>`));
  }

  recordForbiddenTag(tag, attributes) {
    if (FORBIDDEN_TAGS.has(tag)) {
      this.externalFetches.push(this.located(`<${tag}>`));
      return;
    }
    if (tag === 'meta' && (attributes.get('http-equiv') || '').toLowerCase() === 'refresh') this.externalFetches.push(this.located('<meta http-equiv=refresh>'));
  }

  inspectAttribute(tag, name, value) {
    const isEventHandler = name.startsWith('on');
    if (isEventHandler) this.scriptMarkup.push(this.located(`<${tag} ${name}=>`));
    if (!isEventHandler && URL_ATTRS.has(name) && this.recordScriptUrl(tag, name, value)) return;
    this.recordExternalFetchAttribute(tag, name, value);
  }

  recordScriptUrl(tag, name, value) {
    const scheme = SCRIPT_URL_SCHEME.exec(value.replace(CONTROL_OR_SPACE_RUN, ''));
    if (!scheme) return false;
    this.scriptMarkup.push(this.located(`<${tag} ${name}=${scheme[1].toLowerCase()}:>`));
    return true;
  }

  recordExternalFetchAttribute(tag, name, value) {
    const location = this.located(`<${tag} ${name}>`);
    const pointsOutside = !isInternalUri(value);
    if (fetchesItsValue(tag, name, pointsOutside)) {
      this.externalFetches.push(location);
      return;
    }
    if (name === 'style' && cssUrls(value).some(address => !isInternalUri(address))) {
      this.externalFetches.push(this.located(`<${tag} style=url()>`));
      return;
    }
    if (name === 'srcset' || name === 'imagesrcset') this.externalFetches.push(...Array(countExternalSrcsetCandidates(value)).fill(location));
  }

  enterLink(tag) {
    if (tag !== 'a') return;
    if (this.openLinks || this.linkClosedAt === this.tagStart) this.nestedLinks.push(this.located('<a> inside <a>'));
    this.openLinks += 1;
  }

  leaveLink(implied, start) {
    this.openLinks = Math.max(0, this.openLinks - 1);
    if (implied) this.linkClosedAt = start;
  }

  recordInternalLink(tag, attributes, classes) {
    if (tag !== 'a') return;
    const href = (attributes.get('href') || '').trim();
    if (!(href.startsWith('#') && href.length > 1)) return;
    this.internalLinks.push([href.slice(1), this.line]);
    if (classes.has('dk-card')) this.cardTarget = href.slice(1);
  }

  startCardTitleCapture(classes) {
    if (!this.cardTarget || !classes.has('dk-card-title')) return;
    this.captureCard = true;
    this.cardBuf = [];
  }

  enterViewOrCaptureItsHeading(tag, attributes, classes) {
    if (tag === 'section' && classes.has('dk-view') && attributes.get('id')) {
      this.viewId = attributes.get('id');
      return;
    }
    if (!this.viewId || tag !== 'h2' || this.viewHeadings.has(this.viewId)) return;
    this.captureH2 = true;
    this.h2Buf = [];
  }

  enterStyleOrScript(tag, attributes) {
    if (tag === 'style') {
      this.styles.push([attributes.has('data-doc-kit'), '']);
      this.inStyle = true;
    }
    if (tag === 'script') {
      this.inScript = true;
      this.scripts.push('');
    }
  }

  onclosetag(tag, implied, start) {
    if (tag === 'a') this.leaveLink(implied, start);
    if (tag === 'script') this.inScript = false;
    if (tag === 'style') {
      this.inStyle = false;
      return;
    }
    this.leaveFigureCardOrView(tag);
  }

  leaveFigureCardOrView(tag) {
    if (tag === 'figure' && this.inFig) {
      this.inFig -= 1;
      return;
    }
    if (tag === 'h3' && this.captureCard) {
      this.finishCardTitle();
      return;
    }
    this.leaveCardOrView(tag);
  }

  leaveCardOrView(tag) {
    if (tag === 'a' && this.cardTarget) {
      this.cardTarget = null;
      return;
    }
    if (tag === 'h2' && this.captureH2) {
      this.finishViewHeading();
      return;
    }
    if (tag === 'section' && this.viewId) this.viewId = null;
  }

  finishCardTitle() {
    this.captureCard = false;
    const title = textWithoutWhitespaceRuns(this.cardBuf, '→');
    if (this.cardTarget) this.cardLinks.push([this.cardTarget, title]);
  }

  finishViewHeading() {
    this.captureH2 = false;
    if (this.viewId) this.viewHeadings.set(this.viewId, textWithoutWhitespaceRuns(this.h2Buf, '#'));
  }

  ontext(data) {
    if (this.inScript && this.scripts.length) this.scripts[this.scripts.length - 1] += data;
    if (this.inStyle && this.styles.length) this.styles[this.styles.length - 1][1] += data;
    if (this.captureCard) this.cardBuf.push(data);
    if (this.captureH2) this.h2Buf.push(data);
  }
}

const isHrefTheTagFetches = (tag, name) => (name === 'href' || name === 'xlink:href') && TAGS_THAT_FETCH_THEIR_HREF.has(tag);

function fetchesItsValue(tag, name, pointsOutside) {
  if (name === 'ping') return true;
  const fetchesWhenPointingOutside = FETCH_ATTRS.has(name) || isHrefTheTagFetches(tag, name) || (name === 'action' && tag === 'form');
  return fetchesWhenPointingOutside && pointsOutside;
}

function kitStylesheetProblems(inspector, expectedKit) {
  const kitStyles = inspector.styles.filter(([isKit]) => isKit).map(([, css]) => css);
  if (!kitStyles.length) return [cliText('cli.page.noKitStyle')];
  const problems = [];
  if (expectedKit !== null && kitStyles[0].trim() !== expectedKit.trim()) problems.push(cliText('cli.page.kitOutdated'));
  problems.push(...auditWcagCss(kitStyles[0]));
  return problems;
}

function styleElementProblems(css) {
  const problems = [];
  if (importsAStylesheet(css)) problems.push(cliText('cli.page.externalImport'));
  problems.push(
    ...cssUrls(css)
      .filter(address => !isInternalUri(address))
      .map(address => cliText('cli.page.externalUrl', { address: [...address].slice(0, SHOWN_ADDRESS_CHARACTERS).join('') })),
  );
  const purple = purpleColors(css);
  if (purple.length) problems.push(cliText('cli.page.purple', { where: purple.slice(0, SHOWN_LOCATIONS_PER_PROBLEM).join(', ') }));
  return problems;
}

const scriptProblems = scripts =>
  scripts
    .map(js => NETWORK_JS.exec(js))
    .filter(Boolean)
    .map(call => cliText('cli.page.networkCall', { call: call[0] }));

function forbiddenMarkupProblems(inspector) {
  const reports = [
    ['cli.page.inlineStyle', inspector.inlineStyles],
    ['cli.page.scriptMarkup', inspector.scriptMarkup],
    ['cli.page.externalFetch', inspector.externalFetches],
    ['cli.page.nestedLink', inspector.nestedLinks],
  ];
  return reports.filter(([, locations]) => locations.length).map(([key, locations]) => cliText(key, { where: locations.slice(0, SHOWN_LOCATIONS_PER_PROBLEM).join(', ') }));
}

function brokenLinkProblem(target, line, ids) {
  const closest = closeMatch(target, ids);
  if (closest === null) return cliText('cli.page.brokenLink', { target, line });
  return cliText('cli.page.brokenLinkClosest', { target, line, closest });
}

function anchorProblems(inspector) {
  const ids = [...inspector.ids];
  return [
    ...inspector.duplicateIds.map(duplicate => cliText('cli.page.duplicateId', { id: duplicate })),
    ...inspector.internalLinks.filter(([target]) => !inspector.ids.has(target)).map(([target, lineNo]) => brokenLinkProblem(target, lineNo, ids)),
    ...inspector.cardLinks
      .filter(([target, cardTitle]) => inspector.viewHeadings.has(target) && cardTitle !== inspector.viewHeadings.get(target))
      .map(([target, cardTitle]) => cliText('cli.page.cardHeading', { card: cardTitle, target, view: inspector.viewHeadings.get(target) })),
  ];
}

export function checkPageHtml(pageHtml, expectedKit = null) {
  const inspector = new PageInspector(pageHtml);
  parseHtml(pageHtml, inspector);
  return [
    ...kitStylesheetProblems(inspector, expectedKit),
    ...inspector.styles.flatMap(([, css]) => styleElementProblems(css)),
    ...scriptProblems(inspector.scripts),
    ...forbiddenMarkupProblems(inspector),
    ...anchorProblems(inspector),
  ];
}
