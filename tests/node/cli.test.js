import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { NOT_AFTER_PY_WORD, NOT_BEFORE_PY_WORD, loadKitCss, pySplit } from '../../packages/cli/cli/css.js';
import { AGENT_BRIEF, GUIDE_POINTER } from '../../packages/cli/cli/findings.ts';
import { shortUsage } from '../../packages/cli/cli/main.js';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { closeServer, makeStudioServer, serveOnFreePort } from '../../packages/cli/cli/studio.js';
import { PY_SPACE } from '../../packages/cli/cli/text.ts';
import { getVersion } from '../../packages/cli/cli/version.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { buildPackage } from '../../scripts/build-package.js';
import { GOLDEN_DIR, assertGoldenJson } from './golden.js';
import { DOCKIT_JS, NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.js';

const USER_COMMANDS = ['html', 'pdf', 'check', 'new', 'studio', 'preview', 'guide'];
const MAINTAINER_COMMANDS = ['playground', 'minify', 'bench'];
const LOCALE_VARIABLES = ['LC_ALL', 'LC_MESSAGES', 'LANG'];
const PACKAGE_DIR = `${REPO}/packages/cli`;
const KNOWN_DIRECTIVES_GOLDEN = 'cli/known-directives.json';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sorted = values => [...values].sort();
const withoutKeys = (env, keys) => Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)));
const readRepo = rel => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const write = (file, text) => fs.writeFileSync(file, text, 'utf-8');
const lineCount = text => (text.trim() ? text.trim().split('\n').length : 0);

