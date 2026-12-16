import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { checkPageHtml } from '../../packages/cli/cli/check.ts';
import { loadKitCss, minifyCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS, PREVIEW_RELOAD_SCRIPT, localImageReader } from '../../packages/cli/cli/page.ts';
import { compileMd, pageAroundFragment } from '../../packages/cli/studio/js/compiler.ts';
import { SRC_CSS, SRC_SAMPLE, assertDockitFails, readUtf8, writeExecutable } from './gate-fixtures.ts';
import { REPO, dockit, temporaryDirectory } from './run.ts';
import { type EnvironmentOverrides, runsOnCi } from './schemas/run-environment.ts';

type FailingRun = readonly [args: readonly string[], env: EnvironmentOverrides, needle: string];

const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const builtKit = (): string => readUtf8(BUILT_CSS).trim();
const withoutAssets = (text: string): string => text.replaceAll(loadKitCss(), '<KIT CSS>').replaceAll(ENHANCE_JS, '<ENHANCE JS>');

function assertDockitFailsWithOneLineError([args, env, needle]: FailingRun): void {
  const run = dockit(args, { env });
  assert.notEqual(run.code, 0, run.stdout);
  assert.ok(!run.stderr.includes('Traceback'), run.stderr);
  assert.equal(run.stderr.trim().split(/\r\n|\r|\n/).length, 1, run.stderr);
  assert.ok(run.stderr.startsWith('dockit'), run.stderr);
  assert.ok(run.stderr.includes(needle), run.stderr);
}

function cspDirectives(page: string): Record<string, string> {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page);
  assert.ok(csp);
  const pairs = (csp[1] ?? '').split(';').map(directive => directive.trim()).filter(Boolean).map((directive): [string, string] => [directive.slice(0, directive.indexOf(' ')), directive.slice(directive.indexOf(' ') + 1)]);
  return Object.fromEntries(pairs);
}

function buildAndCheckSample(kit: string, raw: string): number {
  const started = performance.now();
  const page = compileMd(raw, 'sample.md', { kitCss: kit, kitJs: ENHANCE_JS, readLocalImage: localImageReader(`${REPO}/apps/web`) }).fullHtml;
  const problems = checkPageHtml(page, kit);
  const elapsed = performance.now() - started;
  assert.deepEqual(problems, []);
  return elapsed;
}

function failingRuns(dir: string, stale: string): FailingRun[] {
  const bad = `${dir}/bad.md`;
  const fake = writeExecutable(`${dir}/fake-browser`, '#!/bin/sh\nexit 0\n');
  return [
    [['check', `${dir}/nope.html`], {}, 'nope.html'],
    [['check', `${dir}/bad.html`], {}, 'UTF-8'],
    [['html', bad, '-o', `${dir}/o.html`], {}, 'UTF-8'],
    [['check', bad], {}, 'UTF-8'],
    [['html', `${dir}/bad.html`, '-o', `${dir}/w.html`], {}, 'UTF-8'],
    [['pdf', SRC_SAMPLE, '-o', `${dir}/x.pdf`], { DOCKIT_BROWSER: `${dir}/no-such-browser` }, 'DOCKIT_BROWSER'],
    [['pdf', SRC_SAMPLE, '-o', stale], { DOCKIT_BROWSER: fake }, 'no PDF'],
  ];
}

