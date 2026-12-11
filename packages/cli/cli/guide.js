import fs from 'node:fs';
import { cliLang } from './lang.js';

const GUIDE_BY_LANG = { ja: new URL('../docs/syntax.md', import.meta.url) };
const ENGLISH_GUIDE = new URL('../docs/syntax.en.md', import.meta.url);

export const guideFor = lang => (Object.hasOwn(GUIDE_BY_LANG, lang) ? GUIDE_BY_LANG[lang] : ENGLISH_GUIDE);

export const guideText = lang => fs.readFileSync(guideFor(lang), 'utf-8');

export function cmdGuide() {
  process.stdout.write(guideText(cliLang()));
  return 0;
}
