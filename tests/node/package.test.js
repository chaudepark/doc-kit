import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const PACKAGE_DIR = `${REPO}/doc_kit`;
const MANIFEST = JSON.parse(fs.readFileSync(`${PACKAGE_DIR}/package.json`, 'utf-8'));
const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'prepack', 'postpack', 'prepublishOnly', 'publish', 'postpublish'];
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'];
const STUDIO_PAGE_FILES = ['package.json', 'assets/kit.css', 'assets/enhance.js', 'studio/index.html', 'studio/js/manifest.json', 'studio/styles/studio.css'];
const RELATIVE_IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\bnew URL\(\s*)'(\.{1,2}\/[^']+)'/g;

function packedFiles() {
  const report = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: PACKAGE_DIR, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }));
  return report[0].files;
}

function filesTheCliLoads(start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const rel = queue.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    if (!rel.endsWith('.js')) continue;
    const source = fs.readFileSync(`${PACKAGE_DIR}/${rel}`, 'utf-8');
    const targets = [...source.matchAll(RELATIVE_IMPORT)].map(m => path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
    queue.push(...targets.filter(target => !target.startsWith('..') && path.posix.extname(target)));
  }
  return seen;
}

test('the npm package declares a bin, an engine and a files allowlist, and nothing that runs on install', () => {
  assert.deepEqual(Object.keys(MANIFEST).sort(), ['author', 'bin', 'bugs', 'description', 'engines', 'files', 'homepage', 'keywords', 'license', 'name', 'repository', 'type', 'version'].sort());
  assert.equal(MANIFEST.name, 'doc-kit-studio');
  assert.equal(MANIFEST.type, 'module');
  assert.equal(MANIFEST.license, 'MIT');
  assert.deepEqual(MANIFEST.bin, { dockit: 'bin/dockit.js' });
  assert.deepEqual(MANIFEST.engines, { node: '>=26.15.0' });
  assert.equal(MANIFEST.private, undefined, 'release.yml publishes this package to npm through trusted publishing');
  assert.ok(Array.isArray(MANIFEST.files) && MANIFEST.files.length > 0);
  assert.equal(MANIFEST.scripts, undefined, 'no scripts at all, so no lifecycle script can run on install or pack');
  for (const field of DEPENDENCY_FIELDS) assert.equal(MANIFEST[field], undefined, `${field}: the CLI has zero dependencies`);
  for (const script of LIFECYCLE_SCRIPTS) assert.equal(MANIFEST.scripts?.[script], undefined, script);
});

