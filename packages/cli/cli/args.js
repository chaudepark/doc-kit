import { pythonRepr } from '../studio/js/compiler.js';
import { cliText } from './lang.js';
import { closeMatch } from './similar.js';

export class UsageExit extends Error {
  constructor(stdout, stderr, code) {
    super(stderr || stdout);
    this.stdout = stdout;
    this.stderr = stderr;
    this.code = code;
  }
}

class ArgumentError extends Error {
  constructor(option, message) {
    super(option ? cliText('cli.args.argument', { names: option.names.join('/'), message }) : message);
  }
}

const NARGS_PATTERN = { 1: '(-*A-*)', '?': '(-*A?-*)', '*': '(-*[A-]*)', parser: '(-*A[-AO]*)' };
const OPTION_NARGS_PATTERN = { 0: '()', 1: '([A])' };
const NEGATIVE_NUMBER = /^-\.?\d/;

function optionStringActions(parser) {
  const actions = new Map();
  for (const option of parser.options) option.names.forEach(name => actions.set(name, option));
  return actions;
}

function longOptionTuples(actions, arg) {
  const [prefix, sep, explicit] = partition(arg, '=');
  return [...actions.keys()].filter(name => name.startsWith(prefix)).map(name => [actions.get(name), name, sep || null, sep ? explicit : null]);
}

function shortOptionTuple(actions, arg, name, prefix, sep, explicit) {
  if (name === arg.slice(0, 2)) return [actions.get(name), name, '', arg.slice(2)];
  return name.startsWith(prefix) ? [actions.get(name), name, sep || null, sep ? explicit : null] : null;
}

function shortOptionTuples(actions, arg) {
  const [prefix, sep, explicit] = partition(arg, '=');
  return [...actions.keys()].map(name => shortOptionTuple(actions, arg, name, prefix, sep, explicit)).filter(Boolean);
}

function partition(text, separator) {
  const at = text.indexOf(separator);
  return at < 0 ? [text, '', ''] : [text.slice(0, at), separator, text.slice(at + separator.length)];
}

function remainingExplicit(rest) {
  if (!rest) return [null, null];
  return rest[0] === '=' ? ['=', rest.slice(1)] : ['', rest];
}

function optionTuples(actions, arg) {
  return arg[1] === '-' ? longOptionTuples(actions, arg) : shortOptionTuples(actions, arg);
}

function exactOptional(actions, arg) {
  if (actions.has(arg)) return [[actions.get(arg), arg, null, null]];
  if (arg.length === 1) return [];
  const [name, sep, explicit] = partition(arg, '=');
  return sep && actions.has(name) ? [[actions.get(name), name, sep, explicit]] : null;
}

function parseOptional(actions, arg) {
  if (!arg || arg[0] !== '-') return null;
  const exact = exactOptional(actions, arg);
  if (exact) return exact.length ? exact : null;
  const tuples = optionTuples(actions, arg);
  if (tuples.length) return tuples;
  if (NEGATIVE_NUMBER.test(arg) || arg.includes(' ')) return null;
  return [[null, arg, null, null]];
}

function argPattern(actions, argv) {
  const pattern = [], optionAt = new Map();
  let afterDoubleDash = false;
  argv.forEach((arg, i) => {
    if (afterDoubleDash) return pattern.push('A');
    if (arg === '--') {
      afterDoubleDash = true;
      return pattern.push('-');
    }
    const tuples = parseOptional(actions, arg);
    if (tuples) optionAt.set(i, tuples);
    return pattern.push(tuples ? 'O' : 'A');
  });
  return { pattern: pattern.join(''), optionAt };
}

function matchArgument(option, pattern) {
  const match = pattern.match(new RegExp('^' + OPTION_NARGS_PATTERN[option.nargs]));
  if (!match) throw new ArgumentError(option, cliText('cli.args.expectedOne'));
  return match[1].length;
}

function matchPositionalsPartial(positionals, pattern) {
  for (let count = positionals.length; count > 0; count--) {
    const match = pattern.match(new RegExp('^' + positionals.slice(0, count).map(p => NARGS_PATTERN[p.nargs]).join('')));
    if (!match) continue;
    const lengths = match.slice(1).map(group => group.length);
    const optionFollows = match[0].length < pattern.length && pattern[match[0].length] === 'O';
    while (optionFollows && lengths.length && !lengths[lengths.length - 1]) lengths.pop();
    return lengths;
  }
  return [];
}

class ParseRun {
  constructor(parser, argv) {
    this.parser = parser;
    this.argv = argv;
    this.actions = optionStringActions(parser);
    Object.assign(this, argPattern(this.actions, argv));
    this.positionals = [...parser.positionals];
    this.extras = [];
    this.values = { ...parser.defaults };
    this.seenOptions = [];
  }

  takePositional(positional, args) {
    if (positional.nargs === 'parser') return this.parser.onCommand(this, args);
    if (positional.nargs === '*') this.values[positional.dest] = args;
    else this.values[positional.dest] = args.length ? args[0] : null;
    return undefined;
  }

  positionalArgs(positional, start, count) {
    const args = this.argv.slice(start, start + count);
    const doubleDash = this.pattern.slice(start, start + count).indexOf('-');
    if (positional.nargs === 'parser' && this.pattern[start] === '-') return args.slice(1);
    if (doubleDash >= 0 && positional.nargs !== 'parser') args.splice(args.indexOf('--'), 1);
    return args;
  }

