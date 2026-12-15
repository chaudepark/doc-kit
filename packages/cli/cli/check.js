import { unescapeHtml } from '../studio/js/compiler.ts';
import { NOT_AFTER_PY_WORD, NOT_BEFORE_PY_WORD, auditWcagCss, pyCodePointPrefix, pyIgnoreCase, pySplit, purpleColors } from './css.js';
import { cliText } from './lang.ts';
import { closeMatch } from './similar.ts';
import { PY_SPACE, pyStrip } from './text.ts';

const SPACE = `[${PY_SPACE}]`;

const STARTTAG_OPEN = /<[a-zA-Z]/y;
const ENDTAG_OPEN = /<\/[a-zA-Z]/y;
const COMMENT_CLOSE = /--!?>/g;
const COMMENT_ABRUPT_CLOSE = /-?>/y;
const TAG_NAME_TOLERANT = /([a-zA-Z][^\t\n\r\f />]*)(?:[\t\n\r\f ]|\/(?!>))*/y;
const ATTRIBUTE_TOLERANT =
  /((?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*)([\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?(?:[\t\n\r\f ]|\/(?!>))*/y;
const TAG_END =
  /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*)*>?/y;
const ATTRIBUTE_CHARACTER_REFERENCE = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)[;=]?/g;
const ENDS_A_CHARACTER_REFERENCE = /[\t\n\r\f ;]/g;
const CHARACTER_REFERENCE_LOOKBACK = 34;
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const ESCAPABLE_RAW_TEXT_ELEMENTS = new Set(['textarea', 'title']);
const WAIT_FOR_MORE_INPUT = -2;

function matchesAt(stickyPattern, text, index) {
  stickyPattern.lastIndex = index;
  return stickyPattern.test(text);
}

function endOfStickyMatch(stickyPattern, text, index) {
  stickyPattern.lastIndex = index;
  stickyPattern.test(text);
  return stickyPattern.lastIndex;
}

function isExactNamedReferenceWithSemicolon(name) {
  return unescapeHtml(`&${name};`) !== `${unescapeHtml(`&${name}`)};`;
}

function isExactNamedReferenceWithoutSemicolon(name) {
  return isExactNamedReferenceWithSemicolon(name) && unescapeHtml(`&${name}`) === unescapeHtml(`&${name};`);
}

function isUnescapedInAttributeValue(reference) {
  if (reference.startsWith('&#')) return true;
  if (reference.endsWith('=')) return false;
  if (reference.endsWith(';')) return isExactNamedReferenceWithSemicolon(reference.slice(1, -1));
  return isExactNamedReferenceWithoutSemicolon(reference.slice(1));
}

const unescapeAttributeValue = value =>
  value.replace(ATTRIBUTE_CHARACTER_REFERENCE, reference => (isUnescapedInAttributeValue(reference) ? unescapeHtml(reference) : reference));

const isQuotedWith = (value, quote) => value.slice(0, 1) === quote && value.slice(-1) === quote;

function attributeValue(valueIndicator, rawValue) {
  if (!valueIndicator) return null;
  const value = isQuotedWith(rawValue, "'") || isQuotedWith(rawValue, '"') ? rawValue.slice(1, -1) : rawValue;
  return value ? unescapeAttributeValue(value) : value;
}

export class PythonHtmlParser {
  constructor(handler) {
    this.handler = handler;
    this.rawdata = '';
    this.lineno = 1;
    this.clearRawTextMode();
  }

  feedAndClose(data) {
    this.rawdata = data;
    this.goahead(false);
    this.goahead(true);
  }

  setRawTextMode(element, escapable) {
    this.rawTextElement = element;
    this.escapable = escapable;
    this.rawTextEnd = new RegExp(`</${element}(?=[\\t\\n\\r\\f />])`, 'gi');
  }

  clearRawTextMode() {
    this.rawTextElement = null;
    this.escapable = true;
    this.rawTextEnd = null;
  }

  updatePosition(i, j) {
    if (i >= j) return j;
    for (let newline = this.rawdata.indexOf('\n', i); newline >= 0 && newline < j; newline = this.rawdata.indexOf('\n', newline + 1)) this.lineno += 1;
    return j;
  }

  goahead(end) {
    const n = this.rawdata.length;
    let i = 0;
    while (i < n) {
      const j = this.endOfText(i, n);
      if (j < 0) break;
      if (i < j) this.handleText(i, j);
      i = this.updatePosition(i, j);
      if (i === n) break;
      const k = this.parseMarkup(i, end);
      if (k < 0) break;
      i = this.updatePosition(i, k);
    }
    this.flushRemainingTextAtEnd(i, n, end);
  }

  flushRemainingTextAtEnd(i, n, end) {
    if (!end || i >= n) {
      this.rawdata = this.rawdata.slice(i);
      return;
    }
    this.handleText(i, n);
    this.updatePosition(i, n);
    this.rawdata = '';
  }

  handleText(i, j) {
    const text = this.rawdata.slice(i, j);
    this.handler.handleData(this.escapable ? unescapeHtml(text) : text);
  }

  endOfText(i, n) {
    if (this.rawTextElement === null) return this.endOfNormalText(i, n);
    if (this.rawTextElement === 'plaintext') return n;
    this.rawTextEnd.lastIndex = i;
    const match = this.rawTextEnd.exec(this.rawdata);
    return match ? match.index : -1;
  }

  endOfNormalText(i, n) {
    const lessThan = this.rawdata.indexOf('<', i);
    if (lessThan >= 0) return lessThan;
    return this.endsInsideCharacterReference(i, n) ? -1 : n;
  }

  endsInsideCharacterReference(i, n) {
    const ampersand = this.rawdata.lastIndexOf('&');
    if (ampersand < Math.max(i, n - CHARACTER_REFERENCE_LOOKBACK)) return false;
    ENDS_A_CHARACTER_REFERENCE.lastIndex = ampersand;
    return !ENDS_A_CHARACTER_REFERENCE.test(this.rawdata);
  }

  parseMarkup(i, end) {
    const k = this.parseMarkupAt(i, end);
    if (k >= 0) return k;
    if (k === WAIT_FOR_MORE_INPUT || !end) return -1;
    this.handleUnterminatedMarkupAtEnd(i);
    return this.rawdata.length;
  }

  parseMarkupAt(i, end) {
    const raw = this.rawdata;
    if (matchesAt(STARTTAG_OPEN, raw, i)) return this.parseStarttag(i);
    if (raw.startsWith('</', i)) return this.parseEndtag(i);
    if (raw.startsWith('<!--', i)) return this.parseComment(i);
    if (raw.startsWith('<?', i)) return this.parseProcessingInstruction(i);
    if (raw.startsWith('<!', i)) return this.parseHtmlDeclaration(i);
    return this.parseLoneLessThan(i, end);
  }

  parseLoneLessThan(i, end) {
    if (i + 1 >= this.rawdata.length && !end) return WAIT_FOR_MORE_INPUT;
    this.handler.handleData('<');
    return i + 1;
  }

  handleUnterminatedMarkupAtEnd(i) {
    if (this.rawdata.startsWith('</', i) && i + 2 === this.rawdata.length) this.handler.handleData('</');
  }

  parseHtmlDeclaration(i) {
    const raw = this.rawdata;
    if (raw.startsWith('<![CDATA[', i)) return this.endAfter(']]>', i + 9);
    if (raw.slice(i, i + 9).toLowerCase() === '<!doctype') return this.endAfter('>', i + 9);
    return this.parseBogusComment(i);
  }

  endAfter(terminator, from) {
    const at = this.rawdata.indexOf(terminator, from);
    return at < 0 ? -1 : at + terminator.length;
  }

  parseComment(i) {
    if (matchesAt(COMMENT_ABRUPT_CLOSE, this.rawdata, i + 4)) return COMMENT_ABRUPT_CLOSE.lastIndex;
    COMMENT_CLOSE.lastIndex = i + 4;
    const close = COMMENT_CLOSE.exec(this.rawdata);
    return close ? close.index + close[0].length : -1;
  }

  parseBogusComment(i) {
    return this.endAfter('>', i + 2);
  }

  parseProcessingInstruction(i) {
    return this.endAfter('>', i + 2);
  }

  checkForWholeStartTag(i) {
    const j = endOfStickyMatch(TAG_END, this.rawdata, i + 1);
    return this.rawdata[j - 1] === '>' ? j : -1;
  }

  parseAttributes(start, endpos) {
    const attrs = [];
    let k = start;
    for (let match = this.attributeBefore(k, endpos); match; match = this.attributeBefore(k, endpos)) {
      attrs.push([match[1].toLowerCase(), attributeValue(match[2], match[3])]);
      k = ATTRIBUTE_TOLERANT.lastIndex;
    }
    return { attrs, k };
  }

  attributeBefore(k, endpos) {
    if (k >= endpos) return null;
    ATTRIBUTE_TOLERANT.lastIndex = k;
    return ATTRIBUTE_TOLERANT.exec(this.rawdata);
  }

  parseStarttag(i) {
    const endpos = this.checkForWholeStartTag(i);
    if (endpos < 0) return endpos;
    TAG_NAME_TOLERANT.lastIndex = i + 1;
    const tag = TAG_NAME_TOLERANT.exec(this.rawdata)[1].toLowerCase();
    const { attrs, k } = this.parseAttributes(TAG_NAME_TOLERANT.lastIndex, endpos);
    const end = pyStrip(this.rawdata.slice(k, endpos));
    if (end !== '>' && end !== '/>') {
      this.handler.handleData(this.rawdata.slice(i, endpos));
      return endpos;
    }
    this.handleStarttag(tag, attrs, end.endsWith('/>'));
    return endpos;
  }

  handleStarttag(tag, attrs, isSelfClosing) {
    this.handler.handleStartTag(tag, attrs);
    if (isSelfClosing) {
      this.handler.handleEndTag(tag);
      return;
    }
    if (RAW_TEXT_ELEMENTS.has(tag)) this.setRawTextMode(tag, false);
    if (ESCAPABLE_RAW_TEXT_ELEMENTS.has(tag)) this.setRawTextMode(tag, true);
  }

  parseEndtag(i) {
    const raw = this.rawdata;
    if (raw.indexOf('>', i + 2) < 0) return -1;
    if (!matchesAt(ENDTAG_OPEN, raw, i)) return raw[i + 2] === '>' ? i + 3 : this.parseBogusComment(i);
    const j = endOfStickyMatch(TAG_END, raw, i + 2);
    if (raw[j - 1] !== '>') return -1;
    TAG_NAME_TOLERANT.lastIndex = i + 2;
    this.handler.handleEndTag(TAG_NAME_TOLERANT.exec(raw)[1].toLowerCase());
    this.clearRawTextMode();
    return j;
  }
}

const URL_IN_CSS = new RegExp(`${pyIgnoreCase('url')}\\(${SPACE}*(?:"([^"]*)"|'([^']*)'|([^)]*))${SPACE}*\\)`, 'gu');
const NETWORK_JS = new RegExp(
  `${NOT_AFTER_PY_WORD}(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)${SPACE}*\\(|${NOT_AFTER_PY_WORD}new${SPACE}+(?:XMLHttpRequest|WebSocket|EventSource)${NOT_BEFORE_PY_WORD}`,
  'u',
);
const SCRIPT_URL_SCHEME = new RegExp(`^(${pyIgnoreCase('javascript')}|${pyIgnoreCase('vbscript')}|${pyIgnoreCase('livescript')}):`, 'u');
const CONTROL_OR_SPACE_RUN = /[\x00-\x20]+/g;
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const IMPORT_AT_RULE = new RegExp(`@${pyIgnoreCase('import')}${NOT_BEFORE_PY_WORD}`, 'u');
const TAGS_THAT_FETCH_THEIR_HREF = new Set(['link', 'base', 'image', 'use', 'feimage']);
const SHOWN_LOCATIONS_PER_PROBLEM = 5;
const FETCH_ATTRS = new Set(['src', 'poster', 'background']);
const FORBIDDEN_TAGS = new Set(['iframe', 'frame', 'object', 'embed']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background']);

function isInternalUri(uri) {
  const u = pyStrip(uri).toLowerCase();
  return !u || u.startsWith('#') || u.startsWith('data:');
}

const cssUrlAddresses = css => [...css.matchAll(URL_IN_CSS)].map(match => match[1] || match[2] || match[3] || '');

const firstSrcsetWord = part => (pyStrip(part) ? pySplit(pyStrip(part))[0] : '');

const countExternalSrcsetCandidates = srcset => srcset.split(',').map(firstSrcsetWord).filter(url => url && !isInternalUri(url)).length;

const textWithoutWhitespaceRuns = (fragments, removedMark) => pySplit(fragments.join('').replaceAll(removedMark, '')).join(' ');

function attributesWithFirstOccurrenceWinning(attrs) {
  const attributes = new Map();
  for (const [name, value] of attrs.toReversed()) attributes.set(name, value);
  return attributes;
}

class PageInspector {
  constructor() {
    this.parser = new PythonHtmlParser(this);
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
    return cliText('cli.page.atLine', { what: message, line: this.parser.lineno });
  }

  handleStartTag(tag, attrs) {
    const attributes = attributesWithFirstOccurrenceWinning(attrs);
    const classes = new Set(pySplit(attributes.get('class') || ''));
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
    if (name === 'style' && cssUrlAddresses(value).some(address => !isInternalUri(address))) {
      this.externalFetches.push(this.located(`<${tag} style=url()>`));
      return;
    }
    if (name === 'srcset' || name === 'imagesrcset') this.externalFetches.push(...Array(countExternalSrcsetCandidates(value)).fill(location));
  }

  enterLink(tag) {
    if (tag !== 'a') return;
    if (this.openLinks) this.nestedLinks.push(this.located('<a> inside <a>'));
    this.openLinks += 1;
  }

  recordInternalLink(tag, attributes, classes) {
    if (tag !== 'a') return;
    const href = pyStrip(attributes.get('href') || '');
    if (!(href.startsWith('#') && href.length > 1)) return;
    this.internalLinks.push([href.slice(1), this.parser.lineno]);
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

  handleEndTag(tag) {
    if (tag === 'a') this.openLinks = Math.max(0, this.openLinks - 1);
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

  handleData(data) {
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
  if (expectedKit !== null && pyStrip(kitStyles[0]) !== pyStrip(expectedKit)) problems.push(cliText('cli.page.kitOutdated'));
  problems.push(...auditWcagCss(kitStyles[0]));
  return problems;
}

function styleElementProblems(css) {
  const withoutCssComments = css.replace(CSS_COMMENT, '');
  const problems = [];
  if (IMPORT_AT_RULE.test(withoutCssComments)) problems.push(cliText('cli.page.externalImport'));
  problems.push(
    ...cssUrlAddresses(withoutCssComments)
      .filter(address => !isInternalUri(address))
      .map(address => cliText('cli.page.externalUrl', { address: pyCodePointPrefix(address, 40) })),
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
  const inspector = new PageInspector();
  inspector.parser.feedAndClose(pageHtml);
  return [
    ...kitStylesheetProblems(inspector, expectedKit),
    ...inspector.styles.flatMap(([, css]) => styleElementProblems(css)),
    ...scriptProblems(inspector.scripts),
    ...forbiddenMarkupProblems(inspector),
    ...anchorProblems(inspector),
  ];
}
