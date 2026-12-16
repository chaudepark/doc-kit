import fs from 'node:fs';
import { type ComponentValue, type SimpleBlockNode, isCommentNode, isFunctionNode, isSimpleBlockNode, isTokenNode, parseListOfComponentValues, walk } from '../vendor/css-parser-algorithms/index.js';
import { type CSSToken, TokenType, tokenize } from '../vendor/css-tokenizer/index.js';
import { fail, readText } from './io.ts';
import { cliText } from './lang.ts';

export interface Declaration {
  readonly property: string;
  readonly value: readonly ComponentValue[];
}

interface BlockContents {
  readonly declarations: readonly Declaration[];
  readonly rules: readonly StyleRule[];
}

export interface StyleRule extends BlockContents {
  readonly atRules: readonly string[];
  readonly prelude: string;
}

interface Stylesheet {
  readonly tokens: readonly CSSToken[];
  readonly nodes: ComponentValue[];
  readonly contents: BlockContents;
}

const PARSED_STYLESHEETS_KEPT = 8;
const parsedStylesheets = new Map<string, Stylesheet>();

export const isTokenOf = (node: ComponentValue, type: TokenType): boolean => isTokenNode(node) && node.value[0] === type;
const ruleBlockOf = (node: ComponentValue): SimpleBlockNode | null => (isSimpleBlockNode(node) && node.startToken[0] === TokenType.OpenCurly ? node : null);
export const cssText = (nodes: readonly ComponentValue[]): string => nodes.filter(node => !isCommentNode(node)).join('').trim();

function declarationOf(nodes: readonly ComponentValue[]): Declaration | null {
  const colon = nodes.findIndex(node => isTokenOf(node, TokenType.Colon));
  if (colon < 1) return null;
  return { property: cssText(nodes.slice(0, colon)), value: nodes.slice(colon + 1) };
}

function nestedRules(prelude: string, block: SimpleBlockNode, atRules: readonly string[]): readonly StyleRule[] {
  if (prelude.startsWith('@')) return blockContents(block.value, [...atRules, prelude]).rules;
  return [{ atRules, prelude, ...blockContents(block.value, atRules) }];
}

function blockContents(nodes: readonly ComponentValue[], atRules: readonly string[] = []): BlockContents {
  const declarations: (Declaration | null)[] = [];
  const rules: StyleRule[] = [];
  let pending: ComponentValue[] = [];
  for (const node of nodes) {
    const block = ruleBlockOf(node);
    const endsDeclaration = isTokenOf(node, TokenType.Semicolon);
    if (block) rules.push(...nestedRules(cssText(pending), block, atRules));
    if (endsDeclaration) declarations.push(declarationOf(pending));
    if (block || endsDeclaration) pending = [];
    else pending.push(node);
  }
  return { declarations: [...declarations, declarationOf(pending)].filter(declaration => declaration !== null), rules };
}

function forgetTheOldestStylesheet(): void {
  const oldest = parsedStylesheets.keys().next();
  if (!oldest.done) parsedStylesheets.delete(oldest.value);
}

function stylesheetOf(css: string): Stylesheet {
  const parsed = parsedStylesheets.get(css);
  if (parsed) return parsed;
  const tokens = tokenize({ css });
  const nodes = parseListOfComponentValues(tokens);
  const sheet = { tokens: tokens.filter(token => token[0] !== TokenType.EOF), nodes, contents: blockContents(nodes) };
  if (parsedStylesheets.size >= PARSED_STYLESHEETS_KEPT) forgetTheOldestStylesheet();
  parsedStylesheets.set(css, sheet);
  return sheet;
}

const cssTokens = (css: string): readonly CSSToken[] => stylesheetOf(css).tokens;

const NO_SPACE_AROUND: ReadonlySet<TokenType> = new Set([TokenType.OpenCurly, TokenType.CloseCurly, TokenType.Semicolon, TokenType.Comma]);
const NO_SPACE_AROUND_DELIMS: ReadonlySet<string> = new Set(['>', '~']);
const MEDIA_QUERY_KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not']);

