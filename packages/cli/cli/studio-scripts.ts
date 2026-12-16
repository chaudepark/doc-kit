import fs from 'node:fs';
import { decodeUtf8 } from './io.ts';
import { cliText } from './lang.ts';
import { joinPath } from './paths.ts';
import { prebuiltScripts, studioManifestModules } from './schemas/studio-assets.ts';
import { PKG_DIR } from './version.ts';

const MODULE_EXPORT_STATEMENT = /(?:^|(?<=\n))export \{[^}]*\};\n?/g;
const RELATIVE_IMPORT_STATEMENT = /(?:^|(?<=\n))import \{[^}]*\} from '\.{1,2}\/[^']+';\n?/g;
const VENDORED_IMPORT_STATEMENT = /(?:^|(?<=\n))import \{([^}]*)\} from '(?:\.\.\/)+vendor\/([\w-]+)\/index\.js';\n?/g;
export const VENDOR_DIR = `${PKG_DIR}/vendor`;
export const VENDORED_CLASSIC_SCRIPT = 'classic.js';
export const VENDORED_STYLESHEET = 'index.css';
export const STUDIO_SCRIPTS_FILE = 'scripts.min.json';

export class StudioAssetError extends Error {}

type AssetKeys = { readonly missing: string; readonly unreadable: string };

const MANIFEST_KEYS: AssetKeys = { missing: 'cli.studio.manifestMissing', unreadable: 'cli.studio.manifestUnreadable' };
const SCRIPTS_KEYS: AssetKeys = { missing: 'cli.studio.moduleMissing', unreadable: 'cli.studio.scriptsUnreadable' };

const isMissingFile = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

function assetError(error: unknown, file: string, keys: AssetKeys): StudioAssetError {
  if (isMissingFile(error)) return new StudioAssetError(cliText(keys.missing, { path: file }));
  const reason = error instanceof Error ? error.message : String(error);
  return new StudioAssetError(cliText(keys.unreadable, { path: file, error: reason }));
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
  if (modules === undefined) throw new StudioAssetError(cliText('cli.studio.manifestInvalid', { path: manifest }));
  return modules;
}

const importedBindings = (list: string): string => list.split(',').map(name => name.trim()).filter(name => name !== '' && !name.startsWith('type ')).map(name => name.replace(/\s+as\s+/, ':')).join(',');

function vendoredDeclaration(vendorDir: string, imported: string, library: string): string {
  const classic = readAsset(joinPath(vendorDir, `${library}/${VENDORED_CLASSIC_SCRIPT}`), SCRIPTS_KEYS, text => text.trim());
  return `const{${importedBindings(imported)}}=${classic}\n`;
}

export function classicScriptSource(moduleSource: string, vendorDir: string = VENDOR_DIR): string {
  const declared = moduleSource.replace(VENDORED_IMPORT_STATEMENT, (_, imported: string, library: string) => vendoredDeclaration(vendorDir, imported, library));
  return declared.replace(MODULE_EXPORT_STATEMENT, '').replace(RELATIVE_IMPORT_STATEMENT, '');
}

export function vendoredStylesheets(vendorDir: string = VENDOR_DIR): string {
  const sheets = fs.readdirSync(vendorDir).sort().map(library => joinPath(vendorDir, `${library}/${VENDORED_STYLESHEET}`)).filter(sheet => fs.existsSync(sheet));
  return sheets.map(sheet => decodeUtf8(fs.readFileSync(sheet))).join('');
}

function prebuiltStudioScript(scripts: ReadonlyMap<string, string>, file: string, name: string): string {
  const script = scripts.get(name);
  if (script !== undefined) return script;
  throw new StudioAssetError(cliText('cli.studio.moduleMissing', { path: `${file}: ${name}` }));
}

export function prebuiltStudioScripts(studioDir: string): string[] {
  const modules = studioJsModules(studioDir);
  const file = joinPath(studioDir, STUDIO_SCRIPTS_FILE);
  const scripts = readAsset(file, SCRIPTS_KEYS, prebuiltScripts);
  return modules.map(name => prebuiltStudioScript(scripts, file, name));
}
