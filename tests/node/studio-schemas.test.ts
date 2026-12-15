import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { STUDIO_JS, listRepoFiles, listRepoFilesDeep, readRepoText } from './desktop-helpers.ts';

const PAGE_SCHEMA = `${STUDIO_JS}/schemas/page.ts`;
const ELEMENT_LOOKUP = /\b(?:taggedPageElement\('([a-z][a-z0-9]*)', |pageElement\()'([\w-]+)'\)/g;
const ANY_ELEMENT_LOOKUP = /\b(?:taggedPageElement|pageElement)\(/g;
const TOP_LEVEL_LINE = /^\S.*$/gm;
const DECLARES_A_FUNCTION_OR_EXPORTS = /^(?:function |export \{|import \{|\})/;

type RequestedElement = { readonly file: string; readonly tag: string | undefined; readonly id: string };

function requestedElements(file: string): RequestedElement[] {
  const source = readRepoText(file);
  const requested = [...source.matchAll(ELEMENT_LOOKUP)].map(([, tag, id = '']) => ({ file, tag, id }));
  assert.equal(requested.length, (source.match(ANY_ELEMENT_LOOKUP) ?? []).length, `${file} looks up each element by a literal id, and a literal tag when it names one`);
  return requested;
}

function tagsWithId(page: string, id: string): string[] {
  return [...page.matchAll(new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\sid="${id}"`, 'g'))].map(([, tag = '']) => tag);
}

function assertThePageGivesTheTag(page: string, { file, tag, id }: RequestedElement): void {
  const tags = tagsWithId(page, id);
  assert.equal(tags.length, 1, `index.html has one element with id="${id}" (${file})`);
  if (tag === undefined) return;
  assert.equal(tags[0], tag, `${file} looks up #${id} as a <${tag}>`);
  assert.doesNotMatch(page, new RegExp(`\\sname="${id}"`), `no element is named "${id}", so namedItem finds #${id} by its id`);
}

test('the page schema types each Studio element by the tag index.html gives its id', () => {
  const page = readRepoText('packages/cli/studio/index.html');
  const requested = listRepoFilesDeep(STUDIO_JS, /\.[jt]s$/).filter(file => file !== PAGE_SCHEMA).flatMap(requestedElements);
  assert.ok(new Set(requested.map(({ id }) => id)).size > 40, `${requested.length} elements looked up`);
  assert.ok(requested.filter(({ tag }) => tag !== undefined).length >= 14, 'the elements read as a button, input, textarea, iframe or script name their tag');
  for (const element of requested) assertThePageGivesTheTag(page, element);
});

test('a studio schema module declares only functions, so it can load after the module that first calls it and twice in one test harness', () => {
  const schemas = listRepoFiles(`${STUDIO_JS}/schemas`, /\.ts$/);
  assert.ok(schemas.length >= 3, schemas.join(', '));
  for (const rel of schemas) {
    const topLevel = stripTypeScriptTypes(readRepoText(rel)).match(TOP_LEVEL_LINE) ?? [];
    assert.deepEqual(topLevel.filter(line => !DECLARES_A_FUNCTION_OR_EXPORTS.test(line)), [], rel);
  }
  assert.match(readRepoText(`${STUDIO_JS}/manifest.json`), /"state\.js",\s*(?:"schemas\/[\w-]+\.js",\s*)+"language\.js"/, 'the schema modules load right after state.js, whose top level calls them');
});