function runWithoutTerminal(args, { cwd = REPO, env = {} } = {}) {
  const result = spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: { ...withoutKeys(process.env, LOCALE_VARIABLES), DOCKIT_BROWSER: NO_BROWSER, ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const PARSER_PROBE = `
import { dispatch, shortUsage } from ${JSON.stringify(`${PACKAGE_DIR}/cli/main.js`)};
const commands = JSON.parse(process.argv[1]);
const candidates = JSON.parse(process.argv[2]);
const reply = process.stdout.write.bind(process.stdout);
let out = '', err = '';
process.stdout.write = text => (out += text, true);
process.stderr.write = text => (err += text, true);
async function run(argv) {
  out = '';
  err = '';
  const code = await dispatch(argv);
  return { code, out, err };
}
const recognized = async prefix => {
  const kept = [];
  for (const flag of candidates) if (!(await run([...prefix, flag])).err.includes('unrecognized arguments: ' + flag)) kept.push(flag);
  return kept;
};
const result = { top: await recognized([]), commands: {}, help: (await run(['--help'])).out, invalid: (await run(['frobnicate'])).err };
for (const name of commands) result.commands[name] = { options: await recognized([name]), help: await run([name, '--help']) };
reply(JSON.stringify(result));
`;

function probeTheParser(cwd) {
  const letters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => `-${letter}`);
  const longFlags = ['--help', '--version', '--out', '--force', '--no-check', '--no-toc', '--quiet', '--ja', '--to', '--port', '--no-open', '--template', '--iterations', '--lang', '--open'];
  const argv = ['--input-type=module', '-e', PARSER_PROBE, JSON.stringify([...USER_COMMANDS, ...MAINTAINER_COMMANDS]), JSON.stringify([...letters, ...longFlags])];
  return JSON.parse(execFileSync(process.execPath, argv, { cwd, encoding: 'utf-8', env: { ...process.env, DOCKIT_BROWSER: NO_BROWSER } }));
}

function commandsListedInTheHelp(help) {
  const after = help.slice(help.indexOf('  <command>\n') + '  <command>\n'.length);
  return after.slice(0, after.indexOf('\n\n')).split('\n').map(line => line.trim().split(' ')[0]);
}

const choicesOfTheInvalidChoiceError = stderr => [...stderr.match(/\(choose from ([^)]*)\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);

test('user cli has only these commands and no flag but out', () => {
  const probe = probeTheParser(temporaryDirectory());
  assert.deepEqual(sorted(commandsListedInTheHelp(probe.help)), sorted(USER_COMMANDS), 'a new command needs a place in the menu and the README first');
  assert.deepEqual(sorted(choicesOfTheInvalidChoiceError(probe.invalid)), sorted([...USER_COMMANDS, ...MAINTAINER_COMMANDS]));
  assert.deepEqual(sorted(probe.top), sorted(['-h', '--help', '-V', '--version']));
  for (const [name, { options, help }] of Object.entries(probe.commands)) {
    const extra = options.filter(option => !['-h', '--help', '-o', '--out'].includes(option));
    assert.deepEqual(extra, [], `dockit ${name}: prefer a safe default or an interactive question to a flag`);
    assert.equal(help.code, 0, `dockit ${name} --help`);
    assert.ok(help.out.startsWith(`usage: dockit ${name} `), help.out);
  }
  for (const name of USER_COMMANDS) assert.ok(probe.help.includes(name), name);
  for (const name of MAINTAINER_COMMANDS) assert.ok(!probe.help.includes(name), 'maintainer commands stay out of --help');
  const usageLines = shortUsage().trim().split('\n').length;
  assert.ok(usageLines >= 5 && usageLines <= 8, shortUsage());
  for (const name of USER_COMMANDS) assert.ok(shortUsage().includes(`dockit ${name}`), name);
  for (const name of MAINTAINER_COMMANDS) assert.ok(!shortUsage().includes(name), name);
});

test('help says what each exit code means', () => {
  const help = dockit(['--help']);
  assert.equal(help.code, 0, help.stderr);
  const epilog = pySplit(help.stdout).join(' ');
  const listed = epilog.slice(epilog.indexOf('Exit codes: ') + 'Exit codes: '.length);
  const meaning = Object.fromEntries([...listed.matchAll(/(\d+) ([^,]+?)(?:,|\.(?: |$))/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(sorted(Object.keys(meaning)), sorted(['0', '1', '2', '130']), listed);
  const missing = dockit(['html', `${temporaryDirectory()}/missing.md`]);
  assert.equal(missing.code, 1, missing.stderr);
  assert.ok(meaning['1'].includes('error'), 'a missing file exits 1 too, not only a failed check');
  assert.equal(dockit(['frobnicate']).code, 2);
  assert.ok(meaning['2'].includes('usage'));
  assert.ok(meaning['0'].includes('studio or preview'), 'Ctrl+C is how studio and preview stop: they exit 0, not 130');
});

const directiveIsKnownToTheCompiler = name => !compileMd(`:::${name}\nBody.\n:::\n`, 'probe.md').warnings.some(w => w.message.startsWith('unknown directive'));
const directivesNamedIn = rel => new Set([...readRepo(rel).matchAll(/:::([a-z]+)/g)].map(m => m[1]));
const DIRECTIVE_GUIDES = ['skills/doc-kit/SKILL.md', 'docs/syntax.en.md', 'docs/syntax.md'];

test('dockit --help names the features a document is expected to use, in one short paragraph issue 134', () => {
  const help = dockit(['--help']).stdout;
  const paragraph = help.split('\n\n').find(part => part.includes(':::tldr'));
  assert.ok(paragraph, help);
  assert.ok(paragraph.split('\n').length <= 6, paragraph);
  for (const feature of ['lead:', ':::tldr', ':::glossary', ':::deep', ':::simple', 'Simple | Full', 'dockit check']) assert.ok(paragraph.includes(feature), feature);
  const named = [...paragraph.matchAll(/:::([a-z]+)/g)].map(m => m[1]);
  assert.deepEqual(named.filter(name => !directiveIsKnownToTheCompiler(name)), []);
  assert.match(help, /\n {4}check {8}findings by line \(\.md\) or page check \(\.html\)\n/);
  assert.ok(shortUsage().includes('dockit check <file>                  findings by line (.md) or page check (.html)'), shortUsage());
});

test('the skill and the syntax guides name every directive the compiler knows', () => {
  const frozen = JSON.parse(fs.readFileSync(`${GOLDEN_DIR}/${KNOWN_DIRECTIVES_GOLDEN}`, 'utf-8'));
  const candidates = new Set([...frozen, ...DIRECTIVE_GUIDES.flatMap(doc => [...directivesNamedIn(doc)])]);
  const known = sorted([...candidates].filter(directiveIsKnownToTheCompiler));
  assertGoldenJson(KNOWN_DIRECTIVES_GOLDEN, known);
  for (const doc of DIRECTIVE_GUIDES) {
    const named = directivesNamedIn(doc);
    assert.deepEqual(known.filter(name => !named.has(name)), [], `${doc} does not show these directives`);
  }
});

const stripBrackets = text => text.replace(/^[[\]]+|[[\]]+$/g, '');

function cardsArgumentsNobodyReads(doc) {
  const argumentsTheCardsRead = ['2'];
  return [...readRepo(doc).matchAll(/:::cards[ \t]+([^`|\n]*)/g)]
    .filter(m => pySplit(stripBrackets(m[1])).some(arg => !argumentsTheCardsRead.includes(arg)))
    .map(m => `${doc}: :::cards ${m[1]}`);
}

test('no document gives cards an argument the compilers do not read issue 122', () => {
  const showcase = fs.readdirSync(`${REPO}/apps/web/showcase`).filter(name => name.endsWith('.md')).sort().map(name => `apps/web/showcase/${name}`);
  const documents = ['README.md', 'README.ja.md', 'skills/doc-kit/SKILL.md', 'apps/web/sample.md', 'docs/syntax.en.md', 'docs/syntax.md', ...showcase];
  assert.deepEqual(documents.flatMap(cardsArgumentsNobodyReads), [], 'filter chips come from two or more different [Tag]s, not from an argument');
});

function markdownExamplesOfTheSyntaxGuides() {
  return ['docs/syntax.en.md', 'docs/syntax.md'].flatMap(doc => {
    const text = readRepo(doc);
    const examples = [...text.matchAll(/^```markdown\n([\s\S]*?)^```$/gm)];
    assert.ok(examples.length >= 9, doc);
    return examples.map(example => ({ where: `${doc}:${text.slice(0, example.index).split('\n').length}`, example: example[1] }));
  });
}

test('every markdown example in the syntax guides passes the page check when pasted alone issue 122', () => {
  const td = temporaryDirectory();
  const failed = markdownExamplesOfTheSyntaxGuides().flatMap(({ where, example }, n) => {
    const src = `${td}/example-${n}.md`;
    write(src, example);
    const r = dockit(['html', src, '-o', `${td}/example-${n}.html`]);
    return r.code ? [`${where}: ${r.stderr.trim()}`] : [];
  });
  assert.deepEqual(failed, [], 'a reader who pastes this example gets a page that fails the check');
});

const PY_WORD_CHAR = '[\\p{L}\\p{N}_]';
const REMOVED_COMMAND = new RegExp(`${NOT_AFTER_PY_WORD}dockit (?:init|build|wrap|export|import|doctor|dev|confluence)${NOT_BEFORE_PY_WORD}`, 'u');
const REMOVED_FLAG = new RegExp(
  `${NOT_AFTER_PY_WORD}dockit${NOT_BEFORE_PY_WORD}[^\\n|;&#]*?[${PY_SPACE}](--force|-f|--no-check|--no-toc|--quiet|-q|--ja|--to|--port|--no-open|--template|--iterations|-n)(?!${PY_WORD_CHAR}|-)`,
  'u',
);
const PY_LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u;

function pySplitlines(text) {
  const lines = text.split(PY_LINE_BREAK);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function readTextOrEmptyIfUnreadable(file) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
  } catch {
    return '';
  }
}

const keepsHistoryOfOrProvesRemovalOfOldSpellings = rel => rel === 'CHANGELOG.md' || rel.startsWith('docs/release-notes/') || rel.startsWith('tests/');

function trackedFiles() {
  const listed = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf-8' });
  return listed.status === 0 ? listed.stdout.split('\n').filter(Boolean) : null;
}

function linesNamingARemovedSpelling(rel) {
  return pySplitlines(readTextOrEmptyIfUnreadable(`${REPO}/${rel}`))
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => REMOVED_COMMAND.test(line) || REMOVED_FLAG.test(line))
    .map(({ line, n }) => `${rel}:${n}: ${line.trim()}`);
}

test('docs name every user command and no removed one', t => {
  for (const doc of ['README.md', 'README.ja.md', 'skills/doc-kit/SKILL.md']) {
    const text = readRepo(doc);
    for (const name of sorted(USER_COMMANDS)) assert.ok(text.includes(`dockit ${name}`), `${doc} must show \`dockit ${name}\``);
  }
  const listed = trackedFiles();
  t.skip(listed === null, 'not a git checkout');
  const found = listed.filter(rel => !keepsHistoryOfOrProvesRemovalOfOldSpellings(rel)).flatMap(linesNamingARemovedSpelling);
  assert.deepEqual(found, [], 'a removed command or flag is still named');
});

test('agent-facing text points to dockit guide and to the zero-install form issue 137', () => {
  assert.ok(AGENT_BRIEF.includes('dockit guide'), 'the brief names dockit guide');
  assert.ok(AGENT_BRIEF.includes('npx -y doc-kit-studio guide'), 'the brief names the zero-install form');
  const skill = readRepo('skills/doc-kit/SKILL.md');
  assert.ok(skill.includes('npx -y doc-kit-studio <command>'), 'SKILL.md falls back to npx when dockit is not on PATH');
  assert.ok(skill.includes('dockit guide'), 'SKILL.md names dockit guide');
  for (const doc of ['README.md', 'README.ja.md']) {
    const prompt = readRepo(doc).split('```text\n')[1].split('```')[0];
    assert.ok(prompt.includes('`npx -y doc-kit-studio guide`'), `${doc}: the agent prompt reads the guide through npx`);
  }
});

describe('the removed confluence command says so in one line and writes nothing', () => {
  const p = temporaryDirectory();
  write(`${p}/guide.md`, '# Guide\n');
  write(`${p}/page.html`, '<h1>Page</h1>');
  const removed = `dockit: Confluence support was removed in doc-kit ${getVersion()}; doc-kit writes HTML (dockit html) and PDF (dockit pdf)\n`;
  const cases = [['confluence'], ['confluence', 'guide.md'], ['confluence', 'guide.md', '-o', 'guide.xml'], ['confluence', 'page.html'], ['confluence', '--help']];
  for (const args of cases) {
    test(args.join(' '), () => {
      const r = runWithoutTerminal(args, { cwd: p });
      assert.equal(r.code, 2, r.stderr);
      assert.equal(r.stdout, '');
      assert.equal(r.stderr, removed);
    });
  }
  afterAll(() => assert.deepEqual(fs.readdirSync(p).sort(), ['guide.md', 'page.html'], 'nothing is written'));
});

describe('without a terminal dockit never prompts', () => {
  const td = temporaryDirectory();
  beforeAll(() => {
    const bare = runWithoutTerminal([], { cwd: td });
    assert.equal(bare.code, 2);
    assert.equal(bare.stdout, '');
    assert.equal(bare.stderr.trim(), shortUsage().trim());
  });
  for (const cmd of ['html', 'pdf', 'check', 'preview']) {
    test(cmd, () => {
      const r = runWithoutTerminal([cmd], { cwd: td });
      assert.equal(r.code, 2, r.stderr);
      assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
      assert.ok(r.stderr.startsWith(`dockit ${cmd}:`), r.stderr);
    });
  }
  afterAll(() => {
    const unknown = runWithoutTerminal(['frobnicate'], { cwd: td });
    assert.equal(unknown.code, 2);
    assert.ok(unknown.stderr.includes('frobnicate'));
    for (const name of MAINTAINER_COMMANDS) assert.ok(!unknown.stderr.includes(name), name);
  });
});

test('a bare path makes html next to it', () => {
  const p = temporaryDirectory();
  write(`${p}/guide.md`, '# Guide\n\n## One\n\nA.\n\n## Two\n\nB.\n');
  let r = runWithoutTerminal(['guide.md'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(lineCount(r.stdout), 1, r.stdout);
  assert.ok(fs.readFileSync(`${p}/guide.html`, 'utf-8').includes('class="dk-toc"'));
  assert.ok(!fs.existsSync(`${p}/dist`), 'the page goes next to its source, not into dist/');
  fs.mkdirSync(`${p}/book`);
  write(`${p}/book/README.md`, '# Book\n\n[One](one.md)\n');
  write(`${p}/book/one.md`, '# One\n\nText.\n');
  r = runWithoutTerminal(['html', 'book'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(lineCount(r.stdout), 2, r.stdout);
  assert.ok(fs.readFileSync(`${p}/book/index.html`, 'utf-8').includes('href="one.html"'), 'a folder becomes a book, each page next to its source');
  assert.ok(fs.readFileSync(`${p}/book/one.html`, 'utf-8').includes('dk-book'));
  r = runWithoutTerminal(['nope.md'], { cwd: p });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes('file not found'), r.stderr);
});

test('new never overwrites and follows the locale', () => {
  const p = temporaryDirectory();
  let r = runWithoutTerminal(['new'], { cwd: p, env: { LANG: 'ja_JP.UTF-8' } });
  assert.equal(r.code, 0, r.stderr);
  const first = fs.readFileSync(`${p}/doc.md`, 'utf-8');
  assert.ok(first.includes('このページでわかること'));
  r = runWithoutTerminal(['new'], { cwd: p, env: { LC_ALL: 'en_US.UTF-8', LANG: 'ja_JP.UTF-8' } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('doc-2.md'), r.stdout);
  assert.ok(fs.readFileSync(`${p}/doc-2.md`, 'utf-8').includes('Key takeaways'));
  assert.equal(fs.readFileSync(`${p}/doc.md`, 'utf-8'), first);
  r = runWithoutTerminal(['new', 'guide'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.statSync(`${p}/guide.md`).isFile(), 'a name without an extension becomes a .md file');
  assert.equal(runWithoutTerminal(['html', 'guide.md'], { cwd: p }).code, 0);
});

const PLAIN_LLM_MD = `${REPO}/tests/fixtures/plain_llm.md`;
const fenceAfter = (text, header) => text.slice(text.indexOf(header)).split('\n  ```md\n')[1].split('\n  ```\n')[0];

test('dockit html lists each finding with a snippet to paste, after a brief for agents, and still builds issue 134', () => {
  const p = temporaryDirectory();
  fs.copyFileSync(PLAIN_LLM_MD, `${p}/report.md`);
  const r = runWithoutTerminal(['html', 'report.md'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(`${p}/report.html`, 'utf-8'), buildMarkdownFile(PLAIN_LLM_MD, { kitCss: loadKitCss() }), 'the page is the same as without findings');
  assert.ok(r.stdout.startsWith(AGENT_BRIEF + '\n'), r.stdout);
  assert.ok(AGENT_BRIEF.split('\n').length <= 10, 'the brief stays short, so repeated runs stay cheap');
  assert.match(AGENT_BRIEF, /^[\x20-\x7e\n]+$/, 'the brief is English');
  for (const feature of ['lead:', ':::tldr', ':::glossary', ':::deep', 'Simple | Full', 'hides nothing', ':::simple']) assert.ok(AGENT_BRIEF.includes(feature), feature);
  const findings = r.stdout.split('\n').filter(line => /^report\.md:\d+: /.test(line));
  assert.equal(findings.length, 8, r.stdout);
  for (const line of findings) assert.match(line, /^[\x20-\x7e]+$/, 'findings are English');
  assert.match(fenceAfter(r.stdout, 'report.md:1: no summary'), /^  :::tldr\n  - <[^>]+>\n  - <[^>]+>\n  - <[^>]+>\n  :::$/);
  assert.equal(fenceAfter(r.stdout, 'report.md:1: frequent terms'), ['SSO', 'B2B', 'RBAC', 'CI', 'E2E'].map(term => `  - ${term}: <what it is, in one plain sentence>`).join('\n').replace(/^/, '  :::glossary\n') + '\n  :::', 'the glossary snippet names every term');
  assert.match(fenceAfter(r.stdout, 'long page without :::deep'), /^  :::deep [^\n]+\n  <[^>]+>\n  :::\n  :::simple\n  <[^>]+>\n  :::$/);
  const [built, footer] = r.stdout.trimEnd().split('\n').slice(-2);
  assert.match(built, /^built \S+report\.html \([\d.]+ KB\) in [\d.]+ms$/);
  assert.equal(footer, 'dockit html: 8 findings in report.md (above); the page is built, but fix them in the .md and run dockit again');
  const checked = runWithoutTerminal(['check', 'report.md'], { cwd: p });
  assert.equal(checked.code, 1);
  assert.ok(checked.stdout.startsWith(AGENT_BRIEF + '\n'), 'dockit check starts with the same brief');
  assert.equal(checked.stdout.split('\n').filter(line => /^report\.md:\d+: /.test(line)).join('\n'), findings.join('\n'));
});

const TOKEN_PARAGRAPH = 'The token settings follow';
const STRUCTURE = {
  lead: md => `---\nlead: The portal login moves to SSO by the end of February.\n---\n\n${md}`,
  glossary: md => `${md}\n:::glossary\n- SSO: one company account signs in everywhere\n- B2B: business customers\n- RBAC: roles decide access\n- CI: tests run on every change\n:::\n`,
  deep: md => md.replace(/^(The token settings follow.*)$/m, ':::deep Token settings\n$1\n:::'),
};
const structured = (md, missing = '') => Object.entries(STRUCTURE).filter(([part]) => part !== missing).reduce((text, [, add]) => add(text), md);
const stdoutOf = (args, cwd) => runWithoutTerminal(args, { cwd }).stdout;

describe('the brief shows while the document lacks its structure, then only a pointer to dockit guide issue 145', () => {
  const p = temporaryDirectory();
  const plain = fs.readFileSync(PLAIN_LLM_MD, 'utf-8');
  beforeAll(() => {
    assert.ok(plain.includes(TOKEN_PARAGRAPH));
    assert.equal(GUIDE_POINTER.split('\n').length, 1);
    assert.ok(AGENT_BRIEF.includes(`\n${GUIDE_POINTER}\n`), 'the pointer is the brief\'s own line');
    write(`${p}/report.md`, structured(plain));
  });
  for (const command of ['html', 'check']) {
    test(`full structure: ${command}`, () => {
      const out = stdoutOf([command, 'report.md'], p);
      assert.ok(out.startsWith(`${GUIDE_POINTER}\nreport.md:`), out);
      assert.ok(!out.includes('doc-kit brief'), out);
      assert.match(out, /^report\.md:\d+: paragraph too long/m, 'the findings stay');
      assert.match(out, /^report\.md:\d+: frequent terms .*E2E \(2x\)/m, 'a glossary that misses a term is a finding, not a reason for the brief');
    });
  }
  for (const missing of Object.keys(STRUCTURE)) {
    test(`without ${missing}`, () => {
      write(`${p}/${missing}.md`, structured(plain, missing));
      for (const command of ['html', 'check']) assert.ok(stdoutOf([command, `${missing}.md`], p).startsWith(AGENT_BRIEF + '\n'), `${command} ${missing}.md`);
    });
  }
  afterAll(() => {
    write(`${p}/short.md`, '# Short\n\nOne B2B line and one more B2B line.\n\n## A\n\nText.\n');
    assert.ok(stdoutOf(['check', 'short.md'], p).startsWith(AGENT_BRIEF + '\n'), 'terms with no glossary bring the brief');
    assert.ok(stdoutOf(['check', 'report.md', 'deep.md'], p).startsWith(AGENT_BRIEF + '\n'), 'one file that lacks the structure is enough');
  });
});

test('dockit html prints nothing extra when there is no finding issue 134', () => {
  const p = temporaryDirectory();
  write(`${p}/note.md`, '# Note\n\nShort and clear.\n');
  const r = runWithoutTerminal(['html', 'note.md'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^built \S+note\.html \([\d.]+ KB\) in [\d.]+ms\n$/);
});

test('check reads markdown as readability and html as the page check', () => {
  const p = temporaryDirectory();
  write(`${p}/guide.md`, '# Guide\n\nShort and clear.\n');
  assert.equal(runWithoutTerminal(['html', 'guide.md'], { cwd: p }).code, 0);
  let r = runWithoutTerminal(['check', 'guide.md', 'guide.html'], { cwd: p });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('dockit check: guide.md — no findings in '), r.stdout);
  assert.ok(r.stdout.includes('ok (1 page'), r.stdout);
  write(`${p}/bad.html`, '<!doctype html><html><body><p style="color:red">x</p></body></html>');
  r = runWithoutTerminal(['check', 'bad.html'], { cwd: p });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes('bad.html'), r.stderr);
});

function listenOnAnyFreeLoopbackPort() {
  const taken = net.createServer();
  return new Promise((resolve, reject) => {
    taken.once('error', reject);
    taken.listen(0, '127.0.0.1', () => resolve(taken));
  });
}

async function assertTheStudioServerSkipsABusyPort(root) {
  const taken = await listenOnAnyFreeLoopbackPort();
  const busy = taken.address().port;
  try {
    const { server } = await serveOnFreePort(port => makeStudioServer(root, { port }), busy);
    try {
      assert.notEqual(server.address().port, busy);
    } finally {
      closeServer(server);
    }
  } finally {
    taken.close();
  }
}

function linesUntilTheUrlAfterAtMostARebuiltLine(child) {
  let seen = '';
  const firstLines = () => seen.split('\n').slice(0, 3).join('\n');
  return new Promise(resolve => {
    const look = chunk => {
      seen += chunk;
      const lines = seen.split('\n');
      if (firstLines().includes('http://') || lines.length > 3) resolve(firstLines());
    };
    child.stdout.on('data', look);
    child.stderr.on('data', look);
    child.once('exit', () => resolve(firstLines()));
  });
}

function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  const killLater = setTimeout(() => child.kill('SIGKILL'), 5000);
  return exited.finally(() => clearTimeout(killLater));
}

async function assertWithoutATerminalTheServerPrintsItsUrlAndOpensNothing(cmd, fake, marker) {
  const env = { ...withoutKeys(process.env, ['BROWSER']), DOCKIT_BROWSER: fake, BROWSER: fake };
  const child = spawn(process.execPath, [DOCKIT_JS, ...cmd], { stdio: ['ignore', 'pipe', 'pipe'], env, encoding: 'utf-8' });
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  try {
    const seen = await linesUntilTheUrlAfterAtMostARebuiltLine(child);
    assert.match(seen, /http:\/\/127\.0\.0\.1:\d+/);
    await sleep(300);
    assert.ok(!fs.existsSync(marker), 'no terminal: print the URL, open nothing');
  } finally {
    await stopChild(child);
  }
}

describe('servers take the next free port and open no browser without a terminal', () => {
  const p = temporaryDirectory();
  const marker = `${p}/browser-opened`;
  const fake = `${p}/fake-browser`;
  beforeAll(async () => {
    write(`${p}/a.md`, '# A\n');
    await assertTheStudioServerSkipsABusyPort(p);
    write(fake, `#!/bin/sh\ntouch '${marker}'\n`);
    fs.chmodSync(fake, 0o755);
  });
  for (const cmd of [['studio', p], ['preview', `${p}/a.md`]]) {
    test(cmd[0], () => assertWithoutATerminalTheServerPrintsItsUrlAndOpensNothing(cmd, fake, marker));
  }
});

const NEEDS_TSC = !fs.existsSync(`${REPO}/node_modules/.bin/tsc`) && 'make deps installs typescript, which builds the package';

let installed = null;
function installedPackage() {
  if (installed) return installed;
  const home = temporaryDirectory('dockit-installed-');
  const pkg = `${home}/node_modules/doc-kit-studio`;
  buildPackage(pkg);
  installed = { home, pkg };
  return installed;
}

const INSTALLED_PATHS_PROBE = `
const { isRepoCheckout, resolveStudioDir } = await import(process.argv[1] + '/cli/studio.js');
const { REPO_ROOT, STUDIO_DIR, SRC_CSS_PATH } = await import(process.argv[1] + '/cli/version.js');
process.stdout.write(JSON.stringify({ isRepoCheckout: isRepoCheckout(), studioDir: resolveStudioDir(), REPO_ROOT, STUDIO_DIR, SRC_CSS_PATH }));
`;

test.skipIf(NEEDS_TSC)('installed package is not a checkout and finds its packaged studio', () => {
  const { home, pkg } = installedPackage();
  const seen = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', INSTALLED_PATHS_PROBE, pkg], { cwd: home, encoding: 'utf-8' }));
  assert.equal(seen.REPO_ROOT, home, 'two folders up from the package stands where a checkout root would (packages/cli/)');
  assert.equal(seen.SRC_CSS_PATH, `${pkg}/src/kit.css`);
  assert.ok(!fs.existsSync(seen.SRC_CSS_PATH), 'the package ships no src/');
  assert.equal(seen.isRepoCheckout, false);
  assert.equal(seen.STUDIO_DIR, `${pkg}/studio`);
  assert.equal(seen.studioDir, `${pkg}/studio`);
});

function runInstalled(pkg, args, cwd) {
  const result = spawnSync(process.execPath, [`${pkg}/bin/dockit.js`, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: { ...process.env, DOCKIT_BROWSER: NO_BROWSER },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function snapshotOf(dir) {
  return fs.readdirSync(dir, { recursive: true }).sort().map(rel => {
    const file = `${dir}/${rel}`;
    return fs.statSync(file).isFile() ? `${rel}:${fs.readFileSync(file, 'base64')}` : `${rel}/`;
  });
}

describe.skipIf(NEEDS_TSC)('checkout only defaults fail cleanly outside checkout', () => {
  const installed = { home: '', pkg: '', before: [] };
  const work = temporaryDirectory();
  beforeAll(() => {
    Object.assign(installed, installedPackage());
    write(`${work}/custom.css`, 'body { color: #fff; }\n');
    installed.before = snapshotOf(installed.home);
  });
  const cases = [
    { args: ['playground'], says: '-o' },
    { args: ['bench'], says: 'no input file' },
    { args: ['minify'], says: 'no input CSS' },
    { args: ['minify', `${work}/custom.css`], says: '-o', why: 'explicit CSS without -o outside a checkout never overwrites the installed package' },
  ];
  for (const { args, says, why } of cases) {
    test(args.join(' '), () => {
      const r = runInstalled(installed.pkg, args, work);
      assert.equal(r.code, 1, r.stderr);
      assert.equal(r.stdout, '');
      assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
      assert.ok(r.stderr.includes(says), why ?? r.stderr);
    });
  }
  afterAll(() => {
    assert.deepEqual(snapshotOf(installed.home), installed.before, 'nothing is written into the installed package');
    assert.deepEqual(fs.readdirSync(work), ['custom.css']);
  });
});

function cargoWorkspaceVersion() {
  let inWorkspacePackage = false;
  for (const line of readRepo('Cargo.toml').split('\n').map(text => text.trim())) {
    if (line.startsWith('[')) inWorkspacePackage = line === '[workspace.package]';
    const m = inWorkspacePackage ? line.match(/^version\s*=\s*"([^"]+)"/) : null;
    if (m) return m[1];
  }
  throw new Error('missing [workspace.package].version in Cargo.toml');
}

test('cli version flags', () => {
  const expected = `dockit ${cargoWorkspaceVersion()}`;
  for (const flag of ['--version', '-V']) {
    const r = dockit([flag]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), expected);
  }
});

function packageLayout({ pyproject = null, packageJson = null, pluginJson = null }) {
  const root = temporaryDirectory('dockit-version-');
  fs.cpSync(`${PACKAGE_DIR}/cli`, `${root}/packages/cli/cli`, { recursive: true });
  write(`${root}/packages/cli/cli/package.json`, '{"type": "module"}\n');
  if (pyproject !== null) write(`${root}/pyproject.toml`, pyproject);
  if (packageJson !== null) write(`${root}/packages/cli/package.json`, JSON.stringify(packageJson));
  if (pluginJson !== null) {
    fs.mkdirSync(`${root}/.claude-plugin`);
    write(`${root}/.claude-plugin/plugin.json`, JSON.stringify(pluginJson));
  }
  return root;
}

function versionIn(root) {
  const code = `const { getVersion } = await import(process.argv[1]); process.stdout.write(getVersion());`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', code, `${root}/packages/cli/cli/version.ts`], { cwd: root, encoding: 'utf-8' });
}

const OUR_PYPROJECT = '[build-system]\nrequires = ["setuptools"]\n\n[project]\nname = "doc-kit-studio"\nversion = "1.0.1"\n\n[tool.other]\nversion = "6.6.6"\n';
const PACKAGE_JSON = { name: 'doc-kit-studio', version: '2.0.2', type: 'module' };
const PLUGIN_JSON = { name: 'doc-kit', version: '3.0.3' };

describe('get version precedence', () => {
  test('the checkout reports the release version', () => {
    assert.equal(getVersion(), cargoWorkspaceVersion());
  });
  test('1. packages/cli/package.json comes first', () => {
    assert.equal(versionIn(packageLayout({ packageJson: PACKAGE_JSON, pluginJson: PLUGIN_JSON })), '2.0.2');
  });
  test('1b. the pyproject.toml of the retired Python package is not read', () => {
    assert.equal(versionIn(packageLayout({ pyproject: OUR_PYPROJECT, packageJson: PACKAGE_JSON, pluginJson: PLUGIN_JSON })), '2.0.2');
    assert.equal(versionIn(packageLayout({ pyproject: OUR_PYPROJECT })), '0.0.0+unknown');
  });
  test('2. .claude-plugin/plugin.json comes next', () => {
    assert.equal(versionIn(packageLayout({ pluginJson: PLUGIN_JSON })), '3.0.3');
  });
  test('3. with none of them the version is unknown', () => {
    assert.equal(versionIn(packageLayout({})), '0.0.0+unknown');
  });
});

const SKILL_LAUNCHER = `${REPO}/skills/doc-kit/scripts/dockit`;

function runWithOnlyNode(args, cwd) {
  const nodeOnly = temporaryDirectory('dockit-node-only-');
  fs.symlinkSync(process.execPath, `${nodeOnly}/node`);
  return spawnSync(SKILL_LAUNCHER, args, { cwd, env: { PATH: nodeOnly, HOME: cwd, CI: '1', DOCKIT_BROWSER: NO_BROWSER }, encoding: 'utf-8' });
}

test('the skill launcher is a node script that runs this checkout cli with only node on the path', () => {
  assert.match(fs.readFileSync(SKILL_LAUNCHER, 'utf-8'), /^#!\/usr\/bin\/env node\n/);
  fs.accessSync(SKILL_LAUNCHER, fs.constants.X_OK);
  const work = temporaryDirectory('dockit-skill-');
  fs.writeFileSync(`${work}/guide.md`, '# Guide\n\nText.\n');
  const version = runWithOnlyNode(['--version'], work);
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout, dockit(['--version']).stdout);
  const built = runWithOnlyNode(['guide.md'], work);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /^built .*guide\.html/);
  assert.equal(dockit(['check', `${work}/guide.html`]).code, 0);
});
