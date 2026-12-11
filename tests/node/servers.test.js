import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildErrorPage, cmdPreview, makeDevServer } from '../../doc_kit/cli/preview.js';
import {
  STUDIO_MAX_POST_BYTES,
  StudioAssetError,
  StudioFileRefused,
  buildPlaygroundHtml,
  classicScriptSource,
  closeServer,
  cmdStudio,
  makeStudioServer,
  resolveStudioDir,
  serveOnFreePort,
  studioJsModules,
} from '../../doc_kit/cli/studio.js';

const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const PYTHON = process.env.PYTHON || 'python3';
const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-servers-')));
const CHILD_ENV = { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: REPO, CI: '1', LANG: 'C', DOCKIT_BROWSER: `${REPO}/tests/no-browser-in-tests` };

after(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const itemNames = items => items.map(item => item.name);
const isJsFile = name => name.endsWith('.js');
const exitCodeOf = child => new Promise(resolve => child.on('exit', resolve));

let scratchCount = 0;
function scratchDir() {
  scratchCount += 1;
  const dir = path.join(SCRATCH, `case-${scratchCount}`);
  fs.mkdirSync(dir);
  return dir;
}

function python(code, args = []) {
  return execFileSync(PYTHON, ['-c', code, ...args], { cwd: REPO, env: CHILD_ENV, encoding: 'utf-8' });
}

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

describe('studio server', () => {
  const root = scratchDir();
  const ws = makeStudioWorkspace(root);
  after(() => fs.rmSync(ws.outside, { force: true }));
  let server;
  after(() => server && closeServer(server));

  test('refuses an unsafe active file before it binds', async () => {
    for (const badActive of [ws.makefile, ws.dotMd, ws.hiddenMd, ws.symMd]) {
      await assert.rejects(makeStudioServer(root, { activeFile: badActive }), StudioFileRefused);
    }
  });

  test('starts and serves a hardened page that refuses DNS rebinding and CORS', async () => {
    const made = await makeStudioServer(root);
    server = made.server;
    ws.port = server.address().port;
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
    assert.ok(put.body.toString('utf-8').includes("<p>Message: Unsupported method ('PUT').</p>"));
  });

  test('API refuses missing, wrong or non-ASCII tokens and foreign hosts or origins', async () => {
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
  });

  test('lists only visible, non-symlink Markdown, in the Python JSON layout', async () => {
    const listed = await request(ws.port, 'GET', '/__api/files', ws.authHeaders);
    assert.equal(listed.status, 200);
    assert.equal(listed.headers['content-type'], 'application/json; charset=utf-8');
    const expected = python(
      'import json, pathlib, sys, doc_kit.studio as s; r = pathlib.Path(sys.argv[1]); f = s._list_markdown_files(r);'
        + ' sys.stdout.write(json.dumps({"root": r.name, "files": f, "active": f[0] if f else None}, ensure_ascii=False))',
      [root],
    );
    assert.equal(listed.body.toString('utf-8'), expected);
    assert.deepEqual(new Set(itemNames(JSON.parse(expected).files)), new Set(['notes.md', 'guide.markdown']));
  });

  test('reads listed Markdown and nothing else', async () => {
    for (const [okPath, text] of [[ws.note, '# Notes\n'], [ws.alt, '# Guide\n']]) {
      const got = await request(ws.port, 'GET', `/__api/file?path=${encodeURIComponent(okPath)}`, ws.authHeaders);
      assert.equal(got.status, 200);
      assert.equal(got.body.toString('utf-8'), text);
    }
    for (const badPath of [ws.makefile, ws.hiddenMd, ws.dotMd, ws.hook, ws.symMd, path.join(ws.symDir, 'secret.md'), ws.upperTargetMd, ws.outside, 'notes.md', `${root}/notes.md\0.txt`, ws.sub]) {
      assert.equal((await request(ws.port, 'GET', `/__api/file?path=${encodeURIComponent(badPath)}`, ws.authHeaders)).status, 403, badPath);
    }
  });

  test('POST refuses cross-origin, a bad token and text/plain', async () => {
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
  });

  test('POST refuses a missing, non-numeric, negative or oversized Content-Length', async () => {
    for (const [line, expected] of [
      ['', 400],
      ['Content-Length: abc\r\n', 400],
      ['Content-Length: -1\r\n', 400],
      [`Content-Length: ${STUDIO_MAX_POST_BYTES + 1}\r\n`, 413],
      [`Content-Length: ${'9'.repeat(5000)}\r\n`, 413],
    ]) {
      const raw = `POST /__api/file HTTP/1.1\r\nHost: ${ws.goodHost}\r\nOrigin: ${ws.goodOrigin}\r\nX-Dockit-Token: ${ws.token}\r\nContent-Type: application/json\r\n${line}Connection: close\r\n\r\n`;
      assert.equal((await rawRequest(ws.port, raw)).status, expected, line.slice(0, 30));
    }
    const noToken = `POST /__api/file HTTP/1.1\r\nHost: ${ws.goodHost}\r\nContent-Type: application/json\r\nContent-Length: abc\r\nConnection: close\r\n\r\n`;
    assert.equal((await rawRequest(ws.port, noToken)).status, 403, 'the token is checked before the length, as in Python');
  });

  test('POST refuses malformed JSON, wrong types and lone surrogates without truncating', async () => {
    const surrogate = `{"path":${JSON.stringify(ws.note)},"content":"keep \\ud800 me"}`;
    for (const bad of ['{bad json', '[]', JSON.stringify({ path: 123, content: 'x' }), surrogate]) {
      assert.equal((await jsonPost(ws, bad)).status, 400, bad);
    }
    assert.equal(fs.readFileSync(ws.note, 'utf-8'), '# Notes\n');
  });

  test('POST refuses every path but an existing visible Markdown file', async () => {
    const newMd = path.join(root, 'new-file.md');
    for (const target of [ws.makefile, ws.hook, ws.hiddenMd, ws.dotMd, ws.symMd, path.join(ws.symDir, 'secret.md'), ws.upperTargetMd, ws.sub, newMd, ws.outside, 'notes.md']) {
      assert.equal((await jsonPost(ws, { path: target, content: 'pwned' })).status, 403, target);
    }
    assert.equal(fs.existsSync(newMd), false);
    assert.equal(fs.readFileSync(ws.hook, 'utf-8'), '#!/bin/sh\nexit 0\n');
    assert.equal(fs.readFileSync(ws.makefile, 'utf-8'), 'all:\n\techo ok\n');
  });

  test('POST updates an existing .md and .markdown file', async () => {
    for (const [okPath, text] of [[ws.note, '# Updated Notes\n'], [ws.alt, '# Updated Guide\n']]) {
      const saved = await jsonPost(ws, { path: okPath, content: text });
      assert.equal(saved.status, 200);
      assert.deepEqual(JSON.parse(saved.body.toString('utf-8')), { ok: true });
      assert.equal(fs.readFileSync(okPath, 'utf-8'), text);
    }
  });
});

function fakeStudio(dir, modules, files) {
  const studio = path.join(dir, 'studio');
  fs.mkdirSync(path.join(studio, 'js'), { recursive: true });
  fs.mkdirSync(path.join(studio, 'styles'));
  fs.writeFileSync(path.join(studio, 'styles', 'studio.css'), 'body { color: red; }');
  fs.writeFileSync(
    path.join(studio, 'index.html'),
    '<html><head><meta name=t content="__STUDIO_TOKEN__"><style>__STUDIO_CSS__</style></head><body>'
      + '<script type="text/plain">__KIT_CSS__</script><script type="text/plain">__KIT_JS__</script>'
      + '<script>__STUDIO_JS__</script></body></html>',
  );
  fs.writeFileSync(path.join(studio, 'js', 'manifest.json'), JSON.stringify({ modules }));
  for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(studio, 'js', name), src);
  return studio;
}

