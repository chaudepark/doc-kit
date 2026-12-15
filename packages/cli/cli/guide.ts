import fs from 'node:fs';
import { cliLang } from './lang.ts';

const GUIDE_BY_LANG: ReadonlyMap<string, URL> = new Map([['ja', new URL('../docs/syntax.md', import.meta.url)]]);
const ENGLISH_GUIDE = new URL('../docs/syntax.en.md', import.meta.url);

export const guideFor = (lang: string): URL => GUIDE_BY_LANG.get(lang) ?? ENGLISH_GUIDE;

export const guideText = (lang: string): string => fs.readFileSync(guideFor(lang), 'utf-8');

export function cmdGuide(): number {
  process.stdout.write(guideText(cliLang()));
  return 0;
}
