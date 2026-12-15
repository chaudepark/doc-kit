import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { ENHANCE_JS, readerTextByPageLanguage } from '../../packages/cli/cli/page.js';
import { buildPlaygroundHtml, catalogsDeclaration, classicScriptSource, studioJsModules } from '../../packages/cli/cli/studio.js';
import { recordedRun } from './recording-dom.js';
import { pageScriptJs } from './page-script.js';
import { REPO } from './run.js';
import { studioModuleJs } from './studio-dom.js';

const STUDIO_DIR = `${REPO}/packages/cli/studio`;
const read = file => fs.readFileSync(file, 'utf-8');
const bytes = text => Buffer.byteLength(text, 'utf-8');
const ENHANCE_SOURCE = pageScriptJs().replace(/\n+$/, '').replace('__READER_TEXT__', () => readerTextByPageLanguage());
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

test('the shipped page script calls the browser exactly as its readable source does, at load and on every event', async () => {
  await assertTheSameRecordedRun(ENHANCE_JS, ENHANCE_SOURCE, { handlers: 12, calls: 2000 });
});

test('the shipped Studio bundle calls the browser exactly as its readable modules do, at load and on every event', async () => {
  const shipped = shippedStudioBundle();
  assert.ok(bytes(shipped) < bytes(STUDIO_BUNDLE_OF_THE_SOURCES) * 0.85, `${bytes(shipped)} bytes shipped, ${bytes(STUDIO_BUNDLE_OF_THE_SOURCES)} in the sources`);
  await assertTheSameRecordedRun(shipped, STUDIO_BUNDLE_OF_THE_SOURCES, { handlers: 50, calls: 100000 });
});
