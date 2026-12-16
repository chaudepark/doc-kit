import assert from 'node:assert/strict';
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { vitest } from 'vitest';
import { DOCKIT_JS, NO_BROWSER, temporaryDirectory } from './run.ts';
import { searchPathVariable } from './schemas/process-environment.ts';
import { environmentWith } from './schemas/repository-environment.ts';

type TerminalChild = ChildProcessByStdio<Writable, Readable, Readable>;
type TerminalWrapper = (command: readonly string[]) => readonly [string, readonly string[]];

export interface Openers {
  readonly bin: string;
  readonly marker: string;
}

const EXIT_MARK = /<dockit exited (?<code>\d+)>/;
const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
const TERMINAL_WRAPPERS: Readonly<Partial<Record<NodeJS.Platform, TerminalWrapper>>> = {
  darwin: command => ['script -q /dev/null "$@"', command],
  linux: command => ['script -qec "$1" /dev/null', [command.map(shellQuote).join(' ')]],
};

export function fakeOpeners(): Openers {
  const bin = temporaryDirectory('dockit-openers-');
  const marker = `${bin}/opened`;
  for (const name of ['open', 'xdg-open']) {
    fs.writeFileSync(`${bin}/${name}`, `#!/bin/sh\necho "$@" >> '${marker}'\n`, 'utf-8');
    fs.chmodSync(`${bin}/${name}`, 0o755);
  }
  return { bin, marker };
}

export class TerminalSession {
  readonly #child: TerminalChild;
  #seen = Buffer.alloc(0);
  #closed = false;

  constructor(child: TerminalChild) {
    this.#child = child;
    child.stdout.on('data', (chunk: Buffer) => this.#receive(chunk));
    child.stderr.on('data', (chunk: Buffer) => this.#receive(chunk));
    child.stdout.on('end', () => {
      this.#closed = true;
    });
  }

  #receive(chunk: Buffer): void {
    this.#seen = Buffer.concat([this.#seen, chunk]);
  }

  text(): string {
    return this.#seen.toString('utf-8');
  }

  type(text: string): void {
    this.#child.stdin.write(text);
  }

  forget(): void {
    this.#seen = Buffer.alloc(0);
  }

  async waitFor(found: (seen: string) => boolean, what: string): Promise<string> {
    await vitest.waitFor(() => assert.ok(this.#closed || found(this.text()), `never saw ${what} in:\n${this.text()}`), { timeout: 10_000, interval: 20 });
    assert.ok(found(this.text()), `terminal closed before ${what}:\n${this.text()}`);
    return this.text();
  }

  expect(text: string): Promise<string> {
    return this.waitFor(seen => seen.includes(text), JSON.stringify(text));
  }

  async exitCode(): Promise<number> {
    const seen = await this.waitFor(text => EXIT_MARK.test(text), 'the exit code');
    return Number(EXIT_MARK.exec(seen)?.groups?.['code']);
  }

  hasExited(): boolean {
    return this.#child.exitCode !== null || this.#child.signalCode !== null;
  }

  killGroup(): void {
    try {
      process.kill(-(this.#child.pid ?? 0), 'SIGKILL');
    } catch {
      this.#closed = true;
    }
  }

  async end(): Promise<void> {
    const exited = new Promise(resolve => this.#child.once('exit', resolve));
    this.#child.stdin.end();
    if (this.hasExited()) return;
    const timer = setTimeout(() => this.killGroup(), 5000);
    await exited;
    clearTimeout(timer);
  }
}

function terminalWrapper(): TerminalWrapper {
  const wrapper = TERMINAL_WRAPPERS[process.platform];
  if (wrapper === undefined) throw new Error(`no pseudo-terminal wrapper for ${process.platform}`);
  return wrapper;
}

export function spawnInATerminal(args: readonly string[], cwd: string, openers: Openers): TerminalSession {
  const env = environmentWith({ LANG: 'ja_JP.UTF-8', BROWSER: 'true', DOCKIT_BROWSER: NO_BROWSER, PATH: `${openers.bin}:${searchPathVariable()}` }, ['CI', 'LC_ALL', 'LC_MESSAGES', 'NO_COLOR']);
  const [inTerminal, params] = terminalWrapper()([process.execPath, DOCKIT_JS, ...args]);
  const child = spawn('/bin/sh', ['-c', `cat | { ${inTerminal}; echo "<dockit exited $?>"; }`, 'sh', ...params], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  return new TerminalSession(child);
}
