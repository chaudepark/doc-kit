import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, onTestFinished, test, vitest } from 'vitest';
import { minifyCss } from '../../packages/cli/cli/css.ts';
import { readText } from '../../packages/cli/cli/io.ts';
import { buildErrorPage } from '../../packages/cli/cli/live-preview.ts';
import { portOf } from '../../packages/cli/cli/loopback-server.ts';
import { PREVIEW_RELOAD_SCRIPT, buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { type DevServer, makeDevServer } from '../../packages/cli/cli/preview.ts';
import { SRC_CSS_PATH } from '../../packages/cli/cli/version.ts';
import { REPO, dockit } from './run.ts';
import { CHILD_ENV, exitCodeOf, getPage, rawRequest, request, scratchDir, textOf } from './server-requests.ts';

interface Received {
  text: string;
}

function receiveUntil(socket: net.Socket, marker: string, received: Received): Promise<string> {
  return new Promise((resolve, reject) => {
    const check = (): void => {
      if (!received.text.includes(marker)) return;
      socket.removeListener('data', onData);
      resolve(received.text);
    };
    const onData = (chunk: Buffer): void => {
      received.text += chunk.toString('latin1');
      check();
    };
    socket.on('data', onData);
    socket.once('close', () => reject(new Error(`closed before ${marker}`)));
    check();
  });
}

function waitForPage(port: number, text: string): Promise<string> {
  return vitest.waitFor(async () => {
    const body = textOf(await getPage(port));
    expect(body).toContain(text);
    return body;
  }, { timeout: 5000, interval: 20 });
}

const foreignRequests = (port: number): string[] => [
  'GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
  'GET / HTTP/1.1\r\nConnection: close\r\n\r\n',
  `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
  'GET /__events HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
  `GET /__events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n`,
];

async function assertTheLivePage(port: number, markdown: string): Promise<void> {
  const page = await getPage(port);
  assert.equal(page.status, 200);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.ok(textOf(page).includes('Dev v1'));
  assert.ok(textOf(page).includes('/__events'));
  assert.ok(textOf(page).includes(PREVIEW_RELOAD_SCRIPT));
  const kitCss = minifyCss(readText(SRC_CSS_PATH));
  assert.ok(textOf(page) === buildMarkdownFile(markdown, { kitCss, devReload: true }), 'the preview page is the dev-reload build of the file with the source kit CSS');
}

async function livePreviewOf(name: string, text: string | Buffer): Promise<DevServer & { readonly markdown: string; readonly port: number }> {
  const markdown = path.join(scratchDir(), name);
  fs.writeFileSync(markdown, text);
  const made = await makeDevServer(markdown, { pollInterval: 0.02, quiet: true });
  return { ...made, markdown, port: portOf(made.server) };
}

async function assertForeignRequestsRefused(port: number): Promise<void> {
  for (const raw of foreignRequests(port)) {
    const refused = await rawRequest(port, raw);
    assert.equal(refused.status, 403, raw);
    assert.ok(!textOf(refused).includes('Dev v1'));
  }
  assert.equal((await request(port, { method: 'OPTIONS', target: '/', headers: { Host: `127.0.0.1:${port}` } })).status, 405);
  assert.equal((await request(port, { method: 'POST', target: '/', headers: { Host: `127.0.0.1:${port}` } })).status, 501);
}

test('serves the live page with framing guards and refuses foreign hosts or origins', async () => {
  const { port, markdown, stop } = await livePreviewOf('live.md', '# Dev v1\n\nInitial body.\n');
  onTestFinished(stop);
  await assertTheLivePage(port, markdown);
  await assertForeignRequestsRefused(port);
});

function touchLater(file: string, milliseconds: number): void {
  const later = new Date(Date.now() + milliseconds);
  fs.utimesSync(file, later, later);
}

async function expectReloadAfterAnEdit(sse: net.Socket, port: number, markdown: string): Promise<void> {
  sse.write(`GET /__events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\n\r\n`);
  const received = { text: '' };
  const head = await receiveUntil(sse, '\r\n\r\n', received);
  assert.match(head.split('\r\n')[0] ?? '', / 200 /);
  assert.match(head.toLowerCase(), /content-type: text\/event-stream/);
  assert.doesNotMatch(head.toLowerCase(), /transfer-encoding/);
  fs.writeFileSync(markdown, '# Dev v2 Updated\n\nReloaded body.\n');
  touchLater(markdown, 1000);
  await receiveUntil(sse, 'data: reload\n\n', received);
}

async function assertTheReloadedPage(port: number): Promise<void> {
  const page = await getPage(port);
  assert.equal(page.status, 200);
  assert.ok(textOf(page).includes('Dev v2 Updated'));
  assert.ok(textOf(page).includes('Reloaded body.'));
}

test('streams a reload event after an edit', async () => {
  const { server, livePreview, stop, markdown, port } = await livePreviewOf('live.md', '# Dev v1\n');
  const sse = net.connect(port, '127.0.0.1');
  try {
    await expectReloadAfterAnEdit(sse, port, markdown);
    await assertTheReloadedPage(port);
  } finally {
    sse.destroy();
    stop();
  }
  assert.equal(server.listening, false, 'the server stops listening');
  assert.equal(livePreview.stopped, true, 'the watcher stops');
});

test('rebuilds only when the file content changes, not when only its timestamp does', async () => {
  const { livePreview, stop, markdown } = await livePreviewOf('touched.md', '# Same\n');
  const rebuilds = vitest.spyOn(livePreview, 'rebuild');
  try {
    touchLater(markdown, 5000);
    await sleep(200);
    assert.equal(rebuilds.mock.calls.length, 0, 'a new timestamp with the same content rebuilds nothing');
    fs.writeFileSync(markdown, '# Changed\n');
    await expect.poll(() => rebuilds.mock.calls.length, { message: 'new content rebuilds once', interval: 20 }).toBe(1);
  } finally {
    stop();
  }
});

function listeningOn(port: number): Promise<net.Server> {
  const blocker = net.createServer();
  return new Promise((resolve, reject) => blocker.once('error', reject).listen(port, '127.0.0.1', () => resolve(blocker)));
}

const holdingThePort = (port: number): Promise<net.Server> => vitest.waitFor(() => listeningOn(port), { timeout: 30_000, interval: 50 });

function serverChild(dir: string, script: string, env: Readonly<Record<string, string>> = CHILD_ENV): { readonly output: () => string; readonly child: ReturnType<typeof spawn> } {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  return { output: () => out, child };
}

function previewChild(dir: string): ReturnType<typeof serverChild> {
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const script = `import { cmdPreview } from ${JSON.stringify(`${REPO}/packages/cli/cli/preview.ts`)};\nprocess.exitCode = await cmdPreview({ cmd: 'preview', input: ${JSON.stringify(`${dir}/a.md`)} });`;
  return serverChild(dir, script);
}

test('when the first port is taken the preview still builds the page once', async () => {
  const blocker = await holdingThePort(4173);
  const { output, child } = previewChild(scratchDir());
  const exited = exitCodeOf(child);
  try {
    await expect.poll(output, { timeout: 30_000, interval: 20 }).toMatch(/\(Ctrl\+C to stop\)\n/);
    assert.doesNotMatch(output(), /:4173 /, 'the taken port is skipped');
    assert.equal(output().match(/\] rebuilt a\.md /g)?.length, 1, output());
  } finally {
    child.kill('SIGINT');
    await exited;
    blocker.close();
  }
});

const ERROR_PAGE_BYTES = ['# Broken ÿþ start\n', '# Broken again ÿ\n', '# x ã\u0081A \n', '# x ã\u0081', '# x ãA'].map(text => Buffer.from(text, 'latin1'));
const errorPageBytes = (index: number): Buffer => ERROR_PAGE_BYTES[index] ?? assert.fail(`no error page bytes at ${index}`);

async function servedErrorPage(dir: string, bytes: Buffer): Promise<{ readonly bytes: string; readonly page: string }> {
  const probe = path.join(dir, 'probe.md');
  fs.writeFileSync(probe, bytes);
  const { server, stop } = await makeDevServer(probe, { quiet: true });
  try {
    const page = await getPage(portOf(server));
    assert.equal(page.status, 200);
    return { bytes: bytes.toString('hex'), page: textOf(page) };
  } finally {
    stop();
  }
}

async function servedErrorPages(dir: string): Promise<Array<{ readonly bytes: string; readonly page: string }>> {
  const pages = [];
  for (const bytes of ERROR_PAGE_BYTES) pages.push(await servedErrorPage(dir, bytes));
  return pages;
}

async function assertItRecovers(port: number, markdown: string): Promise<void> {
  fs.writeFileSync(markdown, '# Fixed v2\n');
  await waitForPage(port, 'Fixed v2');
  fs.writeFileSync(markdown, errorPageBytes(1));
  await waitForPage(port, 'dockit preview: build failed');
  fs.writeFileSync(markdown, '# Fixed v3\n');
  await waitForPage(port, 'Fixed v3');
}

test('survives a bad save, shows the frozen error page and recovers on the next good save', async () => {
  const { livePreview, stop, markdown, port } = await livePreviewOf('live.md', errorPageBytes(0));
  onTestFinished(stop);
  const dir = path.dirname(markdown);
  const first = await waitForPage(port, 'dockit preview: build failed');
  assert.ok(first.includes('not UTF-8'));
  assert.ok(first.includes('/__events'));
  expect(await servedErrorPages(dir)).toMatchSnapshot();
  await assertItRecovers(port, markdown);
  assert.equal(livePreview.stopped, false);
});

test('buildErrorPage escapes the file name and the error text', () => {
  const page = buildErrorPage('/tmp/a<b>.md', 'Error: "x" & \'y\'');
  assert.ok(page.includes('<p>a&lt;b&gt;.md did not build:</p><pre>Error: &quot;x&quot; &amp; &#x27;y&#x27;</pre>'));
  assert.ok(page.endsWith("<script>new EventSource('/__events').onmessage=()=>location.reload();</script></body></html>\n"));
});

const CLI_REFUSALS = [['studio', '@DIR@/missing'], ['studio', '@DIR@/link.md'], ['preview', '@DIR@/missing.md']];

function refusalOf(dir: string, argv: readonly string[]): { readonly argv: readonly string[]; readonly code: number | null; readonly stdout: string; readonly stderr: string } {
  const run = dockit(argv.map(arg => arg.replace('@DIR@', dir)), { cwd: dir });
  return { argv, code: run.code, stdout: run.stdout, stderr: run.stderr.replaceAll(dir, '@DIR@') };
}

test('studio and preview refuse a missing path or a symlinked file with the frozen one-line message and exit 1', () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'real.md'), '# Real\n');
  fs.symlinkSync(path.join(dir, 'real.md'), path.join(dir, 'link.md'));
  expect(CLI_REFUSALS.map(argv => refusalOf(dir, argv))).toMatchSnapshot();
});

const firstLineOf = (label: string, dir: string): RegExp => (label === 'studio' ? new RegExp(`^\\[studio\\] editing ${dir} at http://127\\.0\\.0\\.1:\\d+ \\(Ctrl\\+C to stop\\)\\n`) : /^\[preview\] rebuilt a\.md in \d+\.\d{2}ms\n\[preview\] serving a\.md at /);

async function assertItOpensNothingAndStops(dir: string, [label, call]: readonly [string, string], fake: string): Promise<void> {
  const script = `import { cmdStudio } from ${JSON.stringify(`${REPO}/packages/cli/cli/studio.ts`)};\nimport { cmdPreview } from ${JSON.stringify(`${REPO}/packages/cli/cli/preview.ts`)};\nprocess.exitCode = await ${call};`;
  const { output, child } = serverChild(dir, script, { ...CHILD_ENV, DOCKIT_BROWSER: fake, BROWSER: fake });
  const exited = exitCodeOf(child);
  await expect.poll(output, { timeout: 30_000, interval: 20 }).toMatch(/http:\/\/127\.0\.0\.1:\d+ \(Ctrl\+C to stop\)\n/);
  await sleep(300);
  assert.equal(fs.existsSync(path.join(dir, 'browser-opened')), false, label);
  child.kill('SIGINT');
  assert.equal(await exited, 0, label);
  assert.ok(output().endsWith(`\n\n[${label}] stopped\n`), output());
  assert.match(output(), firstLineOf(label, dir));
}

test('without a terminal the servers print their URL, open nothing, and stop with 0 on Ctrl+C', async () => {
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const fake = path.join(dir, 'fake-browser');
  fs.writeFileSync(fake, `#!/bin/sh\ntouch '${path.join(dir, 'browser-opened')}'\n`, { mode: 0o755 });
  const calls = [['studio', `cmdStudio({ cmd: 'studio', target: ${JSON.stringify(dir)} })`], ['preview', `cmdPreview({ cmd: 'preview', input: ${JSON.stringify(`${dir}/a.md`)} })`]] as const;
  for (const call of calls) await assertItOpensNothingAndStops(dir, call, fake);
});
