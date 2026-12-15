import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { AGENT_BRIEF, GUIDE_POINTER } from '../../packages/cli/cli/findings.ts';
import { PARSER_USAGES } from '../../packages/cli/cli/help.ts';
import { PYTHON_ERROR_PAGE } from '../../packages/cli/cli/studio.js';
import { cliLang, uiLang } from '../../packages/cli/cli/lang.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { i18nText } from '../../packages/cli/studio/js/i18n.ts';
import { userFacingLiterals } from './i18n-scan.js';
import { NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.js';

const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const LOCALE_AND_CI = ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE', 'CI', 'NO_COLOR'];
const baseEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !LOCALE_AND_CI.includes(key)));

const ON_A_TERMINAL = `
process.stdout.isTTY = true;
process.stdin.isTTY = true;
const { main } = await import(${JSON.stringify(`${REPO}/packages/cli/cli/main.js`)});
process.exitCode = await main(process.argv.slice(1));
`;

function onTerminal(args, { cwd, env = {} }) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', ON_A_TERMINAL, '--', ...args], {
    cwd,
    env: { ...baseEnv(), DOCKIT_BROWSER: NO_BROWSER, NO_COLOR: '1', ...env },
    input: '',
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const notOnTerminal = (args, { cwd, env = {} }) => dockit(args, { cwd, env: { ...baseEnv(), ...env } });

const FINDINGS_MD = '# Guide\n\nIntro.\n\n#### Skipped level\n\nText.\n\n:::bogus\nText.\n:::\n';

function folderWithFindings() {
  const dir = temporaryDirectory('dockit-i18n-cli-');
  fs.writeFileSync(`${dir}/guide.md`, FINDINGS_MD);
  return dir;
}

const CLI_SOURCES = () => fs.readdirSync(`${REPO}/packages/cli/cli`).filter(name => /\.[jt]s$/.test(name)).map(name => `packages/cli/cli/${name}`);
const HTTP_PROTOCOL_TEXT = ['Not found', PYTHON_ERROR_PAGE('{}', '{}', '{}'), 'Unsupported method ({})', 'Server does not support this operation'];

test('the terminal language follows the gettext order like the desktop app: LANGUAGE as a list, then LC_ALL, LC_MESSAGES, LANG', () => {
  assert.equal(uiLang({ LANGUAGE: 'ja', LC_ALL: 'en_US.UTF-8' }), 'ja');
  assert.equal(uiLang({ LANGUAGE: 'fr:ja', LANG: 'en_US.UTF-8' }), 'ja', 'the first language with a catalog wins');
  assert.equal(uiLang({ LANGUAGE: 'fr', LANG: 'ja_JP.UTF-8' }), 'ja', 'a list without a catalog falls through to the locale');
  assert.equal(uiLang({ LANGUAGE: '', LANG: 'ja_JP.UTF-8' }), 'ja');
});

test('without LANGUAGE the terminal language comes from LC_ALL, then LC_MESSAGES, then LANG, for every catalog', () => {
  assert.equal(uiLang({ LANG: 'ja_JP.UTF-8' }), 'ja');
  assert.equal(uiLang({ LC_MESSAGES: 'en_US.UTF-8', LANG: 'ja_JP.UTF-8' }), 'en');
  assert.equal(uiLang({ LC_ALL: 'ja_JP.UTF-8', LC_MESSAGES: 'en_US.UTF-8' }), 'ja');
  assert.equal(uiLang({ LC_ALL: '', LANG: 'ja' }), 'ja', 'an empty variable is skipped');
  assert.equal(uiLang({ LANG: 'fr_FR.UTF-8' }), 'en', 'a language without a catalog reads english');
  assert.equal(uiLang({ LANG: 'C.UTF-8' }), 'en');
  assert.equal(uiLang({}), 'en');
  assert.equal(cliLang(), 'en', 'the test runner is not a terminal, so messages stay english');
});

