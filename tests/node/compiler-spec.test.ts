import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { SPEC_DIR, collapseWhitespaceBetweenTagsOnly, markdownFilesIn, read } from './compiler-spec-support.ts';
import { REPO } from './run.ts';
import { specMeta } from './schemas/frozen-inputs.ts';

const SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST = ['.studio.html', '.meta.json', '.html'];

const specCaseStemOfExpectationFile = (fileName: string): string | null => {
  const suffix = SPEC_EXPECTATION_SUFFIXES_LONGEST_FIRST.find(ending => fileName.endsWith(ending));
  return suffix === undefined ? null : fileName.slice(0, -suffix.length);
};

function assertEverySpecExpectationFileHasAMatchingMarkdownCase(mdFiles: readonly string[]): void {
  const validStems = new Set(mdFiles.map(rel => path.basename(rel, '.md')));
  const expectations = fs.readdirSync(`${REPO}/${SPEC_DIR}`).sort().filter(name => fs.statSync(`${REPO}/${SPEC_DIR}/${name}`).isFile() && !name.endsWith('.md'));
  for (const extra of expectations) {
    const stem = specCaseStemOfExpectationFile(extra);
    assert.notEqual(stem, null, `unexpected file in tests/spec/: ${extra}`);
    assert.ok(validStems.has(stem ?? ''), `orphan spec file without matching .md: ${extra}`);
  }
}

function assertBomAndCrlfSpecFixtureKeepsItsRawBytes(): void {
  const bomBytes = fs.readFileSync(`${REPO}/${SPEC_DIR}/06-bom-and-crlf.md`);
  assert.ok(bomBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), '06-bom-and-crlf.md must keep leading UTF-8 BOM');
  assert.ok(bomBytes.includes(Buffer.from('\r\n')), '06-bom-and-crlf.md must keep CRLF line endings');
  assert.ok(bomBytes.toString('utf-8').includes('\r\n'), 'decoded 06-bom-and-crlf.md must retain CRLF for compiler input');
}

function assertStudioBodyMatchesItsSpec(stem: string, jsBody: string, canonicalBody: string): void {
  const studioOverride = `${REPO}/${SPEC_DIR}/${stem}.studio.html`;
  if (!fs.existsSync(studioOverride)) {
    assert.equal(jsBody, canonicalBody, `Studio JS output diverged from canonical tests/spec/${stem}.html`);
    return;
  }
  assert.notEqual(jsBody, canonicalBody, `stale override tests/spec/${stem}.studio.html: Studio JS now matches canonical .html — delete the override`);
  assert.equal(jsBody, collapseWhitespaceBetweenTagsOnly(fs.readFileSync(studioOverride, 'utf-8')), `Studio JS output diverged from tests/spec/${stem}.studio.html`);
}

function assertTitleMatchesTheSpecMeta(stem: string, jsTitle: string): void {
  const metaPath = `${REPO}/${SPEC_DIR}/${stem}.meta.json`;
  if (!fs.existsSync(metaPath)) return;
  const meta = specMeta(metaPath);
  if (!('studio_title' in meta)) {
    assert.equal(jsTitle, meta['python_title'], `Studio JS title mismatch in ${stem}.meta.json`);
    return;
  }
  assert.notEqual(meta['studio_title'], meta['python_title'], `stale studio_title diff in ${stem}.meta.json`);
  assert.notEqual(jsTitle, meta['python_title'], `Studio JS title now matches Python in ${stem}.meta.json — remove studio_title override`);
  assert.equal(jsTitle, meta['studio_title'], `Studio JS title mismatch in ${stem}.meta.json`);
}

describe('shared compiler spec corpus', () => {
  const mdFiles = markdownFilesIn(SPEC_DIR).sort();
  beforeAll(() => {
    assert.ok(mdFiles.length > 0, 'tests/spec/ must contain at least one .md spec case');
    assertEverySpecExpectationFileHasAMatchingMarkdownCase(mdFiles);
    assertBomAndCrlfSpecFixtureKeepsItsRawBytes();
  });
  for (const rel of mdFiles) {
    const stem = path.basename(rel, '.md');
    test(stem, () => {
      assert.ok(fs.existsSync(`${REPO}/${SPEC_DIR}/${stem}.html`), `missing canonical expected output: ${stem}.html`);
      const result = compileMd(read(rel), `${stem}.md`);
      assertStudioBodyMatchesItsSpec(stem, collapseWhitespaceBetweenTagsOnly(result.bodyHtml), collapseWhitespaceBetweenTagsOnly(read(`${SPEC_DIR}/${stem}.html`)));
      assertTitleMatchesTheSpecMeta(stem, result.title);
    });
  }
});
