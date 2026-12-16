import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { STUDIO_JS, listRepoFiles, listRepoFilesDeep, readRepoText, repoPath } from './desktop-helpers.ts';
import { callsTo, readJs, stringValue, textOf, type CallNode, type JsModule } from './js-ast.ts';

const PAGE_SCHEMA = `${STUDIO_JS}/schemas/page.ts`;
const ID_ONLY = 1;
const TAG_AND_ID = 2;
const TOP_LEVEL_LINE = /^\S.*$/gm;
const DECLARES_A_FUNCTION_OR_EXPORTS = /^(?:function |export \{|import \{|\})/;

type RequestedElement = { readonly file: string; readonly tag: string | undefined; readonly id: string };

function literalArguments(module: JsModule, call: CallNode, count: number): string[] {
  const values = call.arguments.map(stringValue).filter(value => value !== undefined);
  assert.ok(call.arguments.length === count && values.length === count, `${module.file}: ${textOf(module, call)} looks up its element by a literal id, and a literal tag when it names one`);
  return values;
}

function requestedElements(file: string): RequestedElement[] {
  const module = readJs(repoPath(file));
  const plain = callsTo(module, 'pageElement').map(call => literalArguments(module, call, ID_ONLY));
  const tagged = callsTo(module, 'taggedPageElement').map(call => literalArguments(module, call, TAG_AND_ID));
  return [...plain.map(([id = '']) => ({ file, tag: undefined, id })), ...tagged.map(([tag, id = '']) => ({ file, tag, id }))];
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
