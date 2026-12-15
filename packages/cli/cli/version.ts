import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { manifestVersion } from './schemas/version.ts';

export const PKG_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const REPO_ROOT = PKG_DIR.replace(/\/[^/]+\/[^/]+$/, '') || '/';
export const KIT_CSS_PATH = `${PKG_DIR}/assets/kit.css`;
export const SRC_CSS_PATH = `${PKG_DIR}/src/kit.css`;
export const STUDIO_DIR = `${PKG_DIR}/studio`;

const UNKNOWN_VERSION = '0.0.0+unknown';

function readOrUndefined(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return undefined;
  }
}

function jsonVersion(file: string): string | undefined {
  const text = readOrUndefined(file);
  return text === undefined ? undefined : manifestVersion(text);
}

export function getVersion(): string {
  return jsonVersion(`${PKG_DIR}/package.json`)
    ?? jsonVersion(`${REPO_ROOT}/.claude-plugin/plugin.json`)
    ?? UNKNOWN_VERSION;
}
