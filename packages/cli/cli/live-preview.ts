import crypto from 'node:crypto';
import fs from 'node:fs';
import { escapeHtml } from '../studio/js/compiler.ts';
import { loadKitCss, minifyCss } from './css.ts';
import { CliExit, commandFailureText, isOsError, readText } from './io.ts';
import { cliLang, cliText } from './lang.ts';
import type { ResponseStream } from './loopback-server.ts';
import { PREVIEW_RELOAD_SCRIPT, buildMarkdownFile } from './page.ts';
import { baseName, exists } from './paths.ts';
import { startTimer } from './text.ts';
import { SRC_CSS_PATH } from './version.ts';

const RELOAD_JS = PREVIEW_RELOAD_SCRIPT.replace(/^\n/, '');
const NO_FILE_SIGNATURE = '0:0';
const COMMAND_PREFIX = /^dockit preview: /;

function buildFailureText(error: unknown): string {
  const text = commandFailureText('preview', error);
  return text === null ? String(error) : text.replace(COMMAND_PREFIX, '');
}

export function buildErrorPage(src: string, errorText: string): string {
  const title = escapeHtml(cliText('cli.preview.failedTitle'));
  const detail = escapeHtml(errorText);
  return (
    `<!doctype html>\n<html lang="${cliLang()}"><head><meta charset="utf-8"><title>${title}</title></head>`
    + `<body><main><h1>${title}</h1><p>${escapeHtml(cliText('cli.preview.didNotBuild', { file: baseName(src) }))}</p><pre>${detail}</pre>`
    + `<p>${escapeHtml(cliText('cli.preview.fixAndSave'))}</p></main>${RELOAD_JS}</body></html>\n`
  );
}

function fileSignature(file: string): string {
  const stats = fs.statSync(file, { bigint: true });
  return `${stats.mtimeNs}:${stats.size}`;
}

const sourceKitCssSignature = (): string => (exists(SRC_CSS_PATH) ? fileSignature(SRC_CSS_PATH) : NO_FILE_SIGNATURE);

const fileDigest = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const sourceKitCssDigest = (): string => (exists(SRC_CSS_PATH) ? fileDigest(SRC_CSS_PATH) : NO_FILE_SIGNATURE);

const previewKitCss = (): string => (exists(SRC_CSS_PATH) ? minifyCss(readText(SRC_CSS_PATH)) : loadKitCss());

export class LivePreview {
  readonly src: string;
  readonly name: string;
  readonly pollInterval: number;
  readonly quiet: boolean;
  readonly reloadStreams = new Set<ResponseStream>();
  stopped = false;
  timer: NodeJS.Timeout | undefined = undefined;
  pageHtml = '';
  lastBuildFailed = false;
  sourceSignature = NO_FILE_SIGNATURE;
  kitCssSignature = NO_FILE_SIGNATURE;
  sourceDigest = '';
  kitCssDigest = '';

  constructor(src: string, pollInterval: number, quiet: boolean) {
    this.src = src;
    this.name = baseName(src);
    this.pollInterval = pollInterval;
    this.quiet = quiet;
  }

  showBuildFailureUntilNextSave(error: unknown): void {
    const text = buildFailureText(error);
    this.pageHtml = buildErrorPage(this.src, text);
    process.stderr.write(cliText('cli.preview.failedLog', { file: this.name, error: text }) + '\n');
  }

  renderedOrNull(kitCss: string): string | null {
    try {
      return buildMarkdownFile(this.src, { kitCss, devReload: true });
    } catch (error) {
      this.lastBuildFailed = true;
      this.showBuildFailureUntilNextSave(error);
      return null;
    }
  }

  rebuild(): void {
    const kitCss = previewKitCss();
    const timer = startTimer();
    const rendered = this.renderedOrNull(kitCss);
    if (rendered === null) return;
    this.lastBuildFailed = false;
    this.pageHtml = rendered;
    if (!this.quiet) process.stdout.write(cliText('cli.preview.rebuilt', { file: this.name, ms: timer().toFixed(2) }) + '\n');
  }

  rebuildAndRecordSignatures(): void {
    this.rebuild();
    this.recordSignatures();
    this.recordDigests();
  }

  recordSignatures(): boolean {
    const sourceSignature = fileSignature(this.src);
    const kitCssSignature = sourceKitCssSignature();
    if (sourceSignature === this.sourceSignature && kitCssSignature === this.kitCssSignature) return false;
    this.sourceSignature = sourceSignature;
    this.kitCssSignature = kitCssSignature;
    return true;
  }

  recordDigests(): boolean {
    const sourceDigest = fileDigest(this.src);
    const kitCssDigest = sourceKitCssDigest();
    const changed = sourceDigest !== this.sourceDigest || kitCssDigest !== this.kitCssDigest;
    this.sourceDigest = sourceDigest;
    this.kitCssDigest = kitCssDigest;
    return changed;
  }

  tellEveryClientToReload(): void {
    for (const stream of this.reloadStreams) stream.write('data: reload\n\n');
  }

  rebuildAndNotifyIfChanged(): void {
    if (!this.recordSignatures()) return;
    if (!this.recordDigests() && !this.lastBuildFailed) return;
    this.rebuild();
    this.tellEveryClientToReload();
  }

  pollOnceAndKeepWatchingOnError(): void {
    try {
      this.rebuildAndNotifyIfChanged();
    } catch (error) {
      if (error instanceof CliExit) this.stopped = true;
      if (isOsError(error) || error instanceof CliExit) return;
      process.stderr.write(cliText('cli.preview.watchFailed', { file: this.name, error: buildFailureText(error) }) + '\n');
    }
  }

  watchUntilStopped(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.pollOnceAndKeepWatchingOnError();
      this.watchUntilStopped();
    }, this.pollInterval * 1000);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const stream of this.reloadStreams) stream.end();
    this.reloadStreams.clear();
  }
}