test('the package version is the release version every other manifest carries', () => {
  const cargo = fs.readFileSync(`${REPO}/Cargo.toml`, 'utf-8');
  assert.equal(MANIFEST.version, cargo.match(/^\[workspace\.package\]\n(?:[^[\n].*\n)*?version = "([^"]+)"/m)[1]);
  assert.equal(MANIFEST.version, JSON.parse(fs.readFileSync(`${REPO}/.claude-plugin/plugin.json`, 'utf-8')).version);
});

test('the bin is an executable Node script', () => {
  const bin = `${PACKAGE_DIR}/${MANIFEST.bin.dockit}`;
  assert.match(fs.readFileSync(bin, 'utf-8'), /^#!\/usr\/bin\/env node\n/);
  fs.accessSync(bin, fs.constants.X_OK);
});

test('npm pack takes exactly the files the CLI loads and the Studio page it serves', () => {
  const packed = packedFiles();
  const studioScripts = JSON.parse(fs.readFileSync(`${PACKAGE_DIR}/studio/js/manifest.json`, 'utf-8')).modules.map(name => `studio/js/${name}`);
  const expected = new Set([...filesTheCliLoads(MANIFEST.bin.dockit), ...studioScripts, ...STUDIO_PAGE_FILES]);
  assert.deepEqual(packed.map(file => file.path).sort(), [...expected].sort());
  assert.equal(packed.find(file => file.path === MANIFEST.bin.dockit).mode & 0o111, 0o111);
});

test('the packed files run on their own, outside the checkout', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-pack-')));
  try {
    const installed = `${home}/node_modules/doc-kit-studio`;
    for (const file of packedFiles()) {
      fs.mkdirSync(path.dirname(`${installed}/${file.path}`), { recursive: true });
      fs.copyFileSync(`${PACKAGE_DIR}/${file.path}`, `${installed}/${file.path}`);
    }
    const run = (bin, ...argv) => execFileSync(process.execPath, [bin, ...argv], { cwd: home, env: { PATH: process.env.PATH, CI: '1' }, encoding: 'utf-8' });
    assert.equal(run(`${installed}/bin/dockit.js`, '--version'), `dockit ${MANIFEST.version}\n`);
    run(`${installed}/bin/dockit.js`, 'html', `${REPO}/src/sample.md`, '-o', 'installed.html');
    run(`${PACKAGE_DIR}/bin/dockit.js`, 'html', `${REPO}/src/sample.md`, '-o', 'checkout.html');
    assert.equal(fs.readFileSync(`${home}/installed.html`, 'utf-8'), fs.readFileSync(`${home}/checkout.html`, 'utf-8'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

const NEGATIVE_EN = /\b(no|not|never|nothing|none|without|zero|no longer)\b|n't\b/i;
const NEGATIVE_JA = /ません|ない|なし|なく|不要|ゼロ|一切|せず|ず[、。]/;
const NEGATIVE_CLAIMS = {
  'README.md': [NEGATIVE_EN],
  'README.ja.md': [NEGATIVE_EN, NEGATIVE_JA],
  'desktop/README.md': [NEGATIVE_EN],
  'docs/syntax.en.md': [NEGATIVE_EN],
  'docs/syntax.md': [NEGATIVE_EN, NEGATIVE_JA],
  'skills/doc-kit/SKILL.md': [NEGATIVE_EN],
};
const DESCRIPTIONS = {
  '.claude-plugin/plugin.json': manifest => [manifest.description],
  '.claude-plugin/marketplace.json': manifest => [manifest.description, ...manifest.plugins.map(plugin => plugin.description)],
  'doc_kit/package.json': manifest => [manifest.description],
};
const RETIRED_OR_FILLER = /PyPI|pipx|pip install|Confluence|retired|no longer|zero-install|nothing to memori[sz]e|without an LLM/i;

function linesMatching(doc, patterns) {
  return fs.readFileSync(`${REPO}/${doc}`, 'utf-8').split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => patterns.some(pattern => pattern.test(line)))
    .map(({ line, n }) => `${doc}:${n}: ${line.trim()}`);
}

test('the user-facing docs say what doc-kit does, in positive sentences', () => {
  for (const [doc, patterns] of Object.entries(NEGATIVE_CLAIMS)) {
    assert.deepEqual(linesMatching(doc, patterns), [], `${doc} states a feature by what it is, not by what it avoids`);
  }
});

test('the plugin, marketplace and package descriptions say what doc-kit does, in positive sentences', () => {
  for (const [file, descriptionsOf] of Object.entries(DESCRIPTIONS)) {
    const descriptions = descriptionsOf(JSON.parse(fs.readFileSync(`${REPO}/${file}`, 'utf-8')));
    assert.ok(descriptions.every(description => typeof description === 'string' && description.length > 0), file);
    assert.deepEqual(descriptions.filter(description => NEGATIVE_EN.test(description)), [], `${file} states what doc-kit does`);
  }
});

test('CONTRIBUTING and SECURITY describe the current project, in plain sentences', () => {
  for (const doc of ['CONTRIBUTING.md', 'SECURITY.md']) {
    assert.deepEqual(linesMatching(doc, [RETIRED_OR_FILLER]), [], `${doc} names what doc-kit is today`);
  }
});

test('the readmes install the package by its npm name, on the node version its engines field asks for', () => {
  const minimum = MANIFEST.engines.node.replace('>=', '');
  for (const doc of ['README.md', 'README.ja.md']) {
    const text = fs.readFileSync(`${REPO}/${doc}`, 'utf-8');
    assert.ok(text.includes(`npm install -g ${MANIFEST.name}\n`), `${doc} installs ${MANIFEST.name} from npm`);
    assert.ok(text.includes(`Node.js ${minimum}`), `${doc} names Node.js ${minimum}`);
    assert.doesNotMatch(text, /PyPI|pipx|uv tool|pip install|Python/, `${doc} installs from npm only`);
  }
});
