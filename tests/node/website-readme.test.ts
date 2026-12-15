import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstGroup, makeTarget } from './release-helpers.ts';
import { readRepoText } from './schemas/release-repo.ts';

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function unescapeEntity(entity: string, name: string): string {
  const code = /^#(x?)([\da-f]+)$/i.exec(name);
  if (code === null) return NAMED_ENTITIES[name] ?? entity;
  return String.fromCodePoint(Number.parseInt(code[2] ?? '', code[1] === '' ? 10 : 16));
}

const unescapeHtml = (text: string): string => text.replace(/&(#?\w+);/g, unescapeEntity);

test('the website prompt is the readme prompt', () => {
  const prompt = firstGroup(/```text\n([\s\S]*?)\n```/, readRepoText('README.md'));
  const shown = firstGroup(/<pre id="ai-prompt">([\s\S]*?)<\/pre>/, readRepoText('apps/web/index.html'));
  assert.equal(unescapeHtml(shown), prompt, "the site copies the README's agent prompt; change both together");
});

test('the readme links only to pages the site builds', () => {
  const site = makeTarget(readRepoText('Makefile'), 'site');
  for (const readme of ['README.md', 'README.ja.md']) {
    const pages = [...readRepoText(readme).matchAll(/https:\/\/doc-kit\.app\/([^)\s]*)/g)].map(([, page = '']) => page);
    for (const page of pages) assert.ok(site.includes(`_site/${page}`), `${readme} links to doc-kit.app/${page}, which make site does not build`);
  }
});