test('on a japanese terminal the findings, warnings, errors and help are japanese', () => {
  const cwd = folderWithFindings();
  const env = { LANG: 'ja_JP.UTF-8' };
  const checked = onTerminal(['check', 'guide.md'], { cwd, env });
  assert.equal(checked.code, 1);
  assert.ok(checked.stdout.includes(i18nText('ja', 'finding.heading.label')), checked.stdout);
  assert.ok(!checked.stdout.includes(AGENT_BRIEF), 'a person on a terminal gets no agent brief');
  assert.doesNotMatch(checked.stdout, /heading level skips/);
  const built = onTerminal(['html', 'guide.md'], { cwd, env });
  assert.equal(built.code, 0, built.stderr);
  assert.ok(built.stderr.includes(i18nText('ja', 'warning.unknownDirective', { kind: 'bogus' })), built.stderr);
  assert.match(built.stdout, /できました: guide\.html/);
  const missing = onTerminal(['check', 'nope.md'], { cwd, env });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, JAPANESE);
  const help = onTerminal(['--help'], { cwd, env });
  assert.equal(help.code, 0);
  assert.match(help.stdout, JAPANESE);
  assert.ok(help.stdout.startsWith('usage: dockit [-h] [-V] <command> ...\n'), 'the usage syntax is the same in every language');
  const commandHelp = onTerminal(['html', '--help'], { cwd, env });
  assert.equal(commandHelp.stdout, i18nText('ja', 'cli.help.html', { usage: 'usage: dockit html [-h] [-o OUT] [file.md|folder|fragment.html ...]' }));
  assert.equal(notOnTerminal(['html', '--help'], { cwd, env }).stdout, i18nText('en', 'cli.help.html', { usage: 'usage: dockit html [-h] [-o OUT] [file.md|folder|fragment.html ...]' }), 'agents read the english help');
  const usage = onTerminal(['html', '--bogus'], { cwd, env });
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, JAPANESE);
});

test('on an english terminal the messages are the english catalog text', () => {
  const cwd = folderWithFindings();
  const checked = onTerminal(['check', 'guide.md'], { cwd, env: { LANG: 'en_US.UTF-8' } });
  assert.ok(checked.stdout.includes(i18nText('en', 'finding.heading.label')), checked.stdout);
  assert.doesNotMatch(checked.stdout + checked.stderr, JAPANESE);
});

test('a broken anchor and the id it suggests read japanese on a japanese terminal and english without one issue 143', () => {
  const cwd = temporaryDirectory('dockit-i18n-anchor-');
  fs.writeFileSync(`${cwd}/notes.md`, '# Notes\n\n## Date (2026-12-11) heading\n\nSee [the date](#date-2026-12-11).\n');
  const env = { LANG: 'ja_JP.UTF-8' };
  const onJapanese = onTerminal(['html', 'notes.md'], { cwd, env });
  const line = onJapanese.stderr.match(/（(\d+) 行目）/)?.[1];
  const params = { target: 'date-2026-12-11', line, closest: 'date-2026-12-11-heading' };
  assert.ok(onJapanese.stderr.includes(`notes.html: ${i18nText('ja', 'cli.page.brokenLinkClosest', params)}\n`), onJapanese.stderr);
  for (const piped of [notOnTerminal(['html', 'notes.md'], { cwd, env }), onTerminal(['html', 'notes.md'], { cwd, env: { ...env, CI: '1' } })]) {
    assert.ok(piped.stderr.includes(`notes.html: ${i18nText('en', 'cli.page.brokenLinkClosest', params)}\n`), piped.stderr);
    assert.doesNotMatch(piped.stderr, JAPANESE);
  }
});

test('without a terminal, or with CI set, every message stays english', () => {
  const cwd = folderWithFindings();
  const env = { LANG: 'ja_JP.UTF-8' };
  for (const run of [args => notOnTerminal(args, { cwd, env }), args => onTerminal(args, { cwd, env: { ...env, CI: '1' } })]) {
    const checked = run(['check', 'guide.md']);
    assert.equal(checked.code, 1);
    assert.match(checked.stdout, /heading level skips from h1 to h4/);
    const built = run(['html', 'guide.md']);
    assert.match(built.stderr, /unknown directive :::bogus/);
    const missing = run(['check', 'nope.md']);
    assert.match(missing.stderr, /^dockit check: file not found: /);
    for (const out of [checked, built, missing]) assert.doesNotMatch(out.stdout + out.stderr, JAPANESE);
  }
});

test('compile warnings read in the language the caller asks for, english by default', () => {
  const md = '# T\n\n:::bogus\nx\n';
  assert.deepEqual(compileMd(md, 't.md').warnings.map(w => w.message), compileMd(md, 't.md', { messageLang: 'en' }).warnings.map(w => w.message));
  const ja = compileMd(md, 't.md', { messageLang: 'ja' }).warnings;
  assert.equal(ja.length, 2);
  for (const warning of ja) assert.match(warning.message, JAPANESE);
});

