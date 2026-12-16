import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, onTestFinished, test, vi } from 'vitest';
import { loadKitCss, minifyCss } from '../../packages/cli/cli/css.ts';
import { readText } from '../../packages/cli/cli/io.ts';
import { ENHANCE_JS, PREVIEW_RELOAD_SCRIPT, buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { buildErrorPage } from '../../packages/cli/cli/live-preview.ts';
import { closeServer, serveOnFreePort } from '../../packages/cli/cli/loopback-server.ts';
import { buildPlaygroundHtml, catalogsDeclaration, resolveStudioDir } from '../../packages/cli/cli/playground.ts';
import { makeDevServer } from '../../packages/cli/cli/preview.ts';
import { makeStudioServer } from '../../packages/cli/cli/studio.ts';
import { STUDIO_MAX_POST_BYTES } from '../../packages/cli/cli/studio-api.ts';
import { StudioFileRefused } from '../../packages/cli/cli/studio-files.ts';
import { STUDIO_SCRIPTS_FILE, StudioAssetError, classicScriptSource, studioJsModules, vendoredStylesheets } from '../../packages/cli/cli/studio-scripts.ts';
import { SRC_CSS_PATH } from '../../packages/cli/cli/version.ts';
import { identifierName, parseJs } from './js-ast.ts';
import { NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.js';
import { isStudioModuleSource, studioModuleJs, studioModuleName } from './studio-dom.js';

const CHILD_ENV = { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', LANG: 'C', DOCKIT_BROWSER: NO_BROWSER };

const itemNames = items => items.map(item => item.name);
const exitCodeOf = child => new Promise(resolve => child.on('exit', resolve));

const scratchDir = () => temporaryDirectory('dockit-servers-');
const closeScriptSafely = text => text.replace(/<\/script/gi, '<\\/script');
const textOf = response => response.body.toString('utf-8');

function parseResponse(raw) {
  const split = raw.indexOf('\r\n\r\n');
  const [statusLine, ...lines] = raw.subarray(0, split).toString('latin1').split('\r\n');
  const headers = Object.fromEntries(lines.map(line => [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
  return { status: Number(statusLine.split(' ')[1]), headers, body: raw.subarray(split + 4) };
}

function rawRequest(port, payload) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = net.connect(port, '127.0.0.1', () => socket.end(payload));
    socket.on('data', chunk => chunks.push(chunk));
    socket.on('end', () => resolve(parseResponse(Buffer.concat(chunks))));
    socket.on('error', reject);
  });
}

function request(port, method, target, headers, body = Buffer.alloc(0)) {
  const head = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('');
  return rawRequest(port, Buffer.concat([Buffer.from(`${method} ${target} HTTP/1.1\r\n${head}Connection: close\r\n\r\n`, 'utf-8'), Buffer.from(body)]));
}

function makeStudioWorkspace(root) {
  const ws = { root };
  ws.outside = path.join(path.dirname(root), `dockit-outside-${process.pid}.md`);
  fs.writeFileSync(ws.outside, '# Outside\n');
  ws.note = path.join(root, 'notes.md');
  fs.writeFileSync(ws.note, '# Notes\n');
  ws.alt = path.join(root, 'guide.markdown');
  fs.writeFileSync(ws.alt, '# Guide\n');
  ws.makefile = path.join(root, 'Makefile');
  fs.writeFileSync(ws.makefile, 'all:\n\techo ok\n');
  ws.hiddenDir = path.join(root, '.hidden');
  fs.mkdirSync(ws.hiddenDir);
  ws.hiddenMd = path.join(ws.hiddenDir, 'secret.md');
  fs.writeFileSync(ws.hiddenMd, '# Secret\n');
  ws.dotMd = path.join(root, '.env.md');
  fs.writeFileSync(ws.dotMd, '# Dot\n');
  fs.mkdirSync(path.join(root, '.githooks'));
  ws.hook = path.join(root, '.githooks', 'pre-commit');
  fs.writeFileSync(ws.hook, '#!/bin/sh\nexit 0\n');
  ws.sub = path.join(root, 'sub');
  fs.mkdirSync(ws.sub);
  fs.mkdirSync(path.join(root, 'TARGET'));
  ws.upperTargetMd = path.join(root, 'TARGET', 'out.md');
  fs.writeFileSync(ws.upperTargetMd, '# Build\n');
  ws.symMd = path.join(root, 'link.md');
  fs.symlinkSync(ws.note, ws.symMd);
  ws.symDir = path.join(root, 'link_dir');
  fs.symlinkSync(ws.hiddenDir, ws.symDir);
  return ws;
}

const jsonPost = (ws, payload, extra = {}) => {
  const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf-8');
  return request(ws.port, 'POST', '/__api/file', { ...ws.authHeaders, 'Content-Type': 'application/json', 'Content-Length': body.length, ...extra }, body);
};

async function refusesAnUnsafeActiveFileBeforeItBinds(ws, root) {
  for (const badActive of [ws.makefile, ws.dotMd, ws.hiddenMd, ws.symMd]) {
    await assert.rejects(makeStudioServer(root, { activeFile: badActive }), StudioFileRefused);
  }
}

async function startsAndServesAHardenedPageThatRefusesDnsRebindingAndCors(ws, root) {
  const made = await makeStudioServer(root);
  ws.server = made.server;
  ws.port = ws.server.address().port;
  ws.token = made.token;
  ws.goodHost = `127.0.0.1:${ws.port}`;
  ws.goodOrigin = `http://127.0.0.1:${ws.port}`;
  ws.authHeaders = { Host: ws.goodHost, Origin: ws.goodOrigin, 'X-Dockit-Token': ws.token };
  assert.match(ws.token, /^[A-Za-z0-9_-]{43}$/);
  const page = await request(ws.port, 'GET', '/', { Host: ws.goodHost });
  assert.equal(page.status, 200);
  assert.ok(page.body.toString('utf-8').includes(`<meta name="dk-studio-token" content="${ws.token}">`));
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal((await request(ws.port, 'GET', '/', { Host: `evil.example:${ws.port}` })).status, 403);
  const options = await request(ws.port, 'OPTIONS', '/__api/file', { Host: ws.goodHost, Origin: 'https://evil.example' });
  assert.equal(options.status, 405);
  assert.equal(options.headers['access-control-allow-origin'], undefined);
  const put = await request(ws.port, 'PUT', '/', { Host: ws.goodHost });
  assert.equal(put.status, 501);
  assert.equal(put.body.toString('utf-8'), 'Not Implemented');
}

async function apiRefusesMissingWrongOrNonAsciiTokensAndForeignHostsOrOrigins(ws) {
  for (const badHeaders of [
    { Host: ws.goodHost },
    { Host: ws.goodHost, 'X-Dockit-Token': 'wrong-token' },
    { Host: ws.goodHost, 'X-Dockit-Token': 'é' },
    { Host: `evil.example:${ws.port}`, 'X-Dockit-Token': ws.token },
    { Host: ws.goodHost, Origin: 'https://evil.example', 'X-Dockit-Token': ws.token },
    { Host: ws.goodHost, Origin: 'null', 'X-Dockit-Token': ws.token },
    { 'X-Dockit-Token': ws.token },
  ]) {
    assert.equal((await request(ws.port, 'GET', '/__api/files', badHeaders)).status, 403, JSON.stringify(badHeaders));
  }
  assert.equal((await request(ws.port, 'GET', '/__api/nope', ws.authHeaders)).status, 404);
}

async function listsOnlyVisibleNonSymlinkMarkdownInTheFrozenJsonLayout(ws, root) {
  const listed = await request(ws.port, 'GET', '/__api/files', ws.authHeaders);
  assert.equal(listed.status, 200);
  assert.equal(listed.headers['content-type'], 'application/json; charset=utf-8');
  const body = textOf(listed);
  expect(body.replaceAll(root, '@ROOT@') + '\n').toMatchSnapshot();
  assert.deepEqual(new Set(itemNames(JSON.parse(body).files)), new Set(['notes.md', 'guide.markdown']));
}

async function readsListedMarkdownAndNothingElse(ws, root) {
  for (const [okPath, text] of [[ws.note, '# Notes\n'], [ws.alt, '# Guide\n']]) {
    const got = await request(ws.port, 'GET', `/__api/file?path=${encodeURIComponent(okPath)}`, ws.authHeaders);
    assert.equal(got.status, 200);
    assert.equal(got.body.toString('utf-8'), text);
  }
  for (const badPath of [ws.makefile, ws.hiddenMd, ws.dotMd, ws.hook, ws.symMd, path.join(ws.symDir, 'secret.md'), ws.upperTargetMd, ws.outside, 'notes.md', `${root}/notes.md\0.txt`, ws.sub]) {
    assert.equal((await request(ws.port, 'GET', `/__api/file?path=${encodeURIComponent(badPath)}`, ws.authHeaders)).status, 403, badPath);
  }
}

async function postRefusesCrossOriginABadTokenAndTextPlain(ws) {
  const payload = Buffer.from(JSON.stringify({ path: ws.note, content: '# Updated\n' }));
  const jsonWithLength = { 'Content-Type': 'application/json', 'Content-Length': payload.length };
  for (const refused of [
    { Host: ws.goodHost, Origin: 'https://evil.example', 'X-Dockit-Token': ws.token, ...jsonWithLength },
    { Host: ws.goodHost, Origin: 'null', 'X-Dockit-Token': ws.token, ...jsonWithLength },
    { Host: ws.goodHost, 'X-Dockit-Token': 'é', ...jsonWithLength },
  ]) {
    assert.equal((await request(ws.port, 'POST', '/__api/file', refused, payload)).status, 403);
  }
  assert.equal((await jsonPost(ws, { path: ws.note, content: '# Updated\n' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(fs.readFileSync(ws.note, 'utf-8'), '# Notes\n');
}

async function postRefusesAMissingNonNumericNegativeOrOversizedContentLength(ws) {
  for (const [line, expected] of [
    ['', 400],
    ['Content-Length: abc\r\n', 400],
    ['Content-Length: -1\r\n', 400],
    [`Content-Length: ${STUDIO_MAX_POST_BYTES + 1}\r\n`, 413],
    [`Content-Length: ${'9'.repeat(5000)}\r\n`, 400],
  ]) {
    const raw = `POST /__api/file HTTP/1.1\r\nHost: ${ws.goodHost}\r\nOrigin: ${ws.goodOrigin}\r\nX-Dockit-Token: ${ws.token}\r\nContent-Type: application/json\r\n${line}Connection: close\r\n\r\n`;
    assert.equal((await rawRequest(ws.port, raw)).status, expected, line.slice(0, 30));
  }
  const noToken = `POST /__api/file HTTP/1.1\r\nHost: ${ws.goodHost}\r\nContent-Type: application/json\r\nContent-Length: ${STUDIO_MAX_POST_BYTES + 1}\r\nConnection: close\r\n\r\n`;
  assert.equal((await rawRequest(ws.port, noToken)).status, 403, 'the token is checked before the length');
}

async function postRefusesMalformedJsonWrongTypesAndLoneSurrogatesWithoutTruncating(ws) {
  const surrogate = `{"path":${JSON.stringify(ws.note)},"content":"keep \\ud800 me"}`;
  for (const bad of ['{bad json', '[]', JSON.stringify({ path: 123, content: 'x' }), surrogate]) {
    assert.equal((await jsonPost(ws, bad)).status, 400, bad);
  }
  assert.equal(fs.readFileSync(ws.note, 'utf-8'), '# Notes\n');
}

async function postRefusesEveryPathButAnExistingVisibleMarkdownFile(ws, root) {
  const newMd = path.join(root, 'new-file.md');
  for (const target of [ws.makefile, ws.hook, ws.hiddenMd, ws.dotMd, ws.symMd, path.join(ws.symDir, 'secret.md'), ws.upperTargetMd, ws.sub, newMd, ws.outside, 'notes.md']) {
    assert.equal((await jsonPost(ws, { path: target, content: 'pwned' })).status, 403, target);
  }
  assert.equal(fs.existsSync(newMd), false);
  assert.equal(fs.readFileSync(ws.hook, 'utf-8'), '#!/bin/sh\nexit 0\n');
  assert.equal(fs.readFileSync(ws.makefile, 'utf-8'), 'all:\n\techo ok\n');
}

async function postUpdatesAnExistingMdAndMarkdownFile(ws) {
  for (const [okPath, text] of [[ws.note, '# Updated Notes\n'], [ws.alt, '# Updated Guide\n']]) {
    const saved = await jsonPost(ws, { path: okPath, content: text });
    assert.equal(saved.status, 200);
    assert.deepEqual(JSON.parse(saved.body.toString('utf-8')), { ok: true });
    assert.equal(fs.readFileSync(okPath, 'utf-8'), text);
  }
}

describe('studio server', () => {
  const root = path.join(scratchDir(), 'studio-root');
  fs.mkdirSync(root);
  const ws = makeStudioWorkspace(root);
  afterAll(() => fs.rmSync(ws.outside, { force: true }));
  afterAll(() => ws.server && closeServer(ws.server));

  test('refuses an unsafe active file before it binds', () => refusesAnUnsafeActiveFileBeforeItBinds(ws, root));
  test('starts and serves a hardened page that refuses DNS rebinding and CORS', () => startsAndServesAHardenedPageThatRefusesDnsRebindingAndCors(ws, root));
  test('API refuses missing, wrong or non-ASCII tokens and foreign hosts or origins', () => apiRefusesMissingWrongOrNonAsciiTokensAndForeignHostsOrOrigins(ws));
  test('lists only visible, non-symlink Markdown, in the frozen JSON layout', () => listsOnlyVisibleNonSymlinkMarkdownInTheFrozenJsonLayout(ws, root));
  test('reads listed Markdown and nothing else', () => readsListedMarkdownAndNothingElse(ws, root));
  test('POST refuses cross-origin, a bad token and text/plain', () => postRefusesCrossOriginABadTokenAndTextPlain(ws));
  test('POST refuses a missing, non-numeric, negative or oversized Content-Length', () => postRefusesAMissingNonNumericNegativeOrOversizedContentLength(ws));
  test('POST refuses malformed JSON, wrong types and lone surrogates without truncating', () => postRefusesMalformedJsonWrongTypesAndLoneSurrogatesWithoutTruncating(ws));
  test('POST refuses every path but an existing visible Markdown file', () => postRefusesEveryPathButAnExistingVisibleMarkdownFile(ws, root));
  test('POST updates an existing .md and .markdown file', () => postUpdatesAnExistingMdAndMarkdownFile(ws));
});

const FROZEN_STUDIO_CSS = "/* studio */\nbody {\n  color: red;\n}\n.x::after { content: '</style>'; }\n";
const FROZEN_STUDIO_MODULES = ['b.js', 'a.js', 'c.js'];
const FROZEN_STUDIO_FILES = {
  'a.js': "const A=`__KIT_CSS__ and __STUDIO_TOKEN__`",
  'b.js': 'const B=`</script>`,C=`</SCRIPT >`;',
  'c.js': 'const D=`export { e };`;',
};

function fakeStudio(dir, modules, scripts, css = 'body { color: red; }') {
  const studio = path.join(dir, 'studio');
  fs.mkdirSync(path.join(studio, 'js'), { recursive: true });
  fs.mkdirSync(path.join(studio, 'styles'));
  fs.writeFileSync(path.join(studio, 'styles', 'studio.css'), css);
  fs.writeFileSync(
    path.join(studio, 'index.html'),
    '<html><head><meta name=t content="__STUDIO_TOKEN__"><style>__STUDIO_CSS__</style></head><body>'
      + '<script type="text/plain">__KIT_CSS__</script><script type="text/plain">__KIT_JS__</script>'
      + '<script>__STUDIO_JS__</script></body></html>',
  );
  fs.writeFileSync(path.join(studio, 'js', 'manifest.json'), JSON.stringify({ modules }));
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), JSON.stringify(scripts));
  return studio;
}

const SHIPPED_STUDIO_SCRIPTS = JSON.parse(fs.readFileSync(`${REPO}/packages/cli/studio/${STUDIO_SCRIPTS_FILE}`, 'utf-8'));
const STUDIO_SOURCE = name => studioModuleJs(name);
const DECLARES_ITS_NAME = new Set(['FunctionDeclaration', 'ClassDeclaration']);
const bindingsOf = statement => (statement.type === 'VariableDeclaration' ? statement.declarations.map(({ id }) => identifierName(id)) : [DECLARES_ITS_NAME.has(statement.type) ? statement.id.name : undefined]);
const topLevelBindings = (name, source) => parseJs(name, source).program.body.flatMap(bindingsOf).filter(binding => binding !== undefined);

test('the playground fills a fixed Studio template exactly as frozen, around the current kit CSS and enhance script', () => {
  const token = 'tok"en<&>\'';
  const studio = fakeStudio(scratchDir(), FROZEN_STUDIO_MODULES, FROZEN_STUDIO_FILES, FROZEN_STUDIO_CSS);
  const kitCss = closeScriptSafely(loadKitCss());
  const kitJs = closeScriptSafely(ENHANCE_JS);
  const out = buildPlaygroundHtml(token, studio);
  assert.equal(out.split(kitCss).length, 2, 'the kit CSS is inlined exactly once');
  assert.equal(out.split(kitJs).length, 2, 'the enhance script is inlined exactly once');
  assert.equal(out.split(catalogsDeclaration()).length, 2, 'the catalogs are declared exactly once');
  const vendoredCss = minifyCss(vendoredStylesheets());
  assert.ok(vendoredCss.includes('.pce-textarea') && out.split(`<style>${vendoredCss}`).length === 2, 'the stylesheets of the vendored libraries come first in the Studio CSS, exactly once');
  expect(out.replace(vendoredCss, () => '<VENDORED CSS>').replace(kitCss, () => '<KIT CSS>').replace(kitJs, () => '<ENHANCE JS>').replace(catalogsDeclaration(), () => '<I18N CATALOGS>\n')).toMatchSnapshot();
  const real = buildPlaygroundHtml(token);
  assert.ok(real.includes('<meta name="dk-studio-token" content="tok&quot;en&lt;&amp;&gt;&#x27;">'));
  const shipped = studioJsModules(`${REPO}/packages/cli/studio`).map(name => closeScriptSafely(SHIPPED_STUDIO_SCRIPTS[name]));
  assert.ok(real.includes(`<script>(()=>{${catalogsDeclaration()}${shipped.join(';')}})();</script>`), 'every prebuilt Studio script is inlined, in manifest order, in one shared scope');
});

test('the Studio scripts ship prebuilt and minified, one per manifest module, so the user never runs a minifier', () => {
  const modules = studioJsModules(`${REPO}/packages/cli/studio`);
  assert.deepEqual(Object.keys(SHIPPED_STUDIO_SCRIPTS), modules, 'packages/cli/studio/scripts.min.json holds the manifest modules in order: run make build');
  for (const name of modules) {
    const shipped = SHIPPED_STUDIO_SCRIPTS[name];
    const source = classicScriptSource(STUDIO_SOURCE(name));
    assert.ok(Buffer.byteLength(shipped) < Buffer.byteLength(source), `${name} ships smaller than its source`);
    assert.doesNotMatch(shipped, /^\s|^(?:import|export) \{|\n {2}/m, `${name} ships without indentation, imports or exports`);
    for (const binding of topLevelBindings(name, source)) {
      assert.match(shipped, new RegExp(`(?<![\\w$.])${binding.replace('$', '\\$')}(?![\\w$])`), `${name}: top-level ${binding} keeps its name, which the other modules and the runtime tests call it by`);
    }
  }
});

test('the repo manifest lists every studio script once, i18n.js first and app.js last', () => {
  const jsDir = `${REPO}/packages/cli/studio/js`;
  const modules = JSON.parse(fs.readFileSync(`${jsDir}/manifest.json`, 'utf-8')).modules;
  assert.deepEqual([...modules].sort(), fs.readdirSync(jsDir, { recursive: true }).filter(isStudioModuleSource).map(studioModuleName).sort(), 'a manifest name is the built module: app.js, whether its source is app.js or app.ts');
  assert.deepEqual(studioJsModules(`${REPO}/packages/cli/studio`), modules);
  assert.deepEqual(modules.slice(0, 3), ['i18n.js', 'editor.js', 'state.js'], 'the editor exists before state.js and every module that reads or writes its text');
  assert.equal(modules.at(-1), 'app.js');
  assert.equal(resolveStudioDir(), `${REPO}/packages/cli/studio`);
  assert.equal(resolveStudioDir(scratchDir()), null);
});

test('strips only a whole-line export statement', () => {
  const src = 'const a = 1;\nexport { a };\nconst s = "export { b };";\nexport { c,\n d };';
  assert.equal(classicScriptSource(src), 'const a = 1;\nconst s = "export { b };";\n');
});

test('strips only a whole-line import of another doc-kit module, which the bundle provides', () => {
  const src = "import { i18nText } from './i18n.js';\nimport { I18N_CATALOGS } from '../../cli/catalogs.ts';\nimport fs from 'node:fs';\nconst s = \"import { a } from './a.js';\";\n";
  assert.equal(classicScriptSource(src), "import fs from 'node:fs';\nconst s = \"import { a } from './a.js';\";\n");
});

test('the bundle declares every catalog before the first module', () => {
  const out = buildPlaygroundHtml('tok');
  const declared = out.indexOf('const I18N_CATALOGS = ');
  assert.ok(declared > 0 && declared < out.indexOf(SHIPPED_STUDIO_SCRIPTS['i18n.js']));
  assert.ok(out.includes(catalogsDeclaration()));
  assert.match(catalogsDeclaration(), /^const I18N_CATALOGS = \{"en":\{.*\},"ja":\{.*\}\};\n$/s);
});

test('follows manifest order and fills placeholders in one pass', () => {
  const studio = fakeStudio(scratchDir(), ['b.js', 'a.js'], { 'a.js': "const A='__KIT_CSS__ and __STUDIO_TOKEN__';", 'b.js': "const B='</script>';", 'c.js': 'const C=1;' });
  const out = buildPlaygroundHtml('tok"en', studio);
  assert.ok(out.includes("const B='<\\/script>';;const A='__KIT_CSS__ and __STUDIO_TOKEN__';})();"), 'the manifest orders the prebuilt scripts, and only its modules are inlined');
  assert.ok(!out.includes('const C=1;'));
  assert.ok(out.includes('content="tok&quot;en"'));
  assert.doesNotMatch(out.split('<script>')[0], /__(STUDIO|KIT)_[A-Z]+__/);
});

test('broken prebuilt Studio scripts raise StudioAssetError', () => {
  for (const scripts of [null, '{', 'null', '[]', JSON.stringify({ 'a.js': 1 }), JSON.stringify({})]) {
    const studio = fakeStudio(scratchDir(), ['a.js'], { 'a.js': '1;' });
    const scriptsPath = path.join(studio, STUDIO_SCRIPTS_FILE);
    if (scripts === null) fs.rmSync(scriptsPath);
    else fs.writeFileSync(scriptsPath, scripts);
    assert.throws(() => buildPlaygroundHtml('', studio), StudioAssetError, String(scripts));
  }
  const studio = fakeStudio(scratchDir(), ['a.js'], { 'a.js': '1;' });
  fs.rmSync(path.join(studio, STUDIO_SCRIPTS_FILE));
  assert.throws(() => buildPlaygroundHtml('', studio), { message: `Studio JS asset not found: ${path.join(studio, STUDIO_SCRIPTS_FILE)}` });
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), '{');
  assert.throws(() => buildPlaygroundHtml('', studio), { message: new RegExp(`^Prebuilt Studio scripts are unreadable: ${path.join(studio, STUDIO_SCRIPTS_FILE)}: `) });
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), '{}');
  assert.throws(() => buildPlaygroundHtml('', studio), { message: `Studio JS asset not found: ${path.join(studio, STUDIO_SCRIPTS_FILE)}: a.js` });
});

test('a broken manifest raises StudioAssetError', () => {
  for (const manifest of [null, '{', JSON.stringify({ modules: [] }), JSON.stringify({ modules: ['../x.js'] }), JSON.stringify({ modules: ['a.js', 'a.js'] }), JSON.stringify({ modules: ['a.js', 'gone.js'] })]) {
    const studio = fakeStudio(scratchDir(), ['a.js'], { 'a.js': '1;' });
    const manifestPath = path.join(studio, 'js', 'manifest.json');
    if (manifest === null) fs.rmSync(manifestPath);
    else fs.writeFileSync(manifestPath, manifest);
    assert.throws(() => buildPlaygroundHtml('', studio), StudioAssetError, String(manifest));
  }
});

const BROKEN_MANIFESTS = {
  missing: null,
  'not json': '{',
  empty: JSON.stringify({ modules: [] }),
  'path escape': JSON.stringify({ modules: ['../x.js'] }),
  duplicate: JSON.stringify({ modules: ['a.js', 'a.js'] }),
  'missing file': JSON.stringify({ modules: ['a.js', 'gone.js'] }),
};

const isPackageSource = src => !src.includes('__pycache__') && !src.endsWith('.py');

function writeManifest(jsDir, manifest) {
  fs.writeFileSync(path.join(jsDir, '..', STUDIO_SCRIPTS_FILE), JSON.stringify({ 'a.js': '1;' }));
  fs.rmSync(path.join(jsDir, 'manifest.json'), { force: true });
  if (manifest !== null) fs.writeFileSync(path.join(jsDir, 'manifest.json'), manifest);
}

function brokenManifestRun(dir, label) {
  const out = path.join(dir, `${label.replace(' ', '-')}.html`);
  const run = spawnSync(process.execPath, [path.join(dir, 'packages', 'cli', 'bin', 'dockit.ts'), 'playground', '-o', out], { cwd: dir, env: CHILD_ENV, encoding: 'utf-8' });
  return { ...run, wrote: fs.existsSync(out) };
}

test('a broken manifest makes dockit playground exit 1 with one dockit playground: line and write nothing', () => {
  const dir = scratchDir();
  fs.cpSync(`${REPO}/packages/cli`, path.join(dir, 'packages', 'cli'), { recursive: true, filter: isPackageSource });
  const jsDir = path.join(dir, 'packages', 'cli', 'studio', 'js');
  for (const [label, manifest] of Object.entries(BROKEN_MANIFESTS)) {
    writeManifest(jsDir, manifest);
    const run = brokenManifestRun(dir, label);
    assert.equal(run.status, 1, label);
    assert.equal(run.stdout, '', label);
    assert.match(run.stderr, /^dockit playground: [^\n]+\n$/, label);
    assert.equal(run.wrote, false, label);
  }
});

test('the studio server re-reads the prebuilt Studio scripts on each page load', async () => {
  const dir = scratchDir();
  const studio = fakeStudio(dir, ['a.js'], { 'a.js': "const VERSION='one';" });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'a.md'), '# A\n');
  const { server, token } = await makeStudioServer(path.join(dir, 'docs'), { studioDir: studio });
  onTestFinished(() => closeServer(server));
  const port = server.address().port;
  const page = () => request(port, 'GET', '/', { Host: `127.0.0.1:${port}` });
  let got = await page();
  assert.equal(got.status, 200);
  assert.ok(textOf(got).includes("const VERSION='one';"));
  assert.ok(textOf(got).includes(token));
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), JSON.stringify({ 'a.js': "const VERSION='two';" }));
  got = await page();
  assert.equal(got.status, 200);
  assert.ok(textOf(got).includes("const VERSION='two';"));
  fs.rmSync(path.join(studio, STUDIO_SCRIPTS_FILE));
  got = await page();
  assert.equal(got.status, 500);
  assert.ok(textOf(got).includes('Studio JS asset not found'));
});

