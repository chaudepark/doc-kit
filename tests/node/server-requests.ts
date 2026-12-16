import type { ChildProcess } from 'node:child_process';
import net from 'node:net';
import { NO_BROWSER, temporaryDirectory } from './run.ts';
import { pathAndHome } from './schemas/run-environment.ts';

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export type Headers = Readonly<Record<string, string | number>>;

export const CHILD_ENV: Readonly<Record<string, string>> = { ...pathAndHome(), CI: '1', LANG: 'C', DOCKIT_BROWSER: NO_BROWSER };

export const scratchDir = (): string => temporaryDirectory('dockit-servers-');
export const textOf = (response: HttpResponse): string => response.body.toString('utf-8');
export const exitCodeOf = (child: ChildProcess): Promise<number | null> => new Promise(resolve => child.on('exit', resolve));

function headerOf(line: string): readonly [string, string] {
  return [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()];
}

function parseResponse(raw: Buffer): HttpResponse {
  const split = raw.indexOf('\r\n\r\n');
  const [statusLine = '', ...lines] = raw.subarray(0, split).toString('latin1').split('\r\n');
  return { status: Number(statusLine.split(' ')[1]), headers: Object.fromEntries(lines.map(headerOf)), body: raw.subarray(split + 4) };
}

export function rawRequest(port: number, payload: string | Buffer): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = net.connect(port, '127.0.0.1', () => socket.end(payload));
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('end', () => resolve(parseResponse(Buffer.concat(chunks))));
    socket.on('error', reject);
  });
}

export interface Request {
  readonly method: string;
  readonly target: string;
  readonly headers: Headers;
  readonly body?: Buffer;
}

export function request(port: number, { method, target, headers, body = Buffer.alloc(0) }: Request): Promise<HttpResponse> {
  const head = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('');
  return rawRequest(port, Buffer.concat([Buffer.from(`${method} ${target} HTTP/1.1\r\n${head}Connection: close\r\n\r\n`, 'utf-8'), body]));
}

export const getPage = (port: number): Promise<HttpResponse> => request(port, { method: 'GET', target: '/', headers: { Host: `127.0.0.1:${port}` } });

export function netPortOf(server: net.Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new TypeError('the server listens on no TCP port');
  return address.port;
}
