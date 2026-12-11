import crypto from 'node:crypto';
import fs from 'node:fs';
import { pythonRepr } from '../studio/js/compiler.js';
import { loadKitCss, minifyCss } from './css.js';
import { needFile } from './interactive.js';
import { CliExit, UnicodeDecodeError, decodeReasonText, fail, isOsError, osErrorMessage, readText } from './io.js';
import { cliLang, cliText } from './lang.js';
import { PREVIEW_RELOAD_SCRIPT, buildMarkdownFile } from './page.js';
import { baseName, exists, resolvePath } from './paths.js';
import {
  checkLoopbackRequest,
  closeServer,
  createLoopbackServer,
  listenOnLoopback,
  openWhileServing,
  requestPath,
  sendMethodNotAllowed,
  sendUnsupportedMethod,
  serveOnFreePort,
  serveUntilInterrupted,
} from './studio.js';
import { formatFixed, startTimer } from './text.js';
import { SRC_CSS_PATH } from './version.js';

const RELOAD_JS = PREVIEW_RELOAD_SCRIPT.replace(/^\n/, '');
const RELOAD_EVENTS_PATH = '/__events';
const NO_FILE_SIGNATURE = '0:0';
const PREVIEW_PAGE_HEADERS = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' };
const PYTHON_OS_ERROR_CLASS = {
  ENOENT: 'FileNotFoundError',
  EACCES: 'PermissionError',
  EPERM: 'PermissionError',
  EISDIR: 'IsADirectoryError',
  ENOTDIR: 'NotADirectoryError',
  EEXIST: 'FileExistsError',
};
const LONGEST_UTF8_SEQUENCE = 4;

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

function readBytesOrEmpty(file) {
  try {
    return fs.readFileSync(file);
  } catch {
    return Buffer.alloc(0);
  }
}

function invalidSequenceEnd(bytes, start) {
  for (let length = 2; length <= LONGEST_UTF8_SEQUENCE; length++) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + length), { stream: true });
    } catch {
      return start + length - 1;
    }
  }
  return start + 1;
}

function decodeErrorEnd(bytes, { reason, start }) {
  if (reason === 'invalid-start-byte') return start + 1;
  if (reason === 'unexpected-end-of-data') return bytes.length;
  return invalidSequenceEnd(bytes, start);
}

function unicodeDecodeErrorText(error, src) {
  const bytes = readBytesOrEmpty(src);
  const end = decodeErrorEnd(bytes, error);
  const byteHex = (bytes[error.start] ?? 0).toString(16).padStart(2, '0');
  const where = end - error.start === 1 ? cliText('cli.preview.byteAt', { hex: byteHex, start: error.start }) : cliText('cli.preview.bytesAt', { start: error.start, end: end - 1 });
  return `UnicodeDecodeError: ${cliText('cli.preview.undecodable', { where, reason: decodeReasonText(error.reason) })}`;
}

function osErrorText(error) {
  const kind = PYTHON_OS_ERROR_CLASS[error.code] ?? 'OSError';
  const detail = osErrorMessage('preview', { code: error.code, errno: error.errno }).replace(/^dockit preview: /, '');
  return `${kind}: ${error.path ? `${detail}: ${pythonRepr(error.path)}` : detail}`;
}

function pythonExceptionText(error, src) {
  if (error instanceof UnicodeDecodeError) return unicodeDecodeErrorText(error, src);
  if (isOsError(error)) return osErrorText(error);
  return `${error?.constructor?.name ?? 'Error'}: ${error?.message ?? error}`;
}

export function buildErrorPage(src, errorText) {
  const detail = escapeHtml(errorText);
  return (
    `<!doctype html>\n<html lang="${cliLang()}"><head><meta charset="utf-8"><title>${escapeHtml(cliText('cli.preview.failedTitle'))}</title></head>`
    + `<body><main><h1>${escapeHtml(cliText('cli.preview.failedTitle'))}</h1><p>${escapeHtml(cliText('cli.preview.didNotBuild', { file: baseName(src) }))}</p><pre>${detail}</pre>`
    + `<p>${escapeHtml(cliText('cli.preview.fixAndSave'))}</p></main>${RELOAD_JS}</body></html>\n`
  );
}

function fileSignature(file) {
  const st = fs.statSync(file, { bigint: true });
  return `${st.mtimeNs}:${st.size}`;
}

const sourceKitCssSignature = () => (exists(SRC_CSS_PATH) ? fileSignature(SRC_CSS_PATH) : NO_FILE_SIGNATURE);

const fileDigest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const sourceKitCssDigest = () => (exists(SRC_CSS_PATH) ? fileDigest(SRC_CSS_PATH) : NO_FILE_SIGNATURE);

const previewKitCss = () => (exists(SRC_CSS_PATH) ? minifyCss(readText(SRC_CSS_PATH)) : loadKitCss());

class LivePreview {
  constructor(src, pollInterval, quiet) {
    this.src = src;
    this.name = baseName(src);
    this.pollInterval = pollInterval;
    this.quiet = quiet;
    this.reloadStreams = new Set();
    this.stopped = false;
    this.timer = null;
    this.pageHtml = '';
    this.sourceSignature = NO_FILE_SIGNATURE;
    this.kitCssSignature = NO_FILE_SIGNATURE;
  }