test('serveOnFreePort skips a busy port', async () => {
  const taken = net.createServer();
  await new Promise(resolve => taken.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => taken.close());
  const busy = taken.address().port;
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const { server } = await serveOnFreePort(port => makeStudioServer(dir, { port }), busy);
  onTestFinished(() => closeServer(server));
  assert.notEqual(server.address().port, busy);
});

function receiveUntil(socket, marker, state) {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!state.received.includes(marker)) return;
      socket.removeListener('data', onData);
      resolve(state.received);
    };
    const onData = chunk => {
      state.received += chunk.toString('latin1');
      check();
    };
    socket.on('data', onData);
    socket.once('close', () => reject(new Error(`closed before ${marker}`)));
    check();
  });
}

const getPage = port => request(port, 'GET', '/', { Host: `127.0.0.1:${port}` });

function waitForPage(port, text) {
  return vi.waitFor(async () => {
    const body = textOf(await getPage(port));
    expect(body).toContain(text);
    return body;
  }, { timeout: 5000, interval: 20 });
}

test('serves the live page with framing guards and refuses foreign hosts or origins', async () => {
  const md = path.join(scratchDir(), 'live.md');
  fs.writeFileSync(md, '# Dev v1\n\nInitial body.\n');
  const { server, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  onTestFinished(stop);
  const port = server.address().port;
  const page = await getPage(port);
  assert.equal(page.status, 200);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.ok(textOf(page).includes('Dev v1'));
  assert.ok(textOf(page).includes('/__events'));
  assert.ok(textOf(page).includes(PREVIEW_RELOAD_SCRIPT));
  const kitCss = minifyCss(readText(SRC_CSS_PATH));
  assert.ok(textOf(page) === buildMarkdownFile(md, { kitCss, devReload: true }), 'the preview page is the dev-reload build of the file with the source kit CSS');
  for (const raw of [
    'GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
    'GET / HTTP/1.1\r\nConnection: close\r\n\r\n',
    `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
    'GET /__events HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
    `GET /__events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
  ]) {
    const refused = await rawRequest(port, raw);
    assert.equal(refused.status, 403, raw);
    assert.ok(!textOf(refused).includes('Dev v1'));
  }
  assert.equal((await request(port, 'OPTIONS', '/', { Host: `127.0.0.1:${port}` })).status, 405);
  assert.equal((await request(port, 'POST', '/', { Host: `127.0.0.1:${port}` })).status, 501);
});

async function expectReloadAfterAnEdit(sse, port, md) {
  sse.write(`GET /__events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\n\r\n`);
  const state = { received: '' };
  const head = await receiveUntil(sse, '\r\n\r\n', state);
  assert.match(head.split('\r\n')[0], / 200 /);
  assert.match(head.toLowerCase(), /content-type: text\/event-stream/);
  assert.doesNotMatch(head.toLowerCase(), /transfer-encoding/);
  fs.writeFileSync(md, '# Dev v2 Updated\n\nReloaded body.\n');
  const later = new Date(Date.now() + 1000);
  fs.utimesSync(md, later, later);
  await receiveUntil(sse, 'data: reload\n\n', state);
}

test('streams a reload event after an edit', async () => {
  const md = path.join(scratchDir(), 'live.md');
  fs.writeFileSync(md, '# Dev v1\n');
  const { server, livePreview, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  const port = server.address().port;
  const sse = net.connect(port, '127.0.0.1');
  try {
    await expectReloadAfterAnEdit(sse, port, md);
    const page = await getPage(port);
    assert.equal(page.status, 200);
    assert.ok(textOf(page).includes('Dev v2 Updated'));
    assert.ok(textOf(page).includes('Reloaded body.'));
  } finally {
    sse.destroy();
    stop();
  }
  assert.equal(server.listening, false, 'the server stops listening');
  assert.equal(livePreview.stopped, true, 'the watcher stops');
});

test('rebuilds only when the file content changes, not when only its timestamp does', async () => {
  const md = path.join(scratchDir(), 'touched.md');
  fs.writeFileSync(md, '# Same\n');
  const { livePreview, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  let rebuilds = 0;
  const rebuild = livePreview.rebuild.bind(livePreview);
  livePreview.rebuild = () => {
    rebuilds += 1;
    rebuild();
  };
  try {
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(md, later, later);
    await sleep(200);
    assert.equal(rebuilds, 0, 'a new timestamp with the same content rebuilds nothing');
    fs.writeFileSync(md, '# Changed\n');
    await expect.poll(() => rebuilds, { message: 'new content rebuilds once', interval: 20 }).toBe(1);
  } finally {
    stop();
  }
});

function listeningOn(port) {
  const blocker = net.createServer();
  return new Promise((resolve, reject) => blocker.once('error', reject).listen(port, '127.0.0.1', () => resolve(blocker)));
}

const holdingThePort = port => vi.waitFor(() => listeningOn(port), { timeout: 30_000, interval: 50 });

test('when the first port is taken the preview still builds the page once', async () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const blocker = await holdingThePort(4173);
  const script = `import { cmdPreview } from ${JSON.stringify(`${REPO}/packages/cli/cli/preview.ts`)};\nprocess.exitCode = await cmdPreview({ cmd: 'preview', input: ${JSON.stringify(`${dir}/a.md`)} });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env: CHILD_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', chunk => (out += chunk));
  const exited = exitCodeOf(child);
  try {
    await expect.poll(() => out, { timeout: 30_000, interval: 20 }).toMatch(/\(Ctrl\+C to stop\)\n/);
    assert.doesNotMatch(out, /:4173 /, 'the taken port is skipped');
    assert.equal(out.match(/\] rebuilt a\.md /g).length, 1, out);
  } finally {
    child.kill('SIGINT');
    await exited;
    blocker.close();
  }
});

const ERROR_PAGE_BYTES = ['# Broken \xff\xfe start\n', '# Broken again \xff\n', '# x \xe3\x81\x41 \n', '# x \xe3\x81', '# x \xe3\x41'].map(text => Buffer.from(text, 'latin1'));

async function servedErrorPage(dir, bytes) {
  const probe = path.join(dir, 'probe.md');
  fs.writeFileSync(probe, bytes);
  const { server, stop } = await makeDevServer(probe, { quiet: true });
  try {
    const page = await getPage(server.address().port);
    assert.equal(page.status, 200);
    return { bytes: bytes.toString('hex'), page: textOf(page) };
  } finally {
    stop();
  }
}

test('survives a bad save, shows the frozen error page and recovers on the next good save', async () => {
  const dir = scratchDir();
  const md = path.join(dir, 'live.md');
  fs.writeFileSync(md, ERROR_PAGE_BYTES[0]);
  const { server, livePreview, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  onTestFinished(stop);
  const port = server.address().port;
  const first = await waitForPage(port, 'dockit preview: build failed');
  assert.ok(first.includes('not UTF-8'));
  assert.ok(first.includes('/__events'));
  const pages = [];
  for (const bytes of ERROR_PAGE_BYTES) pages.push(await servedErrorPage(dir, bytes));
  expect(pages).toMatchSnapshot();
  fs.writeFileSync(md, '# Fixed v2\n');
  await waitForPage(port, 'Fixed v2');
  fs.writeFileSync(md, ERROR_PAGE_BYTES[1]);
  await waitForPage(port, 'dockit preview: build failed');
  fs.writeFileSync(md, '# Fixed v3\n');
  await waitForPage(port, 'Fixed v3');
  assert.equal(livePreview.stopped, false);
});

test('buildErrorPage escapes the file name and the error text', () => {
  const page = buildErrorPage('/tmp/a<b>.md', 'Error: "x" & \'y\'');
  assert.ok(page.includes('<p>a&lt;b&gt;.md did not build:</p><pre>Error: &quot;x&quot; &amp; &#x27;y&#x27;</pre>'));
  assert.ok(page.endsWith("<script>new EventSource('/__events').onmessage=()=>location.reload();</script></body></html>\n"));
});

const CLI_REFUSALS = [['studio', '@DIR@/missing'], ['studio', '@DIR@/link.md'], ['preview', '@DIR@/missing.md']];

function refusalOf(dir, argv) {
  const run = dockit(argv.map(arg => arg.replace('@DIR@', dir)), { cwd: dir });
  return { argv, code: run.code, stdout: run.stdout, stderr: run.stderr.replaceAll(dir, '@DIR@') };
}

test('studio and preview refuse a missing path or a symlinked file with the frozen one-line message and exit 1', () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'real.md'), '# Real\n');
  fs.symlinkSync(path.join(dir, 'real.md'), path.join(dir, 'link.md'));
  expect(CLI_REFUSALS.map(argv => refusalOf(dir, argv))).toMatchSnapshot();
});

test('without a terminal the servers print their URL, open nothing, and stop with 0 on Ctrl+C', async () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const marker = path.join(dir, 'browser-opened');
  const fake = path.join(dir, 'fake-browser');
  fs.writeFileSync(fake, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  for (const [label, call] of [['studio', `cmdStudio({ cmd: 'studio', target: ${JSON.stringify(dir)} })`], ['preview', `cmdPreview({ cmd: 'preview', input: ${JSON.stringify(`${dir}/a.md`)} })`]]) {
    const script = `import { cmdStudio } from ${JSON.stringify(`${REPO}/packages/cli/cli/studio.ts`)};\nimport { cmdPreview } from ${JSON.stringify(`${REPO}/packages/cli/cli/preview.ts`)};\nprocess.exitCode = await ${call};`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env: { ...CHILD_ENV, DOCKIT_BROWSER: fake, BROWSER: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => (out += chunk));
    const exited = exitCodeOf(child);
    await expect.poll(() => out, { timeout: 30_000, interval: 20 }).toMatch(/http:\/\/127\.0\.0\.1:\d+ \(Ctrl\+C to stop\)\n/);
    await sleep(300);
    assert.equal(fs.existsSync(marker), false, label);
    child.kill('SIGINT');
    assert.equal(await exited, 0, label);
    assert.ok(out.endsWith(`\n\n[${label}] stopped\n`), out);
    assert.match(out, label === 'studio' ? new RegExp(`^\\[studio\\] editing ${dir} at http://127\\.0\\.0\\.1:\\d+ \\(Ctrl\\+C to stop\\)\\n`) : /^\[preview\] rebuilt a\.md in \d+\.\d{2}ms\n\[preview\] serving a\.md at /);
  }
});

test('playground -o writes the current Studio bundle and reports it in the frozen line format', () => {
  const dir = scratchDir();
  const run = dockit(['playground', '-o', 'pg.html'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stderr, '');
  const written = fs.readFileSync(path.join(dir, 'pg.html'));
  assert.ok(written.equals(Buffer.from(buildPlaygroundHtml(), 'utf-8')), 'pg.html is the playground built from the current Studio sources');
  const kb = run.stdout.match(/ \((\d+\.\d) KB\) /)?.[1];
  assert.ok(Math.abs(Number(kb) - written.length / 1024) <= 0.05, run.stdout);
  expect(run.stdout.replace(` (${kb} KB) `, ' (@KB@ KB) ').replace(/ in \d+\.\d{2}ms\n$/, ' in @MS@ms\n')).toMatchSnapshot();
});
