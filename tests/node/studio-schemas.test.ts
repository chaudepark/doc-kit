import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { STUDIO_JS, listRepoFiles, readRepoText } from './desktop-helpers.ts';

const PAGE_SCHEMA = `${STUDIO_JS}/schemas/page.ts`;
const PAGE_ELEMENT_OVERLOAD = /^function pageElement\(id: ([^)]+)\): (HTML\w*Element);$/gm;
const TAG_OF_ELEMENT_TYPE: Readonly<Record<string, string>> = {
  HTMLButtonElement: 'button',
  HTMLIFrameElement: 'iframe',
  HTMLInputElement: 'input',
  HTMLScriptElement: 'script',
  HTMLTextAreaElement: 'textarea',
};
const TOP_LEVEL_LINE = /^\S.*$/gm;
const DECLARES_A_FUNCTION_OR_EXPORTS = /^(?:function |export \{|import \{|\})/;

type DeclaredElement = { readonly id: string; readonly elementType: string };

const declaredElements = (): DeclaredElement[] =>
  [...readRepoText(PAGE_SCHEMA).matchAll(PAGE_ELEMENT_OVERLOAD)].flatMap(([, ids = '', elementType = '']) =>
    [...ids.matchAll(/'([\w-]+)'/g)].map(([, id = '']) => ({ id, elementType })));

function tagsWithId(page: string, id: string): string[] {
  return [...page.matchAll(new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\sid="${id}"`, 'g'))].map(([, tag = '']) => tag);
}

test('the page schema types each Studio element by the tag index.html gives its id', () => {
  const page = readRepoText('packages/cli/studio/index.html');
  const declared = declaredElements();
  assert.ok(declared.length > 40, `${declared.length} elements declared`);
  for (const { id, elementType } of declared) {
    const tags = tagsWithId(page, id);
    assert.equal(tags.length, 1, `index.html has one element with id="${id}"`);
    const tag = TAG_OF_ELEMENT_TYPE[elementType];
    if (tag !== undefined) assert.equal(tags[0], tag, `#${id} is declared ${elementType}`);
  }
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
