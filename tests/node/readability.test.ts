import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { type Finding, diagnoseMd, newDocumentTemplate } from '../../packages/cli/studio/js/compiler.ts';
import { RUNBOOK_MD, assertDockitFails } from './gate-fixtures.ts';
import { dockit, temporaryDirectory } from './run.ts';

const findingsOf = (raw: string): readonly Finding[] => diagnoseMd(raw).findings;
const codes = (raw: string): string[] => findingsOf(raw).map(finding => finding.code);
const repeated = (count: number, line: (index: number) => string, joiner = '\n'): string => Array.from({ length: count }, (_unused, index) => line(index)).join(joiner);

function assertTheCleanFilePasses(src: string): void {
  const clean = dockit(['check', src]);
  assert.equal(clean.code, 0, clean.stderr);
  assert.match(clean.stdout, /^dockit check: good\.md — no findings in [\d.]+ms\n$/);
}

function assertEveryFindingCarriesItsLine(): void {
  const bad = diagnoseMd('# Bad\n\n#### Skipped\n\n' + 'Very long unformatted sentence without breaks. '.repeat(25) + '\n\n![](img.png)\n');
  assert.deepEqual(Object.keys(bad), ['findings'], 'no score and no grade: findings only');
  assert.deepEqual(bad.findings.map(finding => [finding.code, finding.line]), [['summary', 1], ['heading', 3], ['paragraph', 5], ['alt', 7]], 'every finding carries its source line');
  assert.deepEqual(bad.findings[1], { code: 'heading', line: 3, from: 1, to: 4, text: 'Skipped' });
  assert.deepEqual(findingsOf('---\nbadge: x\nlead: y\n---\n\n# Bad\n\n#### Skipped\n').map(finding => finding.line), [8], 'lines count from the top of the file, frontmatter included');
}

function assertAFileWithFindingsFailsTheCheck(dir: string, src: string): void {
  const badFile = `${dir}/bad.md`;
  fs.writeFileSync(badFile, '# Bad\n\n#### Skipped\n\n![](img.png)\n');
  const bad = dockit(['check', badFile]);
  assert.equal(bad.code, 1, 'dockit check fails while any finding remains');
  assert.equal(dockit(['check', src, badFile]).code, 1, 'one file with findings fails the whole check');
  const printed = bad.stdout.split('\n').map(line => /^\S*bad\.md:(\d+): \S/.exec(line)).filter(found => found !== null);
  assert.deepEqual(printed.map(found => found[1]), ['3', '5'], bad.stdout);
  assert.ok(!/Score|\/100/.test(bad.stdout), bad.stdout);
}

function assertTheSummaryHeadingAndSectionRules(): void {
  const longLines = repeated(30, index => `- Short bullet item number ${index} with clear text.`);
  assert.deepEqual(findingsOf(`# Doc\n\n## Details\n\n${longLines}\n`).filter(finding => finding.code === 'summary'), [{ code: 'summary', line: 1 }], 'over 900 weighted chars without a lead or :::tldr; the finding points at the title');
  assert.ok(!codes(`---\nlead: Clear summary.\n---\n\n# Doc\n\n## Details\n\n${longLines}\n`).includes('summary'));
  assert.deepEqual(codes('# Title\n\n### Skipped\n'), ['heading'], 'h1 followed by h3 skips a level');
  const inWidgets = codes('# Title\n\n:::picker Choose\n### Option A\nBody\n:::\n\n:::cards 2\n### Card A\nBody\n:::\n');
  assert.ok(!inWidgets.includes('heading'), '### inside :::picker / :::cards is not a skipped level');
  const unstructured = repeated(55, index => `Short paragraph ${index} with plain prose text here.`, '\n\n');
  const sections = findingsOf(`---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n${unstructured}\n\n## Next\n`);
  assert.deepEqual(sections.filter(finding => finding.code === 'section').map(finding => [finding.line, finding.title]), [[7, 'LongSec']], 'over 1800 weighted chars before the next heading with no list, table or directive');
}

