import fs from 'node:fs';
import { decodeUtf8 } from './io.js';
import { cliText } from './lang.js';
import { joinPath } from './paths.js';

const STUDIO_MODULE_NAME = /^[a-z][a-z0-9_-]*\.js$/;
const MODULE_EXPORT_STATEMENT = /(?:^|(?<=\n))export \{[^}]*\};\n?/g;
const RELATIVE_IMPORT_STATEMENT = /(?:^|(?<=\n))import \{[^}]*\} from '\.{1,2}\/[^']+';\n?/g;
export const STUDIO_SCRIPTS_FILE = 'scripts.min.json';

export class StudioAssetError extends Error {}

const isJsonObject = data => data !== null && typeof data === 'object' && !Array.isArray(data);

function readJsonAsset(file, missingKey, unreadableKey) {
  try {
    return JSON.parse(decodeUtf8(fs.readFileSync(file)));
  } catch (error) {
    if (error.code === 'ENOENT') throw new StudioAssetError(cliText(missingKey, { path: file }));
    throw new StudioAssetError(cliText(unreadableKey, { path: file, error: error.message }));
  }
}

const isPlainModuleName = name => typeof name === 'string' && STUDIO_MODULE_NAME.test(name);

export function studioJsModules(studioDir) {
  const manifest = joinPath(studioDir, 'js/manifest.json');
  const data = readJsonAsset(manifest, 'cli.studio.manifestMissing', 'cli.studio.manifestUnreadable');
  const modules = isJsonObject(data) ? data.modules : undefined;
  const valid = Array.isArray(modules) && modules.length > 0 && modules.every(isPlainModuleName) && new Set(modules).size === modules.length;
  if (!valid) throw new StudioAssetError(cliText('cli.studio.manifestInvalid', { path: manifest }));
  return modules;
}

export const classicScriptSource = moduleSource => moduleSource.replace(MODULE_EXPORT_STATEMENT, '').replace(RELATIVE_IMPORT_STATEMENT, '');

function prebuiltStudioScript(scripts, file, name) {
  if (isJsonObject(scripts) && Object.hasOwn(scripts, name) && typeof scripts[name] === 'string') return scripts[name];
  throw new StudioAssetError(cliText('cli.studio.moduleMissing', { path: `${file}: ${name}` }));
}

export function prebuiltStudioScripts(studioDir) {
  const modules = studioJsModules(studioDir);
  const file = joinPath(studioDir, STUDIO_SCRIPTS_FILE);
  const scripts = readJsonAsset(file, 'cli.studio.moduleMissing', 'cli.studio.scriptsUnreadable');
  return modules.map(name => prebuiltStudioScript(scripts, file, name));
}
