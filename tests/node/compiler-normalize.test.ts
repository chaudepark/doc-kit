import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInContext } from 'node:vm';
import type { Window } from 'happy-dom';
import { expect, test } from 'vitest';
import { compileMd, diagnoseMd, splitFrontmatter, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { digest, html5EntityNames, range, read, scratchDir } from './compiler-spec-support.ts';
import { REPO, dockit } from './run.ts';
import { readTextCatalog } from './schemas/i18n-catalogs.ts';
import { pageDataAt } from './schemas/page-data.ts';
import { liveRecord, textOf } from './schemas/studio-values.ts';
import { type Studio, withStudio } from './studio-dom.ts';

type Snippet = readonly [before: string, text: string, after: string];
type Case = readonly [name: string, input: string];

interface StudioTemplates {
  readonly presets: Readonly<Record<string, string>>;
  readonly snippets: Readonly<Record<string, Snippet>>;
}

const STUDIO_TEMPLATE = /^template\.studio\.([^.]+)$/;
const STUDIO_SNIPPET = /^template\.snippet\.([^.]+)$/;

function snippetParts(catalog: Readonly<Record<string, string>>, key: string): Snippet {
  const [before = '', after] = (catalog[key] ?? '').split('{text}');
  return [before, catalog[`${key}.text`] ?? '', after ?? ''];
}

function studioTemplatesOf(lang: string, catalog: Readonly<Record<string, string>>): { presets: [string, string][]; snippets: [string, Snippet][] } {
  const keys = Object.keys(catalog);
  return {
    presets: keys.filter(key => STUDIO_TEMPLATE.test(key)).map(key => [`${lang}_${STUDIO_TEMPLATE.exec(key)?.[1]}`, catalog[key] ?? '']),
    snippets: keys.filter(key => STUDIO_SNIPPET.test(key)).map(key => [`${lang}_${STUDIO_SNIPPET.exec(key)?.[1]}`, snippetParts(catalog, key)]),
  };
}

function studioTemplatesInEveryCatalog(): StudioTemplates {
  const catalogs = fs.readdirSync(`${REPO}/packages/cli/i18n`).filter(name => name.endsWith('.json'));
  const each = catalogs.map(file => studioTemplatesOf(file.slice(0, -'.json'.length), readTextCatalog(`${REPO}/packages/cli/i18n/${file}`)));
  return { presets: Object.fromEntries(each.flatMap(templates => templates.presets)), snippets: Object.fromEntries(each.flatMap(templates => templates.snippets)) };
}

const STRAY_COLONS: readonly Case[] = [
  ['stray_colons', ':::'],
  ['colons_space', '::: '],
  ['four_colons', '::::'],
  ['colons_num', ':::123'],
  ['colons_jp', ':::日本語'],
  ['colons_code', ':::`code`'],
  ['colons_dash', ':::-'],
  ['colons_bang', ':::!'],
  ['colons_brace', ':::{'],
  ['colons_colon_name', ':::tldr:'],
  ['para_stray_para', 'para\n:::\npara'],
  ['jp_stray_block', ':::日本語\nx\n:::'],
  ['extra_close', ':::info\nhello\n:::\n:::'],
  ['fence_swallows_open', '```\n:::info\n```\n:::\n'],
];
const STUDIO_FUNCTIONS_THAT_MUST_FINISH_WITHIN_250MS = ['diagnoseMd', 'compileMd'];

function everyPresetWithEverySnippetAtItsEnd({ presets, snippets }: StudioTemplates): Case[] {
  const snippetText = ([before, text, after]: Snippet): string => before + text + after;
  return Object.entries(presets).flatMap(([presetKey, markdown]) => {
    assert.ok(markdown.endsWith('\n'), `preset ${presetKey} must end with a trailing newline`);
    return Object.entries(snippets).flatMap(([snippetKey, snippet]): Case[] => [[`preset_${presetKey}_eof_${snippetKey}`, markdown + snippetText(snippet)], [`preset_${presetKey}_on_close_${snippetKey}`, markdown.trimEnd() + snippetText(snippet)]]);
  });
}

function runsWithin250ms(view: Window, call: string, [name, input]: Case): unknown {
  Object.assign(view, { __IN__: input });
  try {
    const result: unknown = runInContext(`${call}(__IN__)`, view, { timeout: 250 });
    return result;
  } catch (error) {
    throw new Error(`Studio JS ${call} failed/hung on case "${name}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

const bodyOf = (compiled: unknown): string => textOf(liveRecord(compiled, 'compileMd')['bodyHtml'], 'bodyHtml');

const studioFinishesOnEveryCase = (cases: readonly Case[]) => ({ view }: Studio): { p1: string; p2: string } => {
  for (const [name, input] of cases) for (const call of STUDIO_FUNCTIONS_THAT_MUST_FINISH_WITHIN_250MS) runsWithin250ms(view, call, [name, input]);
  return { p1: bodyOf(runsWithin250ms(view, 'compileMd', ['p1', 'para\n:::\npara'])), p2: bodyOf(runsWithin250ms(view, 'compileMd', ['p2', ':::日本語\nx\n:::'])) };
};

test('studio js compiler terminates and matches cli on stray colons', { tags: ['timing-budget'] }, async () => {
  const templates = studioTemplatesInEveryCatalog();
  assert.ok(Object.keys(templates.presets).length >= 6 && Object.keys(templates.snippets).length >= 32, 'every catalog holds the Studio templates and snippets');
  const cases = [...STRAY_COLONS, ...everyPresetWithEverySnippetAtItsEnd(templates)];
  const studioBodiesOfStrayColonParagraphs = await withStudio({}, studioFinishesOnEveryCase(cases));
  expect({ p1: studioBodiesOfStrayColonParagraphs.p1.trim(), p2: studioBodiesOfStrayColonParagraphs.p2.trim() }).toMatchSnapshot();
});

const BOM_BASE_MD = '---\ntitle: BOM Title\nlead: Summary line.\n---\n\n# Heading\n\nBody paragraph.\n\n:::warn Heads up\nCheck details.\n:::\n';
const EDGE_NUL_BOM = '\u0000﻿---\ntitle: Edge\n---\n# H\n';
const EDGE_DOUBLE_BOM = '﻿﻿# H\n';

const lineEndingVariants = (text: string): Record<string, string> => ({
  lf: text,
  crlf: text.replaceAll('\n', '\r\n'),
  cr: text.replaceAll('\n', '\r'),
  bom_lf: '﻿' + text,
  bom_crlf: '﻿' + text.replaceAll('\n', '\r\n'),
  bom_cr: '﻿' + text.replaceAll('\n', '\r'),
});

interface Reference {
  readonly meta: Readonly<Record<string, string>>;
  readonly page: ReturnType<typeof compileMd>;
}

function assertCompilesLikeTheLfVariant(name: string, text: string, reference: Reference): void {
  const compiled = compileMd(text);
  assert.deepEqual(splitFrontmatter(text).meta, reference.meta, `frontmatter mismatch for ${name}`);
  assert.equal(compiled.bodyHtml, reference.page.bodyHtml, `bodyHtml mismatch for ${name}`);
  assert.equal(compiled.header, reference.page.header, `header mismatch for ${name}`);
  for (const [leaked, why] of [['﻿', `BOM leaked into bodyHtml for ${name}`], ['\r', `CR leaked into bodyHtml for ${name}`], ['title: BOM Title', `frontmatter leaked in bodyHtml (${name})`]] as const) {
    assert.ok(!compiled.bodyHtml.includes(leaked), why);
  }
}

function assertEveryEntrypointNormalizesBomCrlfAndCrAlike(variants: Readonly<Record<string, string>>, diagVariants: Readonly<Record<string, string>>): void {
  const reference = { meta: splitFrontmatter(variants['lf'] ?? '').meta, page: compileMd(variants['lf'] ?? '') };
  assert.equal(reference.meta['title'], 'BOM Title');
  assert.equal(reference.meta['lead'], 'Summary line.');
  for (const [name, text] of Object.entries(variants)) assertCompilesLikeTheLfVariant(name, text, reference);
  const referenceDiagnosis = diagnoseMd(diagVariants['lf'] ?? '');
  for (const [name, text] of Object.entries(diagVariants)) assert.deepEqual(diagnoseMd(text), referenceDiagnosis, `diagnoseMd mismatch for ${name}`);
}

function assertStripsANulBeforeABomAndRepeatedLeadingBoms(): void {
  assert.equal(splitFrontmatter(EDGE_NUL_BOM).meta['title'], 'Edge');
  assert.ok(!compileMd(EDGE_NUL_BOM).bodyHtml.includes('title: Edge'), 'NUL+BOM frontmatter must not leak');
  const doubleBom = compileMd(EDGE_DOUBLE_BOM);
  assert.equal(doubleBom.title, 'H', 'repeated BOM must be stripped before H1');
  assert.ok(!doubleBom.header.includes('﻿') && !doubleBom.bodyHtml.includes('﻿'), 'repeated BOM must not leak');
  assert.ok(doubleBom.bodyHtml.includes('<h1'));
}

function assertDockitHtmlLeavesTheBomSourceBytesOnDiskUntouched(bomCrlfText: string): void {
  const dir = scratchDir();
  const rawBytes = Buffer.from(bomCrlfText, 'utf-8');
  assert.ok(rawBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
  fs.writeFileSync(`${dir}/bom.md`, rawBytes);
  const build = dockit(['html', `${dir}/bom.md`, '-o', `${dir}/bom.html`]);
  assert.equal(build.code, 0, build.stderr);
  const built = fs.readFileSync(`${dir}/bom.html`, 'utf-8');
  assert.ok(built.includes('<title>BOM Title</title>'));
  assert.ok(!built.includes('﻿'));
  assert.ok(fs.readFileSync(`${dir}/bom.md`).equals(rawBytes), 'dockit html must not modify source BOM bytes on disk');
}

test('bom crlf and cr normalization parity without mutating source', () => {
  const variants = lineEndingVariants(BOM_BASE_MD);
  const diagVariants = lineEndingVariants(read('apps/web/sample.md').replaceAll('\r\n', '\n'));
  assertEveryEntrypointNormalizesBomCrlfAndCrAlike(variants, diagVariants);
  assertStripsANulBeforeABomAndRepeatedLeadingBoms();
  assertDockitHtmlLeavesTheBomSourceBytesOnDiskUntouched(variants['bom_crlf'] ?? '');
  assert.deepEqual(variants, lineEndingVariants(BOM_BASE_MD), 'compiling must not alter the input strings');
  assert.ok(variants['bom_crlf']?.startsWith('﻿'), 'original BOM input must remain intact');
});

function codePointsAroundEveryEdge(): bigint[] {
  const bigRange = (from: number, until: number): bigint[] => range(from, until).map(BigInt);
  const planeEnds = range(1, 17).flatMap(plane => [0xfffdn, 0xfffen, 0xffffn].map(low => BigInt(plane) * 0x10000n + low));
  return [...bigRange(0x00, 0x200), ...bigRange(0xd7fe, 0xe001), ...bigRange(0xfdce, 0xfdf1), ...bigRange(0xfffc, 0x10002), ...planeEnds, 0x10ffffn, 0x110000n, 10n ** 30n];
}

function characterReferenceSamples(): Record<string, string[]> {
  const names = html5EntityNames();
  const legacy = names.filter(name => !name.endsWith(';'));
  const codePoints = codePointsAroundEveryEdge();
  return {
    'a&NAMEb': names.map(name => `a&${name}b`),
    '&NAME without its semicolon': names.map(name => `&${name.replace(/;+$/, '')}`),
    '&LEGACYxyz;': legacy.map(name => `&${name}xyz;`),
    '&LEGACY9=1': legacy.map(name => `&${name}9=1`),
    '&#DECIMAL;': codePoints.map(point => `&#${point};`),
    '&#DECIMAL': codePoints.map(point => `&#${point}`),
    '&#xhex;': codePoints.map(point => `&#x${point.toString(16)};`),
    '&#XHEXz': codePoints.map(point => `&#X${point.toString(16).toUpperCase()}z`),
  };
}

const OTHER_CHARACTER_REFERENCES = ['&#;', '&#x;', '&;', '& amp;', '&amp;amp;', '&&lt;;', '&' + 'a'.repeat(33) + ';', '&notin; &notit; &notin &ampx &AMPx; &copy2', '&\u{1d504};', '&' + '\u{1d504}'.repeat(32) + ';'];

const decodedAll = (samples: readonly string[]): string[] => samples.map(sample => unescapeHtml(sample));

test('studio js decodes every character reference as html unescape does issue 52', () => {
  const groups = Object.entries(characterReferenceSamples()).map(([group, samples]) => [group, { samples: samples.length, ...digest(JSON.stringify(decodedAll(samples))) }] as const);
  expect({
    groups: Object.fromEntries(groups),
    others: OTHER_CHARACTER_REFERENCES.map(sample => [sample, unescapeHtml(sample)]),
  }).toMatchSnapshot();
});

test('a search snippet decodes only the references the page text keeps in both compilers issue 52', () => {
  const markdown = '## Query\n\nOpen ?w=1&deg=90&copy=2 and Caf&eacute; &copy 2026 &amp; co.\n\n## Next\n\nx\n';
  const shownAs = 'Open ?w=1&deg=90&copy=2 and Café &copy 2026 & co.';
  const island = /<script id="dk-data" type="application\/json">([\s\S]*?)<\/script>/.exec(compileMd(markdown).fullHtml)?.[1] ?? '';
  const search = pageDataAt(island, ['search']);
  assert.equal(pageDataAt(island, ['search', 0, 'sub']), shownAs);
  assert.equal(pageDataAt(island, ['search', 0, 'q']), 'query ' + shownAs.toLowerCase());
  expect(search).toMatchSnapshot();
});
