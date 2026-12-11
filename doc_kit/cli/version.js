import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pyStrip } from './text.js';

export const PKG_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const REPO_ROOT = PKG_DIR.replace(/\/[^/]+$/, '') || '/';
export const KIT_CSS_PATH = `${PKG_DIR}/assets/kit.css`;
export const SRC_CSS_PATH = `${REPO_ROOT}/src/kit.css`;
export const STUDIO_DIR = `${PKG_DIR}/studio`;

const DIST_NAME = 'doc-kit-studio';
const PYPROJECT_VERSION_LINE = /^version\s*=\s*"([^"]+)"/;
const UNKNOWN_VERSION = '0.0.0+unknown';

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

function strippedLinesOfProjectTable(lines) {
  let inside = false;
  const kept = [];
  for (const line of lines) {
    const stripped = pyStrip(line);
    if (stripped.startsWith('[')) inside = stripped === '[project]';
    else if (inside) kept.push(stripped);
  }
  return kept;
}

function pyprojectVersion(file) {
  const text = readOrNull(file);
  if (text === null) return null;
  const projectLines = strippedLinesOfProjectTable(text.split(/\r\n|\r|\n/));
  const matches = projectLines.map(line => line.match(PYPROJECT_VERSION_LINE)).filter(Boolean);
  if (!projectLines.includes(`name = "${DIST_NAME}"`) || !matches.length) return null;
  return matches[matches.length - 1][1];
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
  return pyprojectVersion(`${REPO_ROOT}/pyproject.toml`)
    || jsonVersion(`${PKG_DIR}/package.json`)
    || jsonVersion(`${REPO_ROOT}/.claude-plugin/plugin.json`)
    || UNKNOWN_VERSION;
}