test('the playground is byte-identical to Python _build_playground_html', () => {
  const token = 'tok"en<&>\'';
  const fromPython = python('import sys, doc_kit.studio as s; sys.stdout.buffer.write(s._build_playground_html(sys.argv[1]).encode("utf-8"))', [token]);
  assert.ok(buildPlaygroundHtml(token) === fromPython, 'Node and Python playground differ');
  assert.ok(buildPlaygroundHtml('tok') === python('import sys, doc_kit.studio as s; sys.stdout.buffer.write(s._build_playground_html("tok").encode("utf-8"))'));
});

test('the repo manifest lists every studio script once, state.js first and app.js last', () => {
  const jsDir = `${REPO}/doc_kit/studio/js`;
  const modules = JSON.parse(fs.readFileSync(`${jsDir}/manifest.json`, 'utf-8')).modules;
  assert.deepEqual([...modules].sort(), fs.readdirSync(jsDir).filter(isJsFile).sort());
  assert.deepEqual(studioJsModules(`${REPO}/doc_kit/studio`), modules);
  assert.equal(modules[0], 'state.js');
  assert.equal(modules.at(-1), 'app.js');
  assert.equal(resolveStudioDir(), `${REPO}/doc_kit/studio`);
  assert.equal(resolveStudioDir(scratchDir()), null);
});