  consumePositionals(start) {
    const counts = matchPositionalsPartial(this.positionals, this.pattern.slice(start));
    let at = start;
    counts.forEach((count, k) => {
      const args = this.positionalArgs(this.positionals[k], at, count);
      at += count;
      this.takePositional(this.positionals[k], args);
    });
    this.positionals.splice(0, counts.length);
    return at;
  }

  explicitArgumentStep(start, [option, name, sep, explicit]) {
    if (matchArgument(option, 'A') === 1) return { take: [option, [explicit]], stop: start + 1 };
    if (name[1] === '-' || explicit === '' || sep || explicit[0] === '-') throw new ArgumentError(option, cliText('cli.args.ignoredExplicit', { value: pythonRepr(explicit) }));
    const nextName = '-' + explicit[0];
    if (!this.actions.has(nextName)) {
      this.extras.push('-' + explicit);
      return { take: [option, []], stop: start + 1 };
    }
    return { take: [option, []], next: [this.actions.get(nextName), nextName, ...remainingExplicit(explicit.slice(1))] };
  }

  optionStep(start, tuple) {
    if (tuple[3] !== null) return this.explicitArgumentStep(start, tuple);
    const count = matchArgument(tuple[0], this.pattern.slice(start + 1));
    return { take: [tuple[0], this.argv.slice(start + 1, start + 1 + count)], stop: start + 1 + count };
  }

  consumeOptional(start) {
    const tuples = this.optionAt.get(start);
    if (tuples.length > 1) throw new ArgumentError(null, cliText('cli.args.ambiguous', { option: this.argv[start], matches: tuples.map(t => t[1]).join(', ') }));
    if (!tuples[0][0]) {
      this.extras.push(this.argv[start]);
      return start + 1;
    }
    const taken = [];
    let step = { next: tuples[0] };
    while (step.next) {
      step = this.optionStep(start, step.next);
      taken.push(step.take);
    }
    taken.forEach(([option, args]) => this.takeOption(option, args));
    return step.stop;
  }

  takeOption(option, args) {
    if (option.action === 'help') throw new UsageExit(this.parser.help, '', 0);
    if (option.action === 'version') throw new UsageExit(this.parser.version + '\n', '', 0);
    this.values[option.dest] = args[0];
  }

  nextOptionIndex(start, last) {
    let next = start;
    while (next <= last && !this.optionAt.has(next)) next++;
    return next;
  }

  run() {
    const last = this.optionAt.size ? Math.max(...this.optionAt.keys()) : -1;
    let start = 0;
    while (start <= last) {
      const next = this.nextOptionIndex(start, last);
      const consumed = start === next ? start : this.consumePositionals(start);
      if (consumed > start) {
        start = consumed;
        continue;
      }
      this.extras.push(...this.argv.slice(start, next));
      start = this.consumeOptional(next);
    }
    const stop = this.consumePositionals(start);
    this.extras.push(...this.argv.slice(stop));
    return { values: this.values, extras: this.extras };
  }
}

function usageError(parser, error) {
  return new UsageExit('', `${parser.usage}\n${cliText('cli.args.error', { prog: parser.prog, message: error.message })}\n`, 2);
}

function parseKnown(parser, argv) {
  try {
    return new ParseRun(parser, argv).run();
  } catch (error) {
    if (error instanceof ArgumentError) throw usageError(parser, error);
    throw error;
  }
}

function invalidChoice(parser, name) {
  const choices = [...parser.commands.keys()];
  const closest = closeMatch(name, choices);
  const maybe = closest === null ? '' : cliText('cli.args.maybe', { name: pythonRepr(closest) });
  return new ArgumentError({ names: ['<command>'] }, cliText('cli.args.invalidChoice', { name: pythonRepr(name), maybe, choices: choices.map(pythonRepr).join(', ') }));
}

export function commandParser({ prog, usage, help, version, commands }) {
  const parser = {
    prog, usage, help, version, commands,
    options: [{ names: ['-h', '--help'], nargs: 0, action: 'help' }, { names: ['-V', '--version'], nargs: 0, action: 'version' }],
    positionals: [{ dest: 'cmd', nargs: 'parser' }],
    defaults: { cmd: null },
    sub: null,
  };
  parser.onCommand = (run, args) => {
    const command = commands.get(args[0]);
    if (!command) throw invalidChoice(parser, args[0]);
    const known = parseKnown(command, args.slice(1));
    Object.assign(run.values, known.values, { cmd: args[0] });
    run.extras.push(...known.extras);
  };
  return parser;
}

export function subcommand({ prog, usage, help, out = false, positional = null }) {
  const options = [{ names: ['-h', '--help'], nargs: 0, action: 'help' }];
  if (out) options.push({ names: ['-o', '--out'], nargs: 1, action: 'store', dest: 'out' });
  const positionals = positional ? [positional] : [];
  const defaults = { out: null, ...(positional ? { [positional.dest]: positional.nargs === '*' ? [] : null } : {}) };
  return { prog, usage, help, options, positionals, defaults };
}

export function parseCommandLine(parser, argv) {
  const { values, extras } = parseKnown(parser, argv);
  if (extras.length) throw usageError(parser, new ArgumentError(null, cliText('cli.args.unrecognized', { args: extras.join(' ') })));
  return values;
}
