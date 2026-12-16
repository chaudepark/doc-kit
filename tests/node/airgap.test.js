import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { ESLint } from 'eslint';
import { parseSync, Visitor } from 'rolldown/utils';
import { parseHtml } from '../../packages/cli/cli/html-parser.ts';
import { REPO, temporaryDirectory } from './run.ts';

const OXLINT = `${REPO}/node_modules/.bin/oxlint`;
const NEEDS_DEPS = !fs.existsSync(OXLINT) && 'make deps installs oxlint and eslint';
const SCRIPT_SUFFIX = /\.[cm]?[jt]s$/;
const VENDORED = 'packages/cli/vendor/';
const LAYERS_THE_NETWORK_RULES_HOLD = ['packages/cli/bin/', 'packages/cli/cli/', 'packages/cli/studio/js/'];
const NETWORK_NAMES = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'require', 'createRequire', 'dlopen', '_linkedBinding']);
const NETWORK_RULES = /^(?:eslint\(no-restricted-(?:imports|globals|properties)\)|(?:studio-network|hidden-imports)\/no-restricted-syntax)$/;
const STUDIO_PAGE = 'packages/cli/studio/index.html';

function scriptsUnder(dir) {
  return fs.readdirSync(`${REPO}/${dir}`, { recursive: true }).map(String).filter(name => SCRIPT_SUFFIX.test(name)).map(name => `${dir}/${name}`);
}

function moduleFacts(rel) {
  const { program, errors } = parseSync(rel, fs.readFileSync(`${REPO}/${rel}`, 'utf-8'));
  assert.deepEqual(errors, [], `${rel} parses`);
  const facts = { specifiers: [], computedImports: 0, names: new Set() };
  const fromSource = node => {
    if (node.source) facts.specifiers.push(node.source.value);
  };
  new Visitor({
    ImportDeclaration: fromSource,
    ExportAllDeclaration: fromSource,
    ExportNamedDeclaration: fromSource,
    ImportExpression: node => (node.source.type === 'Literal' ? facts.specifiers.push(node.source.value) : (facts.computedImports += 1)),
    Identifier: node => facts.names.add(node.name),
  }).visit(program);
  return facts;
}

const relativeTargets = (rel, facts) => facts.specifiers.filter(spec => spec.startsWith('.')).map(spec => path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)));

function moduleClosure(roots) {
  const seen = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const rel = queue.shift();
    const fresh = relativeTargets(rel, moduleFacts(rel)).filter(target => !seen.has(target));
    for (const target of fresh) seen.add(target);
    queue.push(...fresh);
  }
  return [...seen].sort();
}

function lintedDirectories() {
  const makefile = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  const jsFiles = makefile.match(/^JS_FILES \?=(.*)$/m);
  const syntaxChecked = makefile.match(/^lint-js:[^\n]*\n\t@for f in ([^;]*);/m);
  assert.ok(jsFiles, 'missing JS_FILES ?= in the Makefile');
  assert.ok(syntaxChecked, 'missing the node --check loop of lint-js in the Makefile');
  return { oxlint: jsFiles[1].trim().split(/\s+/), nodeCheck: syntaxChecked[1].trim().split(/\s+/) };
}

function assertLinted(rel, linted) {
  const dir = path.posix.dirname(rel);
  assert.ok(linted.oxlint.some(root => dir === root || dir.startsWith(`${root}/`)), `${rel} is not held by the lint (Makefile JS_FILES)`);
  assert.ok(LAYERS_THE_NETWORK_RULES_HOLD.some(layer => rel.startsWith(layer)), `${rel} lies outside the layers whose lint rules keep them offline`);
  if (rel.endsWith('.ts')) return;
  assert.ok(linted.nodeCheck.includes(`${dir}/*.js`) && rel.endsWith('.js'), `${rel} is not syntax-checked by lint-js`);
}

function assertTheStudioModuleTheCliRunsMakesNoRequest(rel) {
  const named = [...moduleFacts(rel).names].filter(name => NETWORK_NAMES.has(name));
  assert.deepEqual(named, [], `${rel} runs inside the CLI, where even Studio's fetch('/__api/…') has no server to ask`);
}

