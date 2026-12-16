import { randomBytes } from 'node:crypto';
import { type ArgValues, argText } from './args.ts';
import { fail } from './io.ts';
import { cliText } from './lang.ts';
import { LOOPBACK_ADDRESS, type LoopbackServer, STUDIO_SOCKET_TIMEOUT_MS, closeServer, createLoopbackServer, listenOnLoopback, openWhileServing, portOf, serveOnFreePort, serveUntilInterrupted } from './loopback-server.ts';
import { absolutePath, exists, isFile, isSymlink, parentOf, pyPath, resolvePath } from './paths.ts';
import { buildPlaygroundHtml, resolveStudioDir } from './playground.ts';
import { type Studio, handleStudioExchange } from './studio-api.ts';
import { StudioFileRefused, resolveActiveFile } from './studio-files.ts';
import { StudioAssetError } from './studio-scripts.ts';

export interface StudioOptions {
  readonly activeFile?: string | null;
  readonly port?: number;
  readonly studioDir?: string | null;
}

export interface StudioServer {
  readonly server: LoopbackServer;
  readonly token: string;
}

interface StudioTarget {
  readonly rootDir: string;
  readonly activeFile: string | null;
}

const say = (line: string): boolean => process.stdout.write(line + '\n');

function studioOf(rootDir: string, { activeFile = null, studioDir }: StudioOptions): Omit<Studio, 'port'> {
  const root = resolvePath(rootDir);
  const token = randomBytes(32).toString('base64url');
  const currentStudioDir = (): string | null => (studioDir === undefined ? resolveStudioDir() : studioDir);
  buildPlaygroundHtml(token, currentStudioDir());
  return { root, activeFile: resolveActiveFile(root, activeFile), token, studioDir: currentStudioDir };
}

export async function makeStudioServer(rootDir: string, options: StudioOptions = {}): Promise<StudioServer> {
  const studio: Studio = { ...studioOf(rootDir, options), port: () => portOf(server) };
  const server = createLoopbackServer(exchange => handleStudioExchange(studio, exchange));
  server.setTimeout(STUDIO_SOCKET_TIMEOUT_MS);
  await listenOnLoopback(server, options.port ?? 0);
  return { server, token: studio.token };
}

function studioTargetOrExit(rawTarget: string): StudioTarget {
  if (!exists(rawTarget)) throw fail(cliText('cli.studio.pathNotFound', { path: rawTarget }));
  if (isSymlink(rawTarget) && isFile(rawTarget)) throw fail(cliText('cli.studio.symlinkTarget', { path: rawTarget }));
  const target = resolvePath(rawTarget);
  return isFile(target) ? { rootDir: parentOf(target), activeFile: target } : { rootDir: target, activeFile: null };
}

async function studioServerOrExit({ rootDir, activeFile }: StudioTarget): Promise<StudioServer> {
  try {
    return await serveOnFreePort(port => makeStudioServer(rootDir, { activeFile, port }), 4174);
  } catch (error) {
    if (error instanceof StudioFileRefused || error instanceof StudioAssetError) throw fail(cliText('cli.studio.failed', { error: error.message }));
    throw error;
  }
}

export async function cmdStudio(args: ArgValues): Promise<number> {
  const given = argText(args, 'target');
  const target = studioTargetOrExit(given ? pyPath(given) : absolutePath('.'));
  const { server } = await studioServerOrExit(target);
  const url = `http://${LOOPBACK_ADDRESS}:${portOf(server)}`;
  say(cliText('cli.studio.editing', { folder: target.rootDir, url }));
  openWhileServing(server, url, true);
  try {
    await serveUntilInterrupted('studio');
  } finally {
    closeServer(server);
  }
  return 0;
}
