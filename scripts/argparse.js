export class UsageError extends Error {}

const quoted = text => {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const escaped = text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  return quote + (quote === "'" ? escaped.replace(/'/g, "\\'") : escaped) + quote;
};

export function repr(value) {
  if (value === undefined || value === null) return 'None';
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`;
  if (typeof value === 'string') return quoted(value);
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}

function resolve(flag, names) {
  if (names.includes(flag)) return flag;
  const matches = names.filter(name => name.startsWith(flag));
  if (matches.length > 1) throw new UsageError(`ambiguous option: ${flag} could match ${matches.join(', ')}`);
  return matches[0] ?? null;
}

function take(values, name, option, inline, next) {
  if (!option.metavar && inline !== undefined) throw new UsageError(`argument ${name}: ignored explicit argument ${repr(inline)}`);
  if (!option.metavar) {
    values[option.key] = true;
    return 0;
  }
  if (inline !== undefined) {
    values[option.key] = inline;
    return 0;
  }
  if (next === undefined || (next.startsWith('-') && next !== '-')) throw new UsageError(`argument ${name}: expected one argument`);
  values[option.key] = next;
  return 1;
}

const isOptionLike = token => token.startsWith('-') && token !== '-';

function scanLong(state, argv, i) {
  const [flag, ...inline] = argv[i].split('=');
  const name = resolve(flag, state.names);
  if (name === '--help') return -1;
  if (!name) {
    state.extras.push(argv[i]);
    return 0;
  }
  return take(state.values, name, state.options[name], inline.length ? inline.join('=') : undefined, argv[i + 1]);
}

function scanShort(state, token) {
  if (token === '-h') return -1;
  if (isOptionLike(token)) state.extras.push(token);
  else state.positional(token);
  return 0;
}

function scan(argv, spec) {
  const state = {
    values: Object.fromEntries(Object.values(spec.options).map(option => [option.key, option.metavar ? null : false])),
    names: ['--help', ...Object.keys(spec.options)],
    options: spec.options,
    positionals: [],
    extras: [],
  };
  state.positional = token => (state.positionals.length < spec.positionals.length ? state.positionals : state.extras).push(token);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--') {
      argv.slice(i + 1).forEach(state.positional);
      break;
    }
    const consumed = argv[i].startsWith('--') ? scanLong(state, argv, i) : scanShort(state, argv[i]);
    if (consumed < 0) return { help: true };
    i += consumed;
  }
  return state;
}

function check(scanned, spec) {
  const missing = spec.positionals.slice(scanned.positionals.length);
  if (missing.length) throw new UsageError(`the following arguments are required: ${missing.join(', ')}`);
  if (scanned.extras.length) throw new UsageError(`unrecognized arguments: ${scanned.extras.join(' ')}`);
  return scanned;
}

export function parse(argv, spec) {
  try {
    const scanned = scan(argv, spec);
    if (scanned.help) {
      process.stdout.write(spec.help);
      return { code: 0 };
    }
    return check(scanned, spec);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`${spec.usage}${spec.prog}: error: ${error.message}\n`);
    return { code: 2 };
  }
}
