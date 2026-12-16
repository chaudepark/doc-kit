import { isJapanese, pageAroundFragment } from '../studio/js/compiler.ts';
import { parseHtml } from './html-parser.ts';
import { CliExit, fail, readText } from './io.ts';
import { cliText } from './lang.ts';
import { ENHANCE_JS } from './page.ts';
import { baseName } from './paths.ts';

interface TitleCapture {
  inHeading: boolean;
  hidden: number;
  done: boolean;
  readonly text: string[];
}

const WHOLE_PAGE = /<!doctype[\t\n\f\r ]+html|<html[\t\n\f\r >]/i;
const HIDDEN_FROM_THE_TITLE: ReadonlySet<string> = new Set(['style', 'script', 'svg']);

function enterTag(title: TitleCapture, tag: string): void {
  if (HIDDEN_FROM_THE_TITLE.has(tag)) title.hidden += 1;
  if (tag === 'h1' && !title.hidden) title.inHeading = true;
}

function leaveTag(title: TitleCapture, tag: string): void {
  if (HIDDEN_FROM_THE_TITLE.has(tag)) title.hidden -= 1;
  if (tag === 'h1' && title.inHeading) title.done = true;
}

function fragmentTitle(body: string): string {
  const title: TitleCapture = { inHeading: false, hidden: 0, done: false, text: [] };
  parseHtml(body, {
    onopentag: tag => enterTag(title, tag),
    onclosetag: tag => leaveTag(title, tag),
    ontext: text => {
      if (title.inHeading && !title.hidden && !title.done) title.text.push(text);
    },
  });
  return title.text.join('').trim();
}

export function wrapFragment(src: string, kitCss: string): string {
  const body = readText(src);
  if (WHOLE_PAGE.test(body)) {
    process.stderr.write(cliText('cli.html.wholePage', { file: baseName(src) }) + '\n');
    throw new CliExit('', 2);
  }
  const title = fragmentTitle(body);
  if (!title) throw fail(cliText('cli.html.noTitle', { file: baseName(src) }));
  return pageAroundFragment(body.trim(), { title, lang: isJapanese(body) ? 'ja' : 'en' }, { kitCss, kitJs: ENHANCE_JS }).fullHtml;
}
