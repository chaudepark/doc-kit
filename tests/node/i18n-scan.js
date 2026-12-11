const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const ENGLISH_WORDS = /(?<![\w$.#-])[A-Za-z][a-z']+ [a-z']{2,}(?![\w-])/;
const ESCAPED = { n: '\n', t: '\t', r: '\r' };
const unescaped = c => ESCAPED[c] ?? c;
const REGEX_MAY_FOLLOW = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof|\bcase|\bin|\bof)\s*$/;

function skipComment(source, at) {
  if (source.startsWith('//', at)) return source.indexOf('\n', at) < 0 ? source.length : source.indexOf('\n', at);
  return source.indexOf('*/', at + 2) + 2;
}

function endOfRegex(source, at) {
  let inClass = false;
  for (let k = at + 1; k < source.length; k++) {
    const c = source[k];
    if (c === '\\') k++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return k + 1;
  }
  return source.length;
}

function readQuoted(source, at) {
  const quote = source[at];
  let text = '';
  let k = at + 1;
  while (k < source.length && source[k] !== quote) {
    const escaped = source[k] === '\\';
    text += escaped ? unescaped(source[k + 1]) : source[k];
    k += escaped ? 2 : 1;
  }
  return { text, end: k + 1 };
}

const TEMPLATE_STEPS = [
  [(source, k) => source[k] === '\\', (scan, source, k) => ({ text: unescaped(source[k + 1]), next: k + 2 })],
  [(source, k) => source.startsWith('${', k), (scan, source, k) => ({ text: '{}', next: scanCode(source, k + 2, scan, '}') })],
  [() => true, (scan, source, k) => ({ text: source[k], next: k + 1 })],
];

function readTemplate(source, at, literals) {
  let text = '';
  let k = at + 1;
  while (k < source.length && source[k] !== '`') {
    const [, step] = TEMPLATE_STEPS.find(([applies]) => applies(source, k));
    const read = step(literals, source, k);
    text += read.text;
    k = read.next;
  }
  return { text, end: k + 1 };
}

const lineAt = (source, at) => source.slice(0, at).split('\n').length;
const BRACE_DEPTH = { '{': 1, '}': -1 };

function readLiteral(source, k, literals) {
  const read = source[k] === '`' ? readTemplate(source, k, literals) : readQuoted(source, k);
  literals.push({ text: read.text, line: lineAt(source, k) });
  return read.end;
}

const CODE_STEPS = [
  [(source, k) => source[k] === '/' && '/*'.includes(source[k + 1]), (source, k) => skipComment(source, k)],
  [(source, k) => source[k] === '/' && REGEX_MAY_FOLLOW.test(source.slice(Math.max(0, k - 12), k)), (source, k) => endOfRegex(source, k)],
  [(source, k) => `"'\``.includes(source[k]), (source, k, literals) => readLiteral(source, k, literals)],
];

function scanCode(source, from, literals, closer = null) {
  let depth = 0;
  let k = from;
  while (k < source.length && !(source[k] === closer && depth === 0)) {
    const found = CODE_STEPS.find(([applies]) => applies(source, k));
    if (found) {
      k = found[1](source, k, literals);
      continue;
    }
    depth += BRACE_DEPTH[source[k]] ?? 0;
    k++;
  }
  return k + 1;
}

export function jsStringLiterals(source) {
  const literals = [];
  scanCode(source, 0, literals);
  return literals;
}

const HTML_TAG = /<[!/]?[a-zA-Z][\w-]*(?:\s+[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?)*\s*\/?>/g;
const LIST_OF_NAMES = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+){19,}$/;
const proseOf = text => text.replaceAll('{}', '').replace(HTML_TAG, ' ');
const isEnglishProse = text => !LIST_OF_NAMES.test(text) && ENGLISH_WORDS.test(proseOf(text));

export const isUserFacingText = text => JAPANESE.test(text) || isEnglishProse(text);

export const userFacingLiterals = (source, allowed = []) => jsStringLiterals(source).filter(({ text }) => isUserFacingText(text) && !allowed.includes(text));
