import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ESTree } from 'rolldown/utils';
import { expect, test } from 'vitest';
import { loadKitCss, minifyCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { buildPlaygroundHtml, catalogsDeclaration, resolveStudioDir } from '../../packages/cli/cli/playground.ts';
import { STUDIO_SCRIPTS_FILE, StudioAssetError, classicScriptSource, studioJsModules, vendoredStylesheets } from '../../packages/cli/cli/studio-scripts.ts';
import { identifierName, parseJs } from './js-ast.ts';
import { REPO, dockit } from './run.ts';
import { manifestModules, stringRecordOf } from './schemas/studio-api.ts';
import { CHILD_ENV, scratchDir } from './server-requests.ts';
import { fakeStudio, fakeStudioWithCss } from './studio-fixtures.ts';
import { isStudioModuleSource, studioModuleJs, studioModuleName } from './studio-dom.ts';

const FROZEN_STUDIO = {
  modules: ['b.js', 'a.js', 'c.js'],
  scripts: {
    'a.js': 'const A=`__KIT_CSS__ and __STUDIO_TOKEN__`',
    'b.js': 'const B=`</script>`,C=`</SCRIPT >`;',
    'c.js': 'const D=`export { e };`;',
  },
  css: "/* studio */\nbody {\n  color: red;\n}\n.x::after { content: '</style>'; }\n",
};

const SHIPPED_STUDIO_SCRIPTS = stringRecordOf(fs.readFileSync(`${REPO}/packages/cli/studio/${STUDIO_SCRIPTS_FILE}`, 'utf-8'), STUDIO_SCRIPTS_FILE);
const closeScriptSafely = (text: string): string => text.replace(/<\/script/gi, '<\\/script');
const shippedScript = (name: string): string => SHIPPED_STUDIO_SCRIPTS[name] ?? assert.fail(`${STUDIO_SCRIPTS_FILE} has no ${name}`);

function bindingsOf(statement: ESTree.Statement | ESTree.Directive | ESTree.ModuleDeclaration): Array<string | undefined> {
  if (statement.type === 'VariableDeclaration') return statement.declarations.map(({ id }) => identifierName(id));
  if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') return [statement.id?.name];
  return [undefined];
}

const topLevelBindings = (name: string, source: string): string[] => parseJs(name, source).program.body.flatMap(bindingsOf).filter(binding => binding !== undefined);

function assertTheFrozenTemplate(): void {
  const studio = fakeStudioWithCss(scratchDir(), FROZEN_STUDIO);
  const kitCss = closeScriptSafely(loadKitCss());
  const kitJs = closeScriptSafely(ENHANCE_JS);
  const out = buildPlaygroundHtml('tok"en<&>\'', studio);
  assert.equal(out.split(kitCss).length, 2, 'the kit CSS is inlined exactly once');
  assert.equal(out.split(kitJs).length, 2, 'the enhance script is inlined exactly once');
  assert.equal(out.split(catalogsDeclaration()).length, 2, 'the catalogs are declared exactly once');
  const vendoredCss = minifyCss(vendoredStylesheets());
  assert.ok(vendoredCss.includes('.pce-textarea') && out.split(`<style>${vendoredCss}`).length === 2, 'the stylesheets of the vendored libraries come first in the Studio CSS, exactly once');
  expect(out.replace(vendoredCss, () => '<VENDORED CSS>').replace(kitCss, () => '<KIT CSS>').replace(kitJs, () => '<ENHANCE JS>').replace(catalogsDeclaration(), () => '<I18N CATALOGS>\n')).toMatchSnapshot();
}

test('the playground fills a fixed Studio template exactly as frozen, around the current kit CSS and enhance script', () => {
  assertTheFrozenTemplate();
  const real = buildPlaygroundHtml('tok"en<&>\'');
  assert.ok(real.includes('<meta name="dk-studio-token" content="tok&quot;en&lt;&amp;&gt;&#x27;">'));
  const shipped = studioJsModules(`${REPO}/packages/cli/studio`).map(name => closeScriptSafely(shippedScript(name)));
  assert.ok(real.includes(`<script>(()=>{${catalogsDeclaration()}${shipped.join(';')}})();</script>`), 'every prebuilt Studio script is inlined, in manifest order, in one shared scope');
});

function assertTheShippedModule(name: string): void {
  const shipped = shippedScript(name);
  const source = classicScriptSource(studioModuleJs(name));
  assert.ok(Buffer.byteLength(shipped) < Buffer.byteLength(source), `${name} ships smaller than its source`);
  assert.doesNotMatch(shipped, /^\s|^(?:import|export) \{|\n {2}/m, `${name} ships without indentation, imports or exports`);
  for (const binding of topLevelBindings(name, source)) {
    assert.match(shipped, new RegExp(`(?<![\\w$.])${binding.replace('$', '\\$')}(?![\\w$])`), `${name}: top-level ${binding} keeps its name, which the other modules and the runtime tests call it by`);
  }
}

test('the Studio scripts ship prebuilt and minified, one per manifest module, so the user never runs a minifier', () => {
  const modules = studioJsModules(`${REPO}/packages/cli/studio`);
  assert.deepEqual(Object.keys(SHIPPED_STUDIO_SCRIPTS), modules, 'packages/cli/studio/scripts.min.json holds the manifest modules in order: run make build');
  for (const name of modules) assertTheShippedModule(name);
});

test('the repo manifest lists every studio script once, i18n.js first and app.js last', () => {
  const jsDir = `${REPO}/packages/cli/studio/js`;
  const modules = manifestModules(fs.readFileSync(`${jsDir}/manifest.json`, 'utf-8'));
  const sources = fs.readdirSync(jsDir, { recursive: true }).map(String).filter(name => isStudioModuleSource(name)).map(name => studioModuleName(name));
  assert.deepEqual([...modules].sort(), sources.sort(), 'a manifest name is the built module: app.js, whether its source is app.js or app.ts');
  assert.deepEqual(studioJsModules(`${REPO}/packages/cli/studio`), modules);
  assert.deepEqual(modules.slice(0, 3), ['i18n.js', 'editor.js', 'state.js'], 'the editor exists before state.js and every module that reads or writes its text');
  assert.equal(modules.at(-1), 'app.js');
  assert.equal(resolveStudioDir(), `${REPO}/packages/cli/studio`);
  assert.equal(resolveStudioDir(scratchDir()), null);
});

test('strips only a whole-line export statement', () => {
  const src = 'const a = 1;\nexport { a };\nconst s = "export { b };";\nexport { c,\n d };';
  assert.equal(classicScriptSource(src), 'const a = 1;\nconst s = "export { b };";\n');
});

test('strips only a whole-line import of another doc-kit module, which the bundle provides', () => {
  const src = "import { i18nText } from './i18n.js';\nimport { I18N_CATALOGS } from '../../cli/catalogs.ts';\nimport fs from 'node:fs';\nconst s = \"import { a } from './a.js';\";\n";
  assert.equal(classicScriptSource(src), "import fs from 'node:fs';\nconst s = \"import { a } from './a.js';\";\n");
});

test('the bundle declares every catalog before the first module', () => {
  const out = buildPlaygroundHtml('tok');
  const declared = out.indexOf('const I18N_CATALOGS = ');
  assert.ok(declared > 0 && declared < out.indexOf(shippedScript('i18n.js')));
  assert.ok(out.includes(catalogsDeclaration()));
  assert.match(catalogsDeclaration(), /^const I18N_CATALOGS = \{"en":\{.*\},"ja":\{.*\}\};\n$/s);
});

test('follows manifest order and fills placeholders in one pass', () => {
  const studio = fakeStudio(scratchDir(), ['b.js', 'a.js'], { 'a.js': "const A='__KIT_CSS__ and __STUDIO_TOKEN__';", 'b.js': "const B='</script>';", 'c.js': 'const C=1;' });
  const out = buildPlaygroundHtml('tok"en', studio);
  assert.ok(out.includes("const B='<\\/script>';;const A='__KIT_CSS__ and __STUDIO_TOKEN__';})();"), 'the manifest orders the prebuilt scripts, and only its modules are inlined');
  assert.ok(!out.includes('const C=1;'));
  assert.ok(out.includes('content="tok&quot;en"'));
  assert.doesNotMatch(out.split('<script>')[0] ?? '', /__(STUDIO|KIT)_[A-Z]+__/);
});

function studioWith(file: string, text: string | null): string {
  const studio = fakeStudio(scratchDir(), ['a.js'], { 'a.js': '1;' });
  const target = path.join(studio, file);
  if (text === null) fs.rmSync(target);
  else fs.writeFileSync(target, text);
  return studio;
}

function assertTheFrozenAssetMessages(): void {
  const studio = studioWith(STUDIO_SCRIPTS_FILE, null);
  const scriptsPath = path.join(studio, STUDIO_SCRIPTS_FILE);
  assert.throws(() => buildPlaygroundHtml('', studio), { message: `Studio JS asset not found: ${scriptsPath}` });
  fs.writeFileSync(scriptsPath, '{');
  assert.throws(() => buildPlaygroundHtml('', studio), { message: new RegExp(`^Prebuilt Studio scripts are unreadable: ${scriptsPath}: `) });
  fs.writeFileSync(scriptsPath, '{}');
  assert.throws(() => buildPlaygroundHtml('', studio), { message: `Studio JS asset not found: ${scriptsPath}: a.js` });
}

test('broken prebuilt Studio scripts raise StudioAssetError', () => {
  for (const scripts of [null, '{', 'null', '[]', JSON.stringify({ 'a.js': 1 }), JSON.stringify({})]) {
    const studio = studioWith(STUDIO_SCRIPTS_FILE, scripts);
    assert.throws(() => buildPlaygroundHtml('', studio), StudioAssetError, String(scripts));
  }
  assertTheFrozenAssetMessages();
});

const BROKEN_MANIFESTS: Readonly<Record<string, string | null>> = {
  missing: null,
  'not json': '{',
  empty: JSON.stringify({ modules: [] }),
  'path escape': JSON.stringify({ modules: ['../x.js'] }),
  duplicate: JSON.stringify({ modules: ['a.js', 'a.js'] }),
  'missing file': JSON.stringify({ modules: ['a.js', 'gone.js'] }),
};

test('a broken manifest raises StudioAssetError', () => {
  for (const manifest of Object.values(BROKEN_MANIFESTS)) {
    const studio = studioWith(path.join('js', 'manifest.json'), manifest);
    assert.throws(() => buildPlaygroundHtml('', studio), StudioAssetError, String(manifest));
  }
});

const isPackageSource = (src: string): boolean => !src.includes('__pycache__') && !src.endsWith('.py');

function writeManifest(jsDir: string, manifest: string | null): void {
  fs.writeFileSync(path.join(jsDir, '..', STUDIO_SCRIPTS_FILE), JSON.stringify({ 'a.js': '1;' }));
  fs.rmSync(path.join(jsDir, 'manifest.json'), { force: true });
  if (manifest !== null) fs.writeFileSync(path.join(jsDir, 'manifest.json'), manifest);
}

function assertTheBrokenManifestRun(dir: string, label: string): void {
  const out = path.join(dir, `${label.replace(' ', '-')}.html`);
  const run = spawnSync(process.execPath, [path.join(dir, 'packages', 'cli', 'bin', 'dockit.ts'), 'playground', '-o', out], { cwd: dir, env: CHILD_ENV, encoding: 'utf-8' });
  assert.equal(run.status, 1, label);
  assert.equal(run.stdout, '', label);
  assert.match(run.stderr, /^dockit playground: [^\n]+\n$/, label);
  assert.equal(fs.existsSync(out), false, label);
}

test('a broken manifest makes dockit playground exit 1 with one dockit playground: line and write nothing', () => {
  const dir = scratchDir();
  fs.cpSync(`${REPO}/packages/cli`, path.join(dir, 'packages', 'cli'), { recursive: true, filter: isPackageSource });
  const jsDir = path.join(dir, 'packages', 'cli', 'studio', 'js');
  for (const [label, manifest] of Object.entries(BROKEN_MANIFESTS)) {
    writeManifest(jsDir, manifest);
    assertTheBrokenManifestRun(dir, label);
  }
});

test('playground -o writes the current Studio bundle and reports it in the frozen line format', () => {
  const dir = scratchDir();
  const run = dockit(['playground', '-o', 'pg.html'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stderr, '');
  const written = fs.readFileSync(path.join(dir, 'pg.html'));
  assert.ok(written.equals(Buffer.from(buildPlaygroundHtml(), 'utf-8')), 'pg.html is the playground built from the current Studio sources');
  const kilobytes = / \((\d+\.\d) KB\) /.exec(run.stdout)?.[1];
  assert.ok(Math.abs(Number(kilobytes) - written.length / 1024) <= 0.05, run.stdout);
  expect(run.stdout.replace(` (${kilobytes} KB) `, ' (@KB@ KB) ').replace(/ in \d+\.\d{2}ms\n$/, ' in @MS@ms\n')).toMatchSnapshot();
});
