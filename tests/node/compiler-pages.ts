import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { pageAroundFragment } from '../../packages/cli/studio/js/compiler.ts';
import { REPO, dockit, temporaryDirectory } from './run.ts';

export const SRC_SAMPLE = `${REPO}/apps/web/sample.md`;

export const countOf = (text: string, needle: string): number => text.split(needle).length - 1;
export const readUtf8 = (file: string): string => fs.readFileSync(file, 'utf-8');

export function buildPage(name: string, markdown: string): string {
  const dir = temporaryDirectory('dockit-compiler-');
  const source = `${dir}/${name}.md`;
  const out = `${dir}/${name}.html`;
  fs.writeFileSync(source, markdown);
  const built = dockit(['html', source, '-o', out]);
  assert.equal(built.code, 0, built.stderr);
  return readUtf8(out);
}

export const wrapBody = (body: string, kit: string): string => pageAroundFragment(body, { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;
