import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, describe, expect, onTestFinished, test } from 'vitest';
import { closeServer, portOf, serveOnFreePort } from '../../packages/cli/cli/loopback-server.ts';
import { STUDIO_MAX_POST_BYTES } from '../../packages/cli/cli/studio-api.ts';
import { StudioFileRefused } from '../../packages/cli/cli/studio-files.ts';
import { makeStudioServer } from '../../packages/cli/cli/studio.ts';
import { listedFileNames, jsonBody } from './schemas/studio-api.ts';
import { type Headers, type HttpResponse, netPortOf, rawRequest, request, scratchDir, textOf } from './server-requests.ts';
import { fakeStudio } from './studio-fixtures.ts';
import { STUDIO_SCRIPTS_FILE } from '../../packages/cli/cli/studio-scripts.ts';
import type { LoopbackServer } from '../../packages/cli/cli/loopback-server.ts';

interface StudioWorkspace {
  readonly root: string;
  readonly outside: string;
  readonly note: string;
  readonly alt: string;
  readonly makefile: string;
  readonly hiddenDir: string;
  readonly hiddenMd: string;
  readonly dotMd: string;
  readonly hook: string;
  readonly sub: string;
  readonly upperTargetMd: string;
  readonly symMd: string;
  readonly symDir: string;
}

interface StudioConnection {
  readonly server: LoopbackServer;
  readonly port: number;
  readonly token: string;
  readonly goodHost: string;
  readonly goodOrigin: string;
  readonly authHeaders: Headers;
}

function placed(file: string, text: string): string {
  fs.writeFileSync(file, text);
  return file;
}

function madeDir(dir: string): string {
  fs.mkdirSync(dir);
  return dir;
}

function linked(target: string, link: string): string {
  fs.symlinkSync(target, link);
  return link;
}

type HiddenFiles = Pick<StudioWorkspace, 'hiddenDir' | 'hiddenMd' | 'dotMd' | 'hook'>;

function placeHiddenFiles(root: string): HiddenFiles {
  const hiddenDir = madeDir(path.join(root, '.hidden'));
  const hiddenMd = placed(path.join(hiddenDir, 'secret.md'), '# Secret\n');
  const dotMd = placed(path.join(root, '.env.md'), '# Dot\n');
  const hook = placed(path.join(madeDir(path.join(root, '.githooks')), 'pre-commit'), '#!/bin/sh\nexit 0\n');
  return { hiddenDir, hiddenMd, dotMd, hook };
}

function makeStudioWorkspace(root: string): StudioWorkspace {
  const outside = placed(path.join(path.dirname(root), `dockit-outside-${process.pid}.md`), '# Outside\n');
  const note = placed(path.join(root, 'notes.md'), '# Notes\n');
  const alt = placed(path.join(root, 'guide.markdown'), '# Guide\n');
  const makefile = placed(path.join(root, 'Makefile'), 'all:\n\techo ok\n');
  const hidden = placeHiddenFiles(root);
  const sub = madeDir(path.join(root, 'sub'));
  const upperTargetMd = placed(path.join(madeDir(path.join(root, 'TARGET')), 'out.md'), '# Build\n');
  return { root, outside, note, alt, makefile, ...hidden, sub, upperTargetMd, symMd: linked(note, path.join(root, 'link.md')), symDir: linked(hidden.hiddenDir, path.join(root, 'link_dir')) };
}

const get = (connection: StudioConnection, target: string, headers: Headers = connection.authHeaders): Promise<HttpResponse> => request(connection.port, { method: 'GET', target, headers });

const jsonPost = (connection: StudioConnection, payload: unknown, extra: Headers = {}): Promise<HttpResponse> => {
  const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf-8');
  return request(connection.port, { method: 'POST', target: '/__api/file', headers: { ...connection.authHeaders, 'Content-Type': 'application/json', 'Content-Length': body.length, ...extra }, body });
};

async function refusesAnUnsafeActiveFileBeforeItBinds(workspace: StudioWorkspace, root: string): Promise<void> {
  for (const badActive of [workspace.makefile, workspace.dotMd, workspace.hiddenMd, workspace.symMd]) {
    await assert.rejects(makeStudioServer(root, { activeFile: badActive }), StudioFileRefused);
  }
}