function assertTheVendoredModuleReachesNoNetwork(rel) {
  const facts = moduleFacts(rel);
  assert.deepEqual(facts.specifiers.filter(spec => !spec.startsWith('.')), [], `${rel}: vendored code imports nothing but its own modules`);
  assert.equal(facts.computedImports, 0, `dynamic import in ${rel}`);
  assert.deepEqual([...facts.names].filter(name => NETWORK_NAMES.has(name)), [], `${rel} must not make network requests or load code`);
}

test('cli imports nothing that reaches the network', () => {
  const sources = [...scriptsUnder('packages/cli/bin'), ...scriptsUnder('packages/cli/cli')].sort();
  assert.ok(sources.length >= 14, sources.join(', '));
  const checked = moduleClosure(sources);
  assert.ok(checked.includes('packages/cli/studio/js/compiler.ts'), checked.join(', '));
  const vendored = fs.readdirSync(`${REPO}/${VENDORED}`).map(library => `${VENDORED}${library}/index.js`);
  const vendoredReached = [...new Set([...checked, ...moduleClosure(scriptsUnder('packages/cli/studio/js'))])].filter(rel => rel.startsWith(VENDORED)).sort();
  assert.deepEqual(vendored.filter(rel => !vendoredReached.includes(rel)), [], 'every vendored library is held to the air gap too, whether the CLI or Studio imports it');
  const linted = lintedDirectories();
  const ours = checked.filter(rel => !rel.startsWith(VENDORED));
  for (const rel of ours) assertLinted(rel, linted);
  for (const rel of ours.filter(rel => rel.startsWith('packages/cli/studio/js/'))) assertTheStudioModuleTheCliRunsMakesNoRequest(rel);
  for (const rel of vendoredReached) assertTheVendoredModuleReachesNoNetwork(rel);
});

function inlineScripts(html) {
  const scripts = [];
  let current = null;
  parseHtml(html, {
    onopentag: (tag, attributes) => {
      current = tag === 'script' && !attributes.has('src') ? [] : null;
    },
    ontext: text => current?.push(text),
    onclosetag: tag => {
      if (tag === 'script' && current) scripts.push(current.join(''));
      current = null;
    },
  });
  return scripts.filter(script => !/^__[A-Z_]+__$/.test(script.trim()));
}

function oxlintFindings(file) {
  const run = spawnSync(OXLINT, ['-c', `${REPO}/.oxlintrc.json`, '--disable-nested-config', '-f', 'json', file], { cwd: REPO, encoding: 'utf-8' });
  return JSON.parse(run.stdout).diagnostics.map(({ code, message }) => ({ rule: code, message }));
}

async function networkFindingsInTheInlineScripts(html) {
  const eslint = new ESLint({ cwd: REPO, overrideConfigFile: `${REPO}/eslint.config.js` });
  const dir = `${temporaryDirectory()}/packages/cli/studio/js`;
  fs.mkdirSync(dir, { recursive: true });
  const findings = [];
  for (const [index, script] of inlineScripts(html).entries()) {
    const file = `${dir}/inline-${index}.js`;
    fs.writeFileSync(file, script, 'utf-8');
    const [linted] = await eslint.lintText(script, { filePath: `${REPO}/packages/cli/studio/js/inline-${index}.js` });
    findings.push(...oxlintFindings(file), ...linted.messages.map(({ ruleId, message }) => ({ rule: ruleId ?? 'unparsed', message })));
  }
  return findings.filter(({ rule }) => NETWORK_RULES.test(rule) || rule === 'unparsed');
}

test.skipIf(NEEDS_DEPS)('studio inline scripts stay offline under the studio lint rules', async () => {
  const html = fs.readFileSync(`${REPO}/${STUDIO_PAGE}`, 'utf-8');
  assert.ok(inlineScripts(html).some(script => script.includes("send('ready')")), 'the preview bridge is linted');
  assert.deepEqual(await networkFindingsInTheInlineScripts(html), []);
  const leaky = '<script>new WebSocket("wss://example.com"); fetch("https://example.com");</script><script src="x.js"></script><script>__STUDIO_JS__</script>';
  const rules = (await networkFindingsInTheInlineScripts(leaky)).map(({ rule }) => rule).sort();
  assert.deepEqual(rules, ['eslint(no-restricted-globals)', 'studio-network/no-restricted-syntax'], 'the same rules refuse a request in an inline script');
});
