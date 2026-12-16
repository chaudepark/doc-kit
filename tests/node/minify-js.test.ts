import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { minifySync } from 'rolldown/utils';
import { test } from 'vitest';
import * as minifyJs from '../../scripts/minify-js.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { stringRecordIn } from './schemas/json-files.ts';
import { packageManifest } from './schemas/repository-json.ts';

const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const RAW_CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const squeezing = (seen: Array<[string, string]>): minifyJs.Minify => (name, source) => {
  seen.push([name, source]);
  return { code: `${source.replace(/\s+/g, '')}\n\n`, errors: [] };
};

test('minify-js: each manifest module is minified as a classic script, in manifest order, without its imports and exports', () => {
  const studio = temporaryDirectory();
  fs.mkdirSync(`${studio}/js`);
  fs.writeFileSync(`${studio}/js/manifest.json`, JSON.stringify({ modules: ['b.js', 'a.js'] }));
  fs.writeFileSync(`${studio}/js/a.js`, "import { b } from './b.js';\nconst a = b + 1;\nexport { a };\n");
  fs.writeFileSync(`${studio}/js/b.js`, 'const b = 1;\n');
  fs.writeFileSync(`${studio}/js/unlisted.js`, 'const c = 1;\n');
  const seen: Array<[string, string]> = [];
  const scripts = minifyJs.minifiedStudioScripts(studio, squeezing(seen));
  assert.deepEqual(Object.entries(scripts), [['b.js', 'constb=1;'], ['a.js', 'consta=b+1;']]);
  assert.deepEqual(seen, [['b.js', 'const b = 1;\n'], ['a.js', 'const a = b + 1;\n']]);
});

const keep: minifyJs.Minify = (_name, source) => ({ code: source, errors: [] });
const UNPLACEABLE_READER_TEXT = ['const UI={};', "'__READER_TEXT__';'__READER_TEXT__';", 'const UI=__READER_TEXT__;', "const UI='x__READER_TEXT__';", "const UI='__READER_TEXT__\"';"];

test('minify-js: a minifier error stops the build, and the page script keeps its reader-text placeholder exactly once', () => {
  const failing: minifyJs.Minify = () => ({ code: '', errors: [{ message: 'Unexpected token' }] });
  assert.throws(() => minifyJs.minifiedScript('x.js', 'x(', failing), /^Error: x\.js: Unexpected token$/);
  assert.equal(minifyJs.minifiedEnhanceJs("const UI=JSON.parse('__READER_TEXT__');\n", keep), "const UI=JSON.parse('__READER_TEXT__');");
  assert.equal(minifyJs.minifiedEnhanceJs('const UI=JSON.parse(`__READER_TEXT__`);\n', keep), 'const UI=JSON.parse(`__READER_TEXT__`);', 'the minifier may pick any quote');
  const minifyingEnhance = (broken: string) => (): string => minifyJs.minifiedEnhanceJs(broken, keep);
  for (const broken of UNPLACEABLE_READER_TEXT) assert.throws(minifyingEnhance(broken), /__READER_TEXT__ exactly once, as a whole string literal/, broken);
});

test('minify-js: a control character the minifier writes raw into a string stays an escape, since an html parser turns a raw NUL in a script into U+FFFD', () => {
  const minify: minifyJs.Minify = (name, source) => minifySync(name, source, minifyJs.MINIFY_OPTIONS);
  const code = minifyJs.minifiedScript('held.js', 'globalThis.held = n => `\\u0000I${n}\\u0000\\u001f`;\n', minify);
  assert.doesNotMatch(code, RAW_CONTROL_CHARACTER);
  const context = createContext({});
  runInContext(code, context);
  const held: unknown = runInContext('held(3)', context);
  assert.equal(held, '\u0000I3\u0000\u001f');
});

