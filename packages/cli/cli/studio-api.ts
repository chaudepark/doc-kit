import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { decodeUtf8, errorCodeOf, writeText } from './io.ts';
import { cliText } from './lang.ts';
import { BAD_REQUEST, type Exchange, type Rejection, RequestRejected, checkLoopbackRequest, requestPath, requestQuery, sendMethodNotAllowed, sendUnsupportedMethod, textReply } from './loopback-server.ts';
import { baseName } from './paths.ts';
import { buildPlaygroundHtml } from './playground.ts';
import { type SavedFile, queryValue, savedFileOf } from './schemas/studio-request.ts';
import { listMarkdownFiles, listedFile, resolveAllowedMd } from './studio-files.ts';
import { StudioAssetError } from './studio-scripts.ts';

export interface Studio {
  readonly root: string;
  readonly activeFile: string | null;
  readonly token: string;
  readonly studioDir: () => string | null;
  readonly port: () => number;
}

type Respond = (studio: Studio, exchange: Exchange) => void | Promise<void>;
type Route = (studio: Studio, exchange: Exchange) => void;

export const STUDIO_MAX_POST_BYTES = 16 * 1024 * 1024;
const FRAMING_GUARD_HEADERS: Readonly<Record<string, string>> = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' };
const CLIENT_DISCONNECT_CODES: readonly string[] = ['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END'];
const JSON_TYPE = 'application/json; charset=utf-8';

const NOT_FOUND: Rejection = [404, 'Not found'];
const FORBIDDEN: Rejection = [403, 'Forbidden'];
const UNSUPPORTED_MEDIA_TYPE: Rejection = [415, 'Unsupported Media Type'];
const PAYLOAD_TOO_LARGE: Rejection = [413, 'Payload Too Large'];

const isClientDisconnect = (error: unknown): boolean => CLIENT_DISCONNECT_CODES.includes(errorCodeOf(error) ?? '');

