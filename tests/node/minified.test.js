import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { ENHANCE_JS, withReaderText } from '../../packages/cli/cli/page.ts';
import { buildPlaygroundHtml, catalogsDeclaration, classicScriptSource, studioJsModules } from '../../packages/cli/cli/studio.js';
import { recordedRun } from './recording-dom.js';
import { pageScriptJs } from './page-script.js';
import { REPO } from './run.js';
import { ENHANCE_OUTPUT } from '../../scripts/minify-js.js';
import { studioModuleJs } from './studio-dom.js';

const STUDIO_DIR = `${REPO}/packages/cli/studio`;
const read = file => fs.readFileSync(file, 'utf-8');
const bytes = text => Buffer.byteLength(text, 'utf-8');
const ENHANCE_SOURCE = withReaderText(pageScriptJs().replace(/\n+$/, ''));
const PAGE_SCRIPT_BUDGET = { raw: 13_300, gzip: 5_200 };
const BUDGET_SLACK = 0.02;
const STUDIO_BUNDLE_OF_THE_SOURCES = '(() => {\n' + catalogsDeclaration() + studioJsModules(STUDIO_DIR).map(name => classicScriptSource(studioModuleJs(name))).join('\n') + '\n})();';

function shippedStudioBundle() {
  const scripts = [...buildPlaygroundHtml('tok').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  const bundle = scripts.filter(script => script.startsWith('(()=>{const I18N_CATALOGS = '));
  assert.equal(bundle.length, 1, 'the Studio page inlines one Studio bundle');
  return bundle[0];
}

async function assertTheSameRecordedRun(shipped, source, least) {
  const fromSource = await recordedRun(source);
  const fromShipped = await recordedRun(shipped);
  assert.ok(fromSource.handlers >= least.handlers, `the readable source registers ${fromSource.handlers} handlers`);
  assert.ok(fromSource.log.length >= least.calls, `the readable source makes ${fromSource.log.length} host calls`);
  assert.deepEqual(fromShipped.log, fromSource.log);
}

test('the page script every built page embeds is minified from its sources in packages/cli/src/', () => {
  assert.ok(bytes(ENHANCE_JS) < bytes(ENHANCE_SOURCE) * 0.7, `${bytes(ENHANCE_JS)} bytes shipped, ${bytes(ENHANCE_SOURCE)} in the source`);
  assert.doesNotMatch(ENHANCE_JS, /\n/, 'the shipped page script is one line');
  assert.doesNotMatch(ENHANCE_JS, /\brootElement\b|\bshowTheme\b/, 'its own bindings are renamed');
});

test('the page script every built page embeds stays within its byte budget, raw and gzipped, and the budget follows it down', () => {
  const shipped = Buffer.from(read(ENHANCE_OUTPUT).replace(/\n+$/, ''));
  const sizes = { raw: shipped.length, gzip: zlib.gzipSync(shipped, { level: 9 }).length };
  for (const [unit, budget] of Object.entries(PAGE_SCRIPT_BUDGET)) {
    assert.ok(sizes[unit] <= budget, `packages/cli/assets/enhance.js is ${sizes[unit]} bytes ${unit}, over its budget of ${budget}: every page carries it, so shrink it, or raise PAGE_SCRIPT_BUDGET with the reason in the commit`);
    assert.ok(sizes[unit] >= budget * (1 - BUDGET_SLACK), `packages/cli/assets/enhance.js is ${sizes[unit]} bytes ${unit}, more than ${BUDGET_SLACK * 100}% under its budget of ${budget}: lower PAGE_SCRIPT_BUDGET, so the script cannot grow back silently`);
  }
});

test('the shipped page script calls the browser exactly as its readable source does, at load and on every event', async () => {
  await assertTheSameRecordedRun(ENHANCE_JS, ENHANCE_SOURCE, { handlers: 12, calls: 2000 });
});

test('the shipped Studio bundle calls the browser exactly as its readable modules do, at load and on every event', async () => {
  const shipped = shippedStudioBundle();
  assert.ok(bytes(shipped) < bytes(STUDIO_BUNDLE_OF_THE_SOURCES) * 0.85, `${bytes(shipped)} bytes shipped, ${bytes(STUDIO_BUNDLE_OF_THE_SOURCES)} in the sources`);
  await assertTheSameRecordedRun(shipped, STUDIO_BUNDLE_OF_THE_SOURCES, { handlers: 50, calls: 100000 });
});
