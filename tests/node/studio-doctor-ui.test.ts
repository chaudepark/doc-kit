import assert from 'node:assert/strict';
import fs from 'node:fs';
import { type Element, HTMLButtonElement } from 'happy-dom';
import { test } from 'vitest';
import { diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { dockit, temporaryDirectory } from './run.ts';
import { listOf, liveRecord, textOf } from './schemas/studio-values.ts';
import { type Studio, withStudio } from './studio-dom.ts';

interface Mark {
  readonly line: unknown;
  readonly message: string;
}

const findingsOf = (markdown: string): readonly unknown[] => diagnoseMd(markdown).findings;
const lineButtonOf = (button: Element): readonly unknown[] => [button instanceof HTMLButtonElement ? button.type : undefined, button instanceof HTMLButtonElement ? button.dataset['line'] : undefined, button.textContent];

function marksOf(value: unknown): Mark[] {
  return listOf(structuredClone(value), 'the doctor marks').map(mark => {
    const fields = liveRecord(mark, 'a doctor mark');
    return { line: fields['line'], message: textOf(fields['message'], 'a doctor message') };
  });
}

function assertTheFindingsAreListedByLine({ byId }: Studio): void {
  const [docButton, docTitle, docBody] = [byId('btn-doctor'), byId('doc-pop-title'), byId('doc-pop-body')];
  assert.equal(docButton.textContent, 'Doctor · 2 件');
  assert.ok(docButton.classList.contains('warn'));
  assert.equal(docTitle.textContent, 'doc-kit Doctor — 指摘 2 件');
  assert.ok(!/\/100|Score|· [A-D]\b/.test(docButton.textContent + docTitle.textContent + docBody.innerHTML), 'no score and no grade');
  assert.deepEqual([...docBody.querySelectorAll('button.st-pop-line')].map(lineButtonOf), [['button', '3', '3 行目'], ['button', '5', '5 行目']], 'each line is a button that moves the caret there');
  assert.ok(docBody.textContent.includes('見出し階層が飛んでいます（h1 → h4: Skipped）'), docBody.textContent);
  assert.ok(docBody.textContent.includes('alt'), docBody.textContent);
}

function assertTheDoctorShowsFindingsByLine(studio: Studio): void {
  const marks = marksOf(studio.call('updateDoctor', '# Title\n\n#### Skipped\n\n![](a.png)\n'));
  assert.deepEqual(marks.map(mark => mark.line), [3, 5], 'each finding underlines its line');
  assert.equal(marks[0]?.message, '見出し階層が飛んでいます（h1 → h4: Skipped）。\n→ ここは h2 にします。', 'the reason, then what to do');
  assertTheFindingsAreListedByLine(studio);
  studio.call('updateDoctor', '# 題名\n\n短いメモです。\n');
  const docButton = studio.byId('btn-doctor');
  assert.equal(docButton.textContent, 'Doctor ✓');
  assert.ok(!docButton.classList.contains('warn'));
  assert.ok(studio.byId('doc-pop-body').querySelector('.st-pop-ok'));
}

test('studio doctor shows findings by line in japanese with no score issue 134', async () => withStudio({ languages: ['ja-JP'] }, assertTheDoctorShowsFindingsByLine));

const EVERY_RULE_MD = [
  '# Document Title', '', '#### Skipped', '', '![](a.png)', '',
  'One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.', '',
  `- ${'x'.repeat(601)}`, '', 'XYZQ and XYZQ.', '', 'IAP (Identity-Aware Proxy), then IAP (In-App Purchase).', '', '## Long', '',
  ...Array.from({ length: 60 }, (_, line) => `Line ${line} of plain prose keeps this last section going on and on.`), '',
].join('\n');
const EVERY_CODE = ['summary', 'heading', 'section', 'paragraph', 'alt', 'glossary', 'two-meanings', 'depth', 'template', 'long-item'];

function assertTheCliSaysEveryFindingInEnglish(): void {
  const file = `${temporaryDirectory()}/every.md`;
  fs.writeFileSync(file, EVERY_RULE_MD);
  const cli = dockit(['check', file]);
  const lines = cli.stdout.split('\n').filter(line => /:\d+: /.test(line));
  assert.equal(lines.length, findingsOf(EVERY_RULE_MD).length, cli.stdout);
  for (const line of lines) assert.match(line, /^\S+:\d+: [ -~]+$/, 'English only, whatever the document language');
}

test('every finding code reads in japanese in studio and in english in the cli issue 134', async () => {
  assert.deepEqual([...new Set(diagnoseMd(EVERY_RULE_MD).findings.map(finding => finding.code))].sort(), [...EVERY_CODE].sort());
  const studio = await withStudio({ languages: ['ja-JP'] }, ({ call }) => marksOf(call('updateDoctor', EVERY_RULE_MD)));
  assert.equal(studio.length, findingsOf(EVERY_RULE_MD).length);
  for (const mark of studio) assert.match(mark.message, /^[^\n]*[぀-ヿ一-鿿][^\n]*\n→ [^\n]*[぀-ヿ一-鿿]/, JSON.stringify(mark));
  assertTheCliSaysEveryFindingInEnglish();
});