async function startStudio(root: string): Promise<StudioConnection> {
  const { server, token } = await makeStudioServer(root);
  const port = portOf(server);
  const goodHost = `127.0.0.1:${port}`;
  const goodOrigin = `http://127.0.0.1:${port}`;
  return { server, port, token, goodHost, goodOrigin, authHeaders: { Host: goodHost, Origin: goodOrigin, 'X-Dockit-Token': token } };
}

async function assertTheHardenedPage(connection: StudioConnection): Promise<void> {
  assert.match(connection.token, /^[A-Za-z0-9_-]{43}$/);
  const page = await get(connection, '/', { Host: connection.goodHost });
  assert.equal(page.status, 200);
  assert.ok(textOf(page).includes(`<meta name="dk-studio-token" content="${connection.token}">`));
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['cache-control'], 'no-store');
}

async function assertForeignMethodsRefused({ port, goodHost }: StudioConnection): Promise<void> {
  const options = await request(port, { method: 'OPTIONS', target: '/__api/file', headers: { Host: goodHost, Origin: 'https://evil.example' } });
  assert.equal(options.status, 405);
  assert.equal(options.headers['access-control-allow-origin'], undefined);
  const put = await request(port, { method: 'PUT', target: '/', headers: { Host: goodHost } });
  assert.equal(put.status, 501);
  assert.equal(textOf(put), 'Not Implemented');
}

async function startsAndServesAHardenedPageThatRefusesDnsRebindingAndCors(root: string): Promise<StudioConnection> {
  const connection = await startStudio(root);
  await assertTheHardenedPage(connection);
  assert.equal((await get(connection, '/', { Host: `evil.example:${connection.port}` })).status, 403);
  await assertForeignMethodsRefused(connection);
  return connection;
}

const badTokenHeaders = ({ goodHost, port, token }: StudioConnection): Headers[] => [
  { Host: goodHost },
  { Host: goodHost, 'X-Dockit-Token': 'wrong-token' },
  { Host: goodHost, 'X-Dockit-Token': 'é' },
  { Host: `evil.example:${port}`, 'X-Dockit-Token': token },
  { Host: goodHost, Origin: 'https://evil.example', 'X-Dockit-Token': token },
  { Host: goodHost, Origin: 'null', 'X-Dockit-Token': token },
  { 'X-Dockit-Token': token },
];

async function apiRefusesMissingWrongOrNonAsciiTokensAndForeignHostsOrOrigins(connection: StudioConnection): Promise<void> {
  for (const badHeaders of badTokenHeaders(connection)) {
    assert.equal((await get(connection, '/__api/files', badHeaders)).status, 403, JSON.stringify(badHeaders));
  }
  assert.equal((await get(connection, '/__api/nope')).status, 404);
}

async function listsOnlyVisibleNonSymlinkMarkdownInTheFrozenJsonLayout(connection: StudioConnection, root: string): Promise<void> {
  const listed = await get(connection, '/__api/files');
  assert.equal(listed.status, 200);
  assert.equal(listed.headers['content-type'], 'application/json; charset=utf-8');
  const body = textOf(listed);
  expect(body.replaceAll(root, '@ROOT@') + '\n').toMatchSnapshot();
  assert.deepEqual(new Set(listedFileNames(body)), new Set(['notes.md', 'guide.markdown']));
}

const fileTarget = (file: string): string => `/__api/file?path=${encodeURIComponent(file)}`;

async function readsListedMarkdownAndNothingElse(connection: StudioConnection, workspace: StudioWorkspace): Promise<void> {
  for (const [okPath, text] of [[workspace.note, '# Notes\n'], [workspace.alt, '# Guide\n']] as const) {
    const got = await get(connection, fileTarget(okPath));
    assert.equal(got.status, 200);
    assert.equal(textOf(got), text);
  }
  for (const badPath of [workspace.makefile, workspace.hiddenMd, workspace.dotMd, workspace.hook, workspace.symMd, path.join(workspace.symDir, 'secret.md'), workspace.upperTargetMd, workspace.outside, 'notes.md', `${workspace.root}/notes.md\0.txt`, workspace.sub]) {
    assert.equal((await get(connection, fileTarget(badPath))).status, 403, badPath);
  }
}

