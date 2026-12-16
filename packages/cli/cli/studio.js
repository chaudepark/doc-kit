import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { loadKitCss, minifyCss } from './css.js';
import { guardOutputNotInput, resolveOutputPath } from './files.ts';
import { isInteractive, openInDefaultApp } from './interactive.js';
import { escapeHtml } from '../studio/js/compiler.ts';
import { decodeUtf8, fail, isOsError, readText, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { isRepoCheckout } from './maintainer.js';
import { I18N_CATALOGS } from './catalogs.ts';
import { ENHANCE_JS } from './page.ts';
import { findBrowser } from './pdf.js';
import { StudioAssetError, classicScriptSource, prebuiltStudioScripts, studioJsModules, vendoredStylesheets } from './studio-scripts.ts';
import { absolutePath, baseName, exists, isDir, isFile, isSymlink, joinPath, parentOf, pyPath, resolvePath, suffixOf } from './paths.ts';
import { startTimer } from './text.ts';
import { KIT_CSS_PATH, REPO_ROOT, SRC_CSS_PATH, STUDIO_DIR } from './version.ts';

export { StudioAssetError, classicScriptSource, isRepoCheckout, studioJsModules };

const STUDIO_PLACEHOLDER = /__(STUDIO_TOKEN|STUDIO_CSS|STUDIO_JS|KIT_CSS|KIT_JS)__/g;
const STUDIO_MD_EXTS = ['.md', '.markdown'];
const STUDIO_EXCLUDED_DIRS = ['node_modules', 'target', 'dist'];
export const STUDIO_MAX_POST_BYTES = 16 * 1024 * 1024;
const STUDIO_MAX_LISTED_FILES = 300;
const STUDIO_SOCKET_TIMEOUT_MS = 10_000;
const PORTS_TRIED_BEFORE_ANY_FREE_PORT = 50;
const ANY_FREE_PORT = 0;
const LOOPBACK_ADDRESS = '127.0.0.1';
const FRAMING_GUARD_HEADERS = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' };
const CLIENT_DISCONNECT_CODES = ['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END'];

export class StudioFileRefused extends Error {}

class RequestRejected extends Error {
  constructor([status, reason]) {
    super(reason);
    this.status = status;
    this.reason = reason;
  }
}

const NOT_FOUND = [404, 'Not found'];
const FORBIDDEN = [403, 'Forbidden'];
const BAD_REQUEST = [400, 'Bad Request'];
const UNSUPPORTED_MEDIA_TYPE = [415, 'Unsupported Media Type'];
const PAYLOAD_TOO_LARGE = [413, 'Payload Too Large'];

const say = line => process.stdout.write(line + '\n');
const casefold = text => text.toUpperCase().toLowerCase();
const byCodePoint = (a, b) => Buffer.compare(Buffer.from(a, 'utf-8'), Buffer.from(b, 'utf-8'));
const closeScriptSafely = text => text.replace(/<\/script/gi, '<\\/script');

export function resolveStudioDir(studioDir = STUDIO_DIR) {
  return isFile(joinPath(studioDir, 'index.html')) ? studioDir : null;
}

export const catalogsDeclaration = () => `const I18N_CATALOGS = ${JSON.stringify(I18N_CATALOGS)};\n`;

const bundleStudioJsIntoOneSharedScope = studioDir => '(()=>{' + catalogsDeclaration() + prebuiltStudioScripts(studioDir).join(';') + '})();';

function studioCss(studioDir) {
  const cssPath = joinPath(studioDir, 'styles/studio.css');
  if (!isFile(cssPath)) throw new StudioAssetError(cliText('cli.studio.stylesheetMissing'));
  return minifyCss(vendoredStylesheets() + readText(cssPath)).replace(/<\/style/gi, '<\\/style');
}

function kitCss() {
  if (!(exists(KIT_CSS_PATH) || exists(SRC_CSS_PATH))) throw new StudioAssetError(cliText('cli.studio.kitCssMissing'));
  return closeScriptSafely(loadKitCss());
}

function assetProducers(studioToken, studioDir) {
  return {
    STUDIO_TOKEN: () => escapeHtml(studioToken),
    STUDIO_CSS: () => studioCss(studioDir),
    STUDIO_JS: () => closeScriptSafely(bundleStudioJsIntoOneSharedScope(studioDir)),
    KIT_CSS: kitCss,
    KIT_JS: () => closeScriptSafely(ENHANCE_JS),
  };
}

function studioTemplate(studioDir) {
  const tplPath = studioDir === null ? null : joinPath(studioDir, 'index.html');
  if (tplPath === null || !isFile(tplPath)) throw new StudioAssetError(cliText('cli.studio.templateMissing', { path: tplPath || 'studio/index.html' }));
  return readText(tplPath);
}

export function buildPlaygroundHtml(studioToken = '', studioDir = resolveStudioDir()) {
  const raw = studioTemplate(studioDir);
  const producers = assetProducers(studioToken, studioDir);
  const names = [...new Set([...raw.matchAll(STUDIO_PLACEHOLDER)].map(match => match[1]))].sort();
  const inlinedAssetByPlaceholder = Object.fromEntries(names.map(name => [name, producers[name]()]));
  return raw.replace(STUDIO_PLACEHOLDER, (_, name) => inlinedAssetByPlaceholder[name]);
}

function allowedLoopbackValues(prefix, port) {
  const allowed = [`${prefix}127.0.0.1:${port}`, `${prefix}localhost:${port}`];
  return port === 80 ? [...allowed, `${prefix}127.0.0.1`, `${prefix}localhost`] : allowed;
}

export function isLoopbackHost(hostHeader, port) {
  if (!hostHeader) return false;
  return allowedLoopbackValues('', port).includes(hostHeader.trim().toLowerCase());
}

export function isAllowedOrigin(originHeader, port) {
  if (originHeader === undefined || originHeader === null) return true;
  return allowedLoopbackValues('http://', port).includes(originHeader.trim().toLowerCase());
}

function playgroundOutput(rawOut) {
  if (rawOut) return resolveOutputPath({ rawOut, defaultPath: 'playground.html', defaultFilename: 'playground.html', command: 'playground' });
  if (isRepoCheckout()) return joinPath(REPO_ROOT, 'docs/playground.html');
  throw fail(cliText('cli.playground.outRequired'));
}

function playgroundHtmlOrExit() {
  try {
    return buildPlaygroundHtml();
  } catch (error) {
    if (error instanceof StudioAssetError) throw fail(cliText('cli.playground.failed', { error: error.message }));
    throw error;
  }
}

export async function cmdPlayground(args) {
  const timer = startTimer();
  const out = playgroundOutput(args.out);
  const studioDir = resolveStudioDir();
  if (studioDir !== null) guardOutputNotInput(out, [joinPath(studioDir, 'index.html')], 'playground');
  const outHtml = playgroundHtmlOrExit();
  fs.mkdirSync(parentOf(out), { recursive: true });
  writeText(out, outHtml);
  const kb = Buffer.byteLength(outHtml, 'utf-8') / 1024;
  say(cliText('cli.playground.built', { path: out, kb: kb.toFixed(1), ms: timer().toFixed(2) }));
  return 0;
}

const isAbsolutePathText = rawP => typeof rawP === 'string' && rawP !== '' && !rawP.includes('\0') && rawP.startsWith('/');

function relativeParts(root, p) {
  if (p === root) return [];
  const prefix = root === '/' ? '/' : `${root}/`;
  return p.startsWith(prefix) ? p.slice(prefix.length).split('/') : null;
}

const relativeToRootUnlessSymlink = (rootDir, rawPath) => (isSymlink(rawPath) ? null : relativeParts(rootDir, rawPath));

function hasSymlinkedComponent(rootDir, relativePartsOfPath) {
  let cur = rootDir;
  for (const part of relativePartsOfPath) {
    cur = joinPath(cur, part);
    if (isSymlink(cur)) return true;
  }
  return false;
}

function resolveThroughRealDirectories(rootDir, rawPath, rawRel) {
  if (hasSymlinkedComponent(rootDir, rawRel)) return null;
  try {
    const cand = pyPath(fs.realpathSync(rawPath));
    const rel = relativeParts(rootDir, cand);
    return rel === null ? null : { cand, rel };
  } catch {
    return null;
  }
}

const isHiddenOrExcludedName = part => part.startsWith('.') || STUDIO_EXCLUDED_DIRS.includes(casefold(part));

function isVisibleMarkdownFile(cand, rel) {
  if (!rel.length || rel.some(isHiddenOrExcludedName)) return false;
  return STUDIO_MD_EXTS.includes(suffixOf(cand).toLowerCase()) && isFile(cand);
}

export function resolveAllowedMd(rootDir, rawP) {
  if (!isAbsolutePathText(rawP)) return null;
  const rawPath = pyPath(rawP);
  const rawRel = relativeToRootUnlessSymlink(rootDir, rawPath);
  if (rawRel === null || !rawRel.length || rawRel.includes('..')) return null;
  const resolved = resolveThroughRealDirectories(rootDir, rawPath, rawRel);
  return resolved !== null && isVisibleMarkdownFile(resolved.cand, resolved.rel) ? resolved.cand : null;
}

function directoryEntries(dirpath) {
  try {
    return fs.readdirSync(dirpath);
  } catch {
    return [];
  }
}

function markdownItemsInDirectory(rootDir, dirpath, filenames, roomLeft) {
  const items = [];
  for (const fname of [...filenames].sort(byCodePoint)) {
    if (items.length >= roomLeft) break;
    if (!STUDIO_MD_EXTS.includes(suffixOf(fname).toLowerCase())) continue;
    const cand = resolveAllowedMd(rootDir, joinPath(dirpath, fname));
    if (cand !== null) items.push({ name: relativeParts(rootDir, cand).join('/'), path: cand });
  }
  return items;
}

function walkMarkdown(rootDir, dirpath, items) {
  const names = directoryEntries(dirpath);
  const dirnames = new Set(names.filter(name => isDir(joinPath(dirpath, name))));
  const filenames = names.filter(name => !dirnames.has(name));
  const visibleDirs = [...dirnames].filter(d => !isHiddenOrExcludedName(d) && !isSymlink(joinPath(dirpath, d))).sort(byCodePoint);
  items.push(...markdownItemsInDirectory(rootDir, dirpath, filenames, STUDIO_MAX_LISTED_FILES - items.length));
  for (const d of visibleDirs) {
    if (items.length >= STUDIO_MAX_LISTED_FILES) return;
    walkMarkdown(rootDir, joinPath(dirpath, d), items);
  }
}

export function listMarkdownFiles(rootDir) {
  const items = [];
  walkMarkdown(rootDir, rootDir, items);
  return items;
}

function resolveActiveFile(rootDir, activeFile) {
  if (activeFile === null || activeFile === undefined) return null;
  if (isSymlink(activeFile)) throw new StudioFileRefused(cliText('cli.studio.symlinkRefused', { path: pyPath(activeFile) }));
  const resolvedActive = resolveAllowedMd(rootDir, resolvePath(activeFile));
  if (resolvedActive === null) throw new StudioFileRefused(cliText('cli.studio.fileRefused', { path: pyPath(activeFile) }));
  return resolvedActive;
}

export function sendResponse(res, code, body, ctype, extraHeaders = {}) {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
  res.writeHead(code, {
    'Content-Type': ctype,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(bytes);
}

export const sendUnsupportedMethod = ex => ex.send(501, 'Not Implemented', 'text/plain');

const isClientDisconnect = error => Boolean(error && CLIENT_DISCONNECT_CODES.includes(error.code));

function readRequestBody(req, length) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.setTimeout(STUDIO_SOCKET_TIMEOUT_MS, () => reject(new RequestRejected(BAD_REQUEST)));
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).subarray(0, length)));
    req.on('error', () => reject(new RequestRejected(BAD_REQUEST)));
  });
}

