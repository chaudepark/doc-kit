import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { pathToFileURL } from 'node:url';
import { compileMd, diagnoseMd, newDocumentTemplate, pageAroundFragment, splitFrontmatter } from '../../packages/cli/studio/js/compiler.ts';
import { checkPageHtml } from '../../packages/cli/cli/check.ts';
import { parseHtml } from '../../packages/cli/cli/html-parser.ts';
import { loadKitCss, minifyCss } from '../../packages/cli/cli/css.ts';
import { AGENT_BRIEF } from '../../packages/cli/cli/findings.ts';
import { ENHANCE_JS, PREVIEW_RELOAD_SCRIPT, localImageReader } from '../../packages/cli/cli/page.ts';
import { DOCKIT_JS, REPO, dockit, temporaryDirectory } from './run.ts';

const SRC_CSS = `${REPO}/packages/cli/src/kit.css`;
const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const SRC_SAMPLE = `${REPO}/apps/web/sample.md`;

const RUNBOOK_MD = `---
badge: v1.0
lead: Quick runbook with flow and checklist.
---

# Release Runbook

:::flow Release Pipeline
Write Markdown -> Run doctor -> Publish HTML & PDF
:::

## Checklist

- [x] Verify tests pass
- [ ] Send the release note

:::warn Caution
Double-check staging before release.
:::

\`\`\`sh
dockit html release.md
\`\`\`
`;

const NO_BROWSER_ANYWHERE = `import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const hidden = p => typeof p === 'string' && (p.startsWith('/Applications/') || p.startsWith('C:\\\\'));
const missing = p => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT', syscall: 'stat', path: p });
const { existsSync, statSync, accessSync } = fs;
fs.existsSync = p => !hidden(p) && existsSync(p);
fs.statSync = (p, options) => { if (hidden(p)) throw missing(p); return statSync(p, options); };
fs.accessSync = (p, mode) => { if (hidden(p)) throw missing(p); return accessSync(p, mode); };
const refuse = () => { throw new Error('a test must never start a browser'); };
childProcess.spawnSync = refuse;
childProcess.spawn = refuse;
childProcess.execFileSync = refuse;
childProcess.execFile = refuse;
syncBuiltinESMExports();
`;

const readUtf8 = file => fs.readFileSync(file, 'utf-8');
const builtKit = () => readUtf8(BUILT_CSS).trim();
const withoutAssets = text => text.replaceAll(loadKitCss(), '<KIT CSS>').replaceAll(ENHANCE_JS, '<ENHANCE JS>');
const codes = raw => diagnoseMd(raw).findings.map(finding => finding.code);
const headingIds = bodyHtml => [...bodyHtml.matchAll(/<h2 id="([^"]*)"/g)].map(match => match[1]);

function writeExecutable(file, text) {
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}

function assertDockitFailsWithOneLineError(args, env, needle) {
  const r = dockit(args, { env });
  assert.notEqual(r.code, 0, r.stdout);
  assert.ok(!r.stderr.includes('Traceback'), r.stderr);
  assert.equal(r.stderr.trim().split(/\r\n|\r|\n/).length, 1, r.stderr);
  assert.ok(r.stderr.startsWith('dockit'), r.stderr);
  assert.ok(r.stderr.includes(needle), r.stderr);
}

function cspDirectives(page) {
  const csp = page.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(csp);
  const pairs = csp[1].split(';').map(d => d.trim()).filter(Boolean).map(d => [d.slice(0, d.indexOf(' ')), d.slice(d.indexOf(' ') + 1)]);
  return Object.fromEntries(pairs);
}

function stubBrowser(dir, logFile) {
  return writeExecutable(`${dir}/stub-browser.mjs`, `#!${process.execPath}
import fs from 'node:fs';
const argv = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(logFile)}, JSON.stringify(argv));
for (const a of argv) if (a.startsWith('--print-to-pdf=')) fs.writeFileSync(a.slice('--print-to-pdf='.length), '%PDF-1.4\\n%%EOF\\n');
`);
}

