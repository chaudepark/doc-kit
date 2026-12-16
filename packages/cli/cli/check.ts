import { purpleColors } from './colors.ts';
import { cssUrls, importsAStylesheet } from './css.ts';
import { parseHtml } from './html-parser.ts';
import { cliText } from './lang.ts';
import { PageInspector, isInternalUri } from './page-inspector.ts';
import { closeMatch } from './similar.ts';
import { auditWcagCss } from './wcag.ts';

const NOT_AFTER_JS_NAME = '(?<![\\p{ID_Continue}$])';
const NOT_BEFORE_JS_NAME = '(?![\\p{ID_Continue}$])';
const NETWORK_JS = new RegExp(
  `${NOT_AFTER_JS_NAME}(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)\\s*\\(|${NOT_AFTER_JS_NAME}new\\s+(?:XMLHttpRequest|WebSocket|EventSource)${NOT_BEFORE_JS_NAME}`,
  'u',
);
const SHOWN_LOCATIONS_PER_PROBLEM = 5;
const SHOWN_ADDRESS_CHARACTERS = 40;

type LocatedProblem = readonly [key: string, locations: readonly string[]];

function kitStylesheetProblems(inspector: PageInspector, expectedKit: string | null): string[] {
  const [kitCss] = inspector.styles.filter(({ isKit }) => isKit).map(({ css }) => css);
  if (kitCss === undefined) return [cliText('cli.page.noKitStyle')];
  const problems: string[] = [];
  if (expectedKit !== null && kitCss.trim() !== expectedKit.trim()) problems.push(cliText('cli.page.kitOutdated'));
  problems.push(...auditWcagCss(kitCss));
  return problems;
}

const externalUrlProblems = (css: string): string[] => cssUrls(css)
  .filter(address => !isInternalUri(address))
  .map(address => cliText('cli.page.externalUrl', { address: [...address].slice(0, SHOWN_ADDRESS_CHARACTERS).join('') }));

function styleElementProblems(css: string): string[] {
  const problems: string[] = [];
  if (importsAStylesheet(css)) problems.push(cliText('cli.page.externalImport'));
  problems.push(...externalUrlProblems(css));
  const purple = purpleColors(css);
  if (purple.length) problems.push(cliText('cli.page.purple', { where: purple.slice(0, SHOWN_LOCATIONS_PER_PROBLEM).join(', ') }));
  return problems;
}

function networkCallProblems(source: string): string[] {
  const call = NETWORK_JS.exec(source);
  return call ? [cliText('cli.page.networkCall', { call: call[0] })] : [];
}

function forbiddenMarkupProblems(inspector: PageInspector): string[] {
  const reports: readonly LocatedProblem[] = [
    ['cli.page.inlineStyle', inspector.inlineStyles],
    ['cli.page.scriptMarkup', inspector.scriptMarkup],
    ['cli.page.externalFetch', inspector.externalFetches],
    ['cli.page.nestedLink', inspector.nestedLinks],
  ];
  return reports.filter(([, locations]) => locations.length).map(([key, locations]) => cliText(key, { where: locations.slice(0, SHOWN_LOCATIONS_PER_PROBLEM).join(', ') }));
}

function brokenLinkProblem(target: string, line: number, ids: readonly string[]): string {
  const closest = closeMatch(target, ids);
  if (closest === null) return cliText('cli.page.brokenLink', { target, line });
  return cliText('cli.page.brokenLinkClosest', { target, line, closest });
}

function cardHeadingProblems({ cardLinks, viewHeadings }: PageInspector): string[] {
  return cardLinks.flatMap(([target, cardTitle]) => {
    const view = viewHeadings.get(target);
    return view !== undefined && cardTitle !== view ? [cliText('cli.page.cardHeading', { card: cardTitle, target, view })] : [];
  });
}

function anchorProblems(inspector: PageInspector): string[] {
  const ids = [...inspector.ids];
  return [
    ...inspector.duplicateIds.map(duplicate => cliText('cli.page.duplicateId', { id: duplicate })),
    ...inspector.internalLinks.filter(([target]) => !inspector.ids.has(target)).map(([target, lineNumber]) => brokenLinkProblem(target, lineNumber, ids)),
    ...cardHeadingProblems(inspector),
  ];
}

export function checkPageHtml(pageHtml: string, expectedKit: string | null = null): string[] {
  const inspector = new PageInspector(pageHtml);
  parseHtml(pageHtml, inspector);
  return [
    ...kitStylesheetProblems(inspector, expectedKit),
    ...inspector.styles.flatMap(({ css }) => styleElementProblems(css)),
    ...inspector.scripts.flatMap(({ source }) => networkCallProblems(source)),
    ...forbiddenMarkupProblems(inspector),
    ...anchorProblems(inspector),
  ];
}
