import assert from 'node:assert/strict';
import { expect, test } from 'vitest';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { collapseWhitespaceBetweenTagsOnly, read, readCorpus } from './compiler-spec-support.ts';

interface FlowBox {
  readonly cls: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

type Point = readonly number[];

const FLOW_FEATURES: Readonly<Record<string, string>> = {
  'edge label -[label]->': 'class="dk-flow-edge-lbl"',
  'highlighted *Node*': 'class="dk-flow-box-hi"',
  'subtitle Node (sub)': 'class="dk-flow-sub"',
};
const FLOW_SPELLINGS: Readonly<Record<string, RegExp>> = { '-[label]->': /`-\[[^\]`]+\]->`/, '→': /`→`/, '*Node*': /`\*[^`*]+\*`/, 'Node (sub)': /`[^`(]+ \([^`)]+\)`/ };

function flowExampleOf(doc: string, text: string): string {
  const section = /^### [^\n]*`:::flow`[^\n]*\n([\s\S]*?)(?=^#{2,3} )/m.exec(text);
  assert.ok(section, `${doc} has a :::flow section`);
  const undocumented = Object.entries(FLOW_SPELLINGS).filter(([, spelling]) => !spelling.test(section[1] ?? '')).map(([name]) => name);
  assert.deepEqual(undocumented, [], `${doc} does not show these :::flow spellings`);
  const found = /^```markdown\n(:::flow [^\n]*\n[\s\S]*?^:::\n)/m.exec(section[1] ?? '');
  assert.ok(found, `${doc} has a :::flow example`);
  return found[1] ?? '';
}

function assertTheFlowExampleDrawsEveryFeature(doc: string, body: string): void {
  const missing = Object.entries(FLOW_FEATURES).filter(([, drawn]) => !body.includes(drawn)).map(([feature]) => feature);
  assert.deepEqual(missing, [], `the :::flow example of ${doc} does not show these`);
  const rows = new Set([...body.matchAll(/<rect class="dk-flow-box(?:-hi)?" x="[0-9.]+" y="([0-9.]+)"/g)].map(([, top]) => top));
  assert.ok(rows.size >= 2, `the :::flow example of ${doc} has a second row, joined with →`);
}

test('the syntax guides show every flow feature and their example draws alike in both compilers issue 122', () => {
  const guides = ['docs/syntax.en.md', 'docs/syntax.md'];
  for (const doc of guides) assertTheFlowExampleDrawsEveryFeature(doc, compileMd(flowExampleOf(doc, read(doc))).bodyHtml);
  const collapsed = guides.map(doc => [doc, collapseWhitespaceBetweenTagsOnly(compileMd(flowExampleOf(doc, readCorpus(doc))).bodyHtml)] as const);
  expect(Object.fromEntries(collapsed)).toMatchSnapshot();
});

const HEADING_ANCHOR_EXAMPLE = /^\| `(#{2,6} [^`|]+)` \| `#([^`|]+)` \|$/gm;
const headingAnchorExamplesOf = (doc: string): { heading: string; anchor: string }[] => [...read(doc).matchAll(HEADING_ANCHOR_EXAMPLE)].map(([, heading = '', anchor = '']) => ({ heading, anchor }));
const idOfTheHeading = (heading: string): string | undefined => /<h[2-6] id="([^"]*)"/.exec(compileMd(`# Page\n\n${heading}\n`).bodyHtml)?.[1];

test('the syntax guides say how a heading becomes its anchor and the compiler gives those anchors issue 143', () => {
  for (const doc of ['docs/syntax.en.md', 'docs/syntax.md']) {
    const examples = headingAnchorExamplesOf(doc);
    assert.equal(examples.length, 3, `${doc} shows three heading → anchor examples`);
    assert.ok(examples.some(({ heading }) => /\(\d{4}-\d{2}-\d{2}\)/.test(heading)), `${doc} shows a heading with a date in parentheses`);
    assert.ok(examples.some(({ heading }) => /[぀-ヿ一-鿿]/.test(heading)), `${doc} shows a Japanese heading`);
    const untrue = examples.filter(({ heading, anchor }) => idOfTheHeading(heading) !== anchor).map(({ heading, anchor }) => `${heading} → #${anchor}, but the compiler gives #${idOfTheHeading(heading)}`);
    assert.deepEqual(untrue, [], `${doc} states anchors the compiler does not give`);
  }
});

const flowOf = (lines: string): string => compileMd(`:::flow\n${lines}\n:::\n`).bodyHtml;
const flowLabelsOf = (body: string): string[] => [...body.matchAll(/<text class="dk-flow-label"[^>]*>([^<]*)<\/text>/g)].map(([, label = '']) => label);
const flowBoxesOf = (body: string): FlowBox[] => [...body.matchAll(/<rect class="(dk-flow-box(?:-hi)?)" x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)"/g)]
  .map(([, cls = '', left, top, width]) => ({ cls, left: Number(left), top: Number(top), width: Number(width) }));
function flowBoxOf(body: string, label: string): FlowBox {
  const box = flowBoxesOf(body)[flowLabelsOf(body).indexOf(label)];
  assert.ok(box, `the flow draws a box for ${label}`);
  return box;
}
const pointsOf = (text: string): Point[] => text.trim().split(/\s+/).map(point => point.split(',').map(Number));
const flowEdgeEndsOf = (body: string): Point[] => [...body.matchAll(/<polyline class="dk-flow-edge" points="([^"]+)"/g)].map(([, points = '']) => pointsOf(points).at(-1) ?? []);
const flowArrowTipsOf = (body: string): Point[] => [...body.matchAll(/<polygon class="dk-flow-arrow" points="([^"]+)"/g)].map(([, points = '']) => pointsOf(points)[1] ?? []);
const FLOW_SHARED_NODE_EXAMPLES: Readonly<Record<string, string>> = {
  'shared node': 'Web -> API -> DB\nBatch -> API',
  cycle: 'A -> B\nB -> A',
  'cycle with labels': 'A -[ask]-> B\nB -[answer]-> A',
  'cycle on one line': 'Plan -> Build -> Check -> Plan',
  'sub and accent': 'Web -> *API (v2)* -> DB\nBatch -> API',
  'edge to a node two columns on': 'A -> B -> C -> D\nA -> D',
  'self loop': 'Retry -[again]-> Retry -> Done',
  'repeated pair': 'A -[x]-> B\nA -[y]-> B\nA -> B',
};
const example = (name: string): string => FLOW_SHARED_NODE_EXAMPLES[name] ?? '';

test('flow boxes with the same label are one node and the arrows of every line meet there issue 141', () => {
  const body = flowOf(example('shared node'));
  assert.deepEqual(flowLabelsOf(body).toSorted(), ['API', 'Batch', 'DB', 'Web'], 'one API box');
  const api = flowBoxOf(body, 'API');
  const intoApi = flowEdgeEndsOf(body).filter(([left, top]) => left === api.left - 8 && top === api.top + 27);
  assert.equal(intoApi.length, 2, 'the arrows from Web and from Batch both end at the one API box');
  assert.equal(flowEdgeEndsOf(body).length, 3, 'Web -> API, API -> DB and Batch -> API');
  assert.ok(flowArrowTipsOf(body).some(([left, top]) => left === api.left && top === api.top + 27), 'an arrowhead touches the API box');
  assert.equal(flowOf(example('shared node')), body, 'the layout is deterministic');
});

function assertACycleOnOneLineClosesTheLoop(): void {
  const loop = flowOf(example('cycle on one line'));
  assert.deepEqual(flowLabelsOf(loop), ['Plan', 'Build', 'Check'], 'a label repeated on one line closes the loop');
  assert.equal(flowArrowTipsOf(loop).length, 3);
}

test('a flow cycle draws both arrows between the same two boxes issue 141', () => {
  const body = flowOf(example('cycle'));
  assert.deepEqual(flowLabelsOf(body), ['A', 'B']);
  const first = flowBoxOf(body, 'A');
  const second = flowBoxOf(body, 'B');
  const tips = flowArrowTipsOf(body);
  assert.equal(tips.length, 2);
  assert.ok(tips.some(([left]) => left === second.left), 'A -> B points into B from the left');
  assert.ok(tips.some(([left]) => left === first.left + first.width), 'B -> A points back into A from the right');
  assert.equal(new Set(tips.map(([, top]) => top)).size, 2, 'the two arrows do not overlap');
  assertACycleOnOneLineClosesTheLoop();
});

test('a shared flow node keeps its (sub) and *accent* from any line issue 141', () => {
  for (const lines of [example('sub and accent'), 'Batch -> API\nWeb -> *API (v2)* -> DB']) {
    const body = flowOf(lines);
    assert.deepEqual(flowLabelsOf(body).filter(label => label === 'API'), ['API'], lines);
    assert.equal(flowBoxOf(body, 'API').cls, 'dk-flow-box-hi', lines);
    assert.deepEqual([...body.matchAll(/<text class="dk-flow-sub"[^>]*>([^<]*)</g)].map(([, sub]) => sub), ['v2'], lines);
  }
});

test('a flow whose labels never repeat keeps one row of boxes per line issue 141', () => {
  const body = flowOf('Web -> API\nBatch -> DB');
  assert.deepEqual(flowBoxesOf(body).map(({ left, top }) => [left, top]), [[16, 16], [180, 16], [16, 94], [180, 94]]);
  assert.doesNotMatch(body, /<polyline/);
});

test('shared flow nodes draw as their golden records issue 141', () => {
  const drawn = Object.fromEntries(Object.entries(FLOW_SHARED_NODE_EXAMPLES).map(([name, lines]) => [name, flowOf(lines)] as const));
  expect(drawn).toMatchSnapshot();
});

const flowNamesOf = (body: string): string[] => [...body.matchAll(/<svg role="img" aria-labelledby="([^"]+)" viewBox="[^"]+" width="\d+" height="\d+"><title id="([^"]+)">([^<]*)<\/title><desc id="([^"]+)">([^<]*)<\/desc>/g)]
  .map(([, labelledBy = '', titleId = '', title = '', descId = '', desc = '']) => (labelledBy === `${titleId} ${descId}` ? `${titleId} ${title}: ${desc}` : `${labelledBy} names neither ${titleId} nor ${descId}`));

test('a flow svg is one image whose title and description say its boxes and arrows in words issue 170', () => {
  const body = compileMd('# Page\n\n:::flow Sign in\nUser -> *API (v2)* -[token]-> DB\nDB → Log & audit\n:::\n\n:::flow\nA -> B\nB -[again]-> A\n:::\n').bodyHtml;
  assert.deepEqual(flowNamesOf(body), ['dk-flow-1.t Flow diagram: User → API, v2 (token) → DB; DB → Log &amp; audit', 'dk-flow-2.t Flow diagram: A → B; B (again) → A']);
  assert.equal(new Set(body.match(/ id="[^"]+"/g)).size, 4, 'each flow has its own two ids');
  assert.ok(body.includes('<figure class="dk-flow"><svg role="img"'), 'the figure is not a second image around the svg');
  assert.ok(body.includes('</svg><figcaption>Sign in</figcaption></figure>'), 'the caption names the figure');
  assert.deepEqual(flowNamesOf(compileMd('# 図\n\nこれは図です。\n\n:::flow\n入力 -> 出力\n:::\n').bodyHtml), ['dk-flow-1.t フロー図: 入力 → 出力']);
});