  showBuildFailureUntilNextSave(error) {
    const text = pythonExceptionText(error, this.src);
    this.pageHtml = buildErrorPage(this.src, text);
    process.stderr.write(cliText('cli.preview.failedLog', { file: this.name, error: text }) + '\n');
  }

  rebuild() {
    const kitCss = previewKitCss();
    const timer = startTimer();
    let rendered;
    try {
      rendered = buildMarkdownFile(this.src, { kitCss, devReload: true });
    } catch (error) {
      this.lastBuildFailed = true;
      this.showBuildFailureUntilNextSave(error);
      return;
    }
    this.lastBuildFailed = false;
    this.pageHtml = rendered;
    if (!this.quiet) process.stdout.write(cliText('cli.preview.rebuilt', { file: this.name, ms: formatFixed(timer(), 2) }) + '\n');
  }

  rebuildAndRecordSignatures() {
    this.rebuild();
    this.sourceSignature = fileSignature(this.src);
    this.kitCssSignature = sourceKitCssSignature();
    this.sourceDigest = fileDigest(this.src);
    this.kitCssDigest = sourceKitCssDigest();
  }

  tellEveryClientToReload() {
    for (const stream of this.reloadStreams) stream.write('data: reload\n\n');
  }

  rebuildAndNotifyIfChanged() {
    const sourceSignature = fileSignature(this.src);
    const kitCssSignature = sourceKitCssSignature();
    if (sourceSignature === this.sourceSignature && kitCssSignature === this.kitCssSignature) return;
    this.sourceSignature = sourceSignature;
    this.kitCssSignature = kitCssSignature;
    const sourceDigest = fileDigest(this.src);
    const kitCssDigest = sourceKitCssDigest();
    const contentUnchanged = sourceDigest === this.sourceDigest && kitCssDigest === this.kitCssDigest;
    if (contentUnchanged && !this.lastBuildFailed) return;
    this.sourceDigest = sourceDigest;
    this.kitCssDigest = kitCssDigest;
    this.rebuild();
    this.tellEveryClientToReload();
  }

  pollOnceAndKeepWatchingOnError() {
    try {
      this.rebuildAndNotifyIfChanged();
    } catch (error) {
      if (error instanceof CliExit) this.stopped = true;
      if (isOsError(error) || error instanceof CliExit) return;
      process.stderr.write(cliText('cli.preview.watchFailed', { file: this.name, error: pythonExceptionText(error, this.src) }) + '\n');
    }
  }

  watchUntilStopped() {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.pollOnceAndKeepWatchingOnError();
      this.watchUntilStopped();
    }, this.pollInterval * 1000);
    this.timer.unref();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const stream of this.reloadStreams) stream.end();
    this.reloadStreams.clear();
  }
}

function streamReloadEvents(livePreview, res) {
  res.removeHeader('Transfer-Encoding');
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.flushHeaders();
  livePreview.reloadStreams.add(res);
  res.on('close', () => livePreview.reloadStreams.delete(res));
}

function answerGet(livePreview, port, ex) {
  if (!checkLoopbackRequest(ex, port)) {
    ex.send(403, 'Forbidden', 'text/plain');
    return;
  }
  if (requestPath(ex.target) === RELOAD_EVENTS_PATH && ex.response) {
    streamReloadEvents(livePreview, ex.response);
    return;
  }
  ex.send(200, livePreview.pageHtml, 'text/html; charset=utf-8', PREVIEW_PAGE_HEADERS);
}

const PREVIEW_METHODS = {
  GET: answerGet,
  OPTIONS: (_livePreview, _port, ex) => sendMethodNotAllowed(ex),
};

function handlePreviewExchange(livePreview, port, ex) {
  const respond = Object.hasOwn(PREVIEW_METHODS, ex.method) ? PREVIEW_METHODS[ex.method] : (_livePreview, _port, unsupported) => sendUnsupportedMethod(unsupported);
  try {
    respond(livePreview, port, ex);
  } catch {
    ex.response?.destroy();
  }
}

function builtLivePreview(src, { pollInterval = 0.12, quiet = false } = {}) {
  const livePreview = new LivePreview(resolvePath(src), pollInterval, quiet);
  livePreview.rebuildAndRecordSignatures();
  return livePreview;
}

export const makeDevServer = (src, { port = 0, ...options } = {}) => serveLivePreview(builtLivePreview(src, options), port);

async function serveLivePreview(livePreview, port) {
  const server = createLoopbackServer(ex => handlePreviewExchange(livePreview, server.address().port, ex));
  await listenOnLoopback(server, port);
  livePreview.watchUntilStopped();
  const stop = () => {
    livePreview.stop();
    closeServer(server);
  };
  return { server, livePreview, stop };
}

export async function cmdPreview(args) {
  const rawIn = args.input || await needFile('preview', ['.md', '.markdown'], 'guide.md');
  const src = resolvePath(rawIn);
  if (!exists(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'preview', path: src }));
  const livePreview = builtLivePreview(src);
  const { server, stop } = await serveOnFreePort(port => serveLivePreview(livePreview, port), 4173);
  const url = `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(cliText('cli.preview.serving', { file: baseName(src), url }) + '\n');
  try {
    openWhileServing(server, url, false);
    await serveUntilInterrupted('preview');
  } finally {
    stop();
  }
  return 0;
}