async function postRefusesCrossOriginABadTokenAndTextPlain(connection: StudioConnection, workspace: StudioWorkspace): Promise<void> {
  const { goodHost, token, port } = connection;
  const body = Buffer.from(JSON.stringify({ path: workspace.note, content: '# Updated\n' }));
  const jsonWithLength = { 'Content-Type': 'application/json', 'Content-Length': body.length };
  for (const refused of [
    { Host: goodHost, Origin: 'https://evil.example', 'X-Dockit-Token': token, ...jsonWithLength },
    { Host: goodHost, Origin: 'null', 'X-Dockit-Token': token, ...jsonWithLength },
    { Host: goodHost, 'X-Dockit-Token': 'é', ...jsonWithLength },
  ]) {
    assert.equal((await request(port, { method: 'POST', target: '/__api/file', headers: refused, body })).status, 403);
  }
  assert.equal((await jsonPost(connection, { path: workspace.note, content: '# Updated\n' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(fs.readFileSync(workspace.note, 'utf-8'), '# Notes\n');
}

const CONTENT_LENGTHS: ReadonlyArray<readonly [string, number]> = [
  ['', 400],
  ['Content-Length: abc\r\n', 400],
  ['Content-Length: -1\r\n', 400],
  [`Content-Length: ${STUDIO_MAX_POST_BYTES + 1}\r\n`, 413],
  [`Content-Length: ${'9'.repeat(5000)}\r\n`, 400],
];

async function postRefusesAMissingNonNumericNegativeOrOversizedContentLength({ goodHost, goodOrigin, token, port }: StudioConnection): Promise<void> {
  for (const [line, expected] of CONTENT_LENGTHS) {
    const raw = `POST /__api/file HTTP/1.1\r\nHost: ${goodHost}\r\nOrigin: ${goodOrigin}\r\nX-Dockit-Token: ${token}\r\nContent-Type: application/json\r\n${line}Connection: close\r\n\r\n`;
    assert.equal((await rawRequest(port, raw)).status, expected, line.slice(0, 30));
  }
  const noToken = `POST /__api/file HTTP/1.1\r\nHost: ${goodHost}\r\nContent-Type: application/json\r\nContent-Length: ${STUDIO_MAX_POST_BYTES + 1}\r\nConnection: close\r\n\r\n`;
  assert.equal((await rawRequest(port, noToken)).status, 403, 'the token is checked before the length');
}

async function postRefusesMalformedJsonWrongTypesAndLoneSurrogatesWithoutTruncating(connection: StudioConnection, workspace: StudioWorkspace): Promise<void> {
  const surrogate = `{"path":${JSON.stringify(workspace.note)},"content":"keep \\ud800 me"}`;
  for (const bad of ['{bad json', '[]', JSON.stringify({ path: 123, content: 'x' }), surrogate]) {
    assert.equal((await jsonPost(connection, bad)).status, 400, bad);
  }
  assert.equal(fs.readFileSync(workspace.note, 'utf-8'), '# Notes\n');
}

async function postRefusesEveryPathButAnExistingVisibleMarkdownFile(connection: StudioConnection, workspace: StudioWorkspace): Promise<void> {
  const newMd = path.join(workspace.root, 'new-file.md');
  for (const target of [workspace.makefile, workspace.hook, workspace.hiddenMd, workspace.dotMd, workspace.symMd, path.join(workspace.symDir, 'secret.md'), workspace.upperTargetMd, workspace.sub, newMd, workspace.outside, 'notes.md']) {
    assert.equal((await jsonPost(connection, { path: target, content: 'pwned' })).status, 403, target);
  }
  assert.equal(fs.existsSync(newMd), false);
  assert.equal(fs.readFileSync(workspace.hook, 'utf-8'), '#!/bin/sh\nexit 0\n');
  assert.equal(fs.readFileSync(workspace.makefile, 'utf-8'), 'all:\n\techo ok\n');
}

async function postUpdatesAnExistingMdAndMarkdownFile(connection: StudioConnection, workspace: StudioWorkspace): Promise<void> {
  for (const [okPath, text] of [[workspace.note, '# Updated Notes\n'], [workspace.alt, '# Updated Guide\n']] as const) {
    const saved = await jsonPost(connection, { path: okPath, content: text });
    assert.equal(saved.status, 200);
    assert.deepEqual(jsonBody(textOf(saved)), { ok: true });
    assert.equal(fs.readFileSync(okPath, 'utf-8'), text);
  }
}

interface StudioSession {
  readonly workspace: StudioWorkspace;
  readonly started: StudioConnection[];
}

const connected = ({ started }: StudioSession): StudioConnection => started[0] ?? assert.fail('the studio server has not started');

function closeAll({ started }: StudioSession): void {
  for (const connection of started) closeServer(connection.server);
}

function testTheStartAndTheReads(session: StudioSession): void {
  const { workspace } = session;
  test('refuses an unsafe active file before it binds', () => refusesAnUnsafeActiveFileBeforeItBinds(workspace, workspace.root));
  test('starts and serves a hardened page that refuses DNS rebinding and CORS', async () => session.started.push(await startsAndServesAHardenedPageThatRefusesDnsRebindingAndCors(workspace.root)));
  test('API refuses missing, wrong or non-ASCII tokens and foreign hosts or origins', () => apiRefusesMissingWrongOrNonAsciiTokensAndForeignHostsOrOrigins(connected(session)));
  test('lists only visible, non-symlink Markdown, in the frozen JSON layout', () => listsOnlyVisibleNonSymlinkMarkdownInTheFrozenJsonLayout(connected(session), workspace.root));
  test('reads listed Markdown and nothing else', () => readsListedMarkdownAndNothingElse(connected(session), workspace));
}

function testThePosts(session: StudioSession): void {
  const { workspace } = session;
  test('POST refuses cross-origin, a bad token and text/plain', () => postRefusesCrossOriginABadTokenAndTextPlain(connected(session), workspace));
  test('POST refuses a missing, non-numeric, negative or oversized Content-Length', () => postRefusesAMissingNonNumericNegativeOrOversizedContentLength(connected(session)));
  test('POST refuses malformed JSON, wrong types and lone surrogates without truncating', () => postRefusesMalformedJsonWrongTypesAndLoneSurrogatesWithoutTruncating(connected(session), workspace));
  test('POST refuses every path but an existing visible Markdown file', () => postRefusesEveryPathButAnExistingVisibleMarkdownFile(connected(session), workspace));
  test('POST updates an existing .md and .markdown file', () => postUpdatesAnExistingMdAndMarkdownFile(connected(session), workspace));
}

describe('studio server', () => {
  const root = path.join(scratchDir(), 'studio-root');
  fs.mkdirSync(root);
  const session: StudioSession = { workspace: makeStudioWorkspace(root), started: [] };
  afterAll(() => fs.rmSync(session.workspace.outside, { force: true }));
  afterAll(() => closeAll(session));
  testTheStartAndTheReads(session);
  testThePosts(session);
});

async function assertThePageServes(port: number, expected: string, status = 200): Promise<string> {
  const got = await request(port, { method: 'GET', target: '/', headers: { Host: `127.0.0.1:${port}` } });
  assert.equal(got.status, status);
  assert.ok(textOf(got).includes(expected));
  return textOf(got);
}

async function studioOverAFakeStudio(dir: string): Promise<{ readonly server: LoopbackServer; readonly token: string; readonly studio: string }> {
  const studio = fakeStudio(dir, ['a.js'], { 'a.js': "const VERSION='one';" });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'a.md'), '# A\n');
  const { server, token } = await makeStudioServer(path.join(dir, 'docs'), { studioDir: studio });
  onTestFinished(() => closeServer(server));
  return { server, token, studio };
}

test('the studio server re-reads the prebuilt Studio scripts on each page load', async () => {
  const { server, token, studio } = await studioOverAFakeStudio(scratchDir());
  const port = portOf(server);
  assert.ok((await assertThePageServes(port, "const VERSION='one';")).includes(token));
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), JSON.stringify({ 'a.js': "const VERSION='two';" }));
  await assertThePageServes(port, "const VERSION='two';");
  fs.rmSync(path.join(studio, STUDIO_SCRIPTS_FILE));
  await assertThePageServes(port, 'Studio JS asset not found', 500);
});

test('serveOnFreePort skips a busy port', async () => {
  const taken = net.createServer();
  await new Promise(resolve => taken.listen(0, '127.0.0.1', () => resolve(taken)));
  onTestFinished(() => {
    taken.close();
  });
  const busy = netPortOf(taken);
  const dir = scratchDir();
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const { server } = await serveOnFreePort(port => makeStudioServer(dir, { port }), busy);
  onTestFinished(() => closeServer(server));
  assert.notEqual(portOf(server), busy);
});
