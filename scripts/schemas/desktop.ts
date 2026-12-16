import { parseArgs } from 'node:util';
import type { PlistValue } from 'plist';
import { commandArguments, parsedArguments } from './command-line.ts';
import { type JsonRecord, optionalTextAt, parseJsonRecord, recordAt, textAt } from './json.ts';

export type PlistDictionary = { readonly [key: string]: PlistValue };

export interface TauriConfig {
  readonly productName: string;
  readonly identifier: string;
  readonly bundle?: { readonly macOS?: { readonly minimumSystemVersion?: string | undefined } } | undefined;
}

function macosOf(conf: JsonRecord): { readonly minimumSystemVersion?: string | undefined } {
  return { minimumSystemVersion: optionalTextAt(recordAt(recordAt(conf, 'bundle'), 'macOS'), 'minimumSystemVersion') };
}

export function tauriConfigOf(text: string, where: string): TauriConfig {
  const conf = parseJsonRecord(text, where);
  return { productName: textAt(conf, 'productName', where), identifier: textAt(conf, 'identifier', where), bundle: { macOS: macosOf(conf) } };
}

export function plistDictionaryOf(value: PlistValue): PlistDictionary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  if (value instanceof Date || value instanceof Uint8Array) return {};
  return value;
}

export interface CollectOptions {
  readonly bundles: string;
  readonly rustTarget: string;
  readonly runnerOs: string;
  readonly outDir: string;
  readonly workspaceRoot: string;
}

export type CollectCommandLine = { readonly kind: 'help' } | { readonly kind: 'usage'; readonly message: string } | { readonly kind: 'collect'; readonly options: CollectOptions };

const collectArguments = (workspaceRoot: string) =>
  parseArgs({
    args: commandArguments(),
    options: {
      help: { type: 'boolean', short: 'h' },
      bundles: { type: 'string' },
      'rust-target': { type: 'string', default: '' },
      'runner-os': { type: 'string' },
      'out-dir': { type: 'string', default: 'release-assets' },
      'workspace-root': { type: 'string', default: workspaceRoot },
    },
    strict: true,
    allowPositionals: false,
  }).values;

type CollectValues = ReturnType<typeof collectArguments>;

function collectCommand(values: CollectValues): CollectCommandLine {
  const { bundles, 'runner-os': runnerOs } = values;
  if (bundles === undefined || runnerOs === undefined) {
    const missing = [bundles === undefined ? ['--bundles'] : [], runnerOs === undefined ? ['--runner-os'] : []].flat();
    return { kind: 'usage', message: `the following arguments are required: ${missing.join(', ')}` };
  }
  const options = { bundles, rustTarget: values['rust-target'], runnerOs, outDir: values['out-dir'], workspaceRoot: values['workspace-root'] };
  return { kind: 'collect', options };
}

export function collectCommandLine(defaultWorkspaceRoot: string): CollectCommandLine {
  const parsed = parsedArguments(() => collectArguments(defaultWorkspaceRoot));
  if (!parsed.ok) return { kind: 'usage', message: parsed.message };
  if (parsed.parsed.help) return { kind: 'help' };
  return collectCommand(parsed.parsed);
}
