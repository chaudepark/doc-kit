import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PKG_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const REPO_ROOT = PKG_DIR.replace(/\/[^/]+\/[^/]+$/, '') || '/';
export const KIT_CSS_PATH = `${PKG_DIR}/assets/kit.css`;
export const SRC_CSS_PATH = `${PKG_DIR}/src/kit.css`;
export const STUDIO_DIR = `${PKG_DIR}/studio`;

const UNKNOWN_VERSION = '0.0.0+unknown';

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

function jsonVersion(file) {
  try {
    const data = JSON.parse(readOrNull(file));
    return typeof data?.version === 'string' && data.version ? data.version : null;
  } catch {
    return null;
  }
}

export function getVersion() {
  return jsonVersion(`${PKG_DIR}/package.json`)
    || jsonVersion(`${REPO_ROOT}/.claude-plugin/plugin.json`)
    || UNKNOWN_VERSION;
}
