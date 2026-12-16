import assert from 'node:assert/strict';
import { beforeAll, describe, expect, test } from 'vitest';
import { compileMd, diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { NESTING_LIMITS_OF_THE_PYTHON_COMPILER, countOf, digest, range } from './compiler-spec-support.ts';

type Compiled = ReturnType<typeof compileMd>;
type NestingInput = readonly [markdown: string, warnings: readonly string[]];

const { MAX_NESTING_DEPTH, NESTING_TOO_DEEP_WARNING } = NESTING_LIMITS_OF_THE_PYTHON_COMPILER;
const LINEAR_N = 20000;
const LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND = 4 * LINEAR_N;
const BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME = 3.0;
const twoLinesOf = (unit: string): string => unit.repeat(LINEAR_N) + '\n' + unit.repeat(LINEAR_N);
const REPEATED_TAGS: Readonly<Record<string, string>> = {
  blockquote: '<blockquote>',
  'a-href': '<a href="u">',
  strong: '<strong>',
  'b': '<b>',
  em: '<em>',
  'i': '<i>',
  code: '<code>',
  script: '<script>',
  style: '<style>',
  nav: '<nav>',
  footer: '<footer>',
  body: '<body>',
  h1: '<h1>',
  h6: '<h6>',
  pre: '<pre>',
  'img-without-a-tag-end': '<img ',
  'div-without-a-tag-end': '<div ',
  'p-without-a-tag-end': '<p ',
  'a-without-a-tag-end': '<a href="u" ',
};

function nestedPerLine(): Record<string, string> {
  return {
    'nested-blockquote-one-level-per-line': range(1, Math.floor(LINEAR_N / 20)).map(depth => '>'.repeat(depth) + ' x').join('\n'),
    'nested-details': ':::details t\n'.repeat(LINEAR_N) + 'x\n' + ':::\n'.repeat(LINEAR_N),
    'nested-details-never-closed': ':::details t\n'.repeat(LINEAR_N) + 'x',
    'nested-blockquote-in-details': ':::details t\n> '.repeat(LINEAR_N) + 'x',
    'nested-list-one-level-per-line': range(0, Math.floor(LINEAR_N / 20)).map(depth => ' '.repeat(depth) + '- x').join('\n'),
    'nested-list-through-blank-lines': range(0, Math.floor(LINEAR_N / 20)).map(depth => '  '.repeat(depth) + '1. x').join('\n\n'),
  };
}

function unclosedRepeatsAndDeepNesting(): Record<string, string> {
  return {
    cdata: '<![CDATA['.repeat(LINEAR_N),
    'kbd-two-lines': twoLinesOf('[['),
    bracket: twoLinesOf('['),
    image: twoLinesOf('!['),
    footnote: twoLinesOf('[^'),
    'image-no-alt': twoLinesOf('![]('),
    'list-of-brackets': '- ['.repeat(LINEAR_N),
    anchor: '<a href="'.repeat(LINEAR_N),
    'nested-blockquote-one-line': '> '.repeat(LINEAR_N) + 'x',
    ...nestedPerLine(),
  };
}

function unclosedAndRepeatedTags(): Record<string, string> {
  const long = LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND;
  const inputs: Record<string, string> = {};
  for (const tag of ['span', 'kbd', 'ruby', 'table', 'li']) {
    const unclosed = `<${tag}>`.repeat(long);
    inputs[`unclosed-${tag}`] = unclosed;
    inputs[`unclosed-${tag}-around-one-closer`] = unclosed + `</${tag}>` + unclosed;
  }
  for (const [name, repeated] of Object.entries(REPEATED_TAGS)) inputs[`tags-${name}`] = repeated.repeat(long);
  for (const name of ['blockquote', 'strong', 'script']) inputs[`tags-${name}-around-one-closer`] = (inputs[`tags-${name}`] ?? '') + '</' + (REPEATED_TAGS[name] ?? '').slice(1) + (inputs[`tags-${name}`] ?? '');
  return inputs;
}

const CONTAINERS: Readonly<Record<string, readonly [string, string, string]>> = {
  'li-in-a-list': ['<ul>', '<li>', '</ul>'],
  'tr-in-a-table': ['<table>', '<tr>', '</table>'],
  'td-in-a-table-row': ['<table><tr>', '<td>', '</tr></table>'],
  'tag-starts-in-a-heading': ['<h1>', '<x ', '</h1>'],
};
const NESTED: Readonly<Record<string, readonly [string, string]>> = { 'ul-li': ['<ul><li>', '</li></ul>'], 'ol-li-with-text': ['<ol><li>x', '</li></ol>'] };

function repeatedTagsInsideAContainer(): Record<string, string> {
  const long = LONG_ENOUGH_THAT_STUDIO_QUADRATIC_TIME_MISSES_THE_BOUND;
  const inputs: Record<string, string> = {};
  for (const [name, [start, repeated, end]] of Object.entries(CONTAINERS)) inputs[`tags-${name}`] = start + repeated.repeat(long) + end;
  for (const [name, [opener, closer]] of Object.entries(NESTED)) inputs[`tags-nested-${name}`] = opener.repeat(long) + closer.repeat(long);
  return inputs;
}

function secondsToRun(run: (source: string) => unknown, argument: string): number {
  const started = performance.now();
  run(argument);
  return (performance.now() - started) / 1000;
}

test('unclosed repeats and deep nesting compile in linear time in both compilers issues 110 113', { tags: ['timing-budget'] }, () => {
  const inputs = { ...unclosedRepeatsAndDeepNesting(), ...unclosedAndRepeatedTags(), ...repeatedTagsInsideAContainer() };
  const seconds = Object.entries(inputs).flatMap(([name, source]) => [
    [`studio compile ${name}`, secondsToRun(compileMd, source)] as const,
    [`studio doctor ${name}`, secondsToRun(diagnoseMd, source)] as const,
  ]);
  const slow = seconds.filter(([, took]) => took > BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME).map(([key, took]) => [key, Math.round(took * 100) / 100] as const);
  assert.deepEqual(Object.fromEntries(slow), {}, `seconds per input over the ${BOUND_S_GENEROUS_FOR_SLOW_MACHINES_YET_FAR_BELOW_QUADRATIC_TIME}s bound (n=${LINEAR_N})`);
});

const nestedList = ([marker, indentStep]: readonly [string, number], levels: number, between = '\n'): string => range(0, levels).map(level => ' '.repeat(indentStep * level) + `${marker} item ${level}`).join(between);

function nestedLists(listLevels: number, tooDeep: readonly string[]): Record<string, NestingInput> {
  const cap = MAX_NESTING_DEPTH;
  const continued = range(0, listLevels).map(level => ' '.repeat(2 * level) + `- item ${level}\n` + ' '.repeat(2 * level + 2) + `more ${level}`).join('\n');
  const inBlockquotes = '> '.repeat(cap - 1);
  return {
    'bullet-list': [nestedList(['-', 1], listLevels) + '\n\nafter the list', tooDeep],
    'bullet-list-at-the-cap': [nestedList(['-', 2], cap), []],
    'ordered-list': [nestedList(['1.', 3], listLevels), tooDeep],
    'list-nested-through-blank-lines': [nestedList(['-', 2], listLevels, '\n\n'), tooDeep],
    'list-with-continuation-lines': [continued, tooDeep],
    'list-in-blockquotes': [inBlockquotes + '- x\n' + inBlockquotes + '  - y\n' + inBlockquotes + '    - z', tooDeep],
    'list-in-blockquotes-at-the-cap': [inBlockquotes + '- x', []],
    'list-in-steps': [':::steps\n' + nestedList(['1.', 3], cap + 5) + '\n:::', tooDeep],
  };
}

function deepNestingInputs(): Record<string, NestingInput> {
  const cap = MAX_NESTING_DEPTH;
  const tooDeep = [NESTING_TOO_DEEP_WARNING];
  const deep = 3000;
  const blockquoteInDetails = [...range(0, cap).map(level => '> '.repeat(level) + ':::details t'), '> '.repeat(cap) + 'x', ...range(0, cap).reverse().map(level => '> '.repeat(level) + ':::')].join('\n');
  return {
    blockquote: ['> '.repeat(deep) + 'x <b>&', tooDeep],
    'blockquote-at-the-cap': ['> '.repeat(cap) + 'x', []],
    details: [':::details t\n'.repeat(deep) + 'x\n' + ':::\n'.repeat(deep), tooDeep],
    'details-at-the-cap': [':::details t\n'.repeat(cap) + 'x\n' + ':::\n'.repeat(cap), []],
    note: [':::note\n'.repeat(deep) + 'x\n' + ':::\n'.repeat(deep), tooDeep],
    'blockquote-in-details': [blockquoteInDetails, tooDeep],
    ...nestedLists(1000, tooDeep),
  };
}

function assertTheListIsCapped(name: string, body: string): void {
  assert.equal(countOf(body, '<ul>'), MAX_NESTING_DEPTH, name);
  assert.ok(body.includes(`<p>- item ${MAX_NESTING_DEPTH}\n`), name);
}

function assertTheCappedBodies(bodies: ReadonlyMap<string, string>): void {
  const cap = MAX_NESTING_DEPTH;
  const body = (name: string): string => bodies.get(name) ?? '';
  assert.equal(countOf(body('blockquote'), '<blockquote>'), cap);
  assert.ok(body('blockquote').endsWith('&gt; x &lt;b&gt;&amp;</p>' + '</blockquote>'.repeat(cap)), body('blockquote').slice(-300));
  assert.equal(countOf(body('details'), '<details'), cap);
  assert.ok(body('details').includes('<p>:::details t\n:::details t\n'));
  for (const name of ['bullet-list', 'list-nested-through-blank-lines', 'list-with-continuation-lines']) assertTheListIsCapped(name, body(name));
  assert.ok(body('bullet-list').endsWith('</ul>\n<p>after the list</p>'));
  assert.equal(countOf(body('ordered-list'), '<ol>'), cap);
}

function assertTheDeepNestingGoldenAndCaps(studio: ReadonlyMap<string, Compiled>): void {
  const outputs = [...studio].map(([name, compiled]) => [name, { body: digest(compiled.bodyHtml), warnings: compiled.warnings }] as const);
  expect(Object.fromEntries(outputs)).toMatchSnapshot();
  assertTheCappedBodies(new Map([...studio].map(([name, compiled]) => [name, compiled.bodyHtml])));
}

const messagesOf = (compiled: Compiled | undefined): string[] | undefined => compiled?.warnings.map(warning => warning.message);

describe('deep nesting is capped with a warning and both compilers give the same output issues 113 123', () => {
  const inputs = deepNestingInputs();
  const studio = new Map<string, Compiled>();
  beforeAll(() => {
    for (const [name, [markdown]] of Object.entries(inputs)) studio.set(name, compileMd(markdown));
  });
  for (const [name, [, expectedWarnings]] of Object.entries(inputs)) {
    test(name, () => assert.deepEqual(messagesOf(studio.get(name)), expectedWarnings));
  }
  test('the bodies and warnings are the recorded ones, and each kind is capped', () => assertTheDeepNestingGoldenAndCaps(studio));
});