test('the cli holds no hard-coded user-facing text: it comes from the catalogs', () => {
  const allowed = [AGENT_BRIEF, GUIDE_POINTER, ...HTTP_PROTOCOL_TEXT, ...PARSER_USAGES];
  for (const file of [...CLI_SOURCES(), 'packages/cli/bin/dockit.ts', ...fs.readdirSync(`${REPO}/packages/cli/studio/js`).filter(name => /^compiler(?:-[a-z-]+)?\.ts$/.test(name)).map(name => `packages/cli/studio/js/${name}`)]) {
    const found = userFacingLiterals(fs.readFileSync(`${REPO}/${file}`, 'utf-8'), allowed);
    assert.deepEqual(found, [], `${file}: move these into packages/cli/i18n/en.json and ja.json`);
  }
});

const ENGLISH_GUIDE = fs.readFileSync(`${REPO}/docs/syntax.en.md`, 'utf-8');
const JAPANESE_GUIDE = fs.readFileSync(`${REPO}/docs/syntax.md`, 'utf-8');

test('dockit guide prints the syntax guide in the terminal language: japanese for ja, english for every other language issue 137', () => {
  const cwd = temporaryDirectory('dockit-guide-');
  const cases = [
    [{ LANG: 'ja_JP.UTF-8' }, JAPANESE_GUIDE, 'docs/syntax.md'],
    [{ LANGUAGE: 'ja', LANG: 'en_US.UTF-8' }, JAPANESE_GUIDE, 'docs/syntax.md'],
    [{ LANG: 'en_US.UTF-8' }, ENGLISH_GUIDE, 'docs/syntax.en.md'],
    [{ LANG: 'fr_FR.UTF-8' }, ENGLISH_GUIDE, 'docs/syntax.en.md'],
    [{}, ENGLISH_GUIDE, 'docs/syntax.en.md'],
  ];
  for (const [env, guide, source] of cases) {
    const shown = onTerminal(['guide'], { cwd, env });
    assert.equal(shown.code, 0, shown.stderr);
    assert.equal(shown.stderr, '');
    assert.ok(shown.stdout === guide, `${JSON.stringify(env)}: prints ${source} as it is`);
  }
});

test('dockit guide prints the english guide when piped or with CI set, whatever the locale issue 137', () => {
  const cwd = temporaryDirectory('dockit-guide-');
  for (const env of [{ LANG: 'ja_JP.UTF-8' }, { LANGUAGE: 'ja' }, {}]) {
    for (const shown of [notOnTerminal(['guide'], { cwd, env }), onTerminal(['guide'], { cwd, env: { ...env, CI: '1' } }), onTerminal(['guide'], { cwd, env: { ...env, CI: '' } })]) {
      assert.equal(shown.code, 0, shown.stderr);
      assert.equal(shown.stderr, '');
      assert.ok(shown.stdout === ENGLISH_GUIDE, `${JSON.stringify(env)}: prints docs/syntax.en.md`);
    }
  }
});

test('the help in every catalog names dockit guide, and agents read it in english issue 137', () => {
  const cwd = temporaryDirectory('dockit-guide-');
  for (const [env, lang] of [[{ LANG: 'ja_JP.UTF-8' }, 'ja'], [{ LANG: 'en_US.UTF-8' }, 'en']]) {
    const help = onTerminal(['--help'], { cwd, env });
    assert.equal(help.stdout, i18nText(lang, 'cli.help.top', { usage: 'usage: dockit [-h] [-V] <command> ...' }));
    assert.match(help.stdout, /^ {4}guide {2,}\S/m, `${lang}: the command list names guide`);
    assert.ok(onTerminal([], { cwd, env: { ...env, CI: '1' } }).stderr.includes('dockit guide'), `${lang}: the short usage names dockit guide`);
    assert.equal(onTerminal(['guide', '--help'], { cwd, env }).stdout, i18nText(lang, 'cli.help.guide', { usage: 'usage: dockit guide [-h]' }));
  }
  const piped = notOnTerminal(['--help'], { cwd, env: { LANG: 'ja_JP.UTF-8' } });
  assert.ok(piped.stdout.includes('npx -y doc-kit-studio guide'), 'an agent without dockit on PATH learns the zero-install form');
});

test('dockit guide takes no file: an extra argument is a usage error issue 137', () => {
  const shown = notOnTerminal(['guide', 'doc.md'], { cwd: temporaryDirectory('dockit-guide-') });
  assert.equal(shown.code, 2);
  assert.equal(shown.stdout, '');
});