describe('cli errors for missing or non utf8 input or missing browser are one line messages not tracebacks issue 76', () => {
  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/bad.md`, Buffer.from('# Bad \u00ff bytes\n', 'latin1'));
  fs.writeFileSync(`${dir}/bad.html`, Buffer.from('<p>\u00ff</p>', 'latin1'));
  const stale = `${dir}/stale.pdf`;
  fs.writeFileSync(stale, '%PDF-old');
  for (const run of failingRuns(dir, stale)) test(`${run[0][0] ?? ''} ${run[2]}`, () => assertDockitFailsWithOneLineError(run));
  afterAll(() => assert.equal(readUtf8(stale), '%PDF-old', 'a failed run leaves the earlier PDF alone'));
});

test('minify tokenizes strings first so comment lookalikes inside strings stay issue 76', () => {
  const css = "a{content:\"/* not a comment */\"}/* real */b{d:'x /* y */'} /* c */ e{f:g}";
  assert.equal(minifyCss(css), "a{content:\"/* not a comment */\"}b{d:'x /* y */'}e{f:g}");
});

const pageAround = (kit: string, fragment: string, reloadScript?: string): string => pageAroundFragment(fragment, { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS, ...(reloadScript === undefined ? {} : { reloadScript }) }).fullHtml;

function assertTheOfflinePolicy(page: string): void {
  const directives = cspDirectives(page);
  assert.ok(page.indexOf('Content-Security-Policy') < page.indexOf('<style'), 'the policy comes before anything it governs');
  assert.equal(directives['default-src'], "'none'");
  assert.equal(directives['img-src'], 'data:');
  assert.equal(directives['base-uri'], "'none'");
  assert.equal(directives['form-action'], "'none'");
  assert.ok(!('connect-src' in directives));
}

test('built pages carry an offline content security policy and dev pages may reach their event stream issue 73', () => {
  const kit = builtKit();
  const page = pageAround(kit, '<p>x</p>');
  assertTheOfflinePolicy(page);
  const dev = pageAround(kit, '<p>x</p>', PREVIEW_RELOAD_SCRIPT);
  assert.ok(dev.includes("connect-src 'self'"));
  assert.deepEqual(checkPageHtml(page, kit), []);
  expect({ page: withoutAssets(page), dev: withoutAssets(dev) }).toMatchSnapshot();
});

const scriptHashSource = (script: string): string => `'sha256-${createHash('sha256').update(script, 'utf-8').digest('base64')}'`;
const RELOAD_SCRIPT_BODY = /<script>([\s\S]*)<\/script>/.exec(PREVIEW_RELOAD_SCRIPT)?.[1] ?? '';

test('built pages run only their own scripts, each named by its hash, never any inline script', () => {
  const kit = builtKit();
  assert.equal(cspDirectives(pageAround(kit, '<p>x</p>'))['script-src'], scriptHashSource(ENHANCE_JS));
  const dev = pageAround(kit, '<p>x</p>', PREVIEW_RELOAD_SCRIPT);
  assert.equal(cspDirectives(dev)['script-src'], `${scriptHashSource(ENHANCE_JS)} ${scriptHashSource(RELOAD_SCRIPT_BODY)}`);
  const japanese = 'const UI={a:\'日本語の読み上げ\'};';
  assert.equal(cspDirectives(compileMd('# T\n', 't.md', { kitJs: japanese }).fullHtml)['script-src'], scriptHashSource(japanese), 'the hash is over the UTF-8 bytes the browser hashes');
  assert.equal(cspDirectives(compileMd('# T\n', 't.md').fullHtml)['script-src'], scriptHashSource(''));
  const wrapped = pageAround(kit, '<h1>T</h1>\n<script>window.own = 1;</script>');
  assert.equal(cspDirectives(wrapped)['script-src'], `${scriptHashSource(ENHANCE_JS)} ${scriptHashSource('window.own = 1;')}`, 'a wrapped HTML fragment keeps running its own scripts');
});

function assertAValidStylesheetMinifies(dir: string): void {
  const goodCss = `${dir}/good.css`;
  fs.writeFileSync(goodCss, readUtf8(SRC_CSS) + '\n/* comment */\nbody { color: var(--ink-primary); }\n');
  const outOk = `${dir}/good.min.css`;
  const minified = dockit(['minify', goodCss, '-o', outOk]);
  assert.equal(minified.code, 0, minified.stderr);
  assert.equal(readUtf8(outOk), minifyCss(readUtf8(goodCss)) + '\n');
}

function assertAStylesheetWithoutTheThemeTokensFails(dir: string): void {
  const partialCss = `${dir}/partial.css`;
  fs.writeFileSync(partialCss, ':root { --bg-canvas: #111214; --ink-primary: #f5f5f5; }\n');
  const partial = dockit(['minify', partialCss, '-o', `${dir}/partial.min.css`]);
  assert.equal(partial.code, 1, 'a stylesheet without the theme tokens is not a pass (#73)');
  assert.ok(partial.stderr.includes('WCAG audit [dark]: --bg-surface is missing'), partial.stderr);
}

function assertALowContrastStylesheetIsNotWritten(dir: string): void {
  const badCss = `${dir}/bad.css`;
  fs.writeFileSync(badCss, readUtf8(SRC_CSS).replace(/--ink-primary: #[0-9a-f]{6}/, '--ink-primary: #444444'));
  const outBad = `${dir}/bad.min.css`;
  const bad = dockit(['minify', badCss, '-o', outBad]);
  assert.equal(bad.code, 1);
  assert.ok(bad.stderr.includes('WCAG AA contrast failure'), bad.stderr);
  assert.ok(!fs.existsSync(outBad), 'failed minify must not write output CSS');
}

test('minify cli valid wcag failure and missing input', () => {
  const dir = temporaryDirectory();
  assertAValidStylesheetMinifies(dir);
  const frozen = readUtf8(`${REPO}/tests/fixtures/frozen/minify-input.css`);
  expect({ input: frozen, output: minifyCss(frozen) }).toMatchSnapshot();
  assertAStylesheetWithoutTheThemeTokensFails(dir);
  assertALowContrastStylesheetIsNotWritten(dir);
  assertDockitFails(['minify', `${dir}/missing.css`, '-o', `${dir}/m.css`], 'source CSS not found');
});

const STALE_CLAIMS_THAT_A_RUN_COSTS_THE_IN_PROCESS_FIGURE = /~3ms|約 3ms|< 5ms|5ms 未満/;
const DOCS_THAT_QUOTE_TIMINGS = ['README.md', 'README.ja.md', 'docs/syntax.md', 'docs/syntax.en.md', 'skills/doc-kit/SKILL.md', 'apps/web/sample.md', 'apps/web/showcase/index.md'];

test('bench reports in process time and a whole run with node start up separately issue 58', () => {
  const bench = dockit(['bench', SRC_SAMPLE]);
  assert.equal(bench.code, 0, bench.stderr);
  const inProcess = /in-process build \+ WCAG check : mean ([0-9.]+)ms/.exec(bench.stdout);
  const wholeRun = /one `dockit html` process\s*: median ([0-9.]+)ms over (\d+) runs/.exec(bench.stdout);
  assert.ok(inProcess, bench.stdout);
  assert.ok(wholeRun, bench.stdout);
  assert.ok(Number.parseFloat(wholeRun[1] ?? '') > Number.parseFloat(inProcess[1] ?? ''), 'a whole run also pays for Node start-up and imports');
  assert.ok(Number.parseInt(wholeRun[2] ?? '', 10) >= 3);
  for (const doc of DOCS_THAT_QUOTE_TIMINGS) assert.doesNotMatch(readUtf8(`${REPO}/${doc}`), STALE_CLAIMS_THAT_A_RUN_COSTS_THE_IN_PROCESS_FIGURE, doc);
});

const SKIP_TIMING_ON_CI = runsOnCi() ? 'the 50 ms budget holds locally in make ci: shared CI runners are slower and too noisy for it' : false;

test.skipIf(SKIP_TIMING_ON_CI)('performance under 50ms', { tags: ['timing-budget'] }, () => {
  const kit = builtKit();
  const raw = readUtf8(SRC_SAMPLE);
  const samples = Array.from({ length: 3 }, () => buildAndCheckSample(kit, raw));
  const bestMs = Math.min(...samples);
  assert.ok(bestMs < 50, `Best of 3 build+check took ${bestMs.toFixed(2)}ms (budget: < 50ms)`);
});