function exchangeOfRequest(req, res) {
  return {
    method: req.method,
    target: req.url,
    header: name => req.headersDistinct[name]?.[0],
    readBody: length => readRequestBody(req, length),
    send: (code, body, ctype, extraHeaders) => sendResponse(res, code, body, ctype, extraHeaders),
    response: res,
  };
}

export function createLoopbackServer(handleExchange) {
  return http.createServer({ requireHostHeader: false }, (req, res) => handleExchange(exchangeOfRequest(req, res)));
}

export function listenOnLoopback(server, port) {
  return new Promise((resolve, reject) => {
    const onError = error => reject(error);
    server.once('error', onError);
    server.listen(port, LOOPBACK_ADDRESS, () => {
      server.removeListener('error', onError);
      resolve(server);
    });
  });
}

function splitTarget(target) {
  const beforeFragment = target.split('#')[0];
  const at = beforeFragment.indexOf('?');
  return at < 0 ? [beforeFragment, ''] : [beforeFragment.slice(0, at), beforeFragment.slice(at + 1)];
}

export const requestPath = target => splitTarget(target)[0];
const requestQuery = target => splitTarget(target)[1];

const firstQueryValue = (query, wanted) => new URLSearchParams(query).get(wanted) ?? '';

function contentTypeOf(raw) {
  const ctype = (raw ?? '').split(';')[0].trim().toLowerCase();
  return ctype.split('/').length === 2 ? ctype : 'text/plain';
}

