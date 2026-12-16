import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { isJapanese } from '../../packages/cli/studio/js/compiler.ts';
import { SRC_SAMPLE, buildPage, countOf, readUtf8 } from './compiler-pages.ts';
import { dockit, temporaryDirectory } from './run.ts';

function assertIncludesEach(built: string, needles: readonly string[]): void {
  for (const needle of needles) assert.ok(built.includes(needle), needle);
}

test('sample passes check cli', () => {
  const dir = temporaryDirectory('dockit-compiler-');
  const outHtml = `${dir}/sample.html`;
  const build = dockit(['html', SRC_SAMPLE, '-o', outHtml]);
  assert.equal(build.code, 0, build.stderr);
  const check = dockit(['check', outHtml]);
  assert.equal(check.code, 0, check.stderr);
});

test('language detection ignores html code markdown fences and inline code issue 59', () => {
  assert.equal(isJapanese('<p>English prose</p><pre><code>日本語コード</code></pre>'), false);
  assert.equal(isJapanese('<p>Settings を開いて Model を選びます。</p>'), true);
  assert.equal(isJapanese('English prose.\n\n```text\n日本語のコードブロックです日本語のコードブロックです\n```\n'), false);
  assert.equal(isJapanese('Run `日本語のコマンド名です日本語のコマンド名です` now.'), false);
  assert.equal(isJapanese('設定を開きます。\n\n```sh\nexport MODEL=default\n```\n'), true);
});

const MANUAL = `---
badge: manual
lead: Fast test manual.
---

# Tool Manual

:::home
:::cards 2
### [Adjust Speed](#speed)

Change timing quickly.
:::
:::

:::view speed
## Adjust Speed

:::how
[Settings]{.badge} Set \`speed\` to \`fast\`
:::

:::ba Slow | Fast
Old way

---

New way with [[⌘]] [[K]] and [tip]{tip="Helpful explanation"}
:::
:::
`;

test('directives and views', () => {
  const built = buildPage('manual', MANUAL);
  assertIncludesEach(built, [
    '<html lang="en">',
    'class="dk-tabs"',
    'href="#speed"',
    'class="dk-btn dk-btn-ghost"',
    '<kbd class="dk-kbd">⌘</kbd>',
    'class="dk-help"',
    'Helpful explanation',
  ]);
});

const UNIVERSAL_DOC = `# Universal Doc

:::tldr 3行まとめ
- ==結論==を先に示します。
:::

## Section 1

{錯視|さくし} と WCAG AA について --- 4--8px の範囲で説明します。2回目の WCAG AA はうるさくしない。

## Section 2

別セクションで WCAG AA が出たら再度 \`?\` バルーンが付きます。

:::steps
1. First step
2. Second step
:::

:::glossary
- WCAG AA: 4.5:1 以上のコントラスト基準。
:::
`;

test('universal readability glossary ruby mark dash tldr steps', () => {
  const built = buildPage('u', UNIVERSAL_DOC);
  assertIncludesEach(built, [
    '<section class="dk-tldr"',
    '<mark class="dk-mark">結論</mark>',
    '<ruby>錯視<rp>(</rp><rt>さくし</rt><rp>)</rp></ruby>',
    '<span class="dk-dash" aria-hidden="true">—</span>',
    '4–8px',
    '<ol class="dk-steps">',
    '<dl class="dk-glossary">',
    'class="dk-progress"',
    'data-set-scale="xl"',
    'data-toggle-theme',
    'data-speak-page',
    'data-speak-section',
  ]);
  assert.ok(!built.includes('data-set-depth="simple"'), 'without :::deep blocks there is no depth toggle');
  const firstGlossaryUseInEachOfTwoSections = 2;
  assert.equal(countOf(built, 'class="dk-help"'), firstGlossaryUseInEachOfTwoSections);
});

const LAYERED_GUIDE = `---
depth: simple
---

# Layered Guide

## Overview

:::analogy Everyday example
Like organizing a desk.
:::

:::simple Plain summary
Short explanation for beginners.
:::

:::deep Under the hood
Complex binary format internals.
:::
`;

test('analogy deep toggle and depth frontmatter', () => {
  const built = buildPage('d', LAYERED_GUIDE);
  assertIncludesEach(built, [
    '<html lang="en" data-depth="simple">',
    'class="dk-analogy"',
    'class="dk-simple"',
    'class="dk-deep"',
    'data-set-depth="simple"',
    'data-deep-peek',
    'data-mins-simple=',
  ]);
});

const PROSE_TABLE = `# Table Test

| 設定（画面の表示） | 使う Role | 中身 | 既定 |
| --- | --- | --- | --- |
| Input | input | 入力クリップの種類を判定し、コード・ベース・メロディを自動で切り替える非常に詳しい説明文が入ります。 | auto |
| Mode | input | 弾いた和音を積み直すかそのままの高さで使うかを選ぶ詳しい説明文が入ります。 | revoice |
| Cands の右の ms（Live のパラメータ名は Window） | input | 少しズレて弾いた音を同じ和音としてまとめる許容幅の詳しい説明文です。 | 40 |
`;

