import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { AGENT_BRIEF } from '../../packages/cli/cli/findings.ts';
import { shortUsage } from '../../packages/cli/cli/main.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { MAINTAINER_COMMANDS, PACKAGE_DIR, USER_COMMANDS, readRepo, sorted, words, write } from './cli-runs.ts';
import { NO_BROWSER, REPO, dockit, temporaryDirectory } from './run.ts';
import { type ParserProbe, frozenDirectives, parserProbe } from './schemas/cli-probes.ts';
import { environmentOver } from './schemas/run-environment.ts';

const FROZEN_DIRECTIVES = `${REPO}/tests/fixtures/frozen/known-directives.json`;

const PARSER_PROBE = `
import { dispatch, shortUsage } from ${JSON.stringify(`${PACKAGE_DIR}/cli/main.ts`)};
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

function probeTheParser(cwd: string): ParserProbe {
  const letters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => `-${letter}`);
  const longFlags = ['--help', '--version', '--out', '--force', '--no-check', '--no-toc', '--quiet', '--ja', '--to', '--port', '--no-open', '--template', '--iterations', '--lang', '--open'];
  const argv = ['--input-type=module', '-e', PARSER_PROBE, JSON.stringify([...USER_COMMANDS, ...MAINTAINER_COMMANDS]), JSON.stringify([...letters, ...longFlags])];
  return parserProbe(execFileSync(process.execPath, argv, { cwd, encoding: 'utf-8', env: environmentOver({ DOCKIT_BROWSER: NO_BROWSER }) }));
}

function commandsListedInTheHelp(help: string): string[] {
  const after = help.slice(help.indexOf('  <command>\n') + '  <command>\n'.length);
  return after.slice(0, after.indexOf('\n\n')).split('\n').map(line => line.trim().split(' ')[0] ?? '');
}

const choicesOfTheInvalidChoiceError = (stderr: string): string[] => [...(/\(choose from ([^)]*)\)/.exec(stderr)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map(found => found[1] ?? '');

function assertEachCommandTakesNoFlagButOut(probe: ParserProbe): void {
  for (const [name, { options, help }] of Object.entries(probe.commands)) {
    const extra = options.filter(option => !['-h', '--help', '-o', '--out'].includes(option));
    assert.deepEqual(extra, [], `dockit ${name}: prefer a safe default or an interactive question to a flag`);
    assert.equal(help.code, 0, `dockit ${name} --help`);
    assert.ok(help.stdout.startsWith(`usage: dockit ${name} `), help.stdout);
  }
}

function assertTheHelpAndTheShortUsageNameOnlyUserCommands(help: string): void {
  for (const name of USER_COMMANDS) assert.ok(help.includes(name), name);
  for (const name of MAINTAINER_COMMANDS) assert.ok(!help.includes(name), 'maintainer commands stay out of --help');
  const usageLines = shortUsage().trim().split('\n').length;
  assert.ok(usageLines >= 5 && usageLines <= 8, shortUsage());
  for (const name of USER_COMMANDS) assert.ok(shortUsage().includes(`dockit ${name}`), name);
  for (const name of MAINTAINER_COMMANDS) assert.ok(!shortUsage().includes(name), name);
}

test('user cli has only these commands and no flag but out', () => {
  const probe = probeTheParser(temporaryDirectory());
  assert.deepEqual(sorted(commandsListedInTheHelp(probe.help)), sorted(USER_COMMANDS), 'a new command needs a place in the menu and the README first');
  assert.deepEqual(sorted(choicesOfTheInvalidChoiceError(probe.invalid)), sorted([...USER_COMMANDS, ...MAINTAINER_COMMANDS]));
  assert.deepEqual(sorted(probe.top), sorted(['-h', '--help', '-V', '--version']));
  assertEachCommandTakesNoFlagButOut(probe);
  assertTheHelpAndTheShortUsageNameOnlyUserCommands(probe.help);
});

function exitCodeMeanings(): Record<string, string> {
  const help = dockit(['--help']);
  assert.equal(help.code, 0, help.stderr);
  const epilog = words(help.stdout).join(' ');
  const listed = epilog.slice(epilog.indexOf('Exit codes: ') + 'Exit codes: '.length);
  const meaning = Object.fromEntries([...listed.matchAll(/(\d+) ([^,]+?)(?:,|\.(?: |$))/g)].map(found => [found[1] ?? '', found[2] ?? '']));
  assert.deepEqual(sorted(Object.keys(meaning)), sorted(['0', '1', '2', '130']), listed);
  return meaning;
}

test('help says what each exit code means', () => {
  const meaning = exitCodeMeanings();
  const missing = dockit(['html', `${temporaryDirectory()}/missing.md`]);
  assert.equal(missing.code, 1, missing.stderr);
  assert.ok(meaning['1']?.includes('error'), 'a missing file exits 1 too, not only a failed check');
  assert.equal(dockit(['frobnicate']).code, 2);
  assert.ok(meaning['2']?.includes('usage'));
  assert.ok(meaning['0']?.includes('studio or preview'), 'Ctrl+C is how studio and preview stop: they exit 0, not 130');
});

const directiveIsKnownToTheCompiler = (name: string): boolean => !compileMd(`:::${name}\nBody.\n:::\n`, 'probe.md').warnings.some(warning => warning.message.startsWith('unknown directive'));
const directivesNamedIn = (rel: string): Set<string> => new Set([...readRepo(rel).matchAll(/:::([a-z]+)/g)].map(found => found[1] ?? ''));
const DIRECTIVE_GUIDES = ['skills/doc-kit/SKILL.md', 'docs/syntax.en.md', 'docs/syntax.md'];

test('dockit --help names the features a document is expected to use, in one short paragraph issue 134', () => {
  const help = dockit(['--help']).stdout;
  const paragraph = help.split('\n\n').find(part => part.includes(':::tldr'));
  assert.ok(paragraph, help);
  assert.ok(paragraph.split('\n').length <= 6, paragraph);
  for (const feature of ['lead:', ':::tldr', ':::glossary', ':::deep', ':::simple', 'Simple | Full', 'dockit check']) assert.ok(paragraph.includes(feature), feature);
  const named = [...paragraph.matchAll(/:::([a-z]+)/g)].map(found => found[1] ?? '');
  assert.deepEqual(named.filter(name => !directiveIsKnownToTheCompiler(name)), []);
  assert.match(help, /\n {4}check {8}findings by line \(\.md\) or page check \(\.html\)\n/);
  assert.ok(shortUsage().includes('dockit check <file>                  findings by line (.md) or page check (.html)'), shortUsage());
});

test('the skill and the syntax guides name every directive the compiler knows', () => {
  const frozen = frozenDirectives(fs.readFileSync(FROZEN_DIRECTIVES, 'utf-8'));
  const candidates = new Set([...frozen, ...DIRECTIVE_GUIDES.flatMap(doc => [...directivesNamedIn(doc)])]);
  const known = sorted([...candidates].filter(directiveIsKnownToTheCompiler));
  expect(known).toMatchSnapshot();
  for (const doc of DIRECTIVE_GUIDES) {
    const named = directivesNamedIn(doc);
    assert.deepEqual(known.filter(name => !named.has(name)), [], `${doc} does not show these directives`);
  }
});

const stripBrackets = (text: string): string => text.replace(/^[[\]]+|[[\]]+$/g, '');

function cardsArgumentsNobodyReads(doc: string): string[] {
  const argumentsTheCardsRead = ['2'];
  return [...readRepo(doc).matchAll(/:::cards[ \t]+([^`|\n]*)/g)]
    .filter(found => words(stripBrackets(found[1] ?? '')).some(arg => !argumentsTheCardsRead.includes(arg)))
    .map(found => `${doc}: :::cards ${found[1] ?? ''}`);
}