function dockitWithNoBrowserInstalled(dir, args) {
  const preload = `${dir}/no-browser-anywhere.mjs`;
  fs.writeFileSync(preload, NO_BROWSER_ANYWHERE);
  fs.mkdirSync(`${dir}/empty-path`);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, DOCKIT_JS, ...args], {
    cwd: REPO,
    env: { ...process.env, PATH: `${dir}/empty-path`, DOCKIT_BROWSER: '' },
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function buildAndCheckSample(kit, raw) {
  const t0 = performance.now();
  const page = compileMd(raw, 'sample.md', { kitCss: kit, kitJs: ENHANCE_JS, readLocalImage: localImageReader(`${REPO}/apps/web`) }).fullHtml;
  const probs = checkPageHtml(page, kit);
  const elapsed = performance.now() - t0;
  assert.deepEqual(probs, []);
  return elapsed;
}

describe('cli errors for missing or non utf8 input or missing browser are one line messages not tracebacks issue 76', () => {
  const dir = temporaryDirectory();
  const bad = `${dir}/bad.md`;
  fs.writeFileSync(bad, Buffer.from('# Bad \xff bytes\n', 'latin1'));
  fs.writeFileSync(`${dir}/bad.html`, Buffer.from('<p>\xff</p>', 'latin1'));
  const stale = `${dir}/stale.pdf`;
  fs.writeFileSync(stale, '%PDF-old');
  const fake = writeExecutable(`${dir}/fake-browser`, '#!/bin/sh\nexit 0\n');
  const cases = [
    [['check', `${dir}/nope.html`], {}, 'nope.html'],
    [['check', `${dir}/bad.html`], {}, 'UTF-8'],
    [['html', bad, '-o', `${dir}/o.html`], {}, 'UTF-8'],
    [['check', bad], {}, 'UTF-8'],
    [['html', `${dir}/bad.html`, '-o', `${dir}/w.html`], {}, 'UTF-8'],
    [['pdf', SRC_SAMPLE, '-o', `${dir}/x.pdf`], { DOCKIT_BROWSER: `${dir}/no-such-browser` }, 'DOCKIT_BROWSER'],
    [['pdf', SRC_SAMPLE, '-o', stale], { DOCKIT_BROWSER: fake }, 'no PDF'],
  ];
  for (const [args, env, needle] of cases) {
    test(`${args[0]} ${needle}`, () => assertDockitFailsWithOneLineError(args, env, needle));
  }
  afterAll(() => assert.equal(readUtf8(stale), '%PDF-old', 'a failed run leaves the earlier PDF alone'));
});

test('minify tokenizes strings first so comment lookalikes inside strings stay issue 76', () => {
  const css = "a{content:\"/* not a comment */\"}/* real */b{d:'x /* y */'} /* c */ e{f:g}";
  assert.equal(minifyCss(css), "a{content:\"/* not a comment */\"}b{d:'x /* y */'}e{f:g}");
});

test('built pages carry an offline content security policy and dev pages may reach their event stream issue 73', () => {
  const kit = builtKit();
  const page = pageAroundFragment('<p>x</p>', { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;
  const directives = cspDirectives(page);
  assert.ok(page.indexOf('Content-Security-Policy') < page.indexOf('<style'), 'the policy comes before anything it governs');
  assert.equal(directives['default-src'], "'none'");
  assert.equal(directives['img-src'], 'data:');
  assert.equal(directives['base-uri'], "'none'");
  assert.equal(directives['form-action'], "'none'");
  assert.ok(!('connect-src' in directives));
  const dev = pageAroundFragment('<p>x</p>', { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS, reloadScript: PREVIEW_RELOAD_SCRIPT }).fullHtml;
  assert.ok(dev.includes("connect-src 'self'"));
  assert.deepEqual(checkPageHtml(page, kit), []);
  expect({ page: withoutAssets(page), dev: withoutAssets(dev) }).toMatchSnapshot();
});

const scriptHashSource = script => `'sha256-${createHash('sha256').update(script, 'utf-8').digest('base64')}'`;
const RELOAD_SCRIPT_BODY = PREVIEW_RELOAD_SCRIPT.match(/<script>([\s\S]*)<\/script>/)[1];

test('built pages run only their own scripts, each named by its hash, never any inline script', () => {
  const kit = builtKit();
  const page = pageAroundFragment('<p>x</p>', { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;
  assert.equal(cspDirectives(page)['script-src'], scriptHashSource(ENHANCE_JS));
  const dev = pageAroundFragment('<p>x</p>', { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS, reloadScript: PREVIEW_RELOAD_SCRIPT }).fullHtml;
  assert.equal(cspDirectives(dev)['script-src'], `${scriptHashSource(ENHANCE_JS)} ${scriptHashSource(RELOAD_SCRIPT_BODY)}`);
  const japanese = 'const UI={a:\'日本語の読み上げ\'};';
  assert.equal(cspDirectives(compileMd('# T\n', 't.md', { kitJs: japanese }).fullHtml)['script-src'], scriptHashSource(japanese), 'the hash is over the UTF-8 bytes the browser hashes');
  assert.equal(cspDirectives(compileMd('# T\n', 't.md').fullHtml)['script-src'], scriptHashSource(''));
  const wrapped = pageAroundFragment('<h1>T</h1>\n<script>window.own = 1;</script>', { title: 'T', lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;
  assert.equal(cspDirectives(wrapped)['script-src'], `${scriptHashSource(ENHANCE_JS)} ${scriptHashSource('window.own = 1;')}`, 'a wrapped HTML fragment keeps running its own scripts');
});

test('flow svg and interactive checklist rendering', () => {
  const dir = temporaryDirectory();
  const src = `${dir}/rel.md`;
  const outHtml = `${dir}/rel.html`;
  fs.writeFileSync(src, RUNBOOK_MD);
  const rBuild = dockit(['html', src, '-o', outHtml]);
  assert.equal(rBuild.code, 0, rBuild.stderr);
  const built = readUtf8(outHtml);
  for (const piece of ['class="dk-flow"', '<svg ', 'Write Markdown', 'Publish HTML &amp; PDF', 'class="dk-check-wrap"', 'class="dk-checklist"', '1 / 2 done', 'class="dk-callout dk-callout-warn"', 'dockit html release.md']) {
    assert.ok(built.includes(piece), piece);
  }
});

function assertTheCheckCommandPassesACleanFileAndFailsOnFindings(dir, src) {
  const rDoc = dockit(['check', src]);
  assert.equal(rDoc.code, 0, rDoc.stderr);
  assert.match(rDoc.stdout, /^dockit check: good\.md — no findings in [\d.]+ms\n$/);

  const rMissing = dockit(['check', `${dir}/missing.md`]);
  assert.notEqual(rMissing.code, 0);
  assert.ok(rMissing.stderr.includes('file not found'), rMissing.stderr);

  const bad = diagnoseMd('# Bad\n\n#### Skipped\n\n' + 'Very long unformatted sentence without breaks. '.repeat(25) + '\n\n![](img.png)\n');
  assert.deepEqual(Object.keys(bad), ['findings'], 'no score and no grade: findings only');
  assert.deepEqual(bad.findings.map(f => [f.code, f.line]), [['summary', 1], ['heading', 3], ['paragraph', 5], ['alt', 7]], 'every finding carries its source line');
  assert.deepEqual(bad.findings[1], { code: 'heading', line: 3, from: 1, to: 4, text: 'Skipped' });
  const shifted = diagnoseMd('---\nbadge: x\nlead: y\n---\n\n# Bad\n\n#### Skipped\n');
  assert.deepEqual(shifted.findings.map(f => f.line), [8], 'lines count from the top of the file, frontmatter included');
  const badFile = `${dir}/bad.md`;
  fs.writeFileSync(badFile, '# Bad\n\n#### Skipped\n\n![](img.png)\n');
  const rBad = dockit(['check', badFile]);
  assert.equal(rBad.code, 1, 'dockit check fails while any finding remains');
  assert.equal(dockit(['check', src, badFile]).code, 1, 'one file with findings fails the whole check');
  const printed = rBad.stdout.split('\n').map(line => line.match(/^\S*bad\.md:(\d+): \S/)).filter(Boolean);
  assert.deepEqual(printed.map(match => match[1]), ['3', '5'], rBad.stdout);
  assert.ok(!/Score|\/100/.test(rBad.stdout), rBad.stdout);
}

function assertTheSummaryHeadingAndSectionRules() {
  const longLines = Array.from({ length: 30 }, (_, i) => `- Short bullet item number ${i} with clear text.`).join('\n');
  const summary = diagnoseMd(`# Doc\n\n## Details\n\n${longLines}\n`);
  assert.deepEqual(summary.findings.filter(f => f.code === 'summary'), [{ code: 'summary', line: 1 }], 'over 900 weighted chars without a lead or :::tldr; the finding points at the title');
  assert.ok(!codes(`---\nlead: Clear summary.\n---\n\n# Doc\n\n## Details\n\n${longLines}\n`).includes('summary'));

  assert.deepEqual(codes('# Title\n\n### Skipped\n'), ['heading'], 'h1 followed by h3 skips a level');
  const ui = codes('# Title\n\n:::picker Choose\n### Option A\nBody\n:::\n\n:::cards 2\n### Card A\nBody\n:::\n');
  assert.ok(!ui.includes('heading'), '### inside :::picker / :::cards is not a skipped level');

  const unstructured = Array.from({ length: 55 }, (_, i) => `Short paragraph ${i} with plain prose text here.`).join('\n\n');
  const sec = diagnoseMd(`---\nlead: Has lead.\n---\n\n# Title\n\n## LongSec\n\n${unstructured}\n\n## Next\n`).findings;
  assert.deepEqual(sec.filter(f => f.code === 'section').map(f => [f.line, f.title]), [[7, 'LongSec']], 'over 1800 weighted chars before the next heading with no list, table or directive');
}

function assertTheParagraphAltGlossaryAndDepthRules() {
  const wall = 'One sentence here. Two sentence here. Three sentence here. Four sentence here. Five sentence here.';
  assert.deepEqual(codes(`# Title\n\n${wall}\n`), ['paragraph'], 'a paragraph of 5 sentences is a wall of text');
  assert.deepEqual(diagnoseMd(`# Title\n\n${wall}\n\nShort.\n\n${wall}\n`).findings.map(f => f.line), [3, 7], 'each wall of text is its own finding');

  assert.deepEqual(codes('# Title\n\n![](img.png)\n'), ['alt'], 'an image needs alt text');
  assert.deepEqual(diagnoseMd('# Title\n\n![Architecture diagram](img.png)\n').findings, []);

  assert.deepEqual(diagnoseMd('# Title\n\nIntro.\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n').findings, [{ code: 'glossary', line: 5, terms: [{ term: 'XYZQ', count: 3 }], glossaryLine: null }], 'an acronym used 3 times needs a definition');
  assert.deepEqual(diagnoseMd('# Title\n\nUse HTML first, HTML second, and HTML third.\n').findings, [], 'a common acronym needs no definition');
  const defined = diagnoseMd('# Title\n\nUse XYZQ first, XYZQ second, and XYZQ third.\n\n:::glossary\n- XYZQ: Custom term.\n:::\n');
  assert.deepEqual(defined.findings, [], 'an acronym in :::glossary is defined');

  const bigBullets = Array.from({ length: 80 }, (_, i) => `- Structured item ${String(i).padStart(2, '0')} describing a clear step in the workflow.`).join('\n');
  assert.deepEqual(diagnoseMd(`---\nlead: Long guide.\n---\n\n# Guide\n\nIntro.\n\n## Steps\n\n${bigBullets}\n`).findings.filter(f => f.code === 'depth'), [{ code: 'depth', line: 9, title: 'Steps' }], 'over 3600 weighted chars without :::deep points at the longest section');
  assert.ok(!codes(`---\nlead: Long guide.\n---\n\n# Guide\n\n## Steps\n\n${bigBullets}\n\n:::deep Spec\nDetail.\n:::\n`).includes('depth'));
}

test('check cli on markdown and all readability rules', () => {
  const dir = temporaryDirectory();
  const src = `${dir}/good.md`;
  fs.writeFileSync(src, RUNBOOK_MD);
  assertTheCheckCommandPassesACleanFileAndFailsOnFindings(dir, src);
  assertTheSummaryHeadingAndSectionRules();
  assertTheParagraphAltGlossaryAndDepthRules();
});

test('doctor names every frequent unexplained term, leftover dockit new text and long list items issue 134', () => {
  const terms = diagnoseMd('# Title\n\nSSOとRBACを使う。SSO は CI で試す。RBAC は E2E と B2B で使う。CI と E2E と B2B も使う。ID と ID と PDF と PDF と Q3 と Q3 と XYZ。\n\n[spec](docs/SPEC.md) [spec](docs/SPEC.md)\n').findings;
  assert.deepEqual(terms, [{ code: 'glossary', line: 3, terms: ['SSO', 'RBAC', 'CI', 'E2E', 'B2B'].map(term => ({ term, count: 2 })), glossaryLine: null }], 'every term used twice or more, two-letter ones and ones written right next to Japanese included; not ID, PDF, Q3 or a link target');
  const inGlossary = diagnoseMd('# Title\n\nOIDC, OIDC, CI and CI.\n\n:::glossary\n- OIDC (OpenID Connect): A login standard.\n- Continuous integration | CI: Builds on every push.\n:::\n').findings;
  assert.deepEqual(inGlossary, []);
  const partly = diagnoseMd('# Title\n\nPKCE, PKCE, SAML and SAML.\n\n:::glossary\n- SAML: Older login standard.\n:::\n').findings;
  assert.deepEqual(partly, [{ code: 'glossary', line: 3, terms: [{ term: 'PKCE', count: 2 }], glossaryLine: 5 }], 'the finding points at the glossary to extend');
  assert.deepEqual(codes('# Title\n\nCIA and CIAO, CIA and CIAO.\n\n:::glossary\n- CIAO: Hello.\n:::\n'), ['glossary'], 'a term is explained only by a glossary name that is that word, not one that contains it');

  for (const lang of ['ja', 'en']) {
    const template = newDocumentTemplate(lang);
    const leftovers = diagnoseMd(template).findings;
    assert.ok(leftovers.length >= 8 && leftovers.every(f => f.code === 'template'), `${lang}: ${JSON.stringify(leftovers)}`);
    const lines = template.split('\n');
    for (const f of leftovers) assert.equal(lines[f.line - 1].trim(), f.text, `${lang}: line ${f.line}`);
    assert.ok(leftovers.some(f => f.text.startsWith('lead: ')), 'the template lead is a leftover');
    assert.ok(!leftovers.some(f => /^(?:---|:::(?!analogy )|##|badge:|toc:)/.test(f.text)), 'structure and generic titles are not leftovers; the example analogy title is');
  }
  assert.deepEqual(codes(newDocumentTemplate('en').replace(/^(?!---|:::(?!analogy )|##|badge:|toc:)(.+)$/gm, '$1 (rewritten)')), [], 'a template whose example lines are all rewritten has no leftover');

  const long = 'x'.repeat(601);
  const longItems = md => diagnoseMd(md).findings.filter(f => f.code === 'long-item');
  assert.deepEqual(longItems(`# T\n\n- short\n- ${long}\n1. ${long}\n`), [{ code: 'long-item', line: 4, width: 601 }, { code: 'long-item', line: 5, width: 601 }]);
  assert.deepEqual(longItems(`# T\n\n- ${'x'.repeat(600)}\n- ${'あ'.repeat(301)}\n`).map(f => f.line), [4], 'display width: a wide character counts 2');
  assert.deepEqual(codes(`# T\n\n:::deep Details\n- ${long}\n:::\n\n\`\`\`\n- ${long}\n\`\`\`\n`), [], 'detail already in :::deep, or code, is not flagged');

  const prose = Array.from({ length: 40 }, (_, i) => `Line ${i} of plain prose keeps this last section going on and on.`).join('\n');
  assert.deepEqual(diagnoseMd(`---\nlead: Has lead.\n---\n\n# T\n\n## Last\n\n${prose}\n`).findings.filter(f => f.code === 'section'), [{ code: 'section', line: 7, title: 'Last' }], 'the last section is checked too');
});

test('cli build neutralizes javascript url in page', () => {
  const dir = temporaryDirectory();
  const badMd = `${dir}/xss.md`;
  const badOut = `${dir}/xss.html`;
  fs.writeFileSync(badMd, '# XSS Test\n\n[Click](javascript:alert(1))\n');
  const r = dockit(['html', badMd, '-o', badOut]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!readUtf8(badOut).includes('javascript:'));
});

test('playground bundle substitutions and ui hooks', () => {
  const outPg = `${temporaryDirectory()}/playground.html`;
  const rPg = dockit(['playground', '-o', outPg]);
  assert.equal(rPg.code, 0, rPg.stderr);
  const pgHtml = readUtf8(outPg);
  for (const placeholder of ['__KIT_CSS__', '__KIT_JS__', '__STUDIO_CSS__', '__STUDIO_JS__', '__STUDIO_TOKEN__']) {
    assert.ok(!pgHtml.includes(placeholder), placeholder);
  }
  assert.ok(pgHtml.includes('<meta name="dk-studio-token" content="">'));
  const hooks = [
    'dk-flow',
    'data-checklist',
    'id="btn-doctor"',
    'id="btn-undo"',
    'id="btn-redo"',
    'id="cmd-palette"',
    'id="slash-menu"',
    'id="side-handle"',
    'id="split-handle"',
    'id="find-bar"',
    'id="proj-search-in"',
    'data-preview-calm',
    'data-ins="tldr"',
    'pick_open_file',
    'sandbox="allow-scripts allow-modals"',
    'id="pv-bridge"',
    'referrerpolicy="no-referrer"',
  ];
  for (const hook of hooks) assert.ok(pgHtml.includes(hook), hook);
  const pvTag = pgHtml.match(/<iframe id="pv"[^>]*>/)[0];
  assert.ok(!pvTag.includes('allow-same-origin'), "the preview has an opaque origin, never the app's origin, storage or bridge");
  assert.deepEqual(elementsWithAStyleAttribute(readUtf8(`${REPO}/packages/cli/studio/index.html`)), [], 'Studio styles live in its stylesheet, never in a style attribute');
  assert.deepEqual(elementsWithAStyleAttribute('<p data-style="x" title="style=y">a</p><b style="color: red">b</b>'), ['b'], 'a data-style attribute or style= in a value is not a style attribute');
});

function elementsWithAStyleAttribute(html) {
  const styled = [];
  parseHtml(html, {
    onopentag: (tag, attributes) => {
      if (attributes.has('style')) styled.push(tag);
    },
  });
  return styled;
}

test('slugger and frontmatter units', () => {
  const sequence = compileMd('# Doc\n\n## 日本語 見出し\n\n## `foo` & Bar\n\n## !!!\n\n## Setup\n\n## Setup\n\n## Setup\n').bodyHtml;
  assert.deepEqual(headingIds(sequence), ['日本語-見出し', 'foo-bar', 'section', 'setup', 'setup-2', 'setup-3']);
  assert.deepEqual(headingIds(compileMd('# Doc\n\n## <code>foo</code> &amp; Bar\n').bodyHtml), ['foo-bar']);

  const { meta, body } = splitFrontmatter(
    '\ufeff---\r\n'
    + '# comment line\r\n'
    + 'title: "Quoted: Title"\r\n'
    + "lead: 'Single quoted'\r\n"
    + 'url: https://example.com:8080/docs\r\n'
    + '---\r\n'
    + '# Body\r\n',
  );
  assert.deepEqual(meta, {
    title: 'Quoted: Title',
    lead: 'Single quoted',
    url: 'https://example.com:8080/docs',
  });
  assert.equal(body, '# Body\n');

  const unclosed = '---\ntitle: Unclosed\n# Heading\n';
  const split = splitFrontmatter(unclosed);
  assert.deepEqual([split.meta, split.body], [{}, unclosed]);
});

test('build wrap flags and error paths', () => {
  const dir = temporaryDirectory();
  const doc = `${dir}/doc.md`;
  fs.writeFileSync(doc, '# Main\n\n## Sec 1\n\nText.\n\n## Sec 2\n\nMore.\n');

  const outToc = `${dir}/toc.html`;
  const rToc = dockit(['html', doc, '-o', outToc]);
  assert.equal(rToc.code, 0, rToc.stderr);
  assert.equal(rToc.stdout.trim().split(/\r\n|\r|\n/).length, 1, 'a build prints one line for the page');
  const htmlToc = readUtf8(outToc);
  assert.ok(htmlToc.includes('class="dk-toc"'));
  assert.ok(htmlToc.includes('class="dk-shell dk-shell-toc"'));

  const notoc = `${dir}/notoc.md`;
  fs.writeFileSync(notoc, '---\ntoc: false\n---\n' + readUtf8(doc));
  const outNotoc = `${dir}/notoc.html`;
  const rNotoc = dockit(['html', notoc, '-o', outNotoc]);
  assert.equal(rNotoc.code, 0, rNotoc.stderr);
  const htmlNotoc = readUtf8(outNotoc);
  assert.ok(!htmlNotoc.includes('class="dk-toc"'), 'frontmatter `toc: false` omits the TOC');
  assert.ok(!htmlNotoc.includes('class="dk-shell dk-shell-toc"'));

  const broken = `${dir}/broken.md`;
  fs.writeFileSync(broken, '# Broken\n\nSee [missing](#no-such-anchor).\n');
  const rFail = dockit(['html', broken, '-o', `${dir}/b1.html`]);
  assert.equal(rFail.code, 1, 'a broken internal link fails the page check');
  assert.ok(rFail.stderr.includes('broken internal link #no-such-anchor'), rFail.stderr);
  assert.ok(fs.statSync(`${dir}/b1.html`).isFile(), 'a page that fails the check is still written');

  const rMissing = dockit(['html', `${dir}/nope.md`]);
  assert.notEqual(rMissing.code, 0);
  assert.ok(rMissing.stderr.includes('file not found'), rMissing.stderr);

  const noH1 = `${dir}/noh1.html`;
  fs.writeFileSync(noH1, '<p>No heading</p>');
  const rNoh1 = dockit(['html', noH1, '-o', `${dir}/noh1-out.html`]);
  assert.notEqual(rNoh1.code, 0);
  assert.ok(rNoh1.stderr.includes('has no <h1>'), rNoh1.stderr);

  const styled = `${dir}/styled.html`;
  fs.writeFileSync(styled, '<h1>Styled</h1><p style="color:red">hi</p>');
  const rWfail = dockit(['html', styled, '-o', `${dir}/w1.html`]);
  assert.equal(rWfail.code, 1);
  assert.ok(rWfail.stderr.includes('inline style= forbidden'), rWfail.stderr);
});

const MISSPELLED_ANCHORS_MD = '# Notes\n\n## Date (2026-12-11) heading\n\nText.\n\n## 会議メモ：第2回\n\nSee [the date](#date-2026-12-11), [the memo](#会議メモ) and [nothing](#zzz).\n';

function assertEachBrokenLinkNamesTheClosestId(stderr, page) {
  const lines = stderr.split('\n').filter(line => line.includes('broken internal link'));
  assert.equal(lines.length, 3, stderr);
  assert.ok(lines.every(line => line.startsWith(`${page}: `)), stderr);
  const findings = lines.map(line => line.slice(`${page}: `.length));
  assert.match(findings[0], /^broken internal link #date-2026-12-11 \(line \d+\); did you mean #date-2026-12-11-heading\?$/);
  assert.match(findings[1], /^broken internal link #会議メモ \(line \d+\); did you mean #会議メモ-第2回\?$/);
  assert.match(findings[2], /^broken internal link #zzz \(line \d+\)$/, 'no id is close, so the finding names none');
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

test('minify cli valid wcag failure and missing input', () => {
  const dir = temporaryDirectory();
  const goodCss = `${dir}/good.css`;
  fs.writeFileSync(goodCss, readUtf8(SRC_CSS) + '\n/* comment */\nbody { color: var(--ink-primary); }\n');
  const outOk = `${dir}/good.min.css`;
  const rOk = dockit(['minify', goodCss, '-o', outOk]);
  assert.equal(rOk.code, 0, rOk.stderr);
  assert.equal(readUtf8(outOk), minifyCss(readUtf8(goodCss)) + '\n');
  const frozen = readUtf8(`${REPO}/tests/fixtures/frozen/minify-input.css`);
  expect({ input: frozen, output: minifyCss(frozen) }).toMatchSnapshot();

  const badCss = `${dir}/bad.css`;
  fs.writeFileSync(badCss, readUtf8(SRC_CSS).replace(/--ink-primary: #[0-9a-f]{6}/, '--ink-primary: #444444'));
  const partialCss = `${dir}/partial.css`;
  fs.writeFileSync(partialCss, ':root { --bg-canvas: #111214; --ink-primary: #f5f5f5; }\n');
  const rPartial = dockit(['minify', partialCss, '-o', `${dir}/partial.min.css`]);
  assert.equal(rPartial.code, 1, 'a stylesheet without the theme tokens is not a pass (#73)');
  assert.ok(rPartial.stderr.includes('WCAG audit [dark]: --bg-surface is missing'), rPartial.stderr);
  const outBad = `${dir}/bad.min.css`;
  const rBad = dockit(['minify', badCss, '-o', outBad]);
  assert.equal(rBad.code, 1);
  assert.ok(rBad.stderr.includes('WCAG AA contrast failure'), rBad.stderr);
  assert.ok(!fs.existsSync(outBad), 'failed minify must not write output CSS');

  const rMiss = dockit(['minify', `${dir}/missing.css`, '-o', `${dir}/m.css`]);
  assert.notEqual(rMiss.code, 0);
  assert.ok(rMiss.stderr.includes('source CSS not found'), rMiss.stderr);
});

test('pdf cli html input and error paths', () => {
  const dir = temporaryDirectory();
  const htmlIn = `${dir}/page.html`;
  fs.writeFileSync(htmlIn, '<!doctype html><html><body><h1>From HTML</h1></body></html>');
  const mdIn = `${dir}/doc.md`;
  fs.writeFileSync(mdIn, '# From Markdown\n\nBody.\n');
  const logFile = `${dir}/browser_args.json`;
  const env = { DOCKIT_BROWSER: stubBrowser(dir, logFile) };

  const outHtmlPdf = `${dir}/from_html.pdf`;
  const rHtml = dockit(['pdf', htmlIn, '-o', outHtmlPdf], { env });
  assert.equal(rHtml.code, 0, rHtml.stderr);
  assert.ok(fs.readFileSync(outHtmlPdf).subarray(0, 8).equals(Buffer.from('%PDF-1.4')));
  const seenArgs = JSON.parse(readUtf8(logFile));
  assert.equal(seenArgs.at(-1), pathToFileURL(fs.realpathSync(htmlIn)).href, 'an .html input goes to the browser as its own file URI');

  const rMd = dockit(['pdf', mdIn, '-o', `${dir}/from_md.pdf`], { env });
  assert.equal(rMd.code, 0, rMd.stderr);
  assert.ok(!rMd.stdout.includes('doc-kit brief'), 'no finding, nothing extra: ' + rMd.stdout);
  fs.copyFileSync(`${REPO}/tests/fixtures/plain_llm.md`, `${dir}/plain.md`);
  const rPlain = dockit(['pdf', `${dir}/plain.md`, '-o', `${dir}/plain.pdf`], { env });
  assert.equal(rPlain.code, 0, 'findings never fail the build');
  assert.ok(rPlain.stdout.startsWith(AGENT_BRIEF), rPlain.stdout);
  assert.match(rPlain.stdout, /plain\.md:1: no summary at the top/);
  assert.match(rPlain.stdout, /\nexported \S+plain\.pdf [^\n]+\ndockit pdf: 8 findings in \S*plain\.md \(above\); the PDF is built, but fix them in the \.md and run dockit again\n$/);
  const seenMdArgs = JSON.parse(readUtf8(logFile));
  assert.ok(seenMdArgs.at(-1).endsWith('/print.html'), 'Markdown is compiled to a temporary print.html first');

  const rMiss = dockit(['pdf', `${dir}/missing.html`]);
  assert.notEqual(rMiss.code, 0);
  assert.ok(rMiss.stderr.includes('file not found'), rMiss.stderr);

  const rNob = dockitWithNoBrowserInstalled(dir, ['pdf', htmlIn, '-o', `${dir}/nob.pdf`]);
  assert.notEqual(rNob.code, 0);
  assert.ok(rNob.stderr.includes('no Chromium-family browser found'), rNob.stderr);
});

test('list and inline escape edge cases', () => {
  const md = '# Edges\n\n'
    + '- outer\n'
    + '  - mid\n'
    + '    - leaf\n'
    + '1. ordered one\n'
    + '2. ordered two\n\n'
    + 'Use `<b>literal</b> *raw*` and A & B < C > D.\n\n'
    + '~~~md\n'
    + ':::info Not a directive\n'
    + 'inside tilde fence\n'
    + ':::\n'
    + '~~~\n';
  const body = compileMd(md).bodyHtml;
  assert.ok(body.includes('<ul><li>outer<ul><li>mid<ul><li>leaf</li></ul></li></ul></li></ul>'), body);
  assert.ok(body.includes('<ol><li>ordered one</li><li>ordered two</li></ol>'), body);
  assert.ok(body.includes('<code>&lt;b&gt;literal&lt;/b&gt; *raw*</code>'), body);
  assert.ok(body.includes('A &amp; B &lt; C &gt; D.'), body);
  assert.ok(!body.includes('dk-callout'), body);
  assert.ok(body.includes(':::info Not a directive'), body);
});

test('html wraps an html fragment', () => {
  const dir = temporaryDirectory();
  const body = `${dir}/body.html`;
  const out = `${dir}/page.html`;
  fs.writeFileSync(body, '<h1>Wrapped Title</h1><p>Clean body.</p>');
  const rOut = dockit(['html', body, '-o', out]);
  assert.equal(rOut.code, 0, rOut.stderr);
  assert.ok(readUtf8(out).includes('<title>Wrapped Title</title>'));
  const rNext = dockit(['html', body]);
  assert.equal(rNext.code, 0, rNext.stderr);
  assert.ok(readUtf8(`${dir}/body.page.html`).includes('<title>Wrapped Title</title>'));
  assert.equal(readUtf8(body), '<h1>Wrapped Title</h1><p>Clean body.</p>', 'without -o the page goes next to the fragment');
  const rPage = dockit(['html', out]);
  assert.notEqual(rPage.code, 0, 'a whole page is not a fragment: it is refused');
  assert.ok(rPage.stderr.includes('dockit check'), rPage.stderr);
  const hidden = `${dir}/hidden.html`;
  fs.writeFileSync(hidden, '<!-- <h1>Comment</h1> --><style>h1{}</style><svg><text><h1>Drawn</h1></text></svg><h1>Real <em>A &amp; B</em> &lt;C&gt;</h1>');
  const rHidden = dockit(['html', hidden, '-o', `${dir}/hidden.page.html`]);
  assert.equal(rHidden.code, 0, rHidden.stderr);
  assert.ok(readUtf8(`${dir}/hidden.page.html`).includes('<title>Real A &amp; B &lt;C&gt;</title>'), 'the title is the first h1 outside comments, styles, scripts and drawings, as text');
});

test('bench reports in process time and a whole run with node start up separately issue 58', () => {
  const r = dockit(['bench', SRC_SAMPLE]);
  assert.equal(r.code, 0, r.stderr);
  const inproc = r.stdout.match(/in-process build \+ WCAG check : mean ([0-9.]+)ms/);
  const run = r.stdout.match(/one `dockit html` process\s*: median ([0-9.]+)ms over (\d+) runs/);
  assert.ok(inproc, r.stdout);
  assert.ok(run, r.stdout);
  assert.ok(Number.parseFloat(run[1]) > Number.parseFloat(inproc[1]), 'a whole run also pays for Node start-up and imports');
  assert.ok(Number.parseInt(run[2], 10) >= 3);
  const staleClaimsThatARunCostsTheInProcessFigure = /~3ms|約 3ms|< 5ms|5ms 未満/;
  const docs = ['README.md', 'README.ja.md', 'docs/syntax.md', 'docs/syntax.en.md', 'skills/doc-kit/SKILL.md', 'apps/web/sample.md', 'apps/web/showcase/index.md'];
  for (const doc of docs) assert.doesNotMatch(readUtf8(`${REPO}/${doc}`), staleClaimsThatARunCostsTheInProcessFigure, doc);
});

const SKIP_TIMING_ON_CI = process.env.CI ? 'the 50 ms budget holds locally in make ci: shared CI runners are slower and too noisy for it' : false;

test.skipIf(SKIP_TIMING_ON_CI)('performance under 50ms', { tags: ['timing-budget'] }, () => {
  const kit = builtKit();
  const raw = readUtf8(SRC_SAMPLE);
  const samples = Array.from({ length: 3 }, () => buildAndCheckSample(kit, raw));
  const bestMs = Math.min(...samples);
  assert.ok(bestMs < 50, `Best of 3 build+check took ${bestMs.toFixed(2)}ms (budget: < 50ms)`);
});