function assertTheParagraphAndAltRules(): void {
  const wall = 'One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.';
  assert.deepEqual(codes(`# Title\n\n${wall}\n`), ['paragraph'], 'a paragraph of 5 sentences is a wall of text');
  assert.deepEqual(findingsOf(`# Title\n\n${wall}\n\nShort.\n\n${wall}\n`).map(finding => finding.line), [3, 7], 'each wall of text is its own finding');
  assert.deepEqual(codes('# Title\n\n![](img.png)\n'), ['alt'], 'an image needs alt text');
  assert.deepEqual(findingsOf('# Title\n\n![Architecture diagram](img.png)\n'), []);
}

function assertTheGlossaryAndDepthRules(): void {
  assert.deepEqual(findingsOf('# Title\n\nIntro.\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n'), [{ code: 'glossary', line: 5, terms: [{ term: 'XYZQ', count: 3 }], glossaryLine: null }], 'an acronym used 3 times needs a definition');
  assert.deepEqual(findingsOf('# Title\n\nUse HTML first, HTML second, and HTML third.\n'), [], 'a common acronym needs no definition');
  assert.deepEqual(findingsOf('# Title\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n\n:::glossary\n- XYZQ: Custom term.\n:::\n'), [], 'an acronym in :::glossary is defined');
  const bigBullets = repeated(80, index => `- Structured item ${String(index).padStart(2, '0')} describing a clear step in the workflow.`);
  assert.deepEqual(findingsOf(`---\nlead: Long guide.\n---\n\n# Guide\n\nIntro.\n\n## Steps\n\n${bigBullets}\n`).filter(finding => finding.code === 'depth'), [{ code: 'depth', line: 9, title: 'Steps' }], 'over 3600 weighted chars without :::deep points at the longest section');
  assert.ok(!codes(`---\nlead: Long guide.\n---\n\n# Guide\n\n## Steps\n\n${bigBullets}\n\n:::deep Spec\nDetail.\n:::\n`).includes('depth'));
}

test('check cli on markdown and all readability rules', () => {
  const dir = temporaryDirectory();
  const src = `${dir}/good.md`;
  fs.writeFileSync(src, RUNBOOK_MD);
  assertTheCleanFilePasses(src);
  assertDockitFails(['check', `${dir}/missing.md`], 'file not found');
  assertEveryFindingCarriesItsLine();
  assertAFileWithFindingsFailsTheCheck(dir, src);
  assertTheSummaryHeadingAndSectionRules();
  assertTheParagraphAndAltRules();
  assertTheGlossaryAndDepthRules();
});

function assertEveryFrequentTermIsNamed(): void {
  const terms = findingsOf('# Title\n\nSSOとRBACを使う。SSO は CI で試す。RBAC は E2E と B2B で使う。CI と E2E と B2B も使う。ID と ID と PDF と PDF と Q3 と Q3 と XYZ。\n\n[spec](docs/SPEC.md) [spec](docs/SPEC.md)\n');
  assert.deepEqual(terms, [{ code: 'glossary', line: 3, terms: ['SSO', 'RBAC', 'CI', 'E2E', 'B2B'].map(term => ({ term, count: 2 })), glossaryLine: null }], 'every term used twice or more, two-letter ones and ones written right next to Japanese included; not ID, PDF, Q3 or a link target');
  assert.deepEqual(findingsOf('# Title\n\nOIDC, OIDC, CI and CI.\n\n:::glossary\n- OIDC (OpenID Connect): A login standard.\n- Continuous integration | CI: Builds on every push.\n:::\n'), []);
  const partly = findingsOf('# Title\n\nPKCE, PKCE, SAML and SAML.\n\n:::glossary\n- SAML: Older login standard.\n:::\n');
  assert.deepEqual(partly, [{ code: 'glossary', line: 3, terms: [{ term: 'PKCE', count: 2 }], glossaryLine: 5 }], 'the finding points at the glossary to extend');
  assert.deepEqual(codes('# Title\n\nCIA and CIAO, CIA and CIAO.\n\n:::glossary\n- CIAO: Hello.\n:::\n'), ['glossary'], 'a term is explained only by a glossary name that is that word, not one that contains it');
}

