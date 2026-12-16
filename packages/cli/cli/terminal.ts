import readline from 'node:readline';
import { styleText } from 'node:util';
import { i18nText } from '../studio/js/i18n.ts';
import type { TextParams } from './lang.ts';

export class EndOfInput extends Error {}

export interface LineInput {
  readonly readLine: () => Promise<string>;
}

let stdinLineIterator: AsyncIterator<string> | null = null;

export const stdinLines: LineInput = {
  readLine: async () => {
    stdinLineIterator ??= readline.createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })[Symbol.asyncIterator]();
    process.stdin.resume();
    const next = await stdinLineIterator.next();
    process.stdin.pause();
    return next.done ? '' : `${next.value}\n`;
  },
};

export class Terminal {
  readonly input: LineInput;
  readonly output: NodeJS.WritableStream;
  readonly lang: string;

  constructor(input: LineInput, output: NodeJS.WritableStream, lang: string) {
    this.input = input;
    this.output = output;
    this.lang = lang;
  }

  text(key: string, params?: TextParams): string {
    return i18nText(this.lang, `cli.menu.${key}`, params);
  }

  say(text = '', bold = false): void {
    this.output.write((bold ? styleText('bold', text, { stream: this.output }) : text) + '\n');
  }

  async ask(prompt: string): Promise<string> {
    this.output.write(prompt);
    const line = await this.input.readLine();
    if (!line) {
      this.output.write('\n');
      throw new EndOfInput();
    }
    return line.trim();
  }
}

export const foldFullwidthDigitsAndCase = (text: string): string => text.normalize('NFKC').trim().toLowerCase();

const answersIn = (text: string): string[] => text.split(',').map(answer => answer.trim().toLowerCase());

export async function askYes(term: Terminal, question: string): Promise<boolean> {
  for (;;) {
    const answer = foldFullwidthDigitsAndCase(await term.ask(question));
    if (answer === '' || answersIn(term.text('yesAnswers')).includes(answer)) return true;
    if (answersIn(term.text('noAnswers')).includes(answer)) return false;
    term.say(term.text('yesNo'));
  }
}
