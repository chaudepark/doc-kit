import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { type Finding, diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { CORPUS, corpusMarkdown } from './harness.ts';
import { mapValues } from './record-map.ts';
import { dockit, temporaryDirectory } from './run.ts';
import { fieldOfEach, liveRecord } from './schemas/studio-values.ts';
import { shippedStudioCompiler } from './studio-dom.ts';

interface CheckReports {
  readonly done: number[][];
  pending: number[];
}

const studioCompiler = shippedStudioCompiler();
const findingsOf = (markdown: string): Finding[] => diagnoseMd(markdown).findings;
const findingCodes = (markdown: string): string[] => findingsOf(markdown).map(finding => finding.code);
const studioFindingsOf = (markdown: string): unknown => liveRecord(studioCompiler.diagnoseMd(markdown), 'diagnoseMd')['findings'];

test('studio doctor reads quoted frontmatter like the cli', () => {
  const body = Array(14).fill('This paragraph explains one small idea in plain words so the page stays long enough.').join('\n\n');
  const docs = {
    empty_quoted_lead: '---\nlead: ""\n---\n# Title\n\n' + body + '\n',
    quoted_lead: "---\nlead: 'A real lead'\n---\n# Title\n\n" + body + '\n',
  };
  const jsCodes = mapValues(docs, markdown => fieldOfEach(studioFindingsOf(markdown), 'code'));
  expect(jsCodes).toMatchSnapshot();
  expect(mapValues(docs, findingCodes)).toEqual(jsCodes);
  assert.ok(jsCodes['empty_quoted_lead']?.includes('summary') && !jsCodes['quoted_lead']?.includes('summary'), 'lead: "" is no lead');
});

const DOCTOR_CORPUS_DOCS = /^(?:(?:docs|showcase|tests\/spec)\/[^/]+|src\/sample|README|tests\/fixtures\/kitchen_sink)\.md$/;

function corpusDocs(): Record<string, string> {
  const files = corpusMarkdown().filter(rel => DOCTOR_CORPUS_DOCS.test(rel));
  return Object.fromEntries(files.map(file => [file, fs.readFileSync(`${CORPUS}/${file}`, 'utf-8')]));
}

function doctorDocs(): Record<string, string> {
  const longSection = Array(30).fill('This line keeps the section going without any list or table at all.').join('\n');
  return {
    ...corpusDocs(),
    long_section: '---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n' + longSection + '\n\n## Next\n',
    long_section_ja: '# 題名\n\n## 長い節\n\n' + Array(40).fill('箇条書きも表もない長い説明の行がここで延々と続いていきます。').join('\n') + '\n',
    acronyms_ranked: '# T\n\nAAA BBB BBB CCC CCC CCC DDD DDD DDD DDD EEE EEE EEE FFF FFF FFF GGG GGG GGG AAA AAA\n',
    acronym_after_kanji: '# T\n\n日本XYZ と 日本XYZ と 日本XYZ を使う。\n',
    glossary_without_desc: ':::glossary\n- QQQ:\n:::\n\nQQQ QQQ QQQ here.\n',
    bold_line_starts_paragraph: '# T\n\n**Bold** start. One. Two. Three. Four. Five.\n',
    closing_hashes: '# T ##\n\n### Skipped ###\n',
    tilde_fence: '# T\n\n~~~\n### not a heading\n~~~\n',
  };
}

const CHECK_SUMMARY = /^dockit check: .* — (?:no findings|\d+ findings?) in [\d.]+ms$/;
const CHECK_FINDING = /^\S.*:(\d+): \S/;

function addCheckLine(reports: CheckReports, line: string): CheckReports {
  const finding = CHECK_FINDING.exec(line);
  if (finding) reports.pending.push(Number(finding[1]));
  if (!CHECK_SUMMARY.test(line)) return reports;
  reports.done.push(reports.pending);
  reports.pending = [];
  return reports;
}

function checkedFiles(docs: Readonly<Record<string, string>>): string[] {
  const dir = temporaryDirectory();
  return Object.entries(docs).map(([name, markdown], index) => {
    if (fs.existsSync(`${CORPUS}/${name}`)) return `${CORPUS}/${name}`;
    fs.writeFileSync(`${dir}/${index}.md`, markdown);
    return `${dir}/${index}.md`;
  });
}

function dockitCheckFindingLines(docs: Readonly<Record<string, string>>): Map<string, number[] | undefined> {
  const files = checkedFiles(docs);
  const checked = dockit(['check', ...files]);
  const reports = checked.stdout.split('\n').reduce(addCheckLine, { done: [], pending: [] }).done;
  assert.equal(checked.code, reports.some(lines => lines.length) ? 1 : 0, checked.stderr);
  assert.equal(reports.length, files.length, checked.stdout);
  return new Map(Object.keys(docs).map((name, index) => [name, reports[index]]));
}

describe('studio doctor gives the same findings as dockit check, each on its line issue 52 issue 134', () => {
  const docs = doctorDocs();
  const fromStudio = new Map<string, unknown>();
  const fromCli = new Map<string, number[] | undefined>();
  beforeAll(() => {
    for (const [name, markdown] of Object.entries(docs)) fromStudio.set(name, studioFindingsOf(markdown));
    for (const [name, lines] of dockitCheckFindingLines(docs)) fromCli.set(name, lines);
  });
  test('the findings are the recorded ones', () => expect(mapValues(docs, findingsOf)).toMatchSnapshot());
  for (const [name, markdown] of Object.entries(docs)) {
    test(name, () => {
      assert.deepEqual(fromStudio.get(name), findingsOf(markdown), `the Studio bundle and the CLI module differ for ${name}`);
      assert.deepEqual(fromCli.get(name), fieldOfEach(fromStudio.get(name), 'line'), `dockit check prints other lines than Studio Doctor for ${name}`);
    });
  }
});
