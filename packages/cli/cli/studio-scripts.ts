import fs from 'node:fs';
import { decodeUtf8 } from './io.js';
import { cliText } from './lang.js';
import { joinPath } from './paths.ts';
import { prebuiltScripts, studioManifestModules } from './schemas/studio-assets.ts';

const MODULE_EXPORT_STATEMENT = /(?:^|(?<=\n))export \{[^}]*\};\n?/g;
const RELATIVE_IMPORT_STATEMENT = /(?:^|(?<=\n))import \{[^}]*\} from '\.{1,2}\/[^']+';\n?/g;
export const STUDIO_SCRIPTS_FILE = 'scripts.min.json';

export class StudioAssetError extends Error {}

type AssetKeys = { readonly missing: string; readonly unreadable: string };

const MANIFEST_KEYS: AssetKeys = { missing: 'cli.studio.manifestMissing', unreadable: 'cli.studio.manifestUnreadable' };
const SCRIPTS_KEYS: AssetKeys = { missing: 'cli.studio.moduleMissing', unreadable: 'cli.studio.scriptsUnreadable' };

function studioText(key: string, params: Readonly<Record<string, string>>): string {
  const text: unknown = cliText(key, params);
  return typeof text === 'string' ? text : String(text);
}

const isMissingFile = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

function assetError(error: unknown, file: string, keys: AssetKeys): StudioAssetError {
  if (isMissingFile(error)) return new StudioAssetError(studioText(keys.missing, { path: file }));
  const reason = error instanceof Error ? error.message : String(error);
  return new StudioAssetError(studioText(keys.unreadable, { path: file, error: reason }));
}

function readAsset<Parsed>(file: string, keys: AssetKeys, parse: (text: string) => Parsed): Parsed {
  try {
    return parse(decodeUtf8(fs.readFileSync(file)));
  } catch (error) {
    throw assetError(error, file, keys);
  }
}

export function studioJsModules(studioDir: string): readonly string[] {
  const manifest = joinPath(studioDir, 'js/manifest.json');
  const modules = readAsset(manifest, MANIFEST_KEYS, studioManifestModules);
  if (modules === undefined) throw new StudioAssetError(studioText('cli.studio.manifestInvalid', { path: manifest }));
  return modules;
}

export const classicScriptSource = (moduleSource: string): string => moduleSource.replace(MODULE_EXPORT_STATEMENT, '').replace(RELATIVE_IMPORT_STATEMENT, '');

function prebuiltStudioScript(scripts: ReadonlyMap<string, string>, file: string, name: string): string {
  const script = scripts.get(name);
  if (script !== undefined) return script;
  throw new StudioAssetError(studioText('cli.studio.moduleMissing', { path: `${file}: ${name}` }));
}

export function prebuiltStudioScripts(studioDir: string): string[] {
  const modules = studioJsModules(studioDir);
  const file = joinPath(studioDir, STUDIO_SCRIPTS_FILE);
  const scripts = readAsset(file, SCRIPTS_KEYS, prebuiltScripts);
  return modules.map(name => prebuiltStudioScript(scripts, file, name));
}