test('no document gives cards an argument the compilers do not read issue 122', () => {
  const showcase = fs.readdirSync(`${REPO}/apps/web/showcase`).filter(name => name.endsWith('.md')).sort().map(name => `apps/web/showcase/${name}`);
  const documents = ['README.md', 'README.ja.md', 'skills/doc-kit/SKILL.md', 'apps/web/sample.md', 'docs/syntax.en.md', 'docs/syntax.md', ...showcase];
  assert.deepEqual(documents.flatMap(cardsArgumentsNobodyReads), [], 'filter chips come from two or more different [Tag]s, not from an argument');
});

interface GuideExample {
  readonly where: string;
  readonly example: string;
}

function markdownExamplesOfTheSyntaxGuides(): GuideExample[] {
  return ['docs/syntax.en.md', 'docs/syntax.md'].flatMap(doc => {
    const text = readRepo(doc);
    const examples = [...text.matchAll(/^```markdown\n([\s\S]*?)^```$/gm)];
    assert.ok(examples.length >= 9, doc);
    return examples.map(example => ({ where: `${doc}:${text.slice(0, example.index).split('\n').length}`, example: example[1] ?? '' }));
  });
}

test('every markdown example in the syntax guides passes the page check when pasted alone issue 122', () => {
  const dir = temporaryDirectory();
  const failed = markdownExamplesOfTheSyntaxGuides().flatMap(({ where, example }, index) => {
    const src = `${dir}/example-${index}.md`;
    write(src, example);
    const run = dockit(['html', src, '-o', `${dir}/example-${index}.html`]);
    return run.code ? [`${where}: ${run.stderr.trim()}`] : [];
  });
  assert.deepEqual(failed, [], 'a reader who pastes this example gets a page that fails the check');
});