test('strips only a whole-line export statement like classic_script_source', () => {
  const src = 'const a = 1;\nexport { a };\nconst s = "export { b };";\nexport { c,\n d };';
  assert.equal(classicScriptSource(src), 'const a = 1;\nconst s = "export { b };";\n');
  assert.equal(classicScriptSource(src), python('import sys, doc_kit.studio as s; sys.stdout.write(s.classic_script_source(sys.argv[1]))', [src]));
});

test('follows manifest order and fills placeholders in one pass', () => {
  const studio = fakeStudio(scratchDir(), ['b.js', 'a.js'], { 'a.js': "const A = '__KIT_CSS__ and __STUDIO_TOKEN__';\n", 'b.js': "const B = '</script>';\n" });
  const out = buildPlaygroundHtml('tok"en', studio);
  assert.ok(out.indexOf('// --- b.js ---') < out.indexOf('// --- a.js ---'));
  assert.ok(out.includes("const A = '__KIT_CSS__ and __STUDIO_TOKEN__';"));
  assert.ok(out.includes("const B = '<\\/script>';"));
  assert.ok(out.includes('content="tok&quot;en"'));
  assert.doesNotMatch(out.split('<script>')[0], /__(STUDIO|KIT)_[A-Z]+__/);
});

test('a broken manifest raises StudioAssetError', () => {
  for (const manifest of [null, '{', JSON.stringify({ modules: [] }), JSON.stringify({ modules: ['../x.js'] }), JSON.stringify({ modules: ['a.js', 'a.js'] }), JSON.stringify({ modules: ['a.js', 'gone.js'] })]) {
    const studio = fakeStudio(scratchDir(), ['a.js'], { 'a.js': '1;\n' });
    const manifestPath = path.join(studio, 'js', 'manifest.json');
    if (manifest === null) fs.rmSync(manifestPath);
    else fs.writeFileSync(manifestPath, manifest);
    assert.throws(() => buildPlaygroundHtml('', studio), StudioAssetError, String(manifest));
  }
});

test('the studio server re-bundles the Studio scripts on each page load', async t => {
  const dir = scratchDir();
  const studio = fakeStudio(dir, ['a.js'], { 'a.js': "const VERSION = 'one';\n" });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'a.md'), '# A\n');
  const { server, token } = await makeStudioServer(path.join(dir, 'docs'), { studioDir: studio });
  t.after(() => closeServer(server));
  const port = server.address().port;
  const page = () => request(port, 'GET', '/', { Host: `127.0.0.1:${port}` });
  let got = await page();
  assert.equal(got.status, 200);
  assert.ok(got.body.toString('utf-8').includes("const VERSION = 'one';"));
  assert.ok(got.body.toString('utf-8').includes(token));
  fs.writeFileSync(path.join(studio, 'js', 'a.js'), "const VERSION = 'two';\n");
  got = await page();
  assert.ok(got.body.toString('utf-8').includes("const VERSION = 'two';"));
  fs.rmSync(path.join(studio, 'js', 'a.js'));
  got = await page();
  assert.equal(got.status, 500);
  assert.ok(got.body.toString('utf-8').includes('Studio JS asset not found'));
});

