import { Parser } from '../vendor/htmlparser2/index.js';

export type Attributes = ReadonlyMap<string, string>;

export interface HtmlHandler {
  readonly onopentag?: (tag: string, attributes: Attributes, start: number) => void;
  readonly onclosetag?: (tag: string, implied: boolean, start: number) => void;
  readonly ontext?: (text: string) => void;
}

export function parseHtml(html: string, handler: HtmlHandler): void {
  const parser: Parser = new Parser({
    onopentag: (tag, attributes) => handler.onopentag?.(tag, new Map(Object.entries(attributes)), parser.startIndex),
    onclosetag: (tag, implied) => handler.onclosetag?.(tag, implied, parser.startIndex),
    ontext: text => handler.ontext?.(text),
  });
  parser.end(html);
}
