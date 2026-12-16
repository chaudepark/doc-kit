import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { openInBrowser } from './browser.ts';
import { isOsError } from './io.ts';
import { cliText, isInteractive } from './lang.ts';

export type LoopbackServer = Server;
export type ResponseStream = ServerResponse;

export interface Reply {
  readonly status: number;
  readonly body: string | Buffer;
  readonly type: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface Exchange {
  readonly method: string;
  readonly target: string;
  readonly header: (name: string) => string | undefined;
  readonly readBody: (length: number) => Promise<Buffer>;
  readonly send: (reply: Reply) => void;
  readonly response: ServerResponse;
}

export type Rejection = readonly [status: number, reason: string];

export const BAD_REQUEST: Rejection = [400, 'Bad Request'];

export class RequestRejected extends Error {
  readonly status: number;
  readonly reason: string;

  constructor([status, reason]: Rejection) {
    super(reason);
    this.status = status;
    this.reason = reason;
  }
}

export const STUDIO_SOCKET_TIMEOUT_MS = 10_000;
const PORTS_TRIED_BEFORE_ANY_FREE_PORT = 50;
const ANY_FREE_PORT = 0;
export const LOOPBACK_ADDRESS = '127.0.0.1';

const say = (line: string): boolean => process.stdout.write(line + '\n');

export const textReply = (status: number, body: string): Reply => ({ status, body, type: 'text/plain' });

export function sendResponse(response: ServerResponse, { status, body, type, headers = {} }: Reply): void {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(bytes);
}

export const sendUnsupportedMethod = (exchange: Exchange): void => exchange.send(textReply(501, 'Not Implemented'));
export const sendMethodNotAllowed = (exchange: Exchange): void => exchange.send(textReply(405, 'Method Not Allowed'));

function readRequestBody(request: IncomingMessage, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.setTimeout(STUDIO_SOCKET_TIMEOUT_MS, () => reject(new RequestRejected(BAD_REQUEST)));
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).subarray(0, length)));
    request.on('error', () => reject(new RequestRejected(BAD_REQUEST)));
  });
}

function exchangeOfRequest(request: IncomingMessage, response: ServerResponse): Exchange {
  return {
    method: request.method ?? '',
    target: request.url ?? '',
    header: name => request.headersDistinct[name]?.[0],
    readBody: length => readRequestBody(request, length),
    send: reply => sendResponse(response, reply),
    response,
  };
}

export function createLoopbackServer(handleExchange: (exchange: Exchange) => void): Server {
  return http.createServer({ requireHostHeader: false }, (request, response) => handleExchange(exchangeOfRequest(request, response)));
}

export function listenOnLoopback(server: Server, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(port, LOOPBACK_ADDRESS, () => {
      server.removeListener('error', onError);
      resolve(server);
    });
  });
}

export function portOf(server: Server): number {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : ANY_FREE_PORT;
}

export function closeServer(server: Server): void {
  server.close();
  server.closeAllConnections();
}

async function madeOrNullOnOsError<Made>(make: (port: number) => Promise<Made>, port: number): Promise<Made | null> {
  try {
    return await make(port);
  } catch (error) {
    if (!isOsError(error)) throw error;
    return null;
  }
}

export async function serveOnFreePort<Made>(make: (port: number) => Promise<Made>, first: number): Promise<Made> {
  for (let port = first; port < first + PORTS_TRIED_BEFORE_ANY_FREE_PORT; port++) {
    const made = await madeOrNullOnOsError(make, port);
    if (made !== null) return made;
  }
  return make(ANY_FREE_PORT);
}

export function serveUntilInterrupted(label: string): Promise<void> {
  let stop = (): void => {};
  return new Promise<void>(resolve => {
    stop = () => {
      say('\n' + cliText('cli.server.stopped', { label }));
      resolve();
    };
    process.once('SIGINT', stop);
  }).finally(() => process.removeListener('SIGINT', stop));
}

export function openWhileServing(server: Server, url: string, appWindow: boolean): void {
  try {
    if (isInteractive()) openInBrowser(url, appWindow);
  } catch (error) {
    closeServer(server);
    throw error;
  }
}

function allowedLoopbackValues(prefix: string, port: number): string[] {
  const allowed = [`${prefix}127.0.0.1:${port}`, `${prefix}localhost:${port}`];
  return port === 80 ? [...allowed, `${prefix}127.0.0.1`, `${prefix}localhost`] : allowed;
}

export function isLoopbackHost(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  return allowedLoopbackValues('', port).includes(hostHeader.trim().toLowerCase());
}

export function isAllowedOrigin(originHeader: string | undefined, port: number): boolean {
  if (originHeader === undefined) return true;
  return allowedLoopbackValues('http://', port).includes(originHeader.trim().toLowerCase());
}

export const checkLoopbackRequest = (exchange: Exchange, port: number): boolean => isLoopbackHost(exchange.header('host'), port) && isAllowedOrigin(exchange.header('origin'), port);

function splitTarget(target: string): readonly [path: string, query: string] {
  const beforeFragment = target.split('#')[0] ?? '';
  const queryStart = beforeFragment.indexOf('?');
  return queryStart < 0 ? [beforeFragment, ''] : [beforeFragment.slice(0, queryStart), beforeFragment.slice(queryStart + 1)];
}

export const requestPath = (target: string): string => splitTarget(target)[0];
export const requestQuery = (target: string): string => splitTarget(target)[1];