test('serveOnFreePort skips a busy port', async t => {
  const taken = net.createServer();
  await new Promise(resolve => taken.listen(0, '127.0.0.1', resolve));
  t.after(() => taken.close());
  const busy = taken.address().port;
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const { server } = await serveOnFreePort(port => makeStudioServer(dir, { port }), busy);
  t.after(() => closeServer(server));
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

async function waitForPage(port, text) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const body = (await request(port, 'GET', '/', { Host: `127.0.0.1:${port}` })).body.toString('utf-8');
    if (body.includes(text)) return body;
    await sleep(20);
  }
  throw new Error(`page never showed ${text}`);
}

test('serves the live page with framing guards and refuses foreign hosts or origins', async t => {
  const md = path.join(scratchDir(), 'live.md');
  fs.writeFileSync(md, '# Dev v1\n\nInitial body.\n');
  const { server, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  t.after(stop);
  const port = server.address().port;
  const page = await request(port, 'GET', '/', { Host: `127.0.0.1:${port}` });
  assert.equal(page.status, 200);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.ok(page.body.toString('utf-8').includes('Dev v1'));
  assert.ok(page.body.toString('utf-8').includes('/__events'));
  const fromPython = python(
    'import sys, pathlib, doc_kit.dev as d, doc_kit.page as p; sys.stdout.buffer.write(p.build_markdown_file(pathlib.Path(sys.argv[1]), kit_css=d._preview_kit_css(), dev_reload=True).encode("utf-8"))',
    [md],
  );
  assert.ok(page.body.toString('utf-8') === fromPython, 'the preview page equals Python build_markdown_file(dev_reload=True)');
  for (const raw of [
    'GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
    'GET / HTTP/1.1\r\nConnection: close\r\n\r\n',
    `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
    'GET /__events HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
    `GET /__events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
  ]) {
    const refused = await rawRequest(port, raw);
    assert.equal(refused.status, 403, raw);
    assert.ok(!refused.body.toString('utf-8').includes('Dev v1'));
  }
  assert.equal((await request(port, 'OPTIONS', '/', { Host: `127.0.0.1:${port}` })).status, 405);
  assert.equal((await request(port, 'POST', '/', { Host: `127.0.0.1:${port}` })).status, 501);
});

test('streams a reload event after an edit', async t => {
  const md = path.join(scratchDir(), 'live.md');
  fs.writeFileSync(md, '# Dev v1\n');
  const { server, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  const port = server.address().port;
  const sse = net.connect(port, '127.0.0.1');
  t.after(() => {
    sse.destroy();
    stop();
  });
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
  assert.ok((await waitForPage(port, 'Dev v2 Updated')).includes('Reloaded body.'));
});

test('survives a bad save, shows the Python error text and recovers on the next good save', async t => {
  const dir = scratchDir();
  const md = path.join(dir, 'live.md');
  fs.writeFileSync(md, Buffer.from('# Broken \xff\xfe start\n', 'latin1'));
  const { server, livePreview, stop } = await makeDevServer(md, { pollInterval: 0.02, quiet: true });
  t.after(stop);
  const port = server.address().port;
  const first = await waitForPage(port, 'dockit preview: build failed');
  assert.ok(first.includes('UnicodeDecodeError'));
  assert.ok(first.includes('/__events'));
  for (const bytes of ['# x \xe3\x81\x41 \n', '# x \xe3\x81', '# x \xe3\x41']) {
    const probe = path.join(dir, 'probe.md');
    fs.writeFileSync(probe, Buffer.from(bytes, 'latin1'));
    const probeServer = await makeDevServer(probe, { quiet: true });
    probeServer.stop();
    const fromPython = python(
      'import sys, pathlib, doc_kit.dev as d\ntry:\n    pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")\nexcept Exception as e:\n    sys.stdout.write(d.build_error_page(pathlib.Path(sys.argv[1]), e))',
      [probe],
    );
    assert.equal(probeServer.livePreview.pageHtml, fromPython, JSON.stringify(bytes));
  }
  fs.writeFileSync(md, '# Fixed v2\n');
  await waitForPage(port, 'Fixed v2');
  fs.writeFileSync(md, Buffer.from('# Broken again \xff\n', 'latin1'));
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

function pythonCliError(argv) {
  try {
    execFileSync(PYTHON, ['-m', 'doc_kit', ...argv], { cwd: SCRATCH, env: CHILD_ENV, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8' });
    return null;
  } catch (error) {
    return { code: error.status, stderr: error.stderr };
  }
}

test('studio and preview refuse a missing path or a symlinked file with the Python message', async () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'real.md'), '# Real\n');
  fs.symlinkSync(path.join(dir, 'real.md'), path.join(dir, 'link.md'));
  for (const [run, argv] of [
    [() => cmdStudio({ cmd: 'studio', target: `${dir}/missing` }), ['studio', `${dir}/missing`]],
    [() => cmdStudio({ cmd: 'studio', target: `${dir}/link.md` }), ['studio', `${dir}/link.md`]],
    [() => cmdPreview({ cmd: 'preview', input: `${dir}/missing.md` }), ['preview', `${dir}/missing.md`]],
  ]) {
    const expected = pythonCliError(argv);
    await assert.rejects(run(), error => error.code === expected.code && `${error.message}\n` === expected.stderr);
  }
});

test('without a terminal the servers print their URL, open nothing, and stop with 0 on Ctrl+C', async () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const marker = path.join(dir, 'browser-opened');
  const fake = path.join(dir, 'fake-browser');
  fs.writeFileSync(fake, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  for (const [label, call] of [['studio', `cmdStudio({ cmd: 'studio', target: ${JSON.stringify(dir)} })`], ['preview', `cmdPreview({ cmd: 'preview', input: ${JSON.stringify(`${dir}/a.md`)} })`]]) {
    const script = `import { cmdStudio } from ${JSON.stringify(`${REPO}/doc_kit/cli/studio.js`)};\nimport { cmdPreview } from ${JSON.stringify(`${REPO}/doc_kit/cli/preview.js`)};\nprocess.exitCode = await ${call};`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env: { ...CHILD_ENV, DOCKIT_BROWSER: fake, BROWSER: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => (out += chunk));
    const exited = exitCodeOf(child);
    while (!/http:\/\/127\.0\.0\.1:\d+ \(Ctrl\+C to stop\)\n/.test(out)) await sleep(20);
    await sleep(300);
    assert.equal(fs.existsSync(marker), false, label);
    child.kill('SIGINT');
    assert.equal(await exited, 0, label);
    assert.ok(out.endsWith(`\n\n[${label}] stopped\n`), out);
    assert.match(out, label === 'studio' ? new RegExp(`^\\[studio\\] editing ${dir} at http://127\\.0\\.0\\.1:\\d+ \\(Ctrl\\+C to stop\\)\\n`) : /^\[preview\] rebuilt a\.md in \d+\.\d{2}ms\n\[preview\] serving a\.md at /);
  }
});

test('playground -o writes the same bytes and the same line as Python', () => {
  const dir = scratchDir();
  const script = `import { cmdPlayground } from ${JSON.stringify(`${REPO}/doc_kit/cli/studio.js`)};\nprocess.exitCode = await cmdPlayground({ cmd: 'playground', out: 'node/pg.html' });`;
  const nodeOut = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env: CHILD_ENV, encoding: 'utf-8' });
  const pythonOut = execFileSync(PYTHON, ['-m', 'doc_kit', 'playground', '-o', 'py/pg.html'], { cwd: dir, env: CHILD_ENV, encoding: 'utf-8' });
  assert.ok(fs.readFileSync(path.join(dir, 'node/pg.html')).equals(fs.readFileSync(path.join(dir, 'py/pg.html'))));
  const shape = text => text.replace(/ in \d+\.\d{2}ms/, ' in Tms').replace(/(node|py)\/pg\.html/, 'X');
  assert.equal(shape(nodeOut), shape(pythonOut));
});