test('minify-js: the shipped page script and Studio scripts hold no raw control character', () => {
  const shipped = [['enhance.js', fs.readFileSync(minifyJs.ENHANCE_OUTPUT, 'utf-8')], ...Object.entries(stringRecordIn(`${minifyJs.STUDIO_DIR}/scripts.min.json`))];
  assert.deepEqual(shipped.filter(([, code]) => RAW_CONTROL_CHARACTER.test(code ?? '')).map(([name]) => name), []);
});

const MODULES: Readonly<Record<string, string>> = {
  enhance: "import { shown } from './shown.ts';\nimport { saved } from './schemas/saved.ts';\nshown(saved);\n",
  shown: "import { saved } from './schemas/saved.ts';\nconst shown = value => value === saved;\nexport { shown };\n",
  'schemas/saved': "const saved = localStorage.getItem('dk-theme');\nexport { saved };\n",
};

function assertTheShippedModulesAreAllReached(): void {
  const reached: string[] = [];
  minifyJs.pageScriptSource(name => {
    reached.push(name);
    return fs.readFileSync(`${minifyJs.PAGE_SCRIPT_DIR}/${name}.ts`, 'utf-8');
  });
  const sources = fs.globSync('**/*.{js,ts}', { cwd: minifyJs.PAGE_SCRIPT_DIR }).map(rel => rel.replace(/\.[jt]s$/, ''));
  assert.deepEqual(reached.sort(), sources.sort(), 'every page script module is reached from enhance.ts, so none is left out of the shipped script');
  assert.ok(reached.some(name => name.startsWith('schemas/')), 'the schema modules ship inside the one page script');
}

test('minify-js: the page script is enhance.ts and every module it imports, each once and before its importers, joined into one function', () => {
  const read: string[] = [];
  const joined = minifyJs.pageScriptSource(name => {
    read.push(name);
    return MODULES[name] ?? '';
  });
  assert.equal(joined, "(()=>{\nconst saved = localStorage.getItem('dk-theme');\n\nconst shown = value => value === saved;\n\nshown(saved);\n\n})();");
  assert.deepEqual(read, ['enhance', 'shown', 'schemas/saved'], 'a module two others import is read and joined once');
  assertTheShippedModulesAreAllReached();
});

test('minify-js: make build minifies the page script and the Studio scripts with rolldown, a dev tool the npm package never needs', () => {
  assert.match(MAKEFILE, /^build: \$\(ROLLDOWN\) ## .+\n\t\$\(NODE\) scripts\/vendor\.ts\n\t\$\(DOCKIT\) minify\n\t\$\(NODE\) scripts\/minify-js\.ts\n(?:\t.+\n)*\t\$\(NODE\) scripts\/build-package\.ts\n/m, 'make build ends by building the npm package from what it minified and copied');
  const minifier = fs.readFileSync(`${REPO}/scripts/minify-js.ts`, 'utf-8');
  assert.match(minifier, /withCompiledSources\(/, 'the page script and Studio modules are compiled by tsc (TypeScript or JavaScript alike) before they are minified');
  assert.match(minifier, /import\('rolldown\/utils'\)/, 'rolldown minifies with the oxc minifier it bundles');
  assert.match(MAKEFILE, /^apps\/desktop\/dist\/index\.html: \$\(STUDIO_SRCS\)\n\t\$\(DOCKIT\) playground -o \$@$/m, 'the desktop bundle (make lint-rust in CI) builds from the committed minified scripts, without the minifier');
  assert.deepEqual(minifyJs.MINIFY_OPTIONS, { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } }, 'classic scripts whose top-level names the other modules and the runtime tests share');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_SOURCE), 'packages/cli/src/enhance.ts');
  assert.equal(path.relative(REPO, minifyJs.ENHANCE_OUTPUT), 'packages/cli/assets/enhance.js');
  assert.match(packageManifest(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies['rolldown'] ?? '', /^\d+\.\d+\.\d+$/, 'rolldown is pinned exactly, like oxlint');
});
