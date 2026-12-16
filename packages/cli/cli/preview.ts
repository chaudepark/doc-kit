import { type ArgValues, argText } from './args.ts';
import { MARKDOWN_SUFFIXES } from './files.ts';
import { needFile } from './interactive.ts';
import { fail } from './io.ts';
import { cliText } from './lang.ts';
import { LivePreview } from './live-preview.ts';
import {
  type Exchange,
  type LoopbackServer,
  type ResponseStream,
  checkLoopbackRequest,
  closeServer,
  createLoopbackServer,
  listenOnLoopback,
  openWhileServing,
  portOf,
  requestPath,
  sendMethodNotAllowed,
  sendUnsupportedMethod,
  serveOnFreePort,
  serveUntilInterrupted,
  textReply,
} from './loopback-server.ts';
import { baseName, exists, resolvePath } from './paths.ts';

export interface PreviewOptions {
  readonly pollInterval?: number;
  readonly quiet?: boolean;
}

export interface DevServerOptions extends PreviewOptions {
  readonly port?: number;
}

export interface DevServer {
  readonly server: LoopbackServer;
  readonly livePreview: LivePreview;
  readonly stop: () => void;
}

type PreviewRespond = (livePreview: LivePreview, port: number, exchange: Exchange) => void;

const RELOAD_EVENTS_PATH = '/__events';
const PREVIEW_PAGE_HEADERS: Readonly<Record<string, string>> = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' };

function streamReloadEvents(livePreview: LivePreview, response: ResponseStream): void {
  response.removeHeader('Transfer-Encoding');
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.flushHeaders();
  livePreview.reloadStreams.add(response);
  response.on('close', () => livePreview.reloadStreams.delete(response));
}

function answerGet(livePreview: LivePreview, port: number, exchange: Exchange): void {
  if (!checkLoopbackRequest(exchange, port)) {
    exchange.send(textReply(403, 'Forbidden'));
    return;
  }
  if (requestPath(exchange.target) === RELOAD_EVENTS_PATH) {
    streamReloadEvents(livePreview, exchange.response);
    return;
  }
  exchange.send({ status: 200, body: livePreview.pageHtml, type: 'text/html; charset=utf-8', headers: PREVIEW_PAGE_HEADERS });
}

const PREVIEW_METHODS: ReadonlyMap<string, PreviewRespond> = new Map<string, PreviewRespond>([
  ['GET', answerGet],
  ['OPTIONS', (_livePreview, _port, exchange) => sendMethodNotAllowed(exchange)],
]);

const answerUnsupported: PreviewRespond = (_livePreview, _port, exchange) => sendUnsupportedMethod(exchange);

function handlePreviewExchange(livePreview: LivePreview, port: number, exchange: Exchange): void {
  const respond = PREVIEW_METHODS.get(exchange.method) ?? answerUnsupported;
  try {
    respond(livePreview, port, exchange);
  } catch {
    exchange.response.destroy();
  }
}

function builtLivePreview(src: string, { pollInterval = 0.12, quiet = false }: PreviewOptions = {}): LivePreview {
  const livePreview = new LivePreview(resolvePath(src), pollInterval, quiet);
  livePreview.rebuildAndRecordSignatures();
  return livePreview;
}

async function serveLivePreview(livePreview: LivePreview, port: number): Promise<DevServer> {
  const server = createLoopbackServer(exchange => handlePreviewExchange(livePreview, portOf(server), exchange));
  await listenOnLoopback(server, port);
  livePreview.watchUntilStopped();
  const stop = (): void => {
    livePreview.stop();
    closeServer(server);
  };
  return { server, livePreview, stop };
}

export const makeDevServer = (src: string, { port = 0, ...options }: DevServerOptions = {}): Promise<DevServer> => serveLivePreview(builtLivePreview(src, options), port);

async function previewSource(args: ArgValues): Promise<string> {
  const src = resolvePath(argText(args, 'input') || await needFile('preview', MARKDOWN_SUFFIXES, 'guide.md'));
  if (!exists(src)) throw fail(cliText('cli.error.fileNotFound', { command: 'preview', path: src }));
  return src;
}

export async function cmdPreview(args: ArgValues): Promise<number> {
  const src = await previewSource(args);
  const livePreview = builtLivePreview(src);
  const { server, stop } = await serveOnFreePort(port => serveLivePreview(livePreview, port), 4173);
  const url = `http://127.0.0.1:${portOf(server)}`;
  process.stdout.write(cliText('cli.preview.serving', { file: baseName(src), url }) + '\n');
  try {
    openWhileServing(server, url, false);
    await serveUntilInterrupted('preview');
  } finally {
    stop();
  }
  return 0;
}
