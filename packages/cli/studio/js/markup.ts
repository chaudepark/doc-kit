const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

class Markup {
  readonly #text: string;

  private constructor(text: string) {
    this.#text = text;
  }

  static fromTemplate(texts: TemplateStringsArray, parts: readonly unknown[]): Markup {
    return new Markup(texts.reduce((markup, text, index) => `${markup}${markupOf(parts[index - 1])}${text}`));
  }

  static textOf(part: unknown): string {
    return part instanceof Markup ? part.#text : esc(String(part));
  }
}

function markupOf(part: unknown): string {
  return Array.isArray(part) ? part.map(markupOf).join('') : Markup.textOf(part);
}

const html = (texts: TemplateStringsArray, ...parts: readonly unknown[]): Markup => Markup.fromTemplate(texts, parts);
const unwrapMarkup = (markup: Markup): string => Markup.textOf(markup);

export { esc, html, unwrapMarkup };
export type { Markup };