function contentTypeOf(raw: string | undefined): string {
  const type = (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return type.split('/').length === 2 ? type : 'text/plain';
}

function declaredContentLength(rawLength: string | undefined): number {
  if (rawLength === undefined) throw new RequestRejected(BAD_REQUEST);
  const length = Number(rawLength);
  if (length > STUDIO_MAX_POST_BYTES) throw new RequestRejected(PAYLOAD_TOO_LARGE);
  return length;
}

async function bodyText(exchange: Exchange, length: number): Promise<string> {
  const rawBody = await exchange.readBody(length);
  if (rawBody.length !== length) throw new RequestRejected(BAD_REQUEST);
  return decodeUtf8(rawBody);
}

async function savedFileOrUndefined(exchange: Exchange, length: number): Promise<SavedFile | undefined> {
  try {
    return savedFileOf(await bodyText(exchange, length));
  } catch {
    return undefined;
  }
}

async function readSavedFile(exchange: Exchange, length: number): Promise<SavedFile> {
  const saved = await savedFileOrUndefined(exchange, length);
  if (saved === undefined) throw new RequestRejected(BAD_REQUEST);
  return saved;
}

function hasApiToken(studio: Studio, exchange: Exchange): boolean {
  const got = exchange.header('x-dockit-token');
  if (!got) return false;
  const gotBytes = Buffer.from(got, 'latin1');
  const tokenBytes = Buffer.from(studio.token, 'ascii');
  return gotBytes.length === tokenBytes.length && timingSafeEqual(gotBytes, tokenBytes);
}

function checkOriginAndToken(studio: Studio, exchange: Exchange, requireToken: boolean): boolean {
  const allowed = checkLoopbackRequest(exchange, studio.port()) && (!requireToken || hasApiToken(studio, exchange));
  if (!allowed) exchange.send(textReply(403, 'Forbidden'));
  return allowed;
}

function sendFileList(studio: Studio, exchange: Exchange): void {
  const files = listMarkdownFiles(studio.root);
  const active = studio.activeFile ? listedFile(studio.root, studio.activeFile) : (files[0] ?? null);
  exchange.send({ status: 200, body: JSON.stringify({ root: baseName(studio.root), files, active }), type: JSON_TYPE });
}

function sendFileContent(studio: Studio, exchange: Exchange): void {
  const file = resolveAllowedMd(studio.root, queryValue(requestQuery(exchange.target), 'path'));
  if (!file) throw new RequestRejected(FORBIDDEN);
  exchange.send({ status: 200, body: fs.readFileSync(file), type: 'text/plain; charset=utf-8' });
}

function sendFreshlyBuiltStudioPage(studio: Studio, exchange: Exchange): void {
  let page: string;
  try {
    page = buildPlaygroundHtml(studio.token, studio.studioDir());
  } catch (error) {
    if (!(error instanceof StudioAssetError)) throw error;
    exchange.send({ status: 500, body: cliText('cli.studio.assetsBroken', { error: error.message }), type: 'text/plain; charset=utf-8' });
    return;
  }
  exchange.send({ status: 200, body: page, type: 'text/html; charset=utf-8', headers: FRAMING_GUARD_HEADERS });
}

const STUDIO_GET_ROUTES: ReadonlyMap<string, Route> = new Map([
  ['/__api/files', sendFileList],
  ['/__api/file', sendFileContent],
]);

function respondToGet(studio: Studio, exchange: Exchange): void {
  const path = requestPath(exchange.target);
  const isApi = path.startsWith('/__api/');
  if (!checkOriginAndToken(studio, exchange, isApi)) return;
  const route = STUDIO_GET_ROUTES.get(path);
  if (route) {
    route(studio, exchange);
    return;
  }
  if (isApi) throw new RequestRejected(NOT_FOUND);
  sendFreshlyBuiltStudioPage(studio, exchange);
}

async function respondToPost(studio: Studio, exchange: Exchange): Promise<void> {
  if (!checkOriginAndToken(studio, exchange, true)) return;
  if (requestPath(exchange.target) !== '/__api/file') throw new RequestRejected(NOT_FOUND);
  if (contentTypeOf(exchange.header('content-type')) !== 'application/json') throw new RequestRejected(UNSUPPORTED_MEDIA_TYPE);
  const saved = await readSavedFile(exchange, declaredContentLength(exchange.header('content-length')));
  const file = resolveAllowedMd(studio.root, saved.path);
  if (!file) throw new RequestRejected(FORBIDDEN);
  writeText(file, saved.content);
  exchange.send({ status: 200, body: '{"ok":true}', type: JSON_TYPE });
}

function sendInternalServerErrorUnlessDisconnected(exchange: Exchange): void {
  try {
    exchange.send(textReply(500, 'Internal Server Error'));
  } catch {
    return;
  }
}

async function respondReportingUnexpectedErrors(respond: Respond, studio: Studio, exchange: Exchange): Promise<void> {
  try {
    await respond(studio, exchange);
  } catch (error) {
    if (error instanceof RequestRejected) {
      exchange.send(textReply(error.status, error.reason));
      return;
    }
    if (!isClientDisconnect(error)) sendInternalServerErrorUnlessDisconnected(exchange);
  }
}

const STUDIO_METHODS: ReadonlyMap<string, Respond> = new Map<string, Respond>([
  ['GET', (studio, exchange) => respondReportingUnexpectedErrors(respondToGet, studio, exchange)],
  ['POST', (studio, exchange) => respondReportingUnexpectedErrors(respondToPost, studio, exchange)],
  ['OPTIONS', (_studio, exchange) => sendMethodNotAllowed(exchange)],
]);

const respondToUnsupported: Respond = (_studio, exchange) => sendUnsupportedMethod(exchange);

export function handleStudioExchange(studio: Studio, exchange: Exchange): void {
  const respond = STUDIO_METHODS.get(exchange.method) ?? respondToUnsupported;
  Promise.resolve(respond(studio, exchange)).catch(() => exchange.response.destroy());
}