function declaredContentLength(rawLen) {
  if (rawLen === undefined) throw new RequestRejected(BAD_REQUEST);
  const length = Number(rawLen);
  if (length > STUDIO_MAX_POST_BYTES) throw new RequestRejected(PAYLOAD_TOO_LARGE);
  return length;
}

async function readJsonObject(ex, length) {
  let data;
  try {
    const rawBody = await ex.readBody(length);
    if (rawBody.length !== length) throw new RequestRejected(BAD_REQUEST);
    data = JSON.parse(decodeUtf8(rawBody));
  } catch {
    throw new RequestRejected(BAD_REQUEST);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new RequestRejected(BAD_REQUEST);
  return data;
}

function pathAndUtf8Content(data) {
  const { path: rawPath, content } = data;
  if (typeof rawPath !== 'string' || typeof content !== 'string') throw new RequestRejected(BAD_REQUEST);
  if (!content.isWellFormed()) throw new RequestRejected(BAD_REQUEST);
  return [rawPath, content];
}

function hasApiToken(studio, ex) {
  const got = ex.header('x-dockit-token');
  if (!got) return false;
  const gotBytes = Buffer.from(got, 'latin1');
  const tokenBytes = Buffer.from(studio.token, 'ascii');
  return gotBytes.length === tokenBytes.length && timingSafeEqual(gotBytes, tokenBytes);
}

export function checkLoopbackRequest(ex, port) {
  return isLoopbackHost(ex.header('host'), port) && isAllowedOrigin(ex.header('origin'), port);
}

function checkOriginAndToken(studio, ex, requireToken) {
  const allowed = checkLoopbackRequest(ex, studio.port()) && (!requireToken || hasApiToken(studio, ex));
  if (!allowed) ex.send(403, 'Forbidden', 'text/plain');
  return allowed;
}

function sendFileList(studio, ex) {
  const files = listMarkdownFiles(studio.root);
  const active = studio.activeFile ? { name: relativeParts(studio.root, studio.activeFile).join('/'), path: studio.activeFile } : files[0] ?? null;
  ex.send(200, JSON.stringify({ root: baseName(studio.root), files, active }), 'application/json; charset=utf-8');
}

function sendFileContent(studio, ex) {
  const p = resolveAllowedMd(studio.root, firstQueryValue(requestQuery(ex.target), 'path'));
  if (!p) throw new RequestRejected(FORBIDDEN);
  ex.send(200, fs.readFileSync(p), 'text/plain; charset=utf-8');
}

function sendFreshlyBuiltStudioPage(studio, ex) {
  let page;
  try {
    page = buildPlaygroundHtml(studio.token, studio.studioDir());
  } catch (error) {
    if (!(error instanceof StudioAssetError)) throw error;
    ex.send(500, cliText('cli.studio.assetsBroken', { error: error.message }), 'text/plain; charset=utf-8');
    return;
  }
  ex.send(200, page, 'text/html; charset=utf-8', FRAMING_GUARD_HEADERS);
}

const STUDIO_GET_ROUTES = { '/__api/files': sendFileList, '/__api/file': sendFileContent };

function respondToGet(studio, ex) {
  const path = requestPath(ex.target);
  const isApi = path.startsWith('/__api/');
  if (!checkOriginAndToken(studio, ex, isApi)) return;
  if (Object.hasOwn(STUDIO_GET_ROUTES, path)) return STUDIO_GET_ROUTES[path](studio, ex);
  if (isApi) throw new RequestRejected(NOT_FOUND);
  sendFreshlyBuiltStudioPage(studio, ex);
}

async function respondToPost(studio, ex) {
  if (!checkOriginAndToken(studio, ex, true)) return;
  if (requestPath(ex.target) !== '/__api/file') throw new RequestRejected(NOT_FOUND);
  if (contentTypeOf(ex.header('content-type')) !== 'application/json') throw new RequestRejected(UNSUPPORTED_MEDIA_TYPE);
  const data = await readJsonObject(ex, declaredContentLength(ex.header('content-length')));
  const [rawPath, content] = pathAndUtf8Content(data);
  const p = resolveAllowedMd(studio.root, rawPath);
  if (!p) throw new RequestRejected(FORBIDDEN);
  writeText(p, content);
  ex.send(200, '{"ok":true}', 'application/json; charset=utf-8');
}

export const sendMethodNotAllowed = ex => ex.send(405, 'Method Not Allowed', 'text/plain');

function sendInternalServerErrorUnlessDisconnected(ex) {
  try {
    ex.send(500, 'Internal Server Error', 'text/plain');
  } catch {
    return;
  }
}

async function respondReportingUnexpectedErrors(respond, studio, ex) {
  try {
    await respond(studio, ex);
  } catch (error) {
    if (error instanceof RequestRejected) return ex.send(error.status, error.reason, 'text/plain');
    if (!isClientDisconnect(error)) sendInternalServerErrorUnlessDisconnected(ex);
  }
}

const STUDIO_METHODS = {
  GET: (studio, ex) => respondReportingUnexpectedErrors(respondToGet, studio, ex),
  POST: (studio, ex) => respondReportingUnexpectedErrors(respondToPost, studio, ex),
  OPTIONS: (_studio, ex) => sendMethodNotAllowed(ex),
};

function handleStudioExchange(studio, ex) {
  const respond = Object.hasOwn(STUDIO_METHODS, ex.method) ? STUDIO_METHODS[ex.method] : (_studio, unsupported) => sendUnsupportedMethod(unsupported);
  Promise.resolve(respond(studio, ex)).catch(() => ex.response?.destroy());
}

export async function makeStudioServer(rootDir, { activeFile = null, port = 0, studioDir } = {}) {
  const root = resolvePath(rootDir);
  const token = randomBytes(32).toString('base64url');
  const currentStudioDir = () => (studioDir === undefined ? resolveStudioDir() : studioDir);
  buildPlaygroundHtml(token, currentStudioDir());
  const resolvedActive = resolveActiveFile(root, activeFile);
  const studio = { root, activeFile: resolvedActive, token, studioDir: currentStudioDir, port: () => server.address().port };
  const server = createLoopbackServer(ex => handleStudioExchange(studio, ex));
  server.setTimeout(STUDIO_SOCKET_TIMEOUT_MS);
  await listenOnLoopback(server, port);
  return { server, token };
}

async function madeOrNullOnOsError(make, port) {
  try {
    return await make(port);
  } catch (error) {
    if (!isOsError(error)) throw error;
    return null;
  }
}

export async function serveOnFreePort(make, first) {
  for (let port = first; port < first + PORTS_TRIED_BEFORE_ANY_FREE_PORT; port++) {
    const made = await madeOrNullOnOsError(make, port);
    if (made !== null) return made;
  }
  return make(ANY_FREE_PORT);
}

export function openInBrowser(url, appWindow = false) {
  const browser = appWindow ? findBrowser() : null;
  if (!browser) {
    openInDefaultApp(url);
    return;
  }
  spawn(browser, [`--app=${url}`], { stdio: 'ignore' }).unref();
}

export function closeServer(server) {
  server.close();
  server.closeAllConnections();
}

export function serveUntilInterrupted(label) {
  let stop;
  return new Promise(resolve => {
    stop = () => {
      say('\n' + cliText('cli.server.stopped', { label }));
      resolve();
    };
    process.once('SIGINT', stop);
  }).finally(() => process.removeListener('SIGINT', stop));
}

function studioTargetOrExit(rawTarget) {
  if (!exists(rawTarget)) throw fail(cliText('cli.studio.pathNotFound', { path: rawTarget }));
  if (isSymlink(rawTarget) && isFile(rawTarget)) throw fail(cliText('cli.studio.symlinkTarget', { path: rawTarget }));
  const target = resolvePath(rawTarget);
  return isFile(target) ? { rootDir: parentOf(target), activeFile: target } : { rootDir: target, activeFile: null };
}

async function studioServerOrExit(rootDir, activeFile) {
  try {
    return await serveOnFreePort(port => makeStudioServer(rootDir, { activeFile, port }), 4174);
  } catch (error) {
    if (error instanceof StudioFileRefused || error instanceof StudioAssetError) throw fail(cliText('cli.studio.failed', { error: error.message }));
    throw error;
  }
}

export function openWhileServing(server, url, appWindow) {
  try {
    if (isInteractive()) openInBrowser(url, appWindow);
  } catch (error) {
    closeServer(server);
    throw error;
  }
}

export async function cmdStudio(args) {
  const rawTarget = args.target ? pyPath(args.target) : absolutePath('.');
  const { rootDir, activeFile } = studioTargetOrExit(rawTarget);
  const { server } = await studioServerOrExit(rootDir, activeFile);
  const url = `http://${LOOPBACK_ADDRESS}:${server.address().port}`;
  say(cliText('cli.studio.editing', { folder: rootDir, url }));
  openWhileServing(server, url, true);
  try {
    await serveUntilInterrupted('studio');
  } finally {
    closeServer(server);
  }
  return 0;
}