const takesNoSpaceNextToIt = (token: CSSToken | undefined): boolean => token === undefined || NO_SPACE_AROUND.has(token[0]) || (token[0] === TokenType.Delim && NO_SPACE_AROUND_DELIMS.has(token[4].value));

interface Neighbours {
  readonly previous: CSSToken | undefined;
  readonly next: CSSToken | undefined;
}

const neighboursIn = (tokens: readonly CSSToken[], index: number): Neighbours => ({ previous: tokens[index - 1], next: tokens[index + 1] });

function isDroppedSpace(token: CSSToken, { previous, next }: Neighbours): boolean {
  if (token[0] !== TokenType.Whitespace) return false;
  return previous === undefined || previous[0] === TokenType.Colon || takesNoSpaceNextToIt(previous) || takesNoSpaceNextToIt(next);
}

const isMediaQueryKeywordBeforeParen = (token: CSSToken, previous: CSSToken | undefined): boolean => token[0] === TokenType.Function && MEDIA_QUERY_KEYWORDS.has(token[4].value) && previous?.[0] !== TokenType.Colon;

function minifiedToken(token: CSSToken, { previous, next }: Neighbours): string {
  if (token[0] === TokenType.Whitespace) return ' ';
  if (token[0] === TokenType.Semicolon && next?.[0] === TokenType.CloseCurly) return '';
  if (token[0] === TokenType.Function && isMediaQueryKeywordBeforeParen(token, previous)) return `${token[4].value} (`;
  return token[1];
}

export function minifyCss(css: string): string {
  const withoutComments = cssTokens(css).filter(token => token[0] !== TokenType.Comment);
  const spaced = withoutComments.filter((token, index) => !(token[0] === TokenType.Whitespace && withoutComments[index + 1]?.[0] === TokenType.Whitespace));
  const tokens = spaced.filter((token, index) => !isDroppedSpace(token, neighboursIn(spaced, index)));
  return tokens
    .map((token, index) => minifiedToken(token, neighboursIn(tokens, index)))
    .join('')
    .trim();
}

const KIT_CSS_URL = new URL('../assets/kit.css', import.meta.url);
const SRC_CSS_URL = new URL('../src/kit.css', import.meta.url);

export function loadKitCss(): string {
  if (fs.existsSync(KIT_CSS_URL)) return readText(KIT_CSS_URL).trim();
  if (fs.existsSync(SRC_CSS_URL)) return minifyCss(readText(SRC_CSS_URL));
  throw fail(cliText('cli.css.kitMissing'));
}

const everyRule = ({ rules }: BlockContents): StyleRule[] => rules.flatMap(rule => [rule, ...everyRule(rule)]);

export const styleRules = (css: string): StyleRule[] => everyRule(stylesheetOf(css).contents);

export function everyDeclarationValue(css: string): ComponentValue[] {
  const top = stylesheetOf(css).contents;
  return [top, ...everyRule(top)].flatMap(({ declarations }) => declarations.flatMap(({ value }) => value));
}

function firstStringIn(nodes: readonly ComponentValue[]): string {
  for (const node of nodes) {
    if (isTokenNode(node) && node.value[0] === TokenType.String) return node.value[4].value;
  }
  return '';
}

function urlOf(node: ComponentValue): string | null {
  if (isTokenNode(node) && node.value[0] === TokenType.URL) return node.value[4].value;
  if (isFunctionNode(node) && node.getName().toLowerCase() === 'url') return firstStringIn(node.value);
  return null;
}

export function cssUrls(css: string): string[] {
  const urls: string[] = [];
  walk(stylesheetOf(css).nodes, ({ node }) => {
    const url = urlOf(node);
    if (url !== null) urls.push(url);
  });
  return urls;
}

export const importsAStylesheet = (css: string): boolean => cssTokens(css).some(token => token[0] === TokenType.AtKeyword && token[4].value.toLowerCase() === 'import');
