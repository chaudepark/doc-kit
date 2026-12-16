import { parseJs, readJs, type JsModule } from './js-ast.ts';

export interface JsStringLiteral {
  readonly text: string;
  readonly line: number;
}

const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const ENGLISH_WORDS = /(?<![\w$.#-])[A-Za-z][a-z']+ [a-z']{2,}(?![\w-])/;
const HTML_TAG = /<[!/]?[a-zA-Z][\w-]*(?:\s+[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?)*\s*\/?>/g;
const LIST_OF_NAMES = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+){19,}$/;

const templateText = (quasis: ReadonlyArray<{ readonly value: { readonly raw: string; readonly cooked: string | null } }>): string =>
  quasis.map(({ value }) => value.cooked ?? value.raw).join('{}');

function withLines(text: string, found: ReadonlyArray<{ readonly text: string; readonly start: number }>): JsStringLiteral[] {
  let line = 1;
  let counted = 0;
  return [...found]
    .sort((left, right) => left.start - right.start)
    .map(literal => {
      line += text.slice(counted, literal.start).split('\n').length - 1;
      counted = literal.start;
      return { text: literal.text, line };
    });
}

export function jsStringLiterals(module: JsModule): JsStringLiteral[] {
  const strings = module.nodes.strings.map(node => ({ text: node.value, start: node.start }));
  const templates = module.nodes.templates.map(node => ({ text: templateText(node.quasis), start: node.start }));
  return withLines(module.text, [...strings, ...templates]);
}

export const jsStringLiteralsOf = (file: string, source: string): JsStringLiteral[] => jsStringLiterals(parseJs(file, source));

const proseOf = (text: string): string => text.replaceAll('{}', '').replace(HTML_TAG, ' ');
const isEnglishProse = (text: string): boolean => !LIST_OF_NAMES.test(text) && ENGLISH_WORDS.test(proseOf(text));

export const isUserFacingText = (text: string): boolean => JAPANESE.test(text) || isEnglishProse(text);

export const userFacingLiterals = (file: string, allowed: readonly string[] = []): JsStringLiteral[] =>
  jsStringLiterals(readJs(file)).filter(({ text }) => isUserFacingText(text) && !allowed.includes(text));