function assertTheTemplateLeftoversAreNamed(lang: string): void {
  const template = newDocumentTemplate(lang);
  const leftovers = findingsOf(template);
  assert.ok(leftovers.length >= 8 && leftovers.every(finding => finding.code === 'template'), `${lang}: ${JSON.stringify(leftovers)}`);
  const lines = template.split('\n');
  for (const finding of leftovers) assert.equal(lines[finding.line - 1]?.trim(), finding.text, `${lang}: line ${finding.line}`);
  assert.ok(leftovers.some(finding => finding.text?.startsWith('lead: ')), 'the template lead is a leftover');
  assert.ok(!leftovers.some(finding => /^(?:---|:::(?!analogy )|##|badge:|toc:)/.test(finding.text ?? '')), 'structure and generic titles are not leftovers; the example analogy title is');
}

function assertLongItemsAreNamed(): void {
  const long = 'x'.repeat(601);
  const longItems = (markdown: string): Finding[] => findingsOf(markdown).filter(finding => finding.code === 'long-item');
  assert.deepEqual(longItems(`# T\n\n- short\n- ${long}\n1. ${long}\n`), [{ code: 'long-item', line: 4, width: 601 }, { code: 'long-item', line: 5, width: 601 }]);
  assert.deepEqual(longItems(`# T\n\n- ${'x'.repeat(600)}\n- ${'あ'.repeat(301)}\n`).map(finding => finding.line), [4], 'display width: a wide character counts 2');
  assert.deepEqual(codes(`# T\n\n:::deep Details\n- ${long}\n:::\n\n\`\`\`\n- ${long}\n\`\`\`\n`), [], 'detail already in :::deep, or code, is not flagged');
}

test('doctor names every frequent unexplained term, leftover dockit new text and long list items issue 134', () => {
  assertEveryFrequentTermIsNamed();
  for (const lang of ['ja', 'en']) assertTheTemplateLeftoversAreNamed(lang);
  assert.deepEqual(codes(newDocumentTemplate('en').replace(/^(?!---|:::(?!analogy )|##|badge:|toc:)(.+)$/gm, '$1 (rewritten)')), [], 'a template whose example lines are all rewritten has no leftover');
  assertLongItemsAreNamed();
  const prose = repeated(40, index => `Line ${index} of plain prose keeps this last section going on and on.`);
  assert.deepEqual(findingsOf(`---\nlead: Has lead.\n---\n\n# T\n\n## Last\n\n${prose}\n`).filter(finding => finding.code === 'section'), [{ code: 'section', line: 7, title: 'Last' }], 'the last section is checked too');
});

const MISSPELLED_ANCHORS_MD = '# Notes\n\n## Date (2026-12-11) heading\n\nText.\n\n## 会議メモ：第2回\n\nSee [the date](#date-2026-12-11), [the memo](#会議メモ) and [nothing](#zzz).\n';

function assertEachBrokenLinkNamesTheClosestId(stderr: string, page: string): void {
  const lines = stderr.split('\n').filter(line => line.includes('broken internal link'));
  assert.equal(lines.length, 3, stderr);
  assert.ok(lines.every(line => line.startsWith(`${page}: `)), stderr);
  const [date, memo, nothing] = lines.map(line => line.slice(`${page}: `.length));
  assert.match(date ?? '', /^broken internal link #date-2026-12-11 \(line \d+\); did you mean #date-2026-12-11-heading\?$/);
  assert.match(memo ?? '', /^broken internal link #会議メモ \(line \d+\); did you mean #会議メモ-第2回\?$/);
  assert.match(nothing ?? '', /^broken internal link #zzz \(line \d+\)$/, 'no id is close, so the finding names none');
}

test('a broken anchor names the closest id the page has in dockit html and dockit check issue 143', () => {
  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/notes.md`, MISSPELLED_ANCHORS_MD);
  const page = `${dir}/notes.html`;
  const built = dockit(['html', `${dir}/notes.md`, '-o', page]);
  assert.equal(built.code, 1, built.stderr);
  assertEachBrokenLinkNamesTheClosestId(built.stderr, page);
  const checked = dockit(['check', page]);
  assert.equal(checked.code, 1, checked.stderr);
  assertEachBrokenLinkNamesTheClosestId(checked.stderr, page);
});