test('prose table assigns fill column and allows wrapping', () => {
  const built = buildPage('t', PROSE_TABLE);
  assertIncludesEach(built, [
    'class="dk-table-prose"',
    '<col class="dk-col-fill">',
  ]);
});

test('new command en and ja build cleanly', () => {
  const dir = temporaryDirectory('dockit-compiler-');
  const enMd = `${dir}/en.md`;
  const jaMd = `${dir}/ja.md`;
  for (const [file, lang] of [[enMd, 'en_US.UTF-8'], [jaMd, 'ja_JP.UTF-8']] as const) {
    const created = dockit(['new', file], { cwd: process.cwd(), env: { LC_ALL: undefined, LC_MESSAGES: undefined, LANG: lang } });
    assert.equal(created.code, 0, created.stderr);
  }
  assert.equal(dockit(['html', enMd, '-o', `${dir}/en.html`]).code, 0);
  assert.equal(dockit(['html', jaMd, '-o', `${dir}/ja.html`]).code, 0);
  assert.ok(readUtf8(`${dir}/en.html`).includes('<html lang="en">'));
  assert.ok(readUtf8(`${dir}/ja.html`).includes('<html lang="ja">'));
});

const INTERACTIVE_MANUAL = `# Interactive Manual

## First Section

Using 光学揃え and Optical Alignment here.

:::picker Choose Goal
### Beginner
Start with simple mode.

### Advanced
Open deep blocks.
:::

## Second Section

:::cards 2 filter
### Card A [Basic]
First card.

### Card B [Pro]
Second card.
:::

:::glossary
- Optical Alignment | 光学揃え: Balance for the human eye.
:::
`;

test('v23 search aliases picker filters and shared balloon', () => {
  const built = buildPage('v23', INTERACTIVE_MANUAL);
  assertIncludesEach(built, [
    'id="dk-search"',
    'id="dk-balloon"',
    'id="dk-drawer"',
    'data-open-glossary',
    'id="dk-data"',
    'id="glossary-optical-alignment"',
    'class="dk-sec-num"',
    'data-picker',
    'data-filter="Basic"',
    'data-filter="Pro"',
  ]);
  assert.equal(countOf(built, 'data-term="glossary-optical-alignment"'), 1, 'alias and canonical term share one glossary id, linked once');
});

function buildABook(): string {
  const dir = temporaryDirectory('dockit-compiler-');
  fs.writeFileSync(`${dir}/README.md`, '# Book\n\nSee [Chapter 1](01-start.md).\n');
  fs.writeFileSync(`${dir}/01-start.md`, '# Chapter 1\n\nHello world.\n');
  const dist = `${dir}/dist`;
  const built = dockit(['html', `${dir}/README.md`, `${dir}/01-start.md`, '-o', dist]);
  assert.equal(built.code, 0, built.stderr);
  return dist;
}

test('book mode rewrites links and adds nav', () => {
  const dist = buildABook();
  const index = readUtf8(`${dist}/index.html`);
  const chapter = readUtf8(`${dist}/01-start.html`);
  assert.ok(index.includes('href="01-start.html"'));
  assert.ok(chapter.includes('class="dk-book dk-book-top"'));
  assert.ok(chapter.includes('class="dk-book dk-book-bottom"'));
  assert.ok(chapter.includes('← Book'));
});

function writeSiblings(): string {
  const dir = temporaryDirectory('dockit-compiler-');
  fs.writeFileSync(`${dir}/a.md`, '# A\n\n[B](b.md) [C](c.md#part) [Gone](z.md) [Home](README.md) [Up](../b.md)\n');
  for (const name of ['b.md', 'c.md', 'README.md']) fs.writeFileSync(`${dir}/${name}`, `# ${name}\n`);
  return dir;
}

test('single build into another directory links sibling markdown as html', () => {
  const dir = writeSiblings();
  const first = dockit(['html', `${dir}/a.md`, '-o', `${dir}/site/a.html`]);
  assert.equal(first.code, 0, first.stderr);
  const built = readUtf8(`${dir}/site/a.html`);
  for (const href of ['b.html', 'c.html#part', 'z.md', 'index.html', '../b.md']) {
    assert.ok(built.includes(`href="${href}"`), 'a sibling .md becomes its page; anything else is left alone');
  }
  const next = dockit(['html', `${dir}/a.md`, '-o', `${dir}/a.html`]);
  assert.equal(next.code, 0, next.stderr);
  assert.ok(readUtf8(`${dir}/a.html`).includes('href="b.md"'), 'next to its source, a .md link still opens the .md');
});