const WORD_CHAR = '[\\p{L}\\p{N}_]';
const NOT_AFTER_A_WORD = `(?<!${WORD_CHAR})`;
const NOT_BEFORE_A_WORD = `(?!${WORD_CHAR})`;
const REMOVED_COMMAND = new RegExp(`${NOT_AFTER_A_WORD}dockit (?:init|build|wrap|export|import|doctor|dev|confluence)${NOT_BEFORE_A_WORD}`, 'u');
const REMOVED_FLAG = new RegExp(
  `${NOT_AFTER_A_WORD}dockit${NOT_BEFORE_A_WORD}[^\\n|;&#]*?\\s(--force|-f|--no-check|--no-toc|--quiet|-q|--ja|--to|--port|--no-open|--template|--iterations|-n)(?!${WORD_CHAR}|-)`,
  'u',
);

const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/);

function readTextOrEmptyIfUnreadable(file: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
  } catch {
    return '';
  }
}

const keepsHistoryOfOrProvesRemovalOfOldSpellings = (rel: string): boolean => rel === 'CHANGELOG.md' || rel.startsWith('docs/release-notes/') || rel.startsWith('tests/');

function trackedFiles(): string[] | null {
  const listed = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf-8' });
  return listed.status === 0 ? listed.stdout.split('\n').filter(Boolean) : null;
}

function linesNamingARemovedSpelling(rel: string): string[] {
  return linesOf(readTextOrEmptyIfUnreadable(`${REPO}/${rel}`))
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => REMOVED_COMMAND.test(line) || REMOVED_FLAG.test(line))
    .map(({ line, number }) => `${rel}:${number}: ${line.trim()}`);
}

test('docs name every user command and no removed one', context => {
  for (const doc of ['README.md', 'README.ja.md', 'skills/doc-kit/SKILL.md']) {
    const text = readRepo(doc);
    for (const name of sorted(USER_COMMANDS)) assert.ok(text.includes(`dockit ${name}`), `${doc} must show \`dockit ${name}\``);
  }
  const listed = trackedFiles();
  context.skip(listed === null, 'not a git checkout');
  const found = (listed ?? []).filter(rel => !keepsHistoryOfOrProvesRemovalOfOldSpellings(rel)).flatMap(linesNamingARemovedSpelling);
  assert.deepEqual(found, [], 'a removed command or flag is still named');
});

test('agent-facing text points to dockit guide and to the zero-install form issue 137', () => {
  assert.ok(AGENT_BRIEF.includes('dockit guide'), 'the brief names dockit guide');
  assert.ok(AGENT_BRIEF.includes('npx -y doc-kit-studio guide'), 'the brief names the zero-install form');
  const skill = readRepo('skills/doc-kit/SKILL.md');
  assert.ok(skill.includes('npx -y doc-kit-studio <command>'), 'SKILL.md falls back to npx when dockit is not on PATH');
  assert.ok(skill.includes('dockit guide'), 'SKILL.md names dockit guide');
  for (const doc of ['README.md', 'README.ja.md']) {
    const prompt = readRepo(doc).split('```text\n')[1]?.split('```')[0] ?? '';
    assert.ok(prompt.includes('`npx -y doc-kit-studio guide`'), `${doc}: the agent prompt reads the guide through npx`);
  }
});
