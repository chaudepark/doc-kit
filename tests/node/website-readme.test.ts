import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { firstGroup } from './release-helpers.ts';
import { REPO, readRepoText } from './schemas/release-repo.ts';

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

const SITE = '_site/';
const SITE_LINK = /https:\/\/doc-kit\.app\/[^)\s]*/g;

function copiedIntoTheSite(command: readonly string[]): string[] {
  if (command[0] !== 'cp' || command.at(-1) !== SITE) return [];
  return command.slice(1, -1).map(source => path.basename(source));
}

function sitePages(): Set<string> {
  const site = spawnSync('make', ['--no-print-directory', '-n', 'site'], { cwd: REPO, encoding: 'utf-8' });
  assert.equal(site.status, 0, site.stderr);
  const commands = site.stdout.split('\n').map(line => line.split(/\s+/).filter(word => word !== ''));
  const written = commands.flatMap(command => command.filter(word => word.startsWith(SITE) && word.endsWith('.html')).map(word => word.slice(SITE.length)));
  return new Set([...commands.flatMap(copiedIntoTheSite), ...written]);
}

const pageOf = (link: string): string => decodeURIComponent(new URL(link).pathname.slice(1)) || 'index.html';

test('the readme links only to pages the site builds', () => {
  const pages = sitePages();
  assert.ok(pages.has('index.html') && pages.has('playground.html'), [...pages].join(' '));
  for (const readme of ['README.md', 'README.ja.md']) {
    const links = [...readRepoText(readme).matchAll(SITE_LINK)].map(([link]) => link);
    assert.ok(links.includes('https://doc-kit.app/'), `${readme} links to the site's front page`);
    for (const link of links) assert.ok(pages.has(pageOf(link)), `${readme} links to ${link}, which make site does not build`);
  }
});
