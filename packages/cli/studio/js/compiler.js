import { I18N_BASE_LANGUAGE, i18nHasLanguage, i18nLanguages, i18nTemplate, i18nText } from './i18n.js';
const _DIR_OPEN_RE = /^(:{3,})\s*([a-zA-Z][\p{L}\p{N}_-]*)(?:\s+(.*))?$/u;
const _DIRECTIVE_CLOSER_RE = /^:{3,}$/;
const _languageOf = ja => (ja ? 'ja' : 'en');
function _normalizeInput(raw) {
  return raw.replace(/\x00/g, '').replace(/^\ufeff+/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
function _frontmatterValue(v) {
  v = v.trim();
  const q = v.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
  return q ? q[2] : v.replace(/(?:^|\s+)#.*$/, '').trim();
}
function _splitFrontmatter(raw) {
  const src = _normalizeInput(raw);
  const fm = src.match(/^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/);
  const noFrontmatter = { meta: {}, body: src, keyLines: {}, bodyLine: 1 };
  if (!fm) return noFrontmatter;
  const meta = {}, keyLines = {};
  for (const [position, rl] of (fm[1] || '').split('\n').entries()) {
    const l = rl.trim();
    if (!l || l.startsWith('#')) continue;
    if (!/^[^\s:#"'-][^:]*:/.test(l)) return noFrontmatter;
    const i = l.indexOf(':'), key = l.slice(0, i).trim().toLowerCase();
    meta[key] = _frontmatterValue(l.slice(i + 1));
    keyLines[key] = position + 2;
  }
  return { meta, body: src.slice(fm[0].length), keyLines, bodyLine: fm[0].split('\n').length };
}
const _PROSE_STRIP = /<!--(?:(?!<!--)[\s\S])*?-->|<(style|script|pre|code)\b(?:(?!<\1\b)[\s\S])*?<\/\1>|(?:^|\n)[ \t]*(`{3,}(?!`)|~{3,}(?!~))[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)|`[^`\n]+`|<[^<>]*>|&#?[0-9a-z]+;/gi;
const _JAPANESE = 1, _LATIN_LETTER = 2, _LATIN_DIGIT = 4, _LATIN_WORD = _LATIN_LETTER | _LATIN_DIGIT;
const _CODE_UNIT_CLASS = new Uint8Array(0x10000);
for (const [from, to, cls] of [[0x3040, 0x30ff, _JAPANESE], [0x4e00, 0x9fff, _JAPANESE], [0x41, 0x5a, _LATIN_LETTER], [0x61, 0x7a, _LATIN_LETTER], [0x30, 0x39, _LATIN_DIGIT]]) _CODE_UNIT_CLASS.fill(cls, from, to + 1);
function _proseCounts(prose) {
  const classOf = _CODE_UNIT_CLASS, length = prose.length;
  let japanese = 0, latinLetters = 0, latinWords = 0, inWord = false;
  for (let k = 0; k < length; k++) {
    const cls = classOf[prose.charCodeAt(k)], wordUnit = (cls & _LATIN_WORD) !== 0;
    japanese += cls === _JAPANESE ? 1 : 0;
    latinLetters += cls === _LATIN_LETTER ? 1 : 0;
    latinWords += wordUnit && !inWord ? 1 : 0;
    inWord = wordUnit;
  }
  return { japanese, latinLetters, latinWords };
}
function _isJa(body) {
  const { japanese, latinLetters } = _proseCounts(body.replace(_PROSE_STRIP, ' '));
  return japanese * 10 > japanese + latinLetters;
}
function _splitGlossaryEntry(line) {
  const e = line.trim().replace(/^[-*+]\s+/, '');
  const idx = e.search(/[:：]/);
  return idx < 0 ? null : { head: e.slice(0, idx), desc: e.slice(idx + 1).trim() };
}
const _glossaryNames = head => head.split('|').map(x => x.trim()).filter(Boolean);
function _isGlossaryOpener(line) {
  const opener = line.trim().match(_DIR_OPEN_RE);
  return Boolean(opener) && opener[2].toLowerCase() === 'glossary';
}
function _endOfGlossaryBlock(lines, start) {
  let end = start;
  while (end < lines.length && !_DIRECTIVE_CLOSER_RE.test(lines[end].trim())) end++;
  return end;
}
function _glossaryEntryAt(line, index) {
  const entry = _splitGlossaryEntry(line);
  return entry && { ...entry, index };
}
function _glossaryEntries(lines) {
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    if (!_isGlossaryOpener(lines[i])) continue;
    const end = _endOfGlossaryBlock(lines, i + 1);
    for (const [k, line] of lines.slice(i + 1, end).entries()) entries.push(_glossaryEntryAt(line, i + 1 + k));
    i = end;
  }
  return entries.filter(Boolean);
}
function _closesFence(fence, line) {
  return new RegExp(`^${fence[0] === '`' ? '`' : '~'}{${fence[1]},}$`).test(line);
}
function _fenceOpenedBy(line) {
  const marker = line.match(/^(`{3,}|~{3,})/)[1];
  return [marker[0], marker.length];
}
function _closesDirective(scan, line) {
  if (scan.fence) {
    scan.fence = _closesFence(scan.fence, line) ? null : scan.fence;
    return false;
  }
  if (/^(`{3,}|~{3,})([^\s`~]*)(.*)$/.test(line)) {
    scan.fence = _fenceOpenedBy(line);
    return false;
  }
  if (_DIR_OPEN_RE.test(line)) {
    scan.depth++;
    return false;
  }
  return _DIRECTIVE_CLOSER_RE.test(line) && --scan.depth === 0;
}
function _directiveBody(ls, start) {
  const inner = _numbered([], _sourceLine(ls, start)), scan = { depth: 1, fence: null };
  let i = start;
  for (; i < ls.length; i++) {
    if (_closesDirective(scan, ls[i].trim())) return { inner, next: i + 1, closed: true };
    inner.push(ls[i]);
  }
  return { inner, next: i, closed: false };
}
const _firstLineOf = new WeakMap();
function _numbered(lines, first) {
  _firstLineOf.set(lines, first);
  return lines;
}
const _sourceLine = (ls, i) => _firstLineOf.get(ls) + i;
function _atLine(ctx, line, render) {
  const outer = ctx.line;
  ctx.line = line;
  try {
    return render();
  } finally {
    ctx.line = outer;
  }
}
const _warningText = (ctx, key, params) => i18nText(ctx.messageLang, `warning.${key}`, params);
const _warn = (ctx, line, key, params) => ctx.warnings.push({ line, message: _warningText(ctx, key, params) });
const MAX_NESTING_DEPTH = 50;
function _warnNestingTooDeep(ctx, line) {
  const { warnings } = ctx;
  const message = _warningText(ctx, 'nestingTooDeep', { depth: MAX_NESTING_DEPTH });
  const earlier = warnings.findIndex(w => w.message === message);
  if (earlier >= 0 && warnings[earlier].line <= line) return;
  if (earlier >= 0) warnings.splice(earlier, 1);
  warnings.push({ line, message });
}
function _nestingExceeded(ctx, line) {
  if (ctx.nesting < MAX_NESTING_DEPTH) return false;
  _warnNestingTooDeep(ctx, line);
  return true;
}
function _insideNesting(ctx, render) {
  ctx.nesting++;
  try {
    return render();
  } finally {
    ctx.nesting--;
  }
}
function _sourceLinesAsText(lines) {
  const text = lines.map(l => l.trim()).filter(Boolean).join('\n');
  return text ? `<p>${_escText(text)}</p>` : '';
}
function _firstMatchFrom(re, text) {
  const scan = new RegExp(re.source, re.flags + 'g');
  let searchedFrom = text.length + 1, found = null;
  return position => {
    if (position < searchedFrom || (found && found.index < position)) {
      scan.lastIndex = searchedFrom = position;
      found = scan.exec(text);
    }
    return found;
  };
}
const _lazyPair = (closer, attributesBeforeTheBody, bodyEndsAt = null) => ({ closer, attributesBeforeTheBody, bodyEndsAt });
const _TAG_END = />/;
const _LINE_END = /[\n\r\u2028\u2029]/;
const _INLINE_HTML_KEPT_WHEN_SAFE = /<(?:(svg)\b|(kbd)\b|(span)\b|(ruby)\b|br\s*\/?>)/g;
const _INLINE_HTML_PAIRS = [
  _lazyPair(/<\/svg>/, false),
  _lazyPair(/<\/kbd>/, true, _LINE_END),
  _lazyPair(/<\/span>/, true, _LINE_END),
  _lazyPair(/<\/ruby>/, true, _LINE_END),
];
function _lazyPairBodyStart(candidate, pair, scans) {
  const afterName = candidate.index + candidate[0].length;
  if (!pair.attributesBeforeTheBody) return afterName;
  const tagEnd = scans.get(_TAG_END)(afterName);
  return tagEnd ? tagEnd.index + 1 : -1;
}
function _lazyPairSpan(candidate, pair, scans) {
  if (!pair) return [0, 0, candidate.index + candidate[0].length];
  const bodyStart = _lazyPairBodyStart(candidate, pair, scans);
  const closer = bodyStart < 0 ? null : scans.get(pair.closer)(bodyStart);
  if (!closer) return null;
  const bodyEnd = pair.bodyEndsAt ? scans.get(pair.bodyEndsAt)(bodyStart) : null;
  if (bodyEnd && bodyEnd.index < closer.index) return null;
  return [bodyStart, closer.index, closer.index + closer[0].length];
}
function _firstMatchesFrom(text) {
  const scans = new Map();
  return {
    get: re => {
      if (!scans.has(re)) scans.set(re, _firstMatchFrom(re, text));
      return scans.get(re);
    },
  };
}
function* _lazyPairMatches(text, opener, pairs) {
  const scans = _firstMatchesFrom(text);
  let done = 0;
  for (const candidate of text.matchAll(opener)) {
    const kind = candidate.slice(1).findIndex(group => group !== undefined);
    const pair = kind < 0 ? null : pairs[kind];
    const span = candidate.index < done ? null : _lazyPairSpan(candidate, pair, scans);
    if (!span) continue;
    yield { opener: candidate, end: span[2], whole: text.slice(candidate.index, span[2]), body: text.slice(span[0], span[1]) };
    done = span[2];
  }
}
function _subLazyPairMatches(text, opener, pairs, repl) {
  const out = [];
  let done = 0;
  for (const match of _lazyPairMatches(text, opener, pairs)) {
    out.push(text.slice(done, match.opener.index), repl(match));
    done = match.end;
  }
  out.push(text.slice(done));
  return out.join('');
}
function _subLazyPairs(text, opener, pairs, repl) {
  return _subLazyPairMatches(text, opener, pairs, match => repl(match.whole, match.body));
}
const _ATTR_SPECIALS = /[&<>"']/;
const _TEXT_SPECIALS = /[&<>]/;
const _escapedAttr = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const _escapedText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _escapedDocText = s => s.replace(/&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _whenAny = (specials, escape) => s => {
  const text = String(s);
  return specials.test(text) ? escape(text) : text;
};
const _escAttr = _whenAny(_ATTR_SPECIALS, _escapedAttr);
const _escText = _whenAny(_TEXT_SPECIALS, _escapedText);
const _escDocText = _whenAny(_TEXT_SPECIALS, _escapedDocText);
const _HTML5_NAMED_REFERENCES = {
  Aacute: 'Á', aacute: 'á', Abreve: 'Ă', abreve: 'ă', ac: '∾', acd: '∿', acE: '∾\u0333', Acirc: 'Â', acirc: 'â', acute: '´', Acy: 'А',
  acy: 'а', AElig: 'Æ', aelig: 'æ', af: '\u2061', Afr: '𝔄', afr: '𝔞', Agrave: 'À', agrave: 'à', alefsym: 'ℵ', aleph: 'ℵ', Alpha: 'Α',
  alpha: 'α', Amacr: 'Ā', amacr: 'ā', amalg: '⨿', AMP: '&', amp: '&', And: '⩓', and: '∧', andand: '⩕', andd: '⩜', andslope: '⩘', andv: '⩚',
  ang: '∠', ange: '⦤', angle: '∠', angmsd: '∡', angmsdaa: '⦨', angmsdab: '⦩', angmsdac: '⦪', angmsdad: '⦫', angmsdae: '⦬', angmsdaf: '⦭',
  angmsdag: '⦮', angmsdah: '⦯', angrt: '∟', angrtvb: '⊾', angrtvbd: '⦝', angsph: '∢', angst: 'Å', angzarr: '⍼', Aogon: 'Ą', aogon: 'ą',
  Aopf: '𝔸', aopf: '𝕒', ap: '≈', apacir: '⩯', apE: '⩰', ape: '≊', apid: '≋', apos: '\'', ApplyFunction: '\u2061', approx: '≈',
  approxeq: '≊', Aring: 'Å', aring: 'å', Ascr: '𝒜', ascr: '𝒶', Assign: '≔', ast: '*', asymp: '≈', asympeq: '≍', Atilde: 'Ã', atilde: 'ã',
  Auml: 'Ä', auml: 'ä', awconint: '∳', awint: '⨑', backcong: '≌', backepsilon: '϶', backprime: '‵', backsim: '∽', backsimeq: '⋍',
  Backslash: '∖', Barv: '⫧', barvee: '⊽', Barwed: '⌆', barwed: '⌅', barwedge: '⌅', bbrk: '⎵', bbrktbrk: '⎶', bcong: '≌', Bcy: 'Б',
  bcy: 'б', bdquo: '„', becaus: '∵', Because: '∵', because: '∵', bemptyv: '⦰', bepsi: '϶', bernou: 'ℬ', Bernoullis: 'ℬ', Beta: 'Β',
  beta: 'β', beth: 'ℶ', between: '≬', Bfr: '𝔅', bfr: '𝔟', bigcap: '⋂', bigcirc: '◯', bigcup: '⋃', bigodot: '⨀', bigoplus: '⨁',
  bigotimes: '⨂', bigsqcup: '⨆', bigstar: '★', bigtriangledown: '▽', bigtriangleup: '△', biguplus: '⨄', bigvee: '⋁', bigwedge: '⋀',
  bkarow: '⤍', blacklozenge: '⧫', blacksquare: '▪', blacktriangle: '▴', blacktriangledown: '▾', blacktriangleleft: '◂',
  blacktriangleright: '▸', blank: '␣', blk12: '▒', blk14: '░', blk34: '▓', block: '█', bne: '=\u20e5', bnequiv: '≡\u20e5', bNot: '⫭',
  bnot: '⌐', Bopf: '𝔹', bopf: '𝕓', bot: '⊥', bottom: '⊥', bowtie: '⋈', boxbox: '⧉', boxDL: '╗', boxDl: '╖', boxdL: '╕', boxdl: '┐',
  boxDR: '╔', boxDr: '╓', boxdR: '╒', boxdr: '┌', boxH: '═', boxh: '─', boxHD: '╦', boxHd: '╤', boxhD: '╥', boxhd: '┬', boxHU: '╩',
  boxHu: '╧', boxhU: '╨', boxhu: '┴', boxminus: '⊟', boxplus: '⊞', boxtimes: '⊠', boxUL: '╝', boxUl: '╜', boxuL: '╛', boxul: '┘',
  boxUR: '╚', boxUr: '╙', boxuR: '╘', boxur: '└', boxV: '║', boxv: '│', boxVH: '╬', boxVh: '╫', boxvH: '╪', boxvh: '┼', boxVL: '╣',
  boxVl: '╢', boxvL: '╡', boxvl: '┤', boxVR: '╠', boxVr: '╟', boxvR: '╞', boxvr: '├', bprime: '‵', Breve: '˘', breve: '˘', brvbar: '¦',
  Bscr: 'ℬ', bscr: '𝒷', bsemi: '⁏', bsim: '∽', bsime: '⋍', bsol: '\\', bsolb: '⧅', bsolhsub: '⟈', bull: '•', bullet: '•', bump: '≎',
  bumpE: '⪮', bumpe: '≏', Bumpeq: '≎', bumpeq: '≏', Cacute: 'Ć', cacute: 'ć', Cap: '⋒', cap: '∩', capand: '⩄', capbrcup: '⩉', capcap: '⩋',
  capcup: '⩇', capdot: '⩀', CapitalDifferentialD: 'ⅅ', caps: '∩\ufe00', caret: '⁁', caron: 'ˇ', Cayleys: 'ℭ', ccaps: '⩍', Ccaron: 'Č',
  ccaron: 'č', Ccedil: 'Ç', ccedil: 'ç', Ccirc: 'Ĉ', ccirc: 'ĉ', Cconint: '∰', ccups: '⩌', ccupssm: '⩐', Cdot: 'Ċ', cdot: 'ċ', cedil: '¸',
  Cedilla: '¸', cemptyv: '⦲', cent: '¢', CenterDot: '·', centerdot: '·', Cfr: 'ℭ', cfr: '𝔠', CHcy: 'Ч', chcy: 'ч', check: '✓',
  checkmark: '✓', Chi: 'Χ', chi: 'χ', cir: '○', circ: 'ˆ', circeq: '≗', circlearrowleft: '↺', circlearrowright: '↻', circledast: '⊛',
  circledcirc: '⊚', circleddash: '⊝', CircleDot: '⊙', circledR: '®', circledS: 'Ⓢ', CircleMinus: '⊖', CirclePlus: '⊕', CircleTimes: '⊗',
  cirE: '⧃', cire: '≗', cirfnint: '⨐', cirmid: '⫯', cirscir: '⧂', ClockwiseContourIntegral: '∲', CloseCurlyDoubleQuote: '”',
  CloseCurlyQuote: '’', clubs: '♣', clubsuit: '♣', Colon: '∷', colon: ':', Colone: '⩴', colone: '≔', coloneq: '≔', comma: ',', commat: '@',
  comp: '∁', compfn: '∘', complement: '∁', complexes: 'ℂ', cong: '≅', congdot: '⩭', Congruent: '≡', Conint: '∯', conint: '∮',
  ContourIntegral: '∮', Copf: 'ℂ', copf: '𝕔', coprod: '∐', Coproduct: '∐', COPY: '©', copy: '©', copysr: '℗',
  CounterClockwiseContourIntegral: '∳', crarr: '↵', Cross: '⨯', cross: '✗', Cscr: '𝒞', cscr: '𝒸', csub: '⫏', csube: '⫑', csup: '⫐',
  csupe: '⫒', ctdot: '⋯', cudarrl: '⤸', cudarrr: '⤵', cuepr: '⋞', cuesc: '⋟', cularr: '↶', cularrp: '⤽', Cup: '⋓', cup: '∪', cupbrcap: '⩈',
  CupCap: '≍', cupcap: '⩆', cupcup: '⩊', cupdot: '⊍', cupor: '⩅', cups: '∪\ufe00', curarr: '↷', curarrm: '⤼', curlyeqprec: '⋞',
  curlyeqsucc: '⋟', curlyvee: '⋎', curlywedge: '⋏', curren: '¤', curvearrowleft: '↶', curvearrowright: '↷', cuvee: '⋎', cuwed: '⋏',
  cwconint: '∲', cwint: '∱', cylcty: '⌭', Dagger: '‡', dagger: '†', daleth: 'ℸ', Darr: '↡', dArr: '⇓', darr: '↓', dash: '‐', Dashv: '⫤',
  dashv: '⊣', dbkarow: '⤏', dblac: '˝', Dcaron: 'Ď', dcaron: 'ď', Dcy: 'Д', dcy: 'д', DD: 'ⅅ', dd: 'ⅆ', ddagger: '‡', ddarr: '⇊',
  DDotrahd: '⤑', ddotseq: '⩷', deg: '°', Del: '∇', Delta: 'Δ', delta: 'δ', demptyv: '⦱', dfisht: '⥿', Dfr: '𝔇', dfr: '𝔡', dHar: '⥥',
  dharl: '⇃', dharr: '⇂', DiacriticalAcute: '´', DiacriticalDot: '˙', DiacriticalDoubleAcute: '˝', DiacriticalGrave: '`',
  DiacriticalTilde: '˜', diam: '⋄', Diamond: '⋄', diamond: '⋄', diamondsuit: '♦', diams: '♦', die: '¨', DifferentialD: 'ⅆ', digamma: 'ϝ',
  disin: '⋲', div: '÷', divide: '÷', divideontimes: '⋇', divonx: '⋇', DJcy: 'Ђ', djcy: 'ђ', dlcorn: '⌞', dlcrop: '⌍', dollar: '$',
  Dopf: '𝔻', dopf: '𝕕', Dot: '¨', dot: '˙', DotDot: '\u20dc', doteq: '≐', doteqdot: '≑', DotEqual: '≐', dotminus: '∸', dotplus: '∔',
  dotsquare: '⊡', doublebarwedge: '⌆', DoubleContourIntegral: '∯', DoubleDot: '¨', DoubleDownArrow: '⇓', DoubleLeftArrow: '⇐',
  DoubleLeftRightArrow: '⇔', DoubleLeftTee: '⫤', DoubleLongLeftArrow: '⟸', DoubleLongLeftRightArrow: '⟺', DoubleLongRightArrow: '⟹',
  DoubleRightArrow: '⇒', DoubleRightTee: '⊨', DoubleUpArrow: '⇑', DoubleUpDownArrow: '⇕', DoubleVerticalBar: '∥', DownArrow: '↓',
  Downarrow: '⇓', downarrow: '↓', DownArrowBar: '⤓', DownArrowUpArrow: '⇵', DownBreve: '\u0311', downdownarrows: '⇊', downharpoonleft: '⇃',
  downharpoonright: '⇂', DownLeftRightVector: '⥐', DownLeftTeeVector: '⥞', DownLeftVector: '↽', DownLeftVectorBar: '⥖',
  DownRightTeeVector: '⥟', DownRightVector: '⇁', DownRightVectorBar: '⥗', DownTee: '⊤', DownTeeArrow: '↧', drbkarow: '⤐', drcorn: '⌟',
  drcrop: '⌌', Dscr: '𝒟', dscr: '𝒹', DScy: 'Ѕ', dscy: 'ѕ', dsol: '⧶', Dstrok: 'Đ', dstrok: 'đ', dtdot: '⋱', dtri: '▿', dtrif: '▾',
  duarr: '⇵', duhar: '⥯', dwangle: '⦦', DZcy: 'Џ', dzcy: 'џ', dzigrarr: '⟿', Eacute: 'É', eacute: 'é', easter: '⩮', Ecaron: 'Ě',
  ecaron: 'ě', ecir: '≖', Ecirc: 'Ê', ecirc: 'ê', ecolon: '≕', Ecy: 'Э', ecy: 'э', eDDot: '⩷', Edot: 'Ė', eDot: '≑', edot: 'ė', ee: 'ⅇ',
  efDot: '≒', Efr: '𝔈', efr: '𝔢', eg: '⪚', Egrave: 'È', egrave: 'è', egs: '⪖', egsdot: '⪘', el: '⪙', Element: '∈', elinters: '⏧', ell: 'ℓ',
  els: '⪕', elsdot: '⪗', Emacr: 'Ē', emacr: 'ē', empty: '∅', emptyset: '∅', EmptySmallSquare: '◻', emptyv: '∅', EmptyVerySmallSquare: '▫',
  emsp: '\u2003', emsp13: '\u2004', emsp14: '\u2005', ENG: 'Ŋ', eng: 'ŋ', ensp: '\u2002', Eogon: 'Ę', eogon: 'ę', Eopf: '𝔼', eopf: '𝕖',
  epar: '⋕', eparsl: '⧣', eplus: '⩱', epsi: 'ε', Epsilon: 'Ε', epsilon: 'ε', epsiv: 'ϵ', eqcirc: '≖', eqcolon: '≕', eqsim: '≂',
  eqslantgtr: '⪖', eqslantless: '⪕', Equal: '⩵', equals: '=', EqualTilde: '≂', equest: '≟', Equilibrium: '⇌', equiv: '≡', equivDD: '⩸',
  eqvparsl: '⧥', erarr: '⥱', erDot: '≓', Escr: 'ℰ', escr: 'ℯ', esdot: '≐', Esim: '⩳', esim: '≂', Eta: 'Η', eta: 'η', ETH: 'Ð', eth: 'ð',
  Euml: 'Ë', euml: 'ë', euro: '€', excl: '!', exist: '∃', Exists: '∃', expectation: 'ℰ', ExponentialE: 'ⅇ', exponentiale: 'ⅇ',
  fallingdotseq: '≒', Fcy: 'Ф', fcy: 'ф', female: '♀', ffilig: 'ﬃ', fflig: 'ﬀ', ffllig: 'ﬄ', Ffr: '𝔉', ffr: '𝔣', filig: 'ﬁ',
  FilledSmallSquare: '◼', FilledVerySmallSquare: '▪', fjlig: 'fj', flat: '♭', fllig: 'ﬂ', fltns: '▱', fnof: 'ƒ', Fopf: '𝔽', fopf: '𝕗',
  ForAll: '∀', forall: '∀', fork: '⋔', forkv: '⫙', Fouriertrf: 'ℱ', fpartint: '⨍', frac12: '½', frac13: '⅓', frac14: '¼', frac15: '⅕',
  frac16: '⅙', frac18: '⅛', frac23: '⅔', frac25: '⅖', frac34: '¾', frac35: '⅗', frac38: '⅜', frac45: '⅘', frac56: '⅚', frac58: '⅝',
  frac78: '⅞', frasl: '⁄', frown: '⌢', Fscr: 'ℱ', fscr: '𝒻', gacute: 'ǵ', Gamma: 'Γ', gamma: 'γ', Gammad: 'Ϝ', gammad: 'ϝ', gap: '⪆',
  Gbreve: 'Ğ', gbreve: 'ğ', Gcedil: 'Ģ', Gcirc: 'Ĝ', gcirc: 'ĝ', Gcy: 'Г', gcy: 'г', Gdot: 'Ġ', gdot: 'ġ', gE: '≧', ge: '≥', gEl: '⪌',
  gel: '⋛', geq: '≥', geqq: '≧', geqslant: '⩾', ges: '⩾', gescc: '⪩', gesdot: '⪀', gesdoto: '⪂', gesdotol: '⪄', gesl: '⋛\ufe00',
  gesles: '⪔', Gfr: '𝔊', gfr: '𝔤', Gg: '⋙', gg: '≫', ggg: '⋙', gimel: 'ℷ', GJcy: 'Ѓ', gjcy: 'ѓ', gl: '≷', gla: '⪥', glE: '⪒', glj: '⪤',
  gnap: '⪊', gnapprox: '⪊', gnE: '≩', gne: '⪈', gneq: '⪈', gneqq: '≩', gnsim: '⋧', Gopf: '𝔾', gopf: '𝕘', grave: '`', GreaterEqual: '≥',
  GreaterEqualLess: '⋛', GreaterFullEqual: '≧', GreaterGreater: '⪢', GreaterLess: '≷', GreaterSlantEqual: '⩾', GreaterTilde: '≳',
  Gscr: '𝒢', gscr: 'ℊ', gsim: '≳', gsime: '⪎', gsiml: '⪐', GT: '>', Gt: '≫', gt: '>', gtcc: '⪧', gtcir: '⩺', gtdot: '⋗', gtlPar: '⦕',
  gtquest: '⩼', gtrapprox: '⪆', gtrarr: '⥸', gtrdot: '⋗', gtreqless: '⋛', gtreqqless: '⪌', gtrless: '≷', gtrsim: '≳', gvertneqq: '≩\ufe00',
  gvnE: '≩\ufe00', Hacek: 'ˇ', hairsp: '\u200a', half: '½', hamilt: 'ℋ', HARDcy: 'Ъ', hardcy: 'ъ', hArr: '⇔', harr: '↔', harrcir: '⥈',
  harrw: '↭', Hat: '^', hbar: 'ℏ', Hcirc: 'Ĥ', hcirc: 'ĥ', hearts: '♥', heartsuit: '♥', hellip: '…', hercon: '⊹', Hfr: 'ℌ', hfr: '𝔥',
  HilbertSpace: 'ℋ', hksearow: '⤥', hkswarow: '⤦', hoarr: '⇿', homtht: '∻', hookleftarrow: '↩', hookrightarrow: '↪', Hopf: 'ℍ', hopf: '𝕙',
  horbar: '―', HorizontalLine: '─', Hscr: 'ℋ', hscr: '𝒽', hslash: 'ℏ', Hstrok: 'Ħ', hstrok: 'ħ', HumpDownHump: '≎', HumpEqual: '≏',
  hybull: '⁃', hyphen: '‐', Iacute: 'Í', iacute: 'í', ic: '\u2063', Icirc: 'Î', icirc: 'î', Icy: 'И', icy: 'и', Idot: 'İ', IEcy: 'Е',
  iecy: 'е', iexcl: '¡', iff: '⇔', Ifr: 'ℑ', ifr: '𝔦', Igrave: 'Ì', igrave: 'ì', ii: 'ⅈ', iiiint: '⨌', iiint: '∭', iinfin: '⧜', iiota: '℩',
  IJlig: 'Ĳ', ijlig: 'ĳ', Im: 'ℑ', Imacr: 'Ī', imacr: 'ī', image: 'ℑ', ImaginaryI: 'ⅈ', imagline: 'ℐ', imagpart: 'ℑ', imath: 'ı',
  imof: '⊷', imped: 'Ƶ', Implies: '⇒', in: '∈', incare: '℅', infin: '∞', infintie: '⧝', inodot: 'ı', Int: '∬', int: '∫', intcal: '⊺',
  integers: 'ℤ', Integral: '∫', intercal: '⊺', Intersection: '⋂', intlarhk: '⨗', intprod: '⨼', InvisibleComma: '\u2063',
  InvisibleTimes: '\u2062', IOcy: 'Ё', iocy: 'ё', Iogon: 'Į', iogon: 'į', Iopf: '𝕀', iopf: '𝕚', Iota: 'Ι', iota: 'ι', iprod: '⨼',
  iquest: '¿', Iscr: 'ℐ', iscr: '𝒾', isin: '∈', isindot: '⋵', isinE: '⋹', isins: '⋴', isinsv: '⋳', isinv: '∈', it: '\u2062', Itilde: 'Ĩ',
  itilde: 'ĩ', Iukcy: 'І', iukcy: 'і', Iuml: 'Ï', iuml: 'ï', Jcirc: 'Ĵ', jcirc: 'ĵ', Jcy: 'Й', jcy: 'й', Jfr: '𝔍', jfr: '𝔧', jmath: 'ȷ',
  Jopf: '𝕁', jopf: '𝕛', Jscr: '𝒥', jscr: '𝒿', Jsercy: 'Ј', jsercy: 'ј', Jukcy: 'Є', jukcy: 'є', Kappa: 'Κ', kappa: 'κ', kappav: 'ϰ',
  Kcedil: 'Ķ', kcedil: 'ķ', Kcy: 'К', kcy: 'к', Kfr: '𝔎', kfr: '𝔨', kgreen: 'ĸ', KHcy: 'Х', khcy: 'х', KJcy: 'Ќ', kjcy: 'ќ', Kopf: '𝕂',
  kopf: '𝕜', Kscr: '𝒦', kscr: '𝓀', lAarr: '⇚', Lacute: 'Ĺ', lacute: 'ĺ', laemptyv: '⦴', lagran: 'ℒ', Lambda: 'Λ', lambda: 'λ', Lang: '⟪',
  lang: '⟨', langd: '⦑', langle: '⟨', lap: '⪅', Laplacetrf: 'ℒ', laquo: '«', Larr: '↞', lArr: '⇐', larr: '←', larrb: '⇤', larrbfs: '⤟',
  larrfs: '⤝', larrhk: '↩', larrlp: '↫', larrpl: '⤹', larrsim: '⥳', larrtl: '↢', lat: '⪫', lAtail: '⤛', latail: '⤙', late: '⪭',
  lates: '⪭\ufe00', lBarr: '⤎', lbarr: '⤌', lbbrk: '❲', lbrace: '{', lbrack: '[', lbrke: '⦋', lbrksld: '⦏', lbrkslu: '⦍', Lcaron: 'Ľ',
  lcaron: 'ľ', Lcedil: 'Ļ', lcedil: 'ļ', lceil: '⌈', lcub: '{', Lcy: 'Л', lcy: 'л', ldca: '⤶', ldquo: '“', ldquor: '„', ldrdhar: '⥧',
  ldrushar: '⥋', ldsh: '↲', lE: '≦', le: '≤', LeftAngleBracket: '⟨', LeftArrow: '←', Leftarrow: '⇐', leftarrow: '←', LeftArrowBar: '⇤',
  LeftArrowRightArrow: '⇆', leftarrowtail: '↢', LeftCeiling: '⌈', LeftDoubleBracket: '⟦', LeftDownTeeVector: '⥡', LeftDownVector: '⇃',
  LeftDownVectorBar: '⥙', LeftFloor: '⌊', leftharpoondown: '↽', leftharpoonup: '↼', leftleftarrows: '⇇', LeftRightArrow: '↔',
  Leftrightarrow: '⇔', leftrightarrow: '↔', leftrightarrows: '⇆', leftrightharpoons: '⇋', leftrightsquigarrow: '↭', LeftRightVector: '⥎',
  LeftTee: '⊣', LeftTeeArrow: '↤', LeftTeeVector: '⥚', leftthreetimes: '⋋', LeftTriangle: '⊲', LeftTriangleBar: '⧏',
  LeftTriangleEqual: '⊴', LeftUpDownVector: '⥑', LeftUpTeeVector: '⥠', LeftUpVector: '↿', LeftUpVectorBar: '⥘', LeftVector: '↼',
  LeftVectorBar: '⥒', lEg: '⪋', leg: '⋚', leq: '≤', leqq: '≦', leqslant: '⩽', les: '⩽', lescc: '⪨', lesdot: '⩿', lesdoto: '⪁',
  lesdotor: '⪃', lesg: '⋚\ufe00', lesges: '⪓', lessapprox: '⪅', lessdot: '⋖', lesseqgtr: '⋚', lesseqqgtr: '⪋', LessEqualGreater: '⋚',
  LessFullEqual: '≦', LessGreater: '≶', lessgtr: '≶', LessLess: '⪡', lesssim: '≲', LessSlantEqual: '⩽', LessTilde: '≲', lfisht: '⥼',
  lfloor: '⌊', Lfr: '𝔏', lfr: '𝔩', lg: '≶', lgE: '⪑', lHar: '⥢', lhard: '↽', lharu: '↼', lharul: '⥪', lhblk: '▄', LJcy: 'Љ', ljcy: 'љ',
  Ll: '⋘', ll: '≪', llarr: '⇇', llcorner: '⌞', Lleftarrow: '⇚', llhard: '⥫', lltri: '◺', Lmidot: 'Ŀ', lmidot: 'ŀ', lmoust: '⎰',
  lmoustache: '⎰', lnap: '⪉', lnapprox: '⪉', lnE: '≨', lne: '⪇', lneq: '⪇', lneqq: '≨', lnsim: '⋦', loang: '⟬', loarr: '⇽', lobrk: '⟦',
  LongLeftArrow: '⟵', Longleftarrow: '⟸', longleftarrow: '⟵', LongLeftRightArrow: '⟷', Longleftrightarrow: '⟺', longleftrightarrow: '⟷',
  longmapsto: '⟼', LongRightArrow: '⟶', Longrightarrow: '⟹', longrightarrow: '⟶', looparrowleft: '↫', looparrowright: '↬', lopar: '⦅',
  Lopf: '𝕃', lopf: '𝕝', loplus: '⨭', lotimes: '⨴', lowast: '∗', lowbar: '_', LowerLeftArrow: '↙', LowerRightArrow: '↘', loz: '◊',
  lozenge: '◊', lozf: '⧫', lpar: '(', lparlt: '⦓', lrarr: '⇆', lrcorner: '⌟', lrhar: '⇋', lrhard: '⥭', lrm: '\u200e', lrtri: '⊿',
  lsaquo: '‹', Lscr: 'ℒ', lscr: '𝓁', Lsh: '↰', lsh: '↰', lsim: '≲', lsime: '⪍', lsimg: '⪏', lsqb: '[', lsquo: '‘', lsquor: '‚',
  Lstrok: 'Ł', lstrok: 'ł', LT: '<', Lt: '≪', lt: '<', ltcc: '⪦', ltcir: '⩹', ltdot: '⋖', lthree: '⋋', ltimes: '⋉', ltlarr: '⥶',
  ltquest: '⩻', ltri: '◃', ltrie: '⊴', ltrif: '◂', ltrPar: '⦖', lurdshar: '⥊', luruhar: '⥦', lvertneqq: '≨\ufe00', lvnE: '≨\ufe00',
  macr: '¯', male: '♂', malt: '✠', maltese: '✠', Map: '⤅', map: '↦', mapsto: '↦', mapstodown: '↧', mapstoleft: '↤', mapstoup: '↥',
  marker: '▮', mcomma: '⨩', Mcy: 'М', mcy: 'м', mdash: '—', mDDot: '∺', measuredangle: '∡', MediumSpace: '\u205f', Mellintrf: 'ℳ',
  Mfr: '𝔐', mfr: '𝔪', mho: '℧', micro: 'µ', mid: '∣', midast: '*', midcir: '⫰', middot: '·', minus: '−', minusb: '⊟', minusd: '∸',
  minusdu: '⨪', MinusPlus: '∓', mlcp: '⫛', mldr: '…', mnplus: '∓', models: '⊧', Mopf: '𝕄', mopf: '𝕞', mp: '∓', Mscr: 'ℳ', mscr: '𝓂',
  mstpos: '∾', Mu: 'Μ', mu: 'μ', multimap: '⊸', mumap: '⊸', nabla: '∇', Nacute: 'Ń', nacute: 'ń', nang: '∠\u20d2', nap: '≉',
  napE: '⩰\u0338', napid: '≋\u0338', napos: 'ŉ', napprox: '≉', natur: '♮', natural: '♮', naturals: 'ℕ', nbsp: '\u00a0', nbump: '≎\u0338',
  nbumpe: '≏\u0338', ncap: '⩃', Ncaron: 'Ň', ncaron: 'ň', Ncedil: 'Ņ', ncedil: 'ņ', ncong: '≇', ncongdot: '⩭\u0338', ncup: '⩂', Ncy: 'Н',
  ncy: 'н', ndash: '–', ne: '≠', nearhk: '⤤', neArr: '⇗', nearr: '↗', nearrow: '↗', nedot: '≐\u0338', NegativeMediumSpace: '\u200b',
  NegativeThickSpace: '\u200b', NegativeThinSpace: '\u200b', NegativeVeryThinSpace: '\u200b', nequiv: '≢', nesear: '⤨', nesim: '≂\u0338',
  NestedGreaterGreater: '≫', NestedLessLess: '≪', NewLine: '\u000a', nexist: '∄', nexists: '∄', Nfr: '𝔑', nfr: '𝔫', ngE: '≧\u0338',
  nge: '≱', ngeq: '≱', ngeqq: '≧\u0338', ngeqslant: '⩾\u0338', nges: '⩾\u0338', nGg: '⋙\u0338', ngsim: '≵', nGt: '≫\u20d2', ngt: '≯',
  ngtr: '≯', nGtv: '≫\u0338', nhArr: '⇎', nharr: '↮', nhpar: '⫲', ni: '∋', nis: '⋼', nisd: '⋺', niv: '∋', NJcy: 'Њ', njcy: 'њ', nlArr: '⇍',
  nlarr: '↚', nldr: '‥', nlE: '≦\u0338', nle: '≰', nLeftarrow: '⇍', nleftarrow: '↚', nLeftrightarrow: '⇎', nleftrightarrow: '↮', nleq: '≰',
  nleqq: '≦\u0338', nleqslant: '⩽\u0338', nles: '⩽\u0338', nless: '≮', nLl: '⋘\u0338', nlsim: '≴', nLt: '≪\u20d2', nlt: '≮', nltri: '⋪',
  nltrie: '⋬', nLtv: '≪\u0338', nmid: '∤', NoBreak: '\u2060', NonBreakingSpace: '\u00a0', Nopf: 'ℕ', nopf: '𝕟', Not: '⫬', not: '¬',
  NotCongruent: '≢', NotCupCap: '≭', NotDoubleVerticalBar: '∦', NotElement: '∉', NotEqual: '≠', NotEqualTilde: '≂\u0338', NotExists: '∄',
  NotGreater: '≯', NotGreaterEqual: '≱', NotGreaterFullEqual: '≧\u0338', NotGreaterGreater: '≫\u0338', NotGreaterLess: '≹',
  NotGreaterSlantEqual: '⩾\u0338', NotGreaterTilde: '≵', NotHumpDownHump: '≎\u0338', NotHumpEqual: '≏\u0338', notin: '∉',
  notindot: '⋵\u0338', notinE: '⋹\u0338', notinva: '∉', notinvb: '⋷', notinvc: '⋶', NotLeftTriangle: '⋪', NotLeftTriangleBar: '⧏\u0338',
  NotLeftTriangleEqual: '⋬', NotLess: '≮', NotLessEqual: '≰', NotLessGreater: '≸', NotLessLess: '≪\u0338', NotLessSlantEqual: '⩽\u0338',
  NotLessTilde: '≴', NotNestedGreaterGreater: '⪢\u0338', NotNestedLessLess: '⪡\u0338', notni: '∌', notniva: '∌', notnivb: '⋾',
  notnivc: '⋽', NotPrecedes: '⊀', NotPrecedesEqual: '⪯\u0338', NotPrecedesSlantEqual: '⋠', NotReverseElement: '∌', NotRightTriangle: '⋫',
  NotRightTriangleBar: '⧐\u0338', NotRightTriangleEqual: '⋭', NotSquareSubset: '⊏\u0338', NotSquareSubsetEqual: '⋢',
  NotSquareSuperset: '⊐\u0338', NotSquareSupersetEqual: '⋣', NotSubset: '⊂\u20d2', NotSubsetEqual: '⊈', NotSucceeds: '⊁',
  NotSucceedsEqual: '⪰\u0338', NotSucceedsSlantEqual: '⋡', NotSucceedsTilde: '≿\u0338', NotSuperset: '⊃\u20d2', NotSupersetEqual: '⊉',
  NotTilde: '≁', NotTildeEqual: '≄', NotTildeFullEqual: '≇', NotTildeTilde: '≉', NotVerticalBar: '∤', npar: '∦', nparallel: '∦',
  nparsl: '⫽\u20e5', npart: '∂\u0338', npolint: '⨔', npr: '⊀', nprcue: '⋠', npre: '⪯\u0338', nprec: '⊀', npreceq: '⪯\u0338', nrArr: '⇏',
  nrarr: '↛', nrarrc: '⤳\u0338', nrarrw: '↝\u0338', nRightarrow: '⇏', nrightarrow: '↛', nrtri: '⋫', nrtrie: '⋭', nsc: '⊁', nsccue: '⋡',
  nsce: '⪰\u0338', Nscr: '𝒩', nscr: '𝓃', nshortmid: '∤', nshortparallel: '∦', nsim: '≁', nsime: '≄', nsimeq: '≄', nsmid: '∤', nspar: '∦',
  nsqsube: '⋢', nsqsupe: '⋣', nsub: '⊄', nsubE: '⫅\u0338', nsube: '⊈', nsubset: '⊂\u20d2', nsubseteq: '⊈', nsubseteqq: '⫅\u0338',
  nsucc: '⊁', nsucceq: '⪰\u0338', nsup: '⊅', nsupE: '⫆\u0338', nsupe: '⊉', nsupset: '⊃\u20d2', nsupseteq: '⊉', nsupseteqq: '⫆\u0338',
  ntgl: '≹', Ntilde: 'Ñ', ntilde: 'ñ', ntlg: '≸', ntriangleleft: '⋪', ntrianglelefteq: '⋬', ntriangleright: '⋫', ntrianglerighteq: '⋭',
  Nu: 'Ν', nu: 'ν', num: '#', numero: '№', numsp: '\u2007', nvap: '≍\u20d2', nVDash: '⊯', nVdash: '⊮', nvDash: '⊭', nvdash: '⊬',
  nvge: '≥\u20d2', nvgt: '>\u20d2', nvHarr: '⤄', nvinfin: '⧞', nvlArr: '⤂', nvle: '≤\u20d2', nvlt: '<\u20d2', nvltrie: '⊴\u20d2',
  nvrArr: '⤃', nvrtrie: '⊵\u20d2', nvsim: '∼\u20d2', nwarhk: '⤣', nwArr: '⇖', nwarr: '↖', nwarrow: '↖', nwnear: '⤧', Oacute: 'Ó',
  oacute: 'ó', oast: '⊛', ocir: '⊚', Ocirc: 'Ô', ocirc: 'ô', Ocy: 'О', ocy: 'о', odash: '⊝', Odblac: 'Ő', odblac: 'ő', odiv: '⨸',
  odot: '⊙', odsold: '⦼', OElig: 'Œ', oelig: 'œ', ofcir: '⦿', Ofr: '𝔒', ofr: '𝔬', ogon: '˛', Ograve: 'Ò', ograve: 'ò', ogt: '⧁',
  ohbar: '⦵', ohm: 'Ω', oint: '∮', olarr: '↺', olcir: '⦾', olcross: '⦻', oline: '‾', olt: '⧀', Omacr: 'Ō', omacr: 'ō', Omega: 'Ω',
  omega: 'ω', Omicron: 'Ο', omicron: 'ο', omid: '⦶', ominus: '⊖', Oopf: '𝕆', oopf: '𝕠', opar: '⦷', OpenCurlyDoubleQuote: '“',
  OpenCurlyQuote: '‘', operp: '⦹', oplus: '⊕', Or: '⩔', or: '∨', orarr: '↻', ord: '⩝', order: 'ℴ', orderof: 'ℴ', ordf: 'ª', ordm: 'º',
  origof: '⊶', oror: '⩖', orslope: '⩗', orv: '⩛', oS: 'Ⓢ', Oscr: '𝒪', oscr: 'ℴ', Oslash: 'Ø', oslash: 'ø', osol: '⊘', Otilde: 'Õ',
  otilde: 'õ', Otimes: '⨷', otimes: '⊗', otimesas: '⨶', Ouml: 'Ö', ouml: 'ö', ovbar: '⌽', OverBar: '‾', OverBrace: '⏞', OverBracket: '⎴',
  OverParenthesis: '⏜', par: '∥', para: '¶', parallel: '∥', parsim: '⫳', parsl: '⫽', part: '∂', PartialD: '∂', Pcy: 'П', pcy: 'п',
  percnt: '%', period: '.', permil: '‰', perp: '⊥', pertenk: '‱', Pfr: '𝔓', pfr: '𝔭', Phi: 'Φ', phi: 'φ', phiv: 'ϕ', phmmat: 'ℳ',
  phone: '☎', Pi: 'Π', pi: 'π', pitchfork: '⋔', piv: 'ϖ', planck: 'ℏ', planckh: 'ℎ', plankv: 'ℏ', plus: '+', plusacir: '⨣', plusb: '⊞',
  pluscir: '⨢', plusdo: '∔', plusdu: '⨥', pluse: '⩲', PlusMinus: '±', plusmn: '±', plussim: '⨦', plustwo: '⨧', pm: '±', Poincareplane: 'ℌ',
  pointint: '⨕', Popf: 'ℙ', popf: '𝕡', pound: '£', Pr: '⪻', pr: '≺', prap: '⪷', prcue: '≼', prE: '⪳', pre: '⪯', prec: '≺', precapprox: '⪷',
  preccurlyeq: '≼', Precedes: '≺', PrecedesEqual: '⪯', PrecedesSlantEqual: '≼', PrecedesTilde: '≾', preceq: '⪯', precnapprox: '⪹',
  precneqq: '⪵', precnsim: '⋨', precsim: '≾', Prime: '″', prime: '′', primes: 'ℙ', prnap: '⪹', prnE: '⪵', prnsim: '⋨', prod: '∏',
  Product: '∏', profalar: '⌮', profline: '⌒', profsurf: '⌓', prop: '∝', Proportion: '∷', Proportional: '∝', propto: '∝', prsim: '≾',
  prurel: '⊰', Pscr: '𝒫', pscr: '𝓅', Psi: 'Ψ', psi: 'ψ', puncsp: '\u2008', Qfr: '𝔔', qfr: '𝔮', qint: '⨌', Qopf: 'ℚ', qopf: '𝕢',
  qprime: '⁗', Qscr: '𝒬', qscr: '𝓆', quaternions: 'ℍ', quatint: '⨖', quest: '?', questeq: '≟', QUOT: '"', quot: '"', rAarr: '⇛',
  race: '∽\u0331', Racute: 'Ŕ', racute: 'ŕ', radic: '√', raemptyv: '⦳', Rang: '⟫', rang: '⟩', rangd: '⦒', range: '⦥', rangle: '⟩',
  raquo: '»', Rarr: '↠', rArr: '⇒', rarr: '→', rarrap: '⥵', rarrb: '⇥', rarrbfs: '⤠', rarrc: '⤳', rarrfs: '⤞', rarrhk: '↪', rarrlp: '↬',
  rarrpl: '⥅', rarrsim: '⥴', Rarrtl: '⤖', rarrtl: '↣', rarrw: '↝', rAtail: '⤜', ratail: '⤚', ratio: '∶', rationals: 'ℚ', RBarr: '⤐',
  rBarr: '⤏', rbarr: '⤍', rbbrk: '❳', rbrace: '}', rbrack: ']', rbrke: '⦌', rbrksld: '⦎', rbrkslu: '⦐', Rcaron: 'Ř', rcaron: 'ř',
  Rcedil: 'Ŗ', rcedil: 'ŗ', rceil: '⌉', rcub: '}', Rcy: 'Р', rcy: 'р', rdca: '⤷', rdldhar: '⥩', rdquo: '”', rdquor: '”', rdsh: '↳',
  Re: 'ℜ', real: 'ℜ', realine: 'ℛ', realpart: 'ℜ', reals: 'ℝ', rect: '▭', REG: '®', reg: '®', ReverseElement: '∋', ReverseEquilibrium: '⇋',
  ReverseUpEquilibrium: '⥯', rfisht: '⥽', rfloor: '⌋', Rfr: 'ℜ', rfr: '𝔯', rHar: '⥤', rhard: '⇁', rharu: '⇀', rharul: '⥬', Rho: 'Ρ',
  rho: 'ρ', rhov: 'ϱ', RightAngleBracket: '⟩', RightArrow: '→', Rightarrow: '⇒', rightarrow: '→', RightArrowBar: '⇥',
  RightArrowLeftArrow: '⇄', rightarrowtail: '↣', RightCeiling: '⌉', RightDoubleBracket: '⟧', RightDownTeeVector: '⥝', RightDownVector: '⇂',
  RightDownVectorBar: '⥕', RightFloor: '⌋', rightharpoondown: '⇁', rightharpoonup: '⇀', rightleftarrows: '⇄', rightleftharpoons: '⇌',
  rightrightarrows: '⇉', rightsquigarrow: '↝', RightTee: '⊢', RightTeeArrow: '↦', RightTeeVector: '⥛', rightthreetimes: '⋌',
  RightTriangle: '⊳', RightTriangleBar: '⧐', RightTriangleEqual: '⊵', RightUpDownVector: '⥏', RightUpTeeVector: '⥜', RightUpVector: '↾',
  RightUpVectorBar: '⥔', RightVector: '⇀', RightVectorBar: '⥓', ring: '˚', risingdotseq: '≓', rlarr: '⇄', rlhar: '⇌', rlm: '\u200f',
  rmoust: '⎱', rmoustache: '⎱', rnmid: '⫮', roang: '⟭', roarr: '⇾', robrk: '⟧', ropar: '⦆', Ropf: 'ℝ', ropf: '𝕣', roplus: '⨮',
  rotimes: '⨵', RoundImplies: '⥰', rpar: ')', rpargt: '⦔', rppolint: '⨒', rrarr: '⇉', Rrightarrow: '⇛', rsaquo: '›', Rscr: 'ℛ', rscr: '𝓇',
  Rsh: '↱', rsh: '↱', rsqb: ']', rsquo: '’', rsquor: '’', rthree: '⋌', rtimes: '⋊', rtri: '▹', rtrie: '⊵', rtrif: '▸', rtriltri: '⧎',
  RuleDelayed: '⧴', ruluhar: '⥨', rx: '℞', Sacute: 'Ś', sacute: 'ś', sbquo: '‚', Sc: '⪼', sc: '≻', scap: '⪸', Scaron: 'Š', scaron: 'š',
  sccue: '≽', scE: '⪴', sce: '⪰', Scedil: 'Ş', scedil: 'ş', Scirc: 'Ŝ', scirc: 'ŝ', scnap: '⪺', scnE: '⪶', scnsim: '⋩', scpolint: '⨓',
  scsim: '≿', Scy: 'С', scy: 'с', sdot: '⋅', sdotb: '⊡', sdote: '⩦', searhk: '⤥', seArr: '⇘', searr: '↘', searrow: '↘', sect: '§',
  semi: ';', seswar: '⤩', setminus: '∖', setmn: '∖', sext: '✶', Sfr: '𝔖', sfr: '𝔰', sfrown: '⌢', sharp: '♯', SHCHcy: 'Щ', shchcy: 'щ',
  SHcy: 'Ш', shcy: 'ш', ShortDownArrow: '↓', ShortLeftArrow: '←', shortmid: '∣', shortparallel: '∥', ShortRightArrow: '→',
  ShortUpArrow: '↑', shy: '\u00ad', Sigma: 'Σ', sigma: 'σ', sigmaf: 'ς', sigmav: 'ς', sim: '∼', simdot: '⩪', sime: '≃', simeq: '≃',
  simg: '⪞', simgE: '⪠', siml: '⪝', simlE: '⪟', simne: '≆', simplus: '⨤', simrarr: '⥲', slarr: '←', SmallCircle: '∘', smallsetminus: '∖',
  smashp: '⨳', smeparsl: '⧤', smid: '∣', smile: '⌣', smt: '⪪', smte: '⪬', smtes: '⪬\ufe00', SOFTcy: 'Ь', softcy: 'ь', sol: '/', solb: '⧄',
  solbar: '⌿', Sopf: '𝕊', sopf: '𝕤', spades: '♠', spadesuit: '♠', spar: '∥', sqcap: '⊓', sqcaps: '⊓\ufe00', sqcup: '⊔', sqcups: '⊔\ufe00',
  Sqrt: '√', sqsub: '⊏', sqsube: '⊑', sqsubset: '⊏', sqsubseteq: '⊑', sqsup: '⊐', sqsupe: '⊒', sqsupset: '⊐', sqsupseteq: '⊒', squ: '□',
  Square: '□', square: '□', SquareIntersection: '⊓', SquareSubset: '⊏', SquareSubsetEqual: '⊑', SquareSuperset: '⊐',
  SquareSupersetEqual: '⊒', SquareUnion: '⊔', squarf: '▪', squf: '▪', srarr: '→', Sscr: '𝒮', sscr: '𝓈', ssetmn: '∖', ssmile: '⌣',
  sstarf: '⋆', Star: '⋆', star: '☆', starf: '★', straightepsilon: 'ϵ', straightphi: 'ϕ', strns: '¯', Sub: '⋐', sub: '⊂', subdot: '⪽',
  subE: '⫅', sube: '⊆', subedot: '⫃', submult: '⫁', subnE: '⫋', subne: '⊊', subplus: '⪿', subrarr: '⥹', Subset: '⋐', subset: '⊂',
  subseteq: '⊆', subseteqq: '⫅', SubsetEqual: '⊆', subsetneq: '⊊', subsetneqq: '⫋', subsim: '⫇', subsub: '⫕', subsup: '⫓', succ: '≻',
  succapprox: '⪸', succcurlyeq: '≽', Succeeds: '≻', SucceedsEqual: '⪰', SucceedsSlantEqual: '≽', SucceedsTilde: '≿', succeq: '⪰',
  succnapprox: '⪺', succneqq: '⪶', succnsim: '⋩', succsim: '≿', SuchThat: '∋', Sum: '∑', sum: '∑', sung: '♪', Sup: '⋑', sup: '⊃',
  sup1: '¹', sup2: '²', sup3: '³', supdot: '⪾', supdsub: '⫘', supE: '⫆', supe: '⊇', supedot: '⫄', Superset: '⊃', SupersetEqual: '⊇',
  suphsol: '⟉', suphsub: '⫗', suplarr: '⥻', supmult: '⫂', supnE: '⫌', supne: '⊋', supplus: '⫀', Supset: '⋑', supset: '⊃', supseteq: '⊇',
  supseteqq: '⫆', supsetneq: '⊋', supsetneqq: '⫌', supsim: '⫈', supsub: '⫔', supsup: '⫖', swarhk: '⤦', swArr: '⇙', swarr: '↙',
  swarrow: '↙', swnwar: '⤪', szlig: 'ß', Tab: '\u0009', target: '⌖', Tau: 'Τ', tau: 'τ', tbrk: '⎴', Tcaron: 'Ť', tcaron: 'ť', Tcedil: 'Ţ',
  tcedil: 'ţ', Tcy: 'Т', tcy: 'т', tdot: '\u20db', telrec: '⌕', Tfr: '𝔗', tfr: '𝔱', there4: '∴', Therefore: '∴', therefore: '∴',
  Theta: 'Θ', theta: 'θ', thetasym: 'ϑ', thetav: 'ϑ', thickapprox: '≈', thicksim: '∼', ThickSpace: '\u205f\u200a', thinsp: '\u2009',
  ThinSpace: '\u2009', thkap: '≈', thksim: '∼', THORN: 'Þ', thorn: 'þ', Tilde: '∼', tilde: '˜', TildeEqual: '≃', TildeFullEqual: '≅',
  TildeTilde: '≈', times: '×', timesb: '⊠', timesbar: '⨱', timesd: '⨰', tint: '∭', toea: '⤨', top: '⊤', topbot: '⌶', topcir: '⫱',
  Topf: '𝕋', topf: '𝕥', topfork: '⫚', tosa: '⤩', tprime: '‴', TRADE: '™', trade: '™', triangle: '▵', triangledown: '▿', triangleleft: '◃',
  trianglelefteq: '⊴', triangleq: '≜', triangleright: '▹', trianglerighteq: '⊵', tridot: '◬', trie: '≜', triminus: '⨺',
  TripleDot: '\u20db', triplus: '⨹', trisb: '⧍', tritime: '⨻', trpezium: '⏢', Tscr: '𝒯', tscr: '𝓉', TScy: 'Ц', tscy: 'ц', TSHcy: 'Ћ',
  tshcy: 'ћ', Tstrok: 'Ŧ', tstrok: 'ŧ', twixt: '≬', twoheadleftarrow: '↞', twoheadrightarrow: '↠', Uacute: 'Ú', uacute: 'ú', Uarr: '↟',
  uArr: '⇑', uarr: '↑', Uarrocir: '⥉', Ubrcy: 'Ў', ubrcy: 'ў', Ubreve: 'Ŭ', ubreve: 'ŭ', Ucirc: 'Û', ucirc: 'û', Ucy: 'У', ucy: 'у',
  udarr: '⇅', Udblac: 'Ű', udblac: 'ű', udhar: '⥮', ufisht: '⥾', Ufr: '𝔘', ufr: '𝔲', Ugrave: 'Ù', ugrave: 'ù', uHar: '⥣', uharl: '↿',
  uharr: '↾', uhblk: '▀', ulcorn: '⌜', ulcorner: '⌜', ulcrop: '⌏', ultri: '◸', Umacr: 'Ū', umacr: 'ū', uml: '¨', UnderBar: '_',
  UnderBrace: '⏟', UnderBracket: '⎵', UnderParenthesis: '⏝', Union: '⋃', UnionPlus: '⊎', Uogon: 'Ų', uogon: 'ų', Uopf: '𝕌', uopf: '𝕦',
  UpArrow: '↑', Uparrow: '⇑', uparrow: '↑', UpArrowBar: '⤒', UpArrowDownArrow: '⇅', UpDownArrow: '↕', Updownarrow: '⇕', updownarrow: '↕',
  UpEquilibrium: '⥮', upharpoonleft: '↿', upharpoonright: '↾', uplus: '⊎', UpperLeftArrow: '↖', UpperRightArrow: '↗', Upsi: 'ϒ', upsi: 'υ',
  upsih: 'ϒ', Upsilon: 'Υ', upsilon: 'υ', UpTee: '⊥', UpTeeArrow: '↥', upuparrows: '⇈', urcorn: '⌝', urcorner: '⌝', urcrop: '⌎',
  Uring: 'Ů', uring: 'ů', urtri: '◹', Uscr: '𝒰', uscr: '𝓊', utdot: '⋰', Utilde: 'Ũ', utilde: 'ũ', utri: '▵', utrif: '▴', uuarr: '⇈',
  Uuml: 'Ü', uuml: 'ü', uwangle: '⦧', vangrt: '⦜', varepsilon: 'ϵ', varkappa: 'ϰ', varnothing: '∅', varphi: 'ϕ', varpi: 'ϖ',
  varpropto: '∝', vArr: '⇕', varr: '↕', varrho: 'ϱ', varsigma: 'ς', varsubsetneq: '⊊\ufe00', varsubsetneqq: '⫋\ufe00',
  varsupsetneq: '⊋\ufe00', varsupsetneqq: '⫌\ufe00', vartheta: 'ϑ', vartriangleleft: '⊲', vartriangleright: '⊳', Vbar: '⫫', vBar: '⫨',
  vBarv: '⫩', Vcy: 'В', vcy: 'в', VDash: '⊫', Vdash: '⊩', vDash: '⊨', vdash: '⊢', Vdashl: '⫦', Vee: '⋁', vee: '∨', veebar: '⊻', veeeq: '≚',
  vellip: '⋮', Verbar: '‖', verbar: '|', Vert: '‖', vert: '|', VerticalBar: '∣', VerticalLine: '|', VerticalSeparator: '❘',
  VerticalTilde: '≀', VeryThinSpace: '\u200a', Vfr: '𝔙', vfr: '𝔳', vltri: '⊲', vnsub: '⊂\u20d2', vnsup: '⊃\u20d2', Vopf: '𝕍', vopf: '𝕧',
  vprop: '∝', vrtri: '⊳', Vscr: '𝒱', vscr: '𝓋', vsubnE: '⫋\ufe00', vsubne: '⊊\ufe00', vsupnE: '⫌\ufe00', vsupne: '⊋\ufe00', Vvdash: '⊪',
  vzigzag: '⦚', Wcirc: 'Ŵ', wcirc: 'ŵ', wedbar: '⩟', Wedge: '⋀', wedge: '∧', wedgeq: '≙', weierp: '℘', Wfr: '𝔚', wfr: '𝔴', Wopf: '𝕎',
  wopf: '𝕨', wp: '℘', wr: '≀', wreath: '≀', Wscr: '𝒲', wscr: '𝓌', xcap: '⋂', xcirc: '◯', xcup: '⋃', xdtri: '▽', Xfr: '𝔛', xfr: '𝔵',
  xhArr: '⟺', xharr: '⟷', Xi: 'Ξ', xi: 'ξ', xlArr: '⟸', xlarr: '⟵', xmap: '⟼', xnis: '⋻', xodot: '⨀', Xopf: '𝕏', xopf: '𝕩', xoplus: '⨁',
  xotime: '⨂', xrArr: '⟹', xrarr: '⟶', Xscr: '𝒳', xscr: '𝓍', xsqcup: '⨆', xuplus: '⨄', xutri: '△', xvee: '⋁', xwedge: '⋀', Yacute: 'Ý',
  yacute: 'ý', YAcy: 'Я', yacy: 'я', Ycirc: 'Ŷ', ycirc: 'ŷ', Ycy: 'Ы', ycy: 'ы', yen: '¥', Yfr: '𝔜', yfr: '𝔶', YIcy: 'Ї', yicy: 'ї',
  Yopf: '𝕐', yopf: '𝕪', Yscr: '𝒴', yscr: '𝓎', YUcy: 'Ю', yucy: 'ю', Yuml: 'Ÿ', yuml: 'ÿ', Zacute: 'Ź', zacute: 'ź', Zcaron: 'Ž',
  zcaron: 'ž', Zcy: 'З', zcy: 'з', Zdot: 'Ż', zdot: 'ż', zeetrf: 'ℨ', ZeroWidthSpace: '\u200b', Zeta: 'Ζ', zeta: 'ζ', Zfr: 'ℨ', zfr: '𝔷',
  ZHcy: 'Ж', zhcy: 'ж', zigrarr: '⇝', Zopf: 'ℤ', zopf: '𝕫', Zscr: '𝒵', zscr: '𝓏', zwj: '\u200d', zwnj: '\u200c',
};
const _NAMED_REFERENCES_VALID_WITHOUT_SEMICOLON = new Set('Aacute aacute Acirc acirc acute AElig aelig Agrave agrave AMP amp Aring aring Atilde atilde Auml auml brvbar Ccedil ccedil cedil cent COPY copy curren deg divide Eacute eacute Ecirc ecirc Egrave egrave ETH eth Euml euml frac12 frac14 frac34 GT gt Iacute iacute Icirc icirc iexcl Igrave igrave iquest Iuml iuml laquo LT lt macr micro middot nbsp not Ntilde ntilde Oacute oacute Ocirc ocirc Ograve ograve ordf ordm Oslash oslash Otilde otilde Ouml ouml para plusmn pound QUOT quot raquo REG reg sect shy sup1 sup2 sup3 szlig THORN thorn times Uacute uacute Ucirc ucirc Ugrave ugrave uml Uuml uuml Yacute yacute yen yuml'.split(' '));
const _NUMERIC_REFERENCES_REMAPPED = new Map([[0x0, '�'], [0xd, '\u000d'], [0x80, '€'], [0x81, '\u0081'], [0x82, '‚'], [0x83, 'ƒ'], [0x84, '„'], [0x85, '…'], [0x86, '†'], [0x87, '‡'], [0x88, 'ˆ'], [0x89, '‰'], [0x8a, 'Š'], [0x8b, '‹'], [0x8c, 'Œ'], [0x8d, '\u008d'], [0x8e, 'Ž'], [0x8f, '\u008f'], [0x90, '\u0090'], [0x91, '‘'], [0x92, '’'], [0x93, '“'], [0x94, '”'], [0x95, '•'], [0x96, '–'], [0x97, '—'], [0x98, '˜'], [0x99, '™'], [0x9a, 'š'], [0x9b, '›'], [0x9c, 'œ'], [0x9d, '\u009d'], [0x9e, 'ž'], [0x9f, 'Ÿ']]);
const _DROPPED_CODE_POINT_RANGES = [[0x1, 0x8], [0xb, 0xb], [0xe, 0x1f], [0x7f, 0x9f], [0xfdd0, 0xfdef]];
const _isDroppedCodePoint = cp => (cp & 0xfffe) === 0xfffe || _DROPPED_CODE_POINT_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);
function _decodeNumericReference(reference) {
  const digits = reference.replace(/;$/, '');
  const cp = digits[1] === 'x' || digits[1] === 'X' ? parseInt(digits.slice(2), 16) : parseInt(digits.slice(1), 10);
  if (_NUMERIC_REFERENCES_REMAPPED.has(cp)) return _NUMERIC_REFERENCES_REMAPPED.get(cp);
  if ((cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) return '�';
  return _isDroppedCodePoint(cp) ? '' : String.fromCodePoint(cp);
}
function _namedReferenceValue(name) {
  if (name.endsWith(';')) return Object.hasOwn(_HTML5_NAMED_REFERENCES, name.slice(0, -1)) ? _HTML5_NAMED_REFERENCES[name.slice(0, -1)] : null;
  return _NAMED_REFERENCES_VALID_WITHOUT_SEMICOLON.has(name) ? _HTML5_NAMED_REFERENCES[name] : null;
}
function _decodeNamedReference(name) {
  const whole = _namedReferenceValue(name);
  if (whole !== null) return whole;
  const chars = [...name];
  for (let x = chars.length - 1; x > 1; x--) {
    const prefix = _namedReferenceValue(chars.slice(0, x).join(''));
    if (prefix !== null) return prefix + chars.slice(x).join('');
  }
  return '&' + name;
}
function _unescapeHtml(s) {
  s = String(s);
  if (!s.includes('&')) return s;
  return s.replace(/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu, (_, reference) => (reference[0] === '#' ? _decodeNumericReference(reference) : _decodeNamedReference(reference)));
}
const _unescapeReferencesTheTextKeeps = s => _unescapeHtml(_escDocText(s));
const _PAGE_IDS = ['all', 'home', 'dk-search', 'dk-search-res', 'dk-balloon', 'dk-balloon-t', 'dk-balloon-b', 'dk-balloon-m',
  'dk-drawer', 'dk-drawer-bg', 'dk-drawer-h', 'dk-drawer-in', 'dk-drawer-list', 'dk-data'];
function _makeSlugger(reserved = []) {
  const counts = new Map(reserved.map(r => [r, 1]));
  return text => {
    const plain = _unescapeHtml(String(text).replace(/<[^>]+>/g, '')).trim().toLowerCase();
    const base = plain.replace(/[^\p{L}\p{N}_\u3040-\u30ff\u4e00-\u9fff-]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
    const c = (counts.get(base) || 0) + 1;
    counts.set(base, c);
    return c === 1 ? base : `${base}-${c}`;
  };
}
const _BOOK_PAGE_LINK = /^([\p{L}\p{N}_.-]+\.md)(#[^\n]*)?\n?$/u;
function _bookPageLink(u, bookFiles) {
  const link = u.match(_BOOK_PAGE_LINK);
  return link && Object.hasOwn(bookFiles, link[1]) ? bookFiles[link[1]] + (link[2] || '') : u;
}
function _rewriteLink(u, bookFiles = {}) {
  if (u.includes('\x00')) return '#';
  return /^(?:javascript|vbscript|data|file):/i.test(u.replace(/[\u0000-\u001f\s]+/g, '')) ? '#' : _bookPageLink(u, bookFiles);
}
const _IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'];
function _localImageRefusal(target) {
  const p = target.split(/[?#]/)[0];
  if (/^(?:[/\\~]|[A-Za-z]:)/.test(p)) return { key: 'absolutePath' };
  if (p.split(/[/\\]/).includes('..')) return { key: 'parentFolder' };
  if (!_IMAGE_EXTENSIONS.some(extension => p.toLowerCase().endsWith(extension))) return { key: 'extension', params: { extensions: _IMAGE_EXTENSIONS.join(', ') } };
  return null;
}
const _PYTHON_REPR_ESCAPED = /[\\'\t\n\r]|[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;
const _PYTHON_REPR_NAMED_ESCAPES = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' };
function _pythonReprEscape(ch, quote) {
  if (ch === "'") return quote === "'" ? "\\'" : ch;
  if (Object.hasOwn(_PYTHON_REPR_NAMED_ESCAPES, ch)) return _PYTHON_REPR_NAMED_ESCAPES[ch];
  const cp = ch.codePointAt(0);
  if (cp < 0x100) return '\\x' + cp.toString(16).padStart(2, '0');
  if (cp < 0x10000) return '\\u' + cp.toString(16).padStart(4, '0');
  return '\\U' + cp.toString(16).padStart(8, '0');
}
function _pythonRepr(s) {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  return quote + s.replace(_PYTHON_REPR_ESCAPED, ch => _pythonReprEscape(ch, quote)) + quote;
}
const _hasUrlScheme = target => /^[A-Za-z][A-Za-z0-9+.-]+:/.test(target);
function _scriptSafeImageSource(target) {
  const runsScript = /^(?:javascript|vbscript|file):|^data:(?!image\/)/i.test(target.replace(/[\u0000-\u001f\s]+/g, '')) || target.includes('\x00');
  return runsScript ? '#' : target;
}
function _altTextInPlaceOfImage(alt, block) {
  const text = _escText(alt);
  if (!block) return text;
  return text ? `<p>${text}</p>` : '';
}
function _imageRefusal(target, src) {
  return src !== '#' && !_hasUrlScheme(target) ? _localImageRefusal(target) : null;
}
function _refusedImage(page, alt, target, block, refusal) {
  _warn(page, page.line, 'imageNotEmbedded', { target: _pythonRepr(target), reason: _warningText(page, `image.${refusal.key}`, refusal.params) });
  return _altTextInPlaceOfImage(alt, block);
}
const _bytesStartWith = (bytes, at, signature) => signature.every((b, k) => bytes[at + k] === b);
const _asciiBytes = text => [...text].map(c => c.charCodeAt(0));
const _IMAGE_SIGNATURES = [
  ['image/png', 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['image/jpeg', 0, [0xff, 0xd8, 0xff]],
  ['image/gif', 0, _asciiBytes('GIF87a')],
  ['image/gif', 0, _asciiBytes('GIF89a')],
];
const _isWebp = bytes => _bytesStartWith(bytes, 0, _asciiBytes('RIFF')) && _bytesStartWith(bytes, 8, _asciiBytes('WEBP'));
const _isAvif = bytes => _bytesStartWith(bytes, 4, _asciiBytes('ftyp')) && ['avif', 'avis'].some(brand => _bytesStartWith(bytes, 8, _asciiBytes(brand)));
function _strictUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
function _looksLikeSvg(bytes) {
  const head = _strictUtf8(bytes.subarray(0, 4096));
  if (head === null || head.includes('\x00')) return false;
  return /^<svg[\s>]/.test(head.replace(/^(?:\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*/i, ''));
}
function _sniffImageMime(bytes) {
  const signature = _IMAGE_SIGNATURES.find(([, at, magic]) => _bytesStartWith(bytes, at, magic));
  if (signature) return signature[0];
  if (_isWebp(bytes)) return 'image/webp';
  if (_isAvif(bytes)) return 'image/avif';
  return _looksLikeSvg(bytes) ? 'image/svg+xml' : null;
}
function _svgMarkupWhenSafe(file) {
  const text = file.text();
  return _rawHtmlSafe(text) ? text.replace(/<\?xml[^>]*\?>/g, '').replace(/\x00/g, '').trim() : null;
}
const _optionalFigcaption = alt => (alt ? `<figcaption>${_escText(alt)}</figcaption>` : '');
function _inlineSvgImage(svg, alt, block) {
  return block ? `<figure class="dk-fig" role="img" aria-label="${_escAttr(alt)}">${svg}${_optionalFigcaption(alt)}</figure>` : svg;
}
const _BASE64_CHUNK_BYTES = 0x8000;
function _base64Of(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let start = 0; start < bytes.length; start += _BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(start, start + _BASE64_CHUNK_BYTES));
  }
  return btoa(binary);
}
function _dataUriImage(bytes, mime, alt, block) {
  const img = `<img src="data:${mime};base64,${_base64Of(bytes)}" alt="${_escAttr(alt)}">`;
  return block ? `<figure class="dk-fig">${img}${_optionalFigcaption(alt)}</figure>` : img;
}
function _embeddedImage(page, alt, target, block, file) {
  if (file.refusal) return _refusedImage(page, alt, target, block, file.refusal);
  const mime = _sniffImageMime(file.bytes);
  if (!mime) return _refusedImage(page, alt, target, block, { key: 'notAnImage' });
  const svg = mime === 'image/svg+xml' ? _svgMarkupWhenSafe(file) : null;
  return svg === null ? _dataUriImage(file.bytes, mime, alt, block) : _inlineSvgImage(svg, alt, block);
}
function _localImageFile(page, target, src) {
  if (!page.readLocalImage || src === '#' || _hasUrlScheme(target)) return null;
  return page.readLocalImage(target);
}
function _imageHtml(page, alt, target, block) {
  const src = _scriptSafeImageSource(target);
  const refusal = _imageRefusal(target, src);
  if (refusal) return _refusedImage(page, alt, target, block, refusal);
  const file = _localImageFile(page, target, src);
  if (file) return _embeddedImage(page, alt, target, block, file);
  const img = `<img src="${_escAttr(src)}" alt="${_escAttr(alt)}">`;
  return block ? `<figure class="dk-fig">${img}<figcaption>${_escText(alt)}</figcaption></figure>` : img;
}
const _PAGE_ID_ATTRIBUTE = new RegExp(String.raw`[\s"'/]id\s*=\s*["']?(?:${_PAGE_IDS.join('|')})(?=["'\s/>]|$)`, 'i');
function _rawHtmlSafe(h) {
  const flat = _unescapeHtml(h).replace(/[\u0000- \u007f-\u009f]+/g, '');
  return !(
    _PAGE_ID_ATTRIBUTE.test(_unescapeHtml(h)) ||
    /[\s"'/]on[a-z]+\s*=/i.test(h) ||
    /<\s*\/?\s*(?:script|iframe|frame|frameset|object|embed|applet|base|meta|link|form|portal|noscript|template|math)\b/i.test(h) ||
    /(?:javascript|vbscript|livescript):/i.test(flat) ||
    /data:(?!image\/(?:png|jpe?g|gif|webp|avif)[;,])/i.test(flat) ||
    /srcdoc|formaction|@import/i.test(flat)
  );
}
const _HEADING_RE = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const _FENCE_RE = /^(`{3,}|~{3,})([^\s`~]*)(.*)$/;
const _UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const _OL_RE = /^(\s*)\d+[.)]\s+(.*)$/;
const _TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/;
const _LINK_DEST = String.raw`\(((?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"\n]*)")?\)`;
const _linkRe = (head, tail, flags = '') => new RegExp(head + _LINK_DEST + tail, flags);
const _BLOCK_IMAGE_RE = _linkRe(String.raw`^!\[([^\]]*)\]`, '$');
const _CARD_LINK_HEADING_RE = _linkRe(String.raw`^\[([^\]]+)\]`, '$');
const _titleAttr = t => (t ? ` title="${t}"` : '');
const _isListItem = line => _UL_RE.test(line) || _OL_RE.test(line);
const _startsTable = (ls, i) => ls[i].includes('|') && i + 1 < ls.length && _TABLE_SEP_RE.test(ls[i + 1].trim());
function _splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.trim().split('\\|').join('|'));
}
const _COLUMN_TIERS = [['dk-col-xs', 11], ['dk-col-sm', 16], ['dk-col-md', 22], ['dk-col-lg', 34]];
const _COLUMN_TIER_CEILINGS = [12, 22, 38];
function _columnTier(score) {
  const tier = _COLUMN_TIER_CEILINGS.findIndex(ceiling => score <= ceiling);
  return tier < 0 ? 3 : tier;
}
function _columnScore(heading, rows, ci) {
  const vals = rows.filter(r => ci < r.length).map(r => _visW(r[ci])).sort((a, b) => a - b);
  const p75 = vals.length ? vals[Math.floor((vals.length - 1) * 0.75)] : 0;
  return Math.max(p75, Math.min(_visW(heading), 18));
}
const _CODE_SPAN_RE = /`([^`\n]+)`/g;
const _CODE_BREAK_RE = /(?<=[^\s/=-])([/=-]+)(?=[^\s/=-])/g;
const _WIDE_CHAR_RE = /[^\0-\u2e7f]/u;
const _CODE_TOKEN_GAP_RE = /\s+|(?<=[^\0-\u2e7f])|(?=[^\0-\u2e7f])/u;
const _codeTokens = code => code.replace(_CODE_BREAK_RE, '$1\n').split(_WIDE_CHAR_RE.test(code) ? _CODE_TOKEN_GAP_RE : /\s+/);
function _longestCodeToken(cell) {
  if (!cell.includes('`')) return 0;
  let longest = 0;
  for (const m of cell.matchAll(_CODE_SPAN_RE)) longest = _codeTokens(m[1]).reduce((widest, token) => Math.max(widest, _rawW(token)), longest);
  return longest;
}
const _columnCodeChars = (heading, rows, ci) => rows.reduce((widest, r) => (ci < r.length ? Math.max(widest, _longestCodeToken(r[ci])) : widest), _longestCodeToken(heading));
const _TABLE_MIN_WIDTH_REM = 38;
const _CELL_PADDING_REM = 2;
const _INLINE_CODE_PADDING_REM = 0.875;
const _CODE_CHAR_REM = 0.6 * 0.875 * 0.875;
const _codeCharsInTier = ([, percent]) => ((percent / 100) * _TABLE_MIN_WIDTH_REM - _CELL_PADDING_REM - _INLINE_CODE_PADDING_REM) / _CODE_CHAR_REM;
function _codeFloorTier(chars) {
  const tier = _COLUMN_TIERS.findIndex(t => chars <= _codeCharsInTier(t));
  return tier < 0 ? 3 : tier;
}
const _tiersWidth = tiers => tiers.filter(t => t >= 0).reduce((a, t) => a + _COLUMN_TIERS[t][1], 0);
function _widestNarrowableColumn(tiers, floors) {
  let widest = null;
  tiers.forEach((t, ci) => {
    if (t > floors[ci] && (widest === null || t > tiers[widest])) widest = ci;
  });
  return widest;
}
function _narrowColumnsToFit(tiers, floors) {
  while (_tiersWidth(tiers) > 62) {
    const widest = _widestNarrowableColumn(tiers, floors);
    if (widest === null) return;
    tiers[widest]--;
  }
}
function _tableLayout(header, rows) {
  if (header.length < 2 || !rows.length) return ['', ''];
  const scores = header.map((h, ci) => _columnScore(h, rows, ci));
  const maxS = Math.max(...scores);
  if (maxS < 44) return ['', ''];
  const fill = scores.indexOf(maxS);
  const codeChars = header.map((h, ci) => _columnCodeChars(h, rows, ci));
  const floors = codeChars.map(_codeFloorTier);
  const tiers = scores.map((sc, ci) => (ci === fill ? -1 : Math.max(_columnTier(sc), floors[ci])));
  _narrowColumnsToFit(tiers, floors);
  const cls = codeChars.some(chars => chars > 0) ? 'dk-table-prose dk-table-code' : 'dk-table-prose';
  return [cls, `<colgroup>${tiers.map(t => `<col class="${t < 0 ? 'dk-col-fill' : _COLUMN_TIERS[t][0]}">`).join('')}</colgroup>`];
}
const _RAW_HTML_OPEN = /^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b/i;
const _HR_RE = /^(?:[-*_]\s*){3,}$/;
function _rawW(s) {
  let width = 0;
  for (const c of s) width += c > '\u2e7f' ? 2 : 1;
  return width;
}
const _visW = s => _rawW(String(s).replace(/<[^>]+>|[`*~[\]]/g, '').trim());

const newDocumentTemplate = lang => i18nTemplate(lang, 'template.newDocument');
const _TEMPLATE_STRUCTURE_RE = /^(?:---|:::|:::(?:tldr|deep|steps|glossary)\b.*|#{2,6}\s.*|badge:.*|toc:.*)?$/;
const _templateExampleLines = template => _splitFrontmatter(template).body.split('\n').map(line => line.trim()).filter(line => !_TEMPLATE_STRUCTURE_RE.test(line));
const _TEMPLATE_EXAMPLE_LINES = new Set(i18nLanguages().map(newDocumentTemplate).flatMap(_templateExampleLines));
const _TEMPLATE_LEADS = new Set(i18nLanguages().map(newDocumentTemplate).map(template => _splitFrontmatter(template).meta.lead));
const _WELL_KNOWN_ACRONYMS = new Set([
  'HTML', 'CSS', 'URL', 'CLI', 'PDF', 'PNG', 'SVG', 'JPG', 'API', 'JSON', 'YAML', 'HTTP', 'HTTPS', 'UTF', 'FAQ', 'README', 'MIT',
  'ID', 'OK', 'NG', 'PC', 'TV', 'USB', 'AI', 'IT', 'OS', 'GB', 'MB', 'KB', 'TB', 'CSV', 'QR', 'GPS', 'SNS', 'CEO', 'TODO',
]);
const _isUiDirective = name => ['picker', 'cards'].includes(name.toLowerCase());
function _proseLineOutsideUiBlocks(scan, line, st) {
  const opener = st.match(_DIR_OPEN_RE);
  if (opener) {
    scan.uiDepth += _isUiDirective(opener[2]) || scan.uiDepth > 0 ? 1 : 0;
    return line;
  }
  if (_DIRECTIVE_CLOSER_RE.test(st) && scan.uiDepth > 0) {
    scan.uiDepth--;
    return line;
  }
  return scan.uiDepth > 0 && st.startsWith('### ') ? '' : line;
}
function _proseLineOutsideCode(scan, line) {
  const st = line.trim();
  if (_FENCE_RE.test(st)) {
    scan.inCode = !scan.inCode;
    return '';
  }
  if (scan.inCode) return '';
  return _proseLineOutsideUiBlocks(scan, line, st);
}
function _doctorProseLines(lines) {
  const scan = { inCode: false, uiDepth: 0 };
  return lines.map(line => _proseLineOutsideCode(scan, line));
}
const _found = (doctor, code, index, params = {}) => doctor.findings.push({ code, line: doctor.bodyLine + index, ...params });
function _titleIndex(prose) {
  const h1 = prose.findIndex(line => /^#\s/.test(line.trim()));
  return h1 >= 0 ? h1 : Math.max(0, prose.findIndex(line => line.trim()));
}
function _doctorLeadFinding(doctor) {
  if (doctor.proseWidth > 900 && !doctor.meta.lead && !/^:{3,}\s*(?:tldr|summary)\b/m.test(doctor.body)) _found(doctor, 'summary', _titleIndex(doctor.prose));
}
function _doctorCountSectionLine(section, st) {
  if (/^(?:[-*|>]|:::|\d+[.)]\s)/.test(st)) section.structured = true;
  section.width += _rawW(st);
}
function _doctorSections(prose) {
  const sections = [{ index: 0, level: 0, title: '', width: 0, structured: false }];
  prose.forEach((line, index) => {
    const heading = line.trim().match(_HEADING_RE);
    if (heading) sections.push({ index, level: heading[1].length, title: heading[2].trim(), width: 0, structured: false });
    else _doctorCountSectionLine(sections[sections.length - 1], line.trim());
  });
  return sections;
}
function _doctorHeadingFindings(doctor) {
  doctor.sections.forEach((section, k) => {
    const from = k > 0 ? doctor.sections[k - 1].level : 0;
    if (from && section.level > from + 1) _found(doctor, 'heading', section.index, { from, to: section.level, text: section.title });
  });
}
const _isLongUnstructuredSection = section => section.title && section.width > 1800 && !section.structured;
function _doctorSectionFindings(doctor) {
  for (const section of doctor.sections) {
    if (_isLongUnstructuredSection(section)) _found(doctor, 'section', section.index, { title: section.title });
  }
}
const _PARAGRAPH_BREAK_RE = /^(?:[#\-*>|<]|:::|```|\d+[.)]\s)/;
function _doctorParagraphs(prose) {
  const paragraphs = [];
  let current = null;
  for (const [index, line] of [...prose, ''].entries()) {
    const st = line.trim();
    if (st && !_PARAGRAPH_BREAK_RE.test(st)) {
      current = current || { index, parts: [] };
      current.parts.push(st);
      continue;
    }
    if (current) paragraphs.push({ index: current.index, text: current.parts.join(' ') });
    current = null;
  }
  return paragraphs;
}
const _isWallOfText = p => _rawW(p) > 340 || (p.match(/[。！？.!?](?:\s|$)/g) || []).length >= 5;
function _doctorParagraphFindings(doctor) {
  for (const paragraph of _doctorParagraphs(doctor.prose)) {
    if (_isWallOfText(paragraph.text)) _found(doctor, 'paragraph', paragraph.index);
  }
}
function _doctorAltFindings(doctor) {
  doctor.prose.forEach((line, index) => {
    for (let n = (line.match(/!\[\s*\]\([^()\n]+\)/g) || []).length; n > 0; n--) _found(doctor, 'alt', index);
  });
}
function _describedGlossaryWords(lines) {
  const names = _glossaryEntries(lines).filter(g => g.desc).flatMap(g => _glossaryNames(g.head));
  return new Set(names.flatMap(name => name.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
}
const _ACRONYM_RE = /(?<![A-Za-z0-9_])[A-Z][A-Z0-9]+(?![A-Za-z0-9_])/g;
const _hasTwoLetters = term => /[A-Z][^A-Z]*[A-Z]/.test(term);
const _NOT_PROSE_RE = /`[^`]+`|\]\([^()\n]*\)|<[a-z]+:[^<>\s]*>|https?:\/\/\S+/g;
function _countAcronymsOfLine(uses, line, index, glossaryUses) {
  const text = line.replace(_NOT_PROSE_RE, ' ');
  for (const term of ((glossaryUses ? text.replace(glossaryUses, ' ') : text).match(_ACRONYM_RE) || []).filter(_hasTwoLetters)) {
    const use = uses.get(term) || { term, count: 0, index };
    use.count += 1;
    uses.set(term, use);
  }
}
function _acronymUses(places, glossaryUses) {
  const uses = new Map();
  for (const [line, index] of places) _countAcronymsOfLine(uses, line, index, glossaryUses);
  return uses;
}
function _inSummaryBlock(scan, st) {
  const opener = st.match(_DIR_OPEN_RE);
  scan.open = scan.open || Boolean(opener && /^(?:tldr|summary)$/i.test(opener[2]));
  const inside = scan.open;
  scan.open = scan.open && !_DIRECTIVE_CLOSER_RE.test(st);
  return inside;
}
function _keyPlaces(doctor) {
  const scan = { open: false };
  return [...doctor.lead, ...doctor.places.filter(([line]) => _inSummaryBlock(scan, line.trim()) || _HEADING_RE.test(line.trim()))];
}
const _GLOSSED_ACRONYM_RE = /(?<![A-Za-z0-9_])([A-Z][A-Z0-9]+)\s*[（(]|\S\s?[（(]([A-Z][A-Z0-9]+)[)）]/g;
const _glossedAcronyms = places => places.flatMap(([line]) => [...line.matchAll(_GLOSSED_ACRONYM_RE)].map(m => m[1] || m[2]));
function _onceInAKeyPlace(doctor, uses, isUnexplained, glossaryUses) {
  const keyUses = _acronymUses(_keyPlaces(doctor), glossaryUses);
  const candidates = [...keyUses.keys()].filter(term => !(uses.get(term)?.count >= 2) && isUnexplained(term));
  if (!candidates.length) return [];
  const glossed = new Set(_glossedAcronyms([...doctor.lead, ...doctor.places]));
  const leadUses = _acronymUses(doctor.lead, glossaryUses);
  const countOf = term => (uses.get(term)?.count || 0) + (leadUses.get(term)?.count || 0);
  return candidates.filter(term => !glossed.has(term)).map(term => ({ term, count: countOf(term), index: keyUses.get(term).index, keyPlace: true }));
}
function _unexplainedAcronyms(doctor, known, glossaryUses) {
  const isUnexplained = term => !_WELL_KNOWN_ACRONYMS.has(term) && !known.has(term.toLowerCase());
  const uses = _acronymUses(doctor.places, glossaryUses);
  const frequent = [...uses.values()].filter(use => use.count >= 2 && isUnexplained(use.term));
  return [...frequent, ..._onceInAKeyPlace(doctor, uses, isUnexplained, glossaryUses)].sort((x, y) => y.count - x.count);
}
function _doctorAcronymFinding(doctor) {
  const unexplained = _unexplainedAcronyms(doctor, _describedGlossaryWords(doctor.lines), _glossaryUsesPattern(doctor.lines));
  if (!unexplained.length) return;
  const glossary = doctor.lines.findIndex(_isGlossaryOpener);
  const terms = unexplained.map(({ term, count }) => ({ term, count }));
  const keyPlaces = unexplained.some(use => use.keyPlace) ? { inKeyPlaces: true } : {};
  _found(doctor, 'glossary', Math.min(...unexplained.map(use => use.index)), { terms, glossaryLine: glossary < 0 ? null : doctor.bodyLine + glossary, ...keyPlaces });
}
const _isAbbreviation = term => /^[A-Z]{2,}$/.test(term);
const _SMALL_WORDS = new Set(['a', 'an', 'and', 'by', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);
function _wordSpellsFrom(abbreviation, words, at, w) {
  if (words[w][0].toUpperCase() !== abbreviation[at]) return false;
  const capitals = words[w].slice(1).replace(/[^A-Z]/g, '');
  for (let k = capitals.length; k >= 0; k--) {
    if (abbreviation.startsWith(capitals.slice(0, k), at + 1) && _spells(abbreviation, words, at + 1 + k, w + 1)) return true;
  }
  return false;
}
function _spells(abbreviation, words, at = 0, w = 0) {
  if (w === words.length) return at === abbreviation.length;
  const skippable = _SMALL_WORDS.has(words[w].toLowerCase());
  return (skippable && _spells(abbreviation, words, at, w + 1)) || _wordSpellsFrom(abbreviation, words, at, w);
}
const _LATIN_EXPANSION_RE = /^[A-Za-z][A-Za-z' -]*$/;
const _JAPANESE_EXPANSION_RE = /^[ァ-ヺー一-鿿々・ ]{3,}$/;
const _latinMeaningKey = words => words.map(word => word.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')).filter(word => !_SMALL_WORDS.has(word)).join(' ');
function _meaningOf(term, text) {
  const words = text.split(/[\s-]+/).filter(Boolean);
  if (_LATIN_EXPANSION_RE.test(text) && _spells(term, words)) return { term, text, latin: true, key: _latinMeaningKey(words) };
  return _JAPANESE_EXPANSION_RE.test(text) ? { term, text, latin: false, key: text.replace(/[・ ]/g, '') } : null;
}
function _trailingWords(before) {
  const tokens = before.slice(-200).trimEnd().split(/\s+/);
  return tokens.slice(tokens.findLastIndex(token => !/^[A-Za-z][A-Za-z'-]*$/.test(token)) + 1);
}
function _meaningBefore(term, before) {
  const words = _trailingWords(before);
  for (let n = 1; n <= words.length; n++) {
    const meaning = _meaningOf(term, words.slice(-n).join(' '));
    if (meaning) return meaning;
  }
  return null;
}
const _MEANING_AFTER_RE = /(?<![A-Za-z0-9_])([A-Z]{2,})(?![A-Za-z0-9_])\s*[（(]([^()（）\n]+)[)）]/g;
const _ABBREVIATION_IN_PARENS_RE = /[（(]([A-Z]{2,})[)）]/g;
const _MAY_HAVE_MEANING_RE = /[A-Z]{2}\s*[（(]|[（(][A-Z]{2}/;
function _meaningsOfLine(line, index) {
  if (!_MAY_HAVE_MEANING_RE.test(line)) return [];
  const text = line.replace(_NOT_PROSE_RE, ' ');
  const after = [...text.matchAll(_MEANING_AFTER_RE)].map(m => [m.index, _meaningOf(m[1], m[2].trim())]);
  const before = [...text.matchAll(_ABBREVIATION_IN_PARENS_RE)].map(m => [m.index, _meaningBefore(m[1], text.slice(0, m.index))]);
  return [...after, ...before].filter(([, meaning]) => meaning).sort((x, y) => x[0] - y[0]).map(([, meaning]) => ({ ...meaning, index }));
}
function _glossaryMeanings({ head, index }) {
  const names = _glossaryNames(head);
  return names.filter(_isAbbreviation).flatMap(term => names.filter(name => name !== term).map(name => _meaningOf(term, name)).filter(Boolean).map(meaning => ({ ...meaning, index })));
}
const _KATAKANA_CONSONANTS_FROM_30A1 = '..........kgkgkgkgkgsssgsssssstdtg.tstdtdnnnnn.bp.bpfbp.bp.bpmmmmm......rrrrr.....nbkkbbbb';
const _ENGLISH_SOUNDS = [[/ph/g, 'f'], [/th|sh/g, 's'], [/ch/g, 't'], [/c(?=[eiy])/g, 's'], [/ck|c|q/g, 'k'], [/x/g, 'ks'], [/l/g, 'r'], [/v/g, 'b'], [/z/g, 's'], [/j/g, 'g'], [/r(?![aeiouy])/g, ''], [/[^bdfgkmnprst]/g, '']];
const _withoutRepeats = sounds => sounds.replace(/(.)\1+/g, '$1');
const _kanaConsonants = run => _withoutRepeats([...run].map(kana => _KATAKANA_CONSONANTS_FROM_30A1[kana.charCodeAt(0) - 0x30a1] || '').join('').replace(/\./g, ''));
const _englishConsonants = word => _withoutRepeats(_ENGLISH_SOUNDS.reduce((sounds, [re, to]) => sounds.replace(re, to), word.toLowerCase())).slice(0, 3);
const _startsLike = (run, word) => run.startsWith(word) && (word.length > 1 || run.length <= 2);
function _soundsLike(japanese, latin) {
  const runs = (japanese.match(/[ァ-ヺー]+/g) || []).map(_kanaConsonants);
  const words = latin.split(/[\s-]+/).map(_englishConsonants).filter(Boolean);
  return !runs.length || runs.some(run => words.some(word => _startsLike(run, word)));
}
function _sameMeaning(x, y) {
  if (x.latin === y.latin) return x.key === y.key;
  return x.latin ? _soundsLike(y.text, x.text) : _soundsLike(x.text, y.text);
}
function _firstClash(meanings) {
  for (const [k, later] of meanings.entries()) {
    const earlier = meanings.slice(0, k).find(meaning => !_sameMeaning(meaning, later));
    if (earlier) return [earlier, later];
  }
  return null;
}
const _NAME_WITH_PARENTHESES_RE = /^(.+?)\s*[（(]([^()（）]+)[)）]$/;
function _namesInName(name) {
  const parts = name.match(_NAME_WITH_PARENTHESES_RE);
  if (!parts) return [name];
  const [outside, inside] = [parts[1].trim(), parts[2].trim()];
  const expanded = (_isAbbreviation(outside) && _meaningOf(outside, inside)) || (_isAbbreviation(inside) && _meaningOf(inside, outside));
  return expanded ? [name, outside, inside] : [name];
}
const _balloonWords = names => names.flatMap(_namesInName);
function _glossaryUsesPattern(lines) {
  const words = _glossaryEntries(lines).filter(g => g.desc).flatMap(g => _balloonWords(_glossaryNames(g.head)));
  return _glossaryTermPattern(new Map(words.map(word => [word, true])));
}
function _meaningsIn(lead, places, prose) {
  const meanings = [...lead, ...places].flatMap(([line, index]) => _meaningsOfLine(line, index));
  return [...meanings, ..._glossaryEntries(prose).flatMap(_glossaryMeanings)].sort((x, y) => x.index - y.index);
}
function _doctorMeaningFindings(doctor) {
  for (const term of new Set(doctor.meanings.map(meaning => meaning.term))) {
    const clash = _firstClash(doctor.meanings.filter(meaning => meaning.term === term));
    if (clash) _found(doctor, 'two-meanings', clash[1].index, { term, first: clash[0].text, firstLine: doctor.bodyLine + clash[0].index, second: clash[1].text });
  }
}
function _longestSection(sections) {
  return sections.reduce((longest, section) => (section.width > longest.width ? section : longest));
}
function _doctorDeepFinding(doctor) {
  if (doctor.proseWidth <= 3600 || /^:{3,}\s*deep\b/m.test(doctor.body)) return;
  const longest = _longestSection(doctor.sections);
  const index = longest.title ? longest.index : _titleIndex(doctor.prose);
  _found(doctor, 'depth', index, { title: longest.title });
}
function _doctorTemplateFindings(doctor) {
  if (_TEMPLATE_LEADS.has(doctor.meta.lead)) doctor.findings.push({ code: 'template', line: doctor.keyLines.lead, text: `lead: ${doctor.meta.lead}` });
  doctor.prose.forEach((line, index) => {
    if (_TEMPLATE_EXAMPLE_LINES.has(line.trim())) _found(doctor, 'template', index, { text: line.trim() });
  });
}
function _trackDeepBlocks(scan, st) {
  const opener = st.match(_DIR_OPEN_RE);
  if (opener) {
    const isDeep = opener[2].toLowerCase() === 'deep';
    scan.open.push(isDeep);
    scan.deep += isDeep ? 1 : 0;
    return;
  }
  if (_DIRECTIVE_CLOSER_RE.test(st) && scan.open.length) scan.deep -= scan.open.pop() ? 1 : 0;
}
function _linesInsideDeep(prose) {
  const scan = { open: [], deep: 0 };
  return prose.map(line => {
    _trackDeepBlocks(scan, line.trim());
    return scan.deep > 0;
  });
}
const _LONG_LIST_ITEM_WIDTH = 600;
function _doctorLongItemFindings(doctor) {
  const inDeep = _linesInsideDeep(doctor.prose);
  doctor.prose.forEach((line, index) => {
    const item = inDeep[index] ? null : line.match(_UL_RE) || line.match(_OL_RE);
    const width = item ? _rawW(item[2].trim()) : 0;
    if (width > _LONG_LIST_ITEM_WIDTH) _found(doctor, 'long-item', index, { width });
  });
}
const _FINDING_CLIP = 48;
const _clipFindingText = text => ([...text].length > _FINDING_CLIP ? `${[...text].slice(0, _FINDING_CLIP - 1).join('')}...` : text);
const findingTerms = (lang, terms) => terms.map(({ term, count }) => i18nText(lang, 'finding.term', { term, count })).join(i18nText(lang, 'finding.termSeparator'));
const _findingParams = (lang, finding) => ({
  ...finding,
  next: finding.from + 1,
  terms: finding.terms ? findingTerms(lang, finding.terms) : '',
  longest: finding.title ? i18nText(lang, 'finding.depth.longest', { title: finding.title }) : '',
  text: finding.code === 'template' ? _clipFindingText(finding.text) : finding.text,
});
function findingText(lang, finding) {
  const params = _findingParams(lang, finding);
  return { what: i18nText(lang, `finding.${finding.code}.${finding.inKeyPlaces ? 'whatInKeyPlaces' : 'what'}`, params), fix: i18nText(lang, `finding.${finding.code}.fix`, params) };
}
const findingMessage = (lang, finding) => i18nText(lang, 'finding.line', findingText(lang, finding));
function diagnoseMd(raw) {
  const { meta, body, bodyLine, keyLines } = _splitFrontmatter(raw);
  const lines = body.split('\n');
  const prose = _doctorProseLines(lines);
  const places = prose.map((line, index) => [line, index]);
  const lead = meta.lead ? [[meta.lead, keyLines.lead - bodyLine]] : [];
  const doctor = {
    meta, keyLines, body, bodyLine, lines, prose, places, lead,
    meanings: _meaningsIn(lead, places, prose),
    proseWidth: _rawW(prose.join('\n').replace(/\s+/g, '')),
    sections: _doctorSections(prose),
    findings: [],
  };
  _doctorLeadFinding(doctor);
  _doctorHeadingFindings(doctor);
  _doctorSectionFindings(doctor);
  _doctorParagraphFindings(doctor);
  _doctorAltFindings(doctor);
  _doctorAcronymFinding(doctor);
  _doctorMeaningFindings(doctor);
  _doctorDeepFinding(doctor);
  _doctorTemplateFindings(doctor);
  _doctorLongItemFindings(doctor);
  return { findings: doctor.findings.sort((a, b) => a.line - b.line) };
}

const _placeholderPatterns = new Map();
function _placeholderPattern(tag) {
  if (!_placeholderPatterns.has(tag)) _placeholderPatterns.set(tag, new RegExp(`\\x00${tag}(\\d{1,6})\\x00`, 'g'));
  return _placeholderPatterns.get(tag);
}
function _restorePh(s, ph, tag) {
  const marker = `\x00${tag}`;
  if (!s.includes(marker)) return s;
  const re = _placeholderPattern(tag);
  const limit = ph.length + 1;
  for (let k = 0; k < limit && s.includes(marker); k++) {
    const next = s.replace(re, (_, i) => {
      const idx = +i;
      return idx < ph.length ? ph[idx] : '';
    });
    if (next === s) break;
    s = next;
  }
  return s;
}

function _plainPhText(s, ph, tag) {
  return _unescapeHtml(_restorePh(s, ph, tag).replace(/<[^>]+>/g, '')).replace(/\x00/g, '');
}

const _pageBodyText = (lang, key, params) => i18nText(lang, `page.body.${key}`, params);
const _PAGE_WORDS_BY_LANGUAGE = new Map();
const _pageWordsIn = lang => ({
  explainTerm: term => _pageBodyText(lang, 'explainTerm', { term }),
  flowDiagram: _pageBodyText(lang, 'flowDiagram'),
  filterAll: _pageBodyText(lang, 'filterAll'),
  filterGroup: _pageBodyText(lang, 'filterGroup'),
  checklistDone: _pageBodyText(lang, 'checklistDone'),
  calloutTitles: Object.fromEntries(['info', 'warn', 'danger', 'ok'].map(variant => [variant, _pageBodyText(lang, `callout.${variant}`)])),
  tldrTitle: _pageBodyText(lang, 'tldrTitle'),
  analogyTitle: _pageBodyText(lang, 'analogyTitle'),
  simpleTitle: _pageBodyText(lang, 'simpleTitle'),
  deepTitle: _pageBodyText(lang, 'deepTitle'),
  showDeep: _pageBodyText(lang, 'showDeep'),
  detailsTitle: _pageBodyText(lang, 'detailsTitle'),
  beforeAfter: [_pageBodyText(lang, 'before'), _pageBodyText(lang, 'after')],
  pickerTitle: _pageBodyText(lang, 'pickerTitle'),
  back: _pageBodyText(lang, 'back'),
  copy: _pageBodyText(lang, 'copy'),
  linkTo: heading => _pageBodyText(lang, 'linkTo', { heading }),
  readAloud: heading => _pageBodyText(lang, 'readAloud', { heading }),
  listen: _pageBodyText(lang, 'listen'),
});
function _pageWords(lang) {
  if (!_PAGE_WORDS_BY_LANGUAGE.has(lang)) _PAGE_WORDS_BY_LANGUAGE.set(lang, _pageWordsIn(lang));
  return _PAGE_WORDS_BY_LANGUAGE.get(lang);
}

const _escapeForRegExp = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const _glossaryWordPattern = w => (/^[A-Za-z0-9 _-]+$/.test(w) ? `(?<![A-Za-z0-9_&#])${_escapeForRegExp(w)}(?![A-Za-z0-9_])` : _escapeForRegExp(w));
function _glossaryTermPattern(byWord) {
  if (!byWord.size) return null;
  return new RegExp([...byWord.keys()].sort((a, b) => b.length - a.length).map(_glossaryWordPattern).join('|'), 'g');
}
function _collectGlossary(page) {
  const glossaryId = _makeSlugger();
  for (const { head, desc } of _glossaryEntries(page.lines)) {
    const names = _glossaryNames(head);
    if (!names.length || !desc) continue;
    const item = { id: 'glossary-' + glossaryId(names[0]), term: names[0], aliases: names.slice(1), desc };
    page.gloss.push(item);
    page.terms[item.id] = { title: names[0], desc, href: '#' + item.id };
    _balloonWords(names).forEach(w => page.byWord.set(w, item));
  }
}
const _FRONTMATTER_ALLOWED_VALUES = [['toc', ['auto', 'true', 'false']], ['depth', ['simple', 'full']]];
function _warnAboutUnknownFrontmatterValues(page, keyLines) {
  for (const [key, allowed] of _FRONTMATTER_ALLOWED_VALUES) {
    if (!Object.hasOwn(page.meta, key) || allowed.includes(page.meta[key].toLowerCase())) continue;
    _warn(page, keyLines[key], 'frontmatterValue', { key, value: _pythonRepr(page.meta[key]), choices: allowed.slice(0, -1).join(', '), last: allowed[allowed.length - 1] });
  }
}
function _newPage(raw, { bookFiles = {}, readLocalImage = null, messageLang = I18N_BASE_LANGUAGE } = {}) {
  const { meta, body, keyLines, bodyLine } = _splitFrontmatter(raw);
  const ja = _isJa(body);
  const page = {
    meta, ja, words: _pageWords(_languageOf(ja)), lines: _numbered(body.split('\n'), bodyLine), bookFiles, readLocalImage,
    gloss: [], byWord: new Map(), terms: {}, glossRe: null,
    seenSec: new Set(), headings: [], search: [], slug: null,
    h1: null, hasDeep: false, hasHome: false, views: [], secNum: 0, chkSeq: 0, tipSeq: 0, pendingSearch: null,
    nesting: 0, warnings: [], line: bodyLine, messageLang,
  };
  _warnAboutUnknownFrontmatterValues(page, keyLines);
  _collectGlossary(page);
  page.glossRe = _glossaryTermPattern(page.byWord);
  page.slug = _makeSlugger(_PAGE_IDS);
  page.gloss.forEach(g => page.search.push({ title: g.term, sub: g.desc.slice(0, 100), href: '#' + g.id, q: [g.term, ...g.aliases, g.desc].join(' ').toLowerCase() }));
  return page;
}

function _termButton(page, key, label, clean, desc, href) {
  if (!(key in page.terms)) page.terms[key] = { title: clean, desc, href };
  return `<button type="button" class="dk-term" data-term="${_escAttr(key)}" aria-label="${page.words.explainTerm(_escAttr(clean))}" aria-expanded="false">${label}<span class="dk-help" aria-hidden="true">?</span></button>`;
}
function _tipBalloon(page, label, desc, plainLabel) {
  page.tipSeq++;
  return _termButton(page, 'tip-' + page.tipSeq, label, plainLabel, desc, '');
}
function _glossaryBalloonOnce(page, word, hold) {
  const item = page.byWord.get(word);
  if (!item || page.seenSec.has(item.id)) return word;
  page.seenSec.add(item.id);
  return hold(_termButton(page, item.id, word, word, item.desc, '#' + item.id));
}
function _linkGlossaryTerms(page, txt, hold) {
  return txt.split(/(\x00I\d+\x00)/g).map((seg, idx) => (
    idx % 2 === 1 ? seg : seg.replace(page.glossRe, word => _glossaryBalloonOnce(page, word, hold))
  )).join('');
}
const _INLINE_IMAGE_RE = _linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g');
const _INLINE_BUTTON_RE = _linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(btn-primary|btn)\}`, 'g');
const _INLINE_LINK_RE = _linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g');
const _linkHref = (page, u) => _escAttr(_rewriteLink(_unescapeHtml(u.trim()), page.bookFiles));
const _buttonClass = variant => (variant === 'btn-primary' ? 'dk-btn dk-btn-primary' : 'dk-btn');
const _whenFound = (txt, found, step) => (found ? step(txt) : txt);
const _inlineCodeHtml = code => `<code>${_escAttr(code)}</code>`;
const _tableCodeHtml = code => `<code>${_escAttr(code).replace(_CODE_BREAK_RE, '$1<wbr>')}</code>`;
function _inline(page, txt, linkGlossary = true, codeHtml = _inlineCodeHtml) {
  txt = _whenFound(txt, txt.includes('\x00'), t => t.replace(/\x00/g, ''));
  const ph = [];
  const hold = s => { ph.push(s); return `\x00I${ph.length - 1}\x00`; };
  txt = _whenFound(txt, txt.includes('`'), t => t.replace(_CODE_SPAN_RE, (_, c) => hold(codeHtml(c))));
  txt = _whenFound(txt, txt.includes('<'), t => _subLazyPairs(t, _INLINE_HTML_KEPT_WHEN_SAFE, _INLINE_HTML_PAIRS, m => (_rawHtmlSafe(m) ? hold(m) : m)));
  txt = _escDocText(txt);
  txt = _whenFound(txt, txt.includes('{'), t => t.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, (_, a, b) => hold(`<ruby>${a}<rp>(</rp><rt>${b}</rt><rp>)</rp></ruby>`)));
  txt = _whenFound(txt, txt.includes('[['), t => t.replace(/\[\[([^\[\]]+)\]\]/g, (_, k) => hold(`<kbd class="dk-kbd">${k}</kbd>`)));
  txt = _whenFound(txt, txt.includes('{tip='), t => t.replace(/\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g, (_, l, a, b) => hold(_tipBalloon(page, l, _plainPhText(a || b, ph, 'I'), _plainPhText(l, ph, 'I')))));
  txt = _whenFound(txt, txt.includes('!['), t => t.replace(_INLINE_IMAGE_RE, (_, alt, u) => hold(_imageHtml(page, _plainPhText(alt, ph, 'I'), _unescapeHtml(u.trim()), false))));
  txt = _whenFound(txt, txt.includes('{.btn'), t => t.replace(_INLINE_BUTTON_RE, (_, l, u, title, c) => hold(`<a class="${_buttonClass(c)}" href="${_linkHref(page, u)}"${_titleAttr(title)}>${l}</a>`)));
  txt = _whenFound(txt, txt.includes('{.badge}'), t => t.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_, l) => hold(`<span class="dk-badge">${l}</span>`)));
  txt = _whenFound(txt, txt.includes(']('), t => t.replace(_INLINE_LINK_RE, (_, l, u, title) => hold(`<a href="${_linkHref(page, u)}"${_titleAttr(title)}>${l}</a>`)));
  if (linkGlossary && page.glossRe) txt = _linkGlossaryTerms(page, txt, hold);
  txt = _whenFound(txt, txt.includes('---') || txt.includes('—'), t => t.replace(/(?:^|\s)(?:---|—)(?:\s|$)/g, () => hold('<span class="dk-dash" aria-hidden="true">—</span>')));
  txt = _whenFound(txt, txt.includes('--'), t => t.replace(/(?<=\d)--(?=\d)/g, '–').replace(/\s--\s/g, ' – '));
  txt = _whenFound(txt, txt.includes('=='), t => t.replace(/==(.+?)==/g, '<mark class="dk-mark">$1</mark>'));
  txt = _whenFound(txt, txt.includes('*'), t => t.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>'));
  txt = _whenFound(txt, txt.includes('~~'), t => t.replace(/~~(.+?)~~/g, '<del>$1</del>'));
  return _restorePh(txt, ph, 'I');
}
const _inlineTitle = (page, text) => _inline(page, text, false);
const _tableCellHtml = (page, text) => _inline(page, text, false, _tableCodeHtml);

const _FLOW_BOX_HEIGHT = 54;
const _f1 = v => v.toFixed(1);
function _flowNode(part) {
  let text = (part || '').trim();
  const highlighted = text.startsWith('*') && text.endsWith('*') && text.length > 2;
  if (highlighted) text = text.slice(1, -1).trim();
  const withSub = text.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
  return withSub ? [withSub[1].trim(), withSub[2].trim(), highlighted] : [text, '', highlighted];
}
function _flowRow(line) {
  const parts = line.split(/\s*(?:-\[([^\]]+)\]->|->|→)\s*/);
  const nodes = parts.filter((_, idx) => idx % 2 === 0).map(part => _flowNode(part));
  const edges = parts.filter((_, idx) => idx % 2 === 1).map(part => (part || '').trim());
  return [nodes, edges];
}
function _flowNodeLabel(text, sub, cx, y) {
  if (!sub) return `<text class="dk-flow-label" x="${cx}" y="${y + 32}" text-anchor="middle">${_escAttr(text)}</text>`;
  return `<text class="dk-flow-label" x="${cx}" y="${y + 23}" text-anchor="middle">${_escAttr(text)}</text><text class="dk-flow-sub" x="${cx}" y="${y + 41}" text-anchor="middle">${_escAttr(sub)}</text>`;
}
const _flowBoxWidth = (text, sub) => Math.max(116, Math.floor(Math.max(_visW(text) * 8 + 32, sub ? _visW(sub) * 6.5 + 28 : 0)));
function _drawFlowNode(els, [text, sub, highlighted], x, y) {
  const bw = _flowBoxWidth(text, sub);
  els.push(`<rect class="${highlighted ? 'dk-flow-box-hi' : 'dk-flow-box'}" x="${x}" y="${y}" width="${bw}" height="${_FLOW_BOX_HEIGHT}" rx="8"/>`);
  els.push(_flowNodeLabel(text, sub, _f1(x + bw / 2), y));
  return x + bw;
}
function _drawFlowEdge(els, label, x1, y) {
  const gap = label ? Math.max(48, _visW(label) * 7 + 26) : 48, x2 = x1 + gap, cy = y + _FLOW_BOX_HEIGHT / 2;
  els.push(`<line class="dk-flow-edge" x1="${x1}" y1="${_f1(cy)}" x2="${x2 - 8}" y2="${_f1(cy)}"/><polygon class="dk-flow-arrow" points="${x2 - 8},${_f1(cy - 4.5)} ${x2},${_f1(cy)} ${x2 - 8},${_f1(cy + 4.5)}"/>`);
  if (label) els.push(`<text class="dk-flow-edge-lbl" x="${_f1((x1 + x2 - 4) / 2)}" y="${_f1(cy - 8)}" text-anchor="middle">${_escAttr(label)}</text>`);
  return x2;
}
function _drawFlowRow(els, [nodes, edges], y) {
  let x = 16;
  for (let ni = 0; ni < nodes.length; ni++) {
    x = _drawFlowNode(els, nodes[ni], x, y);
    if (ni < nodes.length - 1) x = _drawFlowEdge(els, edges[ni] || '', x, y);
  }
  return x;
}
function _flowSvg(rows) {
  const els = [];
  let y = 16, width = 0;
  for (const row of rows) {
    width = Math.max(width, _drawFlowRow(els, row, y) + 16);
    y += _FLOW_BOX_HEIGHT + 24;
  }
  const height = y - 8;
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${els.join('')}</svg>`;
}
const _FLOW_SLOT = _FLOW_BOX_HEIGHT + 24;
const _flowRepeats = rows => {
  const names = rows.flatMap(([nodes]) => nodes.map(([text]) => text)).filter(Boolean);
  return new Set(names).size < names.length;
};
function _flowNodeId(graph, [text, sub, highlighted]) {
  const key = text ? `=${text}` : `#${graph.nodes.length}`;
  const id = graph.ids.get(key) ?? graph.nodes.push([text, '', false]) - 1;
  const [, firstSub, accented] = graph.nodes[id];
  graph.ids.set(key, id);
  graph.nodes[id] = [text, firstSub || sub, accented || highlighted];
  return id;
}
function _flowAddEdge(edges, from, to, label) {
  const key = `${from}>${to}`;
  const edge = edges.get(key) || { from, to, labels: [] };
  if (label && !edge.labels.includes(label)) edge.labels.push(label);
  edges.set(key, edge);
}
function _flowGraph(rows) {
  const graph = { nodes: [], ids: new Map(), edges: new Map() };
  for (const [nodes, labels] of rows) {
    const ids = nodes.map(node => _flowNodeId(graph, node));
    for (let i = 1; i < ids.length; i++) _flowAddEdge(graph.edges, ids[i - 1], ids[i], labels[i - 1] || '');
  }
  const edges = [...graph.edges.values()].map(edge => ({ from: edge.from, to: edge.to, label: edge.labels.join(', ') }));
  return { nodes: graph.nodes, edges };
}
function _flowMarkBackEdges(count, edges) {
  const out = Array.from({ length: count }, () => []);
  for (const edge of edges) out[edge.from].push(edge);
  const state = new Array(count).fill(0);
  const visit = id => {
    state[id] = 1;
    for (const edge of out[id]) {
      edge.back = state[edge.to] === 1;
      if (!state[edge.to]) visit(edge.to);
    }
    state[id] = 2;
  };
  for (let id = 0; id < count; id++) if (!state[id]) visit(id);
}
function _flowLayers(count, links) {
  const preds = Array.from({ length: count }, () => []);
  const succs = Array.from({ length: count }, () => []);
  for (const [u, v] of links) {
    preds[v].push(u);
    succs[u].push(v);
  }
  const layerOf = new Array(count).fill(-1);
  const depth = id => {
    if (layerOf[id] < 0) layerOf[id] = Math.max(0, ...preds[id].map(p => depth(p) + 1));
    return layerOf[id];
  };
  for (let id = 0; id < count; id++) depth(id);
  for (let id = 0; id < count; id++) if (!preds[id].length && succs[id].length) layerOf[id] = Math.min(...succs[id].map(s => layerOf[s])) - 1;
  return layerOf;
}
function _flowChain(layerOf, below, [u, v, back]) {
  const chain = [u];
  for (let layer = layerOf[u] + 1; layer < layerOf[v]; layer++) chain.push(layerOf.push(layer) - 1);
  if (back) chain.slice(1).forEach(id => below.add(id));
  chain.push(v);
  return chain;
}
const _flowSlotY = (lay, id) => {
  const column = lay.order[lay.layerOf[id]];
  return (lay.slots - column.length) * _FLOW_SLOT / 2 + column.indexOf(id) * _FLOW_SLOT;
};
function _flowBary(lay, id, near) {
  if (lay.below.has(id)) return Number.MAX_SAFE_INTEGER;
  if (!near.length) return _flowSlotY(lay, id);
  return near.reduce((sum, n) => sum + _flowSlotY(lay, n), 0) / near.length;
}
function _flowSweep(lay, layers, near) {
  for (const layer of layers) {
    const at = new Map(lay.order[layer].map(id => [id, _flowBary(lay, id, near[id])]));
    lay.order[layer] = [...lay.order[layer]].sort((a, b) => at.get(a) - at.get(b));
  }
}
function _flowOrder(layerOf, chains, below) {
  const preds = layerOf.map(() => []);
  const succs = layerOf.map(() => []);
  for (const chain of chains) {
    for (let i = 1; i < chain.length; i++) preds[chain[i]].push(chain[i - 1]);
    for (let i = 1; i < chain.length; i++) succs[chain[i - 1]].push(chain[i]);
  }
  const order = Array.from({ length: Math.max(...layerOf) + 1 }, () => []);
  layerOf.forEach((layer, id) => order[layer].push(id));
  const lay = { layerOf, order, below, slots: Math.max(...order.map(column => column.length)) };
  const layers = order.map((_, layer) => layer);
  for (let pass = 0; pass < 2; pass++) {
    _flowSweep(lay, layers.slice(1), preds);
    _flowSweep(lay, [...layers].reverse().slice(1), succs);
  }
  return lay;
}
function _flowRunOf(last, back) {
  if (last <= 1) return 0;
  return back ? last - 1 : 1;
}
function _flowRoute(lay, edge, chain, off) {
  const last = chain.length - 1;
  const ys = chain.map((id, i) => lay.top[id] + _FLOW_BOX_HEIGHT / 2 + (i === 0 || i === last ? off : 0));
  const run = _flowRunOf(last, edge.back);
  return { chain, ys, back: edge.back, label: edge.label, run, labelAt: edge.back ? last - 1 : 0 };
}
const _flowWiden = (gaps, gap, width) => { gaps[gap] = Math.max(gaps[gap], width); };
function _flowFit(lay, w, gaps, { chain, ys, label, run, labelAt }) {
  for (let i = 1; i < chain.length; i++) _flowWiden(gaps, lay.layerOf[chain[i - 1]], ys[i] === ys[i - 1] ? 48 : 64);
  if (!label) return;
  const [sizes, at] = run ? [w, run] : [gaps, labelAt];
  _flowWiden(sizes, lay.layerOf[chain[at]], _visW(label) * 7 + 26);
}
function _flowColumns(lay, widths, routes) {
  const w = lay.order.map(column => Math.max(0, ...column.map(id => widths[id] || 0)));
  const gaps = w.map(() => 48);
  for (const route of routes) _flowFit(lay, w, gaps, route);
  const x = [16];
  for (let layer = 1; layer < w.length; layer++) x.push(x[layer - 1] + w[layer - 1] + gaps[layer - 1]);
  return { x, w };
}
function _flowLayout(graph) {
  const count = graph.nodes.length;
  const edges = graph.edges.filter(edge => edge.from !== edge.to);
  _flowMarkBackEdges(count, edges);
  const links = edges.map(edge => edge.back ? [edge.to, edge.from, true] : [edge.from, edge.to, false]);
  const layerOf = _flowLayers(count, links);
  const below = new Set();
  const chains = links.map(link => _flowChain(layerOf, below, link));
  const lay = _flowOrder(layerOf, chains, below);
  lay.top = layerOf.map((_, id) => 16 + _flowSlotY(lay, id));
  const pairs = new Set(edges.map(edge => `${edge.from}>${edge.to}`));
  const offOf = edge => {
    if (edge.back) return 12;
    return pairs.has(`${edge.to}>${edge.from}`) ? -12 : 0;
  };
  lay.routes = edges.map((edge, i) => _flowRoute(lay, edge, chains[i], offOf(edge)));
  lay.widths = graph.nodes.map(([text, sub]) => _flowBoxWidth(text, sub));
  return Object.assign(lay, _flowColumns(lay, lay.widths, lay.routes));
}
function _flowPush(points, x, y) {
  const n = points.length;
  if (n > 1 && points[n - 1][1] === y && points[n - 2][1] === y) {
    points[n - 1] = [x, y];
    return;
  }
  if (!n || points[n - 1][0] !== x || points[n - 1][1] !== y) points.push([x, y]);
}
const _flowColumnEnd = (lay, id) => lay.x[lay.layerOf[id]] + lay.w[lay.layerOf[id]];
const _flowLeft = (lay, id) => lay.x[lay.layerOf[id]];
function _flowRoutePoints(lay, { chain, ys, back }) {
  const last = chain.length - 1;
  const start = _flowLeft(lay, chain[0]) + lay.widths[chain[0]] + (back ? 8 : 0);
  const points = [[start, ys[0]]];
  for (let i = 1; i <= last; i++) {
    const end = _flowColumnEnd(lay, chain[i - 1]), left = _flowLeft(lay, chain[i]);
    _flowPush(points, Math.max(end, start), ys[i - 1]);
    _flowPush(points, Math.max(end + 8, start), ys[i - 1]);
    _flowPush(points, left - 16, ys[i]);
    _flowPush(points, i < last ? left : left - (back ? 0 : 8), ys[i]);
  }
  return points;
}
const _flowArrow = (x, y, dir) => `<polygon class="dk-flow-arrow" points="${x - 8 * dir},${_f1(y - 4.5)} ${x},${_f1(y)} ${x - 8 * dir},${_f1(y + 4.5)}"/>`;
function _flowLabelAt(lay, { chain, ys, back, run, labelAt: at }) {
  if (run) return [_flowLeft(lay, chain[run]) + lay.w[lay.layerOf[chain[run]]] / 2, ys[run] - 8];
  const x = (_flowColumnEnd(lay, chain[at]) + _flowLeft(lay, chain[at + 1]) + (back ? 4 : -4)) / 2;
  return [x, back ? Math.max(ys[at], ys[at + 1]) + 16 : Math.min(ys[at], ys[at + 1]) - 8];
}
function _drawFlowRoute(els, arrows, lay, route) {
  const points = _flowRoutePoints(lay, route);
  els.push(`<polyline class="dk-flow-edge" points="${points.map(([x, y]) => `${x},${y}`).join(' ')}"/>`);
  const [x, y] = route.back ? points[0] : points.at(-1);
  arrows.add(route.back ? _flowArrow(x - 8, y, -1) : _flowArrow(x + 8, y, 1));
  if (!route.label) return;
  const [lx, ly] = _flowLabelAt(lay, route);
  els.push(`<text class="dk-flow-edge-lbl" x="${_f1(lx)}" y="${_f1(ly)}" text-anchor="middle">${_escAttr(route.label)}</text>`);
}
function _drawFlowSelfLoop(els, label, right, y) {
  els.push(`<polyline class="dk-flow-edge" points="${right - 16},${y} ${right - 16},${y - 10} ${right - 40},${y - 10} ${right - 40},${y - 8}"/>`);
  els.push(`<polygon class="dk-flow-arrow" points="${right - 44.5},${y - 8} ${right - 40},${y} ${right - 35.5},${y - 8}"/>`);
  if (label) els.push(`<text class="dk-flow-edge-lbl" x="${_f1(right - 52)}" y="${_f1(y - 3)}" text-anchor="end">${_escAttr(label)}</text>`);
}
function _flowGraphSvg(rows) {
  const graph = _flowGraph(rows);
  const lay = _flowLayout(graph);
  const els = [], arrows = new Set();
  for (const route of lay.routes) _drawFlowRoute(els, arrows, lay, route);
  els.push(...arrows);
  graph.nodes.forEach((node, id) => _drawFlowNode(els, node, _flowLeft(lay, id), lay.top[id]));
  for (const edge of graph.edges.filter(e => e.from === e.to)) _drawFlowSelfLoop(els, edge.label, _flowLeft(lay, edge.from) + lay.widths[edge.from], lay.top[edge.from]);
  const last = lay.x.length - 1;
  const width = lay.x[last] + lay.w[last] + 16, height = 16 + lay.slots * _FLOW_SLOT - 8;
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${els.join('')}</svg>`;
}
function _renderFlow(page, cap, inner) {
  const rows = inner.map(l => l.trim()).filter(Boolean).map(l => _flowRow(l)).filter(([nodes]) => nodes.length);
  if (!rows.length) return '';
  const aria = _escAttr(cap || page.words.flowDiagram);
  return `<figure class="dk-flow" role="img" aria-label="${aria}">${_flowRepeats(rows) ? _flowGraphSvg(rows) : _flowSvg(rows)}${cap ? `<figcaption>${_inlineTitle(page, cap)}</figcaption>` : ''}</figure>`;
}

function _fenceAfter(fence, st) {
  if (fence) return _closesFence(fence, st) ? null : fence;
  return _FENCE_RE.test(st) ? _fenceOpenedBy(st) : null;
}
function _linesOfCodeFences(inner) {
  let fence = null;
  return inner.map(line => {
    const st = line.trim(), inFence = Boolean(fence) || _FENCE_RE.test(st);
    fence = _fenceAfter(fence, st);
    return inFence;
  });
}
function _sectionsBySubheading(inner) {
  const intro = _numbered([], _sourceLine(inner, 0)), sections = [], inFence = _linesOfCodeFences(inner);
  for (const [k, line] of inner.entries()) {
    const heading = !inFence[k] && line.trim().match(/^###\s+(.+)$/);
    if (heading) sections.push({ heading: heading[1].trim(), lines: _numbered([], _sourceLine(inner, k + 1)) });
    else if (sections.length) sections[sections.length - 1].lines.push(line);
    else intro.push(line);
  }
  return { intro, sections };
}
function _cardHeadAndTag(heading) {
  const tagMatch = heading.match(/\s+\[([^\]]+)\]$/);
  const tagged = tagMatch && (!heading.startsWith('[') || (heading.includes('](') && tagMatch.index > heading.indexOf(')')));
  return tagged ? { head: heading.slice(0, tagMatch.index).trim(), tag: tagMatch[1].trim() } : { head: heading, tag: '' };
}
function _cardHeadingHtml(page, head) {
  const step = head.match(/^(\d+)\.\s+(.+)$/);
  return step ? `<span class="dk-badge dk-badge-step">${step[1]}</span><span>${_inlineTitle(page, step[2])}</span>` : _inlineTitle(page, head);
}
const _HAS_LINK = /<a\b/;
function _renderCard(page, { head, tag, lines }) {
  const link = head.match(_CARD_LINK_HEADING_RE), bodyHtml = _renderBlocks(page, lines);
  const grp = tag ? ` data-group="${_escAttr(tag)}"` : '', pill = tag ? `<span class="dk-badge">${_escAttr(tag)}</span>` : '';
  if (link && !_HAS_LINK.test(bodyHtml)) {
    return `<a class="dk-card"${grp} href="${_escAttr(_rewriteLink(link[2].trim(), page.bookFiles))}"><h3 class="dk-card-title"><span>${_inlineTitle(page, link[1])}</span><span class="dk-card-arrow" aria-hidden="true">→</span></h3>${pill}${bodyHtml}</a>`;
  }
  return `<div class="dk-card"${grp}><h3 class="dk-card-title">${_cardHeadingHtml(page, head)}</h3>${pill}${bodyHtml}</div>`;
}
function _cardFilters(page, groups) {
  const btns = [`<button type="button" class="dk-filter-btn" data-filter="all" aria-pressed="true">${page.words.filterAll}</button>`,
    ...groups.map(g => `<button type="button" class="dk-filter-btn" data-filter="${_escAttr(g)}" aria-pressed="false">${_escAttr(g)}</button>`)];
  return `<div class="dk-filters" role="group" aria-label="${page.words.filterGroup}">${btns.join('')}</div>`;
}
function _renderCards(page, arg, inner) {
  const cls = arg.toLowerCase().split(/\s+/).includes('2') ? 'dk-cards dk-cards-2' : 'dk-cards';
  const { intro, sections } = _sectionsBySubheading(inner);
  const cards = sections.map(({ heading, lines }) => ({ ..._cardHeadAndTag(heading), lines }));
  const groups = [...new Set(cards.map(card => card.tag).filter(Boolean))];
  const html = cards.map(card => _renderCard(page, card)).join('');
  if (groups.length < 2) return `${_renderBlocks(page, intro)}<div class="${cls}">${html}</div>`;
  const filters = _cardFilters(page, groups);
  return `${_renderBlocks(page, intro)}<div data-filter-scope>${filters}<div class="${cls}">${html}</div></div>`;
}

const _indentOf = line => line.length - line.trimStart().length;
function _nextFilledLine(ls, j) {
  while (j < ls.length && !ls[j].trim()) j++;
  return j;
}
function _listShape(line) {
  const isOl = _OL_RE.test(line), pattern = isOl ? _OL_RE : _UL_RE;
  return { isOl, pattern, base: line.match(pattern)[1].length };
}
const _isDeeperListItem = (marker, base) => Boolean(marker) && marker[1].length > base;
function _listLineKind(line, base) {
  const bullet = line.match(_UL_RE), number = line.match(_OL_RE);
  if (_isDeeperListItem(bullet, base) || _isDeeperListItem(number, base)) return 'nested';
  if (bullet || number) return 'end';
  return line.startsWith(' '.repeat(base + 2)) && !_FENCE_RE.test(line.trim()) ? 'continuation' : 'end';
}
function _scanItemLines(ls, i, base, item, render) {
  while (i < ls.length && ls[i].trim()) {
    const kind = _listLineKind(ls[i], base);
    if (kind === 'end') return i;
    if (kind === 'continuation') {
      item.text.push(ls[i].trim());
      i++;
      continue;
    }
    const [nested, next] = render.nested(ls, i);
    item.sub += nested;
    i = next;
  }
  return i;
}
const _isIndentedUnder = (line, base) => _indentOf(line) >= base + 2;
function _belongsToItemBlock(ls, i, base) {
  if (ls[i].trim()) return _isIndentedUnder(ls[i], base);
  const following = _nextFilledLine(ls, i);
  return following < ls.length && _isIndentedUnder(ls[following], base);
}
function _scanItemIndentedBlock(ls, i, base, item, render) {
  const first = _nextFilledLine(ls, i);
  if (first >= ls.length || !_isIndentedUnder(ls[first], base)) return i;
  let end = i;
  while (end < ls.length && _belongsToItemBlock(ls, end, base)) end++;
  const block = ls.slice(i, end);
  const cut = Math.min(...block.filter(b => b.trim()).map(_indentOf));
  item.sub += render.blocks(_numbered(block.map(b => b.slice(cut)), _sourceLine(ls, i)));
  return end;
}
function _nextSiblingItem(ls, i, shape) {
  const j = _nextFilledLine(ls, i);
  const marker = j < ls.length ? ls[j].match(shape.pattern) : null;
  return j > i && marker && marker[1].length === shape.base ? j : i;
}
function _scanListItems(ls, start, shape, render) {
  const items = [];
  let i = start;
  while (i < ls.length) {
    const marker = ls[i].match(shape.pattern);
    if (!marker || marker[1].length !== shape.base) break;
    const item = { text: [marker[2].trim()], sub: '', line: _sourceLine(ls, i) };
    i = _scanItemLines(ls, i + 1, shape.base, item, render);
    i = _scanItemIndentedBlock(ls, i, shape.base, item, render);
    items.push(render.item(item.text, item.sub, item.line));
    i = _nextSiblingItem(ls, i, shape);
  }
  return { items, next: i };
}

function _listEntry(page, text, sub, line) {
  const joined = text.join(' '), task = joined.match(/^\[([ xX])\]\s+(.*)$/);
  if (!task) return { done: null, html: _atLine(page, line, () => _inline(page, joined)), sub };
  return { done: task[1].toLowerCase() === 'x', html: _atLine(page, line, () => _inline(page, task[2])), sub };
}
function _checklistHtml(page, entries) {
  page.chkSeq++;
  const cid = 'cl-' + page.chkSeq, done = entries.filter(e => e.done).length;
  const its = entries.map((e, idx) => `<li><label class="dk-check-item"><input type="checkbox" data-chk="${cid}-${idx}"${e.done ? ' checked' : ''}><span>${e.html}</span></label>${e.sub}</li>`);
  return `<div class="dk-check-wrap" data-checklist="${cid}"><div class="dk-check-head"><span data-chk-count>${done} / ${entries.length} ${page.words.checklistDone}</span><span class="dk-check-bar" aria-hidden="true"><i></i></span></div><ul class="dk-checklist">${its.join('')}</ul></div>`;
}
function _taskAwareItems(entries, persist, cid) {
  let taskIdx = 0;
  return entries.map(e => {
    if (e.done === null) return `<li>${e.html}${e.sub}</li>`;
    const chk = persist ? ` data-chk="${cid}-${taskIdx}"` : '';
    taskIdx++;
    return `<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox"${chk}${e.done ? ' checked' : ''}><span>${e.html}</span></label>${e.sub}</li>`;
  });
}
function _persistedChecklistId(page, persist) {
  if (!persist) return '';
  page.chkSeq++;
  return 'cl-' + page.chkSeq;
}
function _plainListHtml(page, firstLine, shape, entries) {
  const tag = shape.isOl ? 'ol' : 'ul';
  const startNum = shape.isOl ? parseInt(firstLine.match(/\s*(\d+)/)[1], 10) : 1;
  const persist = shape.base === 0 && entries.some(e => e.done !== null);
  const cid = _persistedChecklistId(page, persist);
  const its = _taskAwareItems(entries, persist, cid);
  return `<${tag}${persist ? ` data-checklist="${cid}"` : ''}${startNum === 1 ? '' : ` start="${startNum}"`}>${its.join('')}</${tag}>`;
}
const _staysInListShownAsText = (line, base) => {
  const marker = line.match(_UL_RE) || line.match(_OL_RE);
  return _indentOf(line) >= base + 2 || Boolean(marker && marker[1].length >= base);
};
function _endOfListShownAsText(ls, start) {
  const base = _listShape(ls[start]).base;
  let i = start + 1;
  while (i < ls.length) {
    const following = _nextFilledLine(ls, i);
    if (following === ls.length || !_staysInListShownAsText(ls[following], base)) return i;
    i = following + 1;
  }
  return i;
}
function _listShownAsText(ls, start) {
  const end = _endOfListShownAsText(ls, start);
  return [_sourceLinesAsText(ls.slice(start, end)), end];
}
function _parseList(page, ls, start) {
  if (_nestingExceeded(page, _sourceLine(ls, start))) return _listShownAsText(ls, start);
  return _insideNesting(page, () => _parseListWithinTheCap(page, ls, start));
}
function _parseListWithinTheCap(page, ls, start) {
  const shape = _listShape(ls[start]);
  const render = {
    nested: (lines, i) => _parseList(page, lines, i),
    blocks: lines => _renderBlocks(page, lines),
    item: (text, sub, line) => _listEntry(page, text, sub, line),
  };
  const { items, next } = _scanListItems(ls, start, shape, render);
  const isChecklist = !shape.isOl && shape.base === 0 && items.length > 0 && items.every(e => e.done !== null);
  return [isChecklist ? _checklistHtml(page, items) : _plainListHtml(page, ls[start], shape, items), next];
}

const _CALLOUT_VARIANTS = { info: 'info', note: 'info', tip: 'info', warn: 'warn', warning: 'warn', danger: 'danger', ok: 'ok' };
function _renderCallout(page, arg, inner, kind) {
  const variant = _CALLOUT_VARIANTS[kind];
  return `<div class="dk-callout dk-callout-${variant}" role="note"><p class="dk-callout-title">${_inlineTitle(page, arg || page.words.calloutTitles[variant])}</p>${_renderBlocks(page, inner)}</div>`;
}
function _renderTldr(page, arg, inner) {
  const t = arg || page.words.tldrTitle;
  return `<section class="dk-tldr" aria-label="${_escAttr(t)}"><p class="dk-tldr-title">${_inlineTitle(page, t)}</p>${_renderBlocks(page, inner)}</section>`;
}
function _renderAnalogy(page, arg, inner) {
  const t = arg || page.words.analogyTitle;
  return `<aside class="dk-analogy" aria-label="${_escAttr(t)}"><p class="dk-analogy-title">${_inlineTitle(page, t)}</p>${_renderBlocks(page, inner)}</aside>`;
}
function _renderSimple(page, arg, inner) {
  page.hasDeep = true;
  return `<div class="dk-simple"><p class="dk-simple-title">${_inlineTitle(page, arg || page.words.simpleTitle)}</p>${_renderBlocks(page, inner)}</div>`;
}
function _renderDeep(page, arg, inner) {
  page.hasDeep = true;
  return `<div class="dk-deep" data-deep><div class="dk-deep-bar"><span class="dk-deep-label">${_inlineTitle(page, arg || page.words.deepTitle)}</span><button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">${page.words.showDeep}</button></div><div class="dk-deep-body">${_renderBlocks(page, inner)}</div></div>`;
}
function _renderDetails(page, arg, inner) {
  return `<details><summary>${_inlineTitle(page, arg || page.words.detailsTitle)}</summary><div class="dk-details-body">${_renderBlocks(page, inner)}</div></details>`;
}
function _renderSteps(page, arg, inner) {
  const parts = [], inFence = _linesOfCodeFences(inner);
  let pending = _numbered([], _sourceLine(inner, 0));
  for (let k = 0; k < inner.length;) {
    if (inFence[k] || !_isListItem(inner[k])) {
      pending.push(inner[k++]);
      continue;
    }
    parts.push(_renderBlocks(page, pending));
    const [listHtml, next] = _parseList(page, inner, k);
    pending = _numbered([], _sourceLine(inner, next));
    parts.push(listHtml.replace(/^<(?:ol|ul)\b([^>]*)>([\s\S]*)<\/(?:ol|ul)>$/, '<ol class="dk-steps"$1>$2</ol>'));
    k = next;
  }
  parts.push(_renderBlocks(page, pending));
  return parts.join('');
}
function _glossaryItemHtml(page, names, desc) {
  const known = page.byWord.get(names[0]);
  const gid = known ? known.id : 'glossary-' + page.slug(names[0]);
  const alias = names.length > 1 ? ` <span class="dk-note">(${_escAttr(names.slice(1).join(' / '))})</span>` : '';
  return `<div class="dk-glossary-item" id="${_escAttr(gid)}"><dt>${_escAttr(names[0])}${alias}</dt><dd>${_inlineTitle(page, desc)}</dd></div>`;
}
function _renderGlossary(page, arg, inner) {
  const rows = [];
  for (const line of inner) {
    const entry = _splitGlossaryEntry(line);
    const names = entry ? _glossaryNames(entry.head) : [];
    if (!names.length || !entry.desc) continue;
    rows.push(_glossaryItemHtml(page, names, entry.desc));
  }
  return `<dl class="dk-glossary">${rows.join('')}</dl>`;
}
function _beforeAfterLabels(page, arg) {
  if (!arg.includes('|')) return page.words.beforeAfter;
  const bar = arg.indexOf('|');
  return [arg.slice(0, bar).trim(), arg.slice(bar + 1).trim()];
}
function _splitAtFirstRule(inner) {
  const inFence = _linesOfCodeFences(inner);
  const rule = inner.findIndex((l, k) => !inFence[k] && _HR_RE.test(l.trim()));
  if (rule < 0) return [inner, _numbered([], _sourceLine(inner, inner.length))];
  return [_numbered(inner.slice(0, rule), _sourceLine(inner, 0)), _numbered(inner.slice(rule + 1), _sourceLine(inner, rule + 1))];
}
function _renderBeforeAfter(page, arg, inner) {
  const [before, after] = _beforeAfterLabels(page, arg);
  const [beforeLines, afterLines] = _splitAtFirstRule(inner);
  return `<div class="dk-ba"><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(before)}</span>${_renderBlocks(page, beforeLines)}</div><span class="dk-ba-to" aria-hidden="true">→</span><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(after)}</span>${_renderBlocks(page, afterLines)}</div></div>`;
}
function _renderPicker(page, arg, inner) {
  const t = arg || page.words.pickerTitle;
  const { intro, sections } = _sectionsBySubheading(inner);
  const btns = sections.map(({ heading }, idx) => `<button type="button" class="dk-picker-btn" role="tab" data-pick="${idx}" aria-selected="${idx === 0}">${_inlineTitle(page, heading)}</button>`);
  const panels = sections.map(({ lines }, idx) => `<div class="dk-picker-panel" role="tabpanel" data-panel="${idx}"${idx === 0 ? '' : ' hidden'}>${_renderBlocks(page, lines)}</div>`);
  return `<section class="dk-picker" data-picker aria-label="${_escAttr(t)}"><p class="dk-picker-title">${_inlineTitle(page, t)}</p>${_renderBlocks(page, intro)}<div class="dk-picker-tabs" role="tablist">${btns.join('')}</div>${panels.join('')}</section>`;
}
function _renderLeadParagraph(page, arg, inner, kind) {
  return `<p class="${kind === 'how' ? 'dk-how' : 'dk-lead'}">${_inline(page, inner.map(l => l.trim()).filter(Boolean).join(' '))}</p>`;
}
function _renderVals(page, arg, inner) {
  return `<div class="${/few/i.test(arg) ? 'dk-vals dk-vals-few' : 'dk-vals'}">${_renderBlocks(page, inner)}</div>`;
}
function _renderHome(page, arg, inner) {
  page.hasHome = true;
  return `<div class="dk-home" id="home">${_renderBlocks(page, inner)}</div>`;
}
function _viewTitle(body, vid) {
  const h2 = body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/);
  return h2 ? _unescapeHtml(h2[1].replace(/<[^>]+>/g, '')).replace(/#/g, '').trim() : vid;
}
function _renderView(page, arg, inner) {
  const named = arg.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'view';
  const vid = _PAGE_IDS.includes(named) ? `${named}-2` : named;
  page.seenSec.clear();
  const body = _renderBlocks(page, inner);
  page.views.push([vid, _viewTitle(body, vid)]);
  return `<section class="dk-view" id="${_escAttr(vid)}"><a class="dk-btn dk-btn-ghost" href="#home"><span class="dk-ico-back" aria-hidden="true">←</span><span>${page.words.back}</span></a>${body}</section>`;
}
function _renderSection(page, arg, inner) {
  return `<section>${_renderBlocks(page, inner)}</section>`;
}
function _renderUnknownDirective(page, arg, inner) {
  return _renderBlocks(page, inner);
}
const _DIRECTIVE_RENDERERS = {
  info: _renderCallout, note: _renderCallout, warn: _renderCallout, warning: _renderCallout, danger: _renderCallout, ok: _renderCallout, tip: _renderCallout,
  tldr: _renderTldr, summary: _renderTldr,
  analogy: _renderAnalogy,
  simple: _renderSimple,
  deep: _renderDeep,
  details: _renderDetails,
  flow: _renderFlow,
  steps: _renderSteps,
  glossary: _renderGlossary,
  ba: _renderBeforeAfter,
  picker: _renderPicker,
  cards: _renderCards,
  lead: _renderLeadParagraph, abstract: _renderLeadParagraph, how: _renderLeadParagraph,
  vals: _renderVals,
  home: _renderHome,
  view: _renderView,
  section: _renderSection,
};
function _directiveBlock(ls, i, st) {
  const opener = st.match(_DIR_OPEN_RE);
  if (!opener) return null;
  const { inner, next, closed } = _directiveBody(ls, i + 1);
  return { kind: opener[2].toLowerCase(), arg: (opener[3] || '').trim(), inner, next, closed, line: _sourceLine(ls, i) };
}
function _fencedCode(ls, start, marker) {
  const close = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`), code = [];
  let i = start;
  while (i < ls.length && !close.test(ls[i])) code.push(ls[i++]);
  return { code: code.join('\n'), next: i < ls.length ? i + 1 : i };
}
function _quotedLines(ls, i) {
  const quoted = _numbered([], _sourceLine(ls, i));
  while (i < ls.length && ls[i].trim().startsWith('>')) quoted.push(ls[i++].replace(/^\s*>\s?/, ''));
  return { quoted, next: i };
}
function _tableRows(ls, i) {
  const header = _splitRow(ls[i].trim()), rows = [];
  let next = i + 2;
  while (next < ls.length && ls[next].trim() && ls[next].includes('|')) rows.push(_splitRow(ls[next++].trim()));
  return { header, rows, next };
}
function _firstBlock(ctx, ls, i, st, top) {
  for (const render of _HTML_BLOCK_RENDERERS) {
    const block = render(ctx, ls, i, st, top);
    if (block) return block;
  }
  return null;
}
function _renderLineSequence(ctx, ls, top) {
  const out = [];
  for (let i = 0; i < ls.length;) {
    const st = ls[i].trim();
    if (!st) {
      i++;
      continue;
    }
    const block = _atLine(ctx, _sourceLine(ls, i), () => _firstBlock(ctx, ls, i, st, top) || _paragraphHtml(ctx, ls, i));
    out.push(block.html);
    i = block.next;
  }
  return out.join('\n');
}

function _warnAboutDirective(page, directive) {
  if (!directive.closed) _warn(page, directive.line, 'unclosedDirective', { kind: directive.kind });
  if (!Object.hasOwn(_DIRECTIVE_RENDERERS, directive.kind)) _warn(page, directive.line, 'unknownDirective', { kind: directive.kind });
}
function _directiveHtml(page, ls, i, st) {
  const directive = _directiveBlock(ls, i, st);
  if (!directive) return null;
  if (_nestingExceeded(page, directive.line)) return { html: _sourceLinesAsText(ls.slice(i, directive.next)), next: directive.next };
  _warnAboutDirective(page, directive);
  const render = Object.hasOwn(_DIRECTIVE_RENDERERS, directive.kind) ? _DIRECTIVE_RENDERERS[directive.kind] : _renderUnknownDirective;
  return { html: _insideNesting(page, () => render(page, directive.arg, directive.inner, directive.kind)), next: directive.next };
}
function _codeHtml(page, ls, i, st) {
  const fence = st.match(_FENCE_RE);
  if (!fence) return null;
  const lang = fence[2].trim() || 'code', { code, next } = _fencedCode(ls, i + 1, fence[1]);
  return { html: `<div class="dk-code"><div class="dk-code-bar"><span class="dk-code-lang">${_escAttr(lang)}</span><button type="button" class="dk-btn dk-btn-xs" data-copy>${page.words.copy}</button></div><pre><code>${_escAttr(code)}</code></pre></div>`, next };
}
function _endOfRawHtml(ls, start, close) {
  for (let k = start; k < ls.length; k++) if (ls[k].toLowerCase().includes(close)) return k + 1;
  return ls.length;
}
function _rawHtmlBlock(ls, i, st) {
  const opener = st.match(_RAW_HTML_OPEN);
  if (!opener) return null;
  const close = `</${opener[1].toLowerCase()}>`;
  const next = st.toLowerCase().includes(close) ? i + 1 : _endOfRawHtml(ls, i + 1, close);
  return { markup: ls.slice(i, next).join('\n'), next };
}
function _rawHtml(page, ls, i, st) {
  const raw = _rawHtmlBlock(ls, i, st);
  if (!raw) return null;
  return { html: _rawHtmlSafe(raw.markup) ? raw.markup : `<p>${_escText(raw.markup)}</p>`, next: raw.next };
}
function _blockImageHtml(page, ls, i, st) {
  const image = st.match(_BLOCK_IMAGE_RE);
  if (!image) return null;
  return { html: _imageHtml(page, _unescapeReferencesTheTextKeeps(image[1]), _unescapeReferencesTheTextKeeps(image[2].trim()), true), next: i + 1 };
}
function _listHeading(page, level, sl, plain) {
  const entry = { title: plain, sub: '', href: '#' + sl, q: plain.toLowerCase() };
  page.headings.push([level, sl, plain]);
  page.search.push(entry);
  page.pendingSearch = entry;
}
function _chapterNumber(page, isChapter, plain) {
  if (!isChapter || /^\d+[.)\s]/.test(plain)) return '';
  page.secNum++;
  return `<span class="dk-sec-num" aria-hidden="true">${String(page.secNum).padStart(2, '0')}</span>`;
}
const _isTocLevel = level => level === 2 || level === 3;
function _sectionHeadingHtml(page, level, rendered, plain, top) {
  const sl = page.slug(plain);
  const isChapter = top && level === 2;
  if (top && _isTocLevel(level)) _listHeading(page, level, sl, plain);
  const num = _chapterNumber(page, isChapter, plain);
  const aria = _escAttr(plain);
  const anchor = _isTocLevel(level) ? `<a class="dk-anchor" href="#${sl}" aria-label="${page.words.linkTo(aria)}">#</a>` : '';
  const speak = isChapter
    ? `<button type="button" class="dk-speak-sec" data-speak-section aria-pressed="false" aria-label="${page.words.readAloud(aria)}">${page.words.listen}</button>`
    : '';
  return `<h${level} id="${sl}">${num}${rendered}${anchor}${speak}</h${level}>`;
}
function _headingHtml(page, ls, i, st, top) {
  const heading = st.match(_HEADING_RE);
  if (!heading) return null;
  const level = heading[1].length;
  if (level === 2) page.seenSec.clear();
  const rendered = _inlineTitle(page, heading[2].trim());
  const plain = _unescapeHtml(rendered.replace(/<[^>]+>/g, '')).trim();
  if (level !== 1 || page.h1 !== null) return { html: _sectionHeadingHtml(page, level, rendered, plain, top), next: i + 1 };
  page.h1 = plain;
  return { html: `<h1>${rendered}</h1>`, next: i + 1 };
}
function _ruleHtml(page, ls, i, st) {
  return _HR_RE.test(st) ? { html: '<hr>', next: i + 1 } : null;
}
function _quoteHtml(page, ls, i, st) {
  if (!st.startsWith('>')) return null;
  const { quoted, next } = _quotedLines(ls, i);
  if (_nestingExceeded(page, _sourceLine(ls, i))) return { html: _sourceLinesAsText(ls.slice(i, next)), next };
  return { html: `<blockquote>${_insideNesting(page, () => _renderBlocks(page, quoted))}</blockquote>`, next };
}
function _listHtml(page, ls, i) {
  if (!_isListItem(ls[i])) return null;
  const [html, next] = _parseList(page, ls, i);
  return { html, next };
}
const _tableBodyCell = (page, row, c, ci) => (ci === 0 && row.length > 1 ? `<th>${_tableCellHtml(page, c)}</th>` : `<td>${_tableCellHtml(page, c)}</td>`);
const _tableBodyRow = (page, row) => '<tr>' + row.map((c, ci) => _tableBodyCell(page, row, c, ci)).join('') + '</tr>';
function _tableHtml(page, ls, i) {
  if (!_startsTable(ls, i)) return null;
  const { header, rows, next } = _tableRows(ls, i);
  const [cls, colgroup] = _tableLayout(header, rows);
  const body = rows.map((r, k) => _atLine(page, _sourceLine(ls, i + 2 + k), () => _tableBodyRow(page, r))).join('');
  return { html: `<div class="dk-table-wrap"><table${cls ? ` class="${cls}"` : ''}>${colgroup}<thead><tr>${header.map(c => `<th>${_tableCellHtml(page, c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`, next };
}
const _PARAGRAPH_BREAKERS = [_DIR_OPEN_RE, /^(#{1,6}\s|>)/, _FENCE_RE, _RAW_HTML_OPEN, _HR_RE, _BLOCK_IMAGE_RE];
function _endsParagraph(ls, i) {
  const st = ls[i].trim();
  return !st || _PARAGRAPH_BREAKERS.some(re => re.test(st)) || _isListItem(ls[i]) || _startsTable(ls, i);
}
function _paragraphLines(ls, i, endsParagraph) {
  const lines = [ls[i].trim()];
  let next = i + 1;
  while (next < ls.length && !endsParagraph(ls, next)) lines.push(ls[next++].trim());
  return { text: lines.join(' '), next };
}
function _completePendingSearch(page, paraRaw) {
  const entry = page.pendingSearch;
  if (!entry) return;
  const snip = _unescapeReferencesTheTextKeeps(paraRaw.replace(/[`*~\[\]{}|]+/g, '')).trim();
  entry.sub = snip.slice(0, 96);
  entry.q = `${entry.q} ${snip.toLowerCase()}`;
  page.pendingSearch = null;
}
function _paragraphHtml(page, ls, i) {
  const { text, next } = _paragraphLines(ls, i, _endsParagraph);
  for (let k = i; k < next; k++) {
    if (_DIRECTIVE_CLOSER_RE.test(ls[k].trim())) _warn(page, _sourceLine(ls, k), 'strayCloser');
  }
  _completePendingSearch(page, text);
  return { html: `<p>${_inline(page, text)}</p>`, next };
}
const _HTML_BLOCK_RENDERERS = [_directiveHtml, _codeHtml, _rawHtml, _blockImageHtml, _headingHtml, _ruleHtml, _quoteHtml, _listHtml, _tableHtml];
function _renderBlocks(page, ls) {
  return _renderLineSequence(page, ls, false);
}

const _PAGE_CHROME_KEYS = [
  'readingDepth', 'simpleView', 'fullView', 'terms', 'listen', 'readPageAloud', 'lightTheme', 'toggleLightTheme', 'textSize', 'overview',
  'allOnOnePage', 'views', 'searchPage', 'searchResults', 'onThisPage', 'glossaryShortcut', 'seeInGlossary', 'glossaryUse', 'filterTerms', 'close',
];
const _pageChromeText = (lang, key, params) => i18nText(lang, `page.chrome.${key}`, params);
const _PAGE_CHROME_BY_LANGUAGE = new Map();
const _pageChromeIn = lang => ({
  ...Object.fromEntries(_PAGE_CHROME_KEYS.map(key => [key, _pageChromeText(lang, key)])),
  readingTime: mins => _pageChromeText(lang, 'readingTime', { mins }),
  openGlossary: count => _pageChromeText(lang, 'openGlossary', { count }),
  glossaryHeading: count => _pageChromeText(lang, 'glossaryHeading', { count }),
});
function _pageChrome(lang) {
  const shown = i18nHasLanguage(lang) ? lang : I18N_BASE_LANGUAGE;
  if (!_PAGE_CHROME_BY_LANGUAGE.has(shown)) _PAGE_CHROME_BY_LANGUAGE.set(shown, _pageChromeIn(shown));
  return _PAGE_CHROME_BY_LANGUAGE.get(shown);
}
const _SHA256_ROUND_CONSTANTS = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const _SHA256_INITIAL_STATE = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const _rotr = (x, n) => (x >>> n) | (x << (32 - n));
function _sha256PaddedMessage(bytes) {
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);
  return view;
}
function _sha256Schedule(view, offset, w) {
  for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
  for (let i = 16; i < 64; i++) {
    const s0 = _rotr(w[i - 15], 7) ^ _rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
    const s1 = _rotr(w[i - 2], 17) ^ _rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
}
function _sha256Compress(state, w) {
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; i++) {
    const t1 = (h + (_rotr(e, 6) ^ _rotr(e, 11) ^ _rotr(e, 25)) + ((e & f) ^ (~e & g)) + _SHA256_ROUND_CONSTANTS[i] + w[i]) | 0;
    const t2 = ((_rotr(a, 2) ^ _rotr(a, 13) ^ _rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
  }
  [a, b, c, d, e, f, g, h].forEach((word, i) => { state[i] = (state[i] + word) | 0; });
}
function _sha256(bytes) {
  const view = _sha256PaddedMessage(bytes);
  const state = new Int32Array(_SHA256_INITIAL_STATE);
  const w = new Int32Array(64);
  for (let offset = 0; offset < view.byteLength; offset += 64) {
    _sha256Schedule(view, offset, w);
    _sha256Compress(state, w);
  }
  const digest = new DataView(new ArrayBuffer(32));
  state.forEach((word, i) => digest.setInt32(i * 4, word));
  return new Uint8Array(digest.buffer);
}
function _utf8Bytes(text) {
  const bytes = [];
  for (const ch of text) {
    const cp = ch.length === 1 && ch >= '\ud800' && ch <= '\udfff' ? 0xfffd : ch.codePointAt(0);
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return Uint8Array.from(bytes);
}
const _BASE64_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function _base64OfDigest(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const digits = [18, 12, 6, 0].map(shift => _BASE64_DIGITS[(n >> shift) & 0x3f]).join('');
    out += digits.slice(0, Math.min(4, bytes.length - i + 1)).padEnd(4, '=');
  }
  return out;
}
const _SCRIPT_HASH_SOURCES = new Map();
const _SCRIPT_HASH_SOURCES_KEPT = 16;
function _scriptHashSource(script) {
  if (!_SCRIPT_HASH_SOURCES.has(script)) {
    if (_SCRIPT_HASH_SOURCES.size >= _SCRIPT_HASH_SOURCES_KEPT) _SCRIPT_HASH_SOURCES.clear();
    _SCRIPT_HASH_SOURCES.set(script, `'sha256-${_base64OfDigest(_sha256(_utf8Bytes(script)))}'`);
  }
  return _SCRIPT_HASH_SOURCES.get(script);
}
const _INLINE_SCRIPT_BODY = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
const _inlineScriptBodies = html => [...String(html).matchAll(_INLINE_SCRIPT_BODY)].map(m => m[1]);
const _offlinePageCsp = scripts =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src ${[...new Set(scripts.map(_scriptHashSource))].join(' ')}; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
const _DEEP_BLOCK_OPENER = '<div class="dk-deep" data-deep>';
const _FIRST_H1_WITH_SURROUNDING_SPACE = /\s*(<h1\b[^>]*>[\s\S]*?<\/h1>)\s*/;
const _metaOr = (meta, key, fallback) => (Object.hasOwn(meta, key) ? meta[key] : fallback);
function _fileStem(fileName) {
  const base = String(fileName || '').split(/[/\\]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}
function _readingMinutes(markup) {
  const { japanese, latinWords } = _proseCounts(markup.replace(_PROSE_STRIP, ' '));
  return Math.max(1, Math.ceil(japanese / 500 + latinWords / 220));
}
function _endOfDivWhoseContentStartsAt(markup, contentStart) {
  const tags = /<div(?![\p{L}\p{N}_])|<\/div>/giu;
  tags.lastIndex = contentStart;
  let depth = 1;
  for (let tag = tags.exec(markup); tag; tag = tags.exec(markup)) {
    depth += tag[0].toLowerCase().startsWith('<div') ? 1 : -1;
    if (depth === 0) return tags.lastIndex;
  }
  return markup.length;
}
function _stripDeepBlocks(markup) {
  const kept = [];
  let position = 0;
  while (position < markup.length) {
    const opener = markup.indexOf(_DEEP_BLOCK_OPENER, position);
    if (opener < 0) {
      kept.push(markup.slice(position));
      break;
    }
    kept.push(markup.slice(position, opener));
    position = _endOfDivWhoseContentStartsAt(markup, opener + _DEEP_BLOCK_OPENER.length);
  }
  return kept.join('');
}
function _moveFirstH1IntoHeader(bodyHtml, title) {
  const h1 = bodyHtml.match(_FIRST_H1_WITH_SURROUNDING_SPACE);
  if (!h1) return { h1Html: title ? `<h1>${_escAttr(title)}</h1>` : '', mainHtml: bodyHtml };
  return { h1Html: h1[1], mainHtml: bodyHtml.slice(0, h1.index) + (h1.index ? '\n' : '') + bodyHtml.slice(h1.index + h1[0].length) };
}
const _openingReadingMinutes = view => (view.defaultSimple ? view.minsSimple : view.minsFull);
function _eyebrowHtml(view) {
  const { meta, words, minsFull, minsSimple } = view;
  const badge = meta.badge ? `<span class="dk-badge">${_escAttr(meta.badge)}</span>` : '';
  return `<div class="dk-eyebrow">${badge}<span class="dk-readtime" data-mins-full="${minsFull}" data-mins-simple="${minsSimple}">${words.readingTime(_openingReadingMinutes(view))}</span></div>`;
}
function _depthControlHtml(page, view) {
  if (!page.hasDeep) return '';
  const { words, defaultSimple } = view;
  return `<div class="dk-seg" role="group" aria-label="${words.readingDepth}"><button type="button" data-set-depth="simple" aria-pressed="${defaultSimple}">${words.simpleView}</button><button type="button" data-set-depth="full" aria-pressed="${!defaultSimple}">${words.fullView}</button></div>`;
}
function _glossaryControlHtml(page, view) {
  const count = page.gloss.length;
  if (!count) return '';
  return `<div class="dk-seg"><button type="button" data-open-glossary aria-expanded="false" aria-controls="dk-drawer" aria-label="${view.words.openGlossary(count)}" title="g">${view.words.terms}<span class="dk-count">${count}</span></button></div>`;
}
function _controlsHtml(page, view) {
  const { words } = view;
  return `<div class="dk-controls">${_depthControlHtml(page, view)}${_glossaryControlHtml(page, view)}`
    + `<div class="dk-seg" role="group" aria-label="${words.textSize}"><button type="button" data-set-scale="md" aria-pressed="true" title="100%">A</button><button type="button" data-set-scale="lg" aria-pressed="false" title="112.5%">A+</button><button type="button" data-set-scale="xl" aria-pressed="false" title="125%">A++</button></div>`
    + `<div class="dk-seg"><button type="button" data-speak-page aria-pressed="false" aria-label="${words.readPageAloud}">${words.listen}</button></div>`
    + `<div class="dk-seg"><button type="button" data-toggle-theme aria-pressed="false" aria-label="${words.toggleLightTheme}">${words.lightTheme}</button></div></div>`;
}
function _viewTabsHtml(page, view) {
  if (!page.views.length) return '';
  const { words } = view;
  const home = page.hasHome ? `<a class="dk-tab" href="#home">${words.overview}</a>` : '';
  const tabs = page.views.map(([id, title]) => `<a class="dk-tab" href="#${_escAttr(id)}">${_escAttr(title)}</a>`).join('');
  return `<nav class="dk-tabs" aria-label="${words.views}">${home}${tabs}<a class="dk-tab" href="#all">${words.allOnOnePage}</a></nav>`;
}
function _headerHtml(page, view, h1Html) {
  const lead = view.meta.lead ? `<p class="dk-lead">${_escAttr(view.meta.lead)}</p>` : '';
  return `<header class="dk-header"><div class="dk-topbar">${_eyebrowHtml(view)}${_controlsHtml(page, view)}</div>${h1Html}${lead}${_viewTabsHtml(page, view)}</header>`;
}
function _searchHtml(page, words) {
  if (!page.search.length) return '';
  return '<div class="dk-search-wrap"><svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg>'
    + `<input id="dk-search" class="dk-search" type="search" placeholder="${words.searchPage}" autocomplete="off" aria-label="${words.searchPage}">`
    + `<div id="dk-search-res" class="dk-search-results" role="region" aria-label="${words.searchResults}"></div></div>`;
}
function _showsToc(page, enableToc) {
  const setting = _metaOr(page.meta, 'toc', 'auto').toLowerCase();
  const wanted = setting === 'true' || (setting === 'auto' && page.headings.filter(([level]) => level === 2).length >= 2);
  return enableToc && wanted && !page.views.length && page.headings.length > 0;
}
function _tocHtml(page, words, enableToc) {
  if (!_showsToc(page, enableToc)) return '';
  const items = page.headings.map(([level, slug, text]) => `<li><a${level === 3 ? ' class="dk-toc-sub"' : ''} href="#${_escAttr(slug)}">${_escAttr(text)}</a></li>`).join('');
  const count = page.gloss.length;
  const glossary = count ? `<button type="button" class="dk-toc-gloss" data-open-glossary aria-expanded="false" aria-controls="dk-drawer"><span>${words.glossaryShortcut}</span><span class="dk-count">${count}</span></button>` : '';
  return `<aside class="dk-toc" aria-label="${words.onThisPage}">${_searchHtml(page, words)}<p class="dk-toc-title">${words.onThisPage}</p><ol>${items}</ol>${glossary}</aside>`;
}
function _balloonHtml(page, words) {
  if (!Object.keys(page.terms).length) return '';
  return `<div class="dk-balloon-pop" id="dk-balloon" role="tooltip"><span class="dk-balloon-term" id="dk-balloon-t"></span><div id="dk-balloon-b"></div><a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>${words.seeInGlossary}</a></div>`;
}
function _glossaryDrawerHtml(page, words) {
  const count = page.gloss.length;
  if (!count) return '';
  return '<div class="dk-drawer-backdrop" id="dk-drawer-bg" aria-hidden="true"></div>\n'
    + '<aside class="dk-drawer" id="dk-drawer" role="dialog" aria-modal="true" aria-labelledby="dk-drawer-h">'
    + `<div class="dk-drawer-head"><div><h2 class="dk-drawer-title" id="dk-drawer-h">${words.glossaryHeading(count)}</h2><p class="dk-drawer-sub">${words.glossaryUse}</p></div>`
    + `<button type="button" class="dk-btn dk-btn-xs" data-close-glossary aria-label="${words.close}">✕</button></div>`
    + `<div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="${words.filterTerms}" autocomplete="off" aria-label="${words.filterTerms}"></div>`
    + '<dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>';
}
function _dataIslandHtml(page) {
  if (!Object.keys(page.terms).length && !page.search.length && !page.gloss.length) return '';
  const data = JSON.stringify({ terms: page.terms, search: page.search, glossary: page.gloss }).replace(/</g, '\\u003c');
  return `<script id="dk-data" type="application/json">${data}</` + 'script>\n';
}
function _pageSignature(page, lang, tocHtml) {
  return `${lang}:${page.hasDeep ? 1 : 0}:${tocHtml ? 1 : 0}:${Object.keys(page.terms).length}:${page.gloss.length}`;
}
function _pageView(page, bodyHtml, lang) {
  const minsFull = _readingMinutes(bodyHtml);
  return {
    meta: page.meta,
    words: _pageChrome(lang),
    minsFull,
    minsSimple: page.hasDeep ? _readingMinutes(_stripDeepBlocks(bodyHtml)) : minsFull,
    defaultSimple: page.hasDeep && _metaOr(page.meta, 'depth', 'full').toLowerCase() === 'simple',
  };
}
const _RELOAD_STREAM_CSP = "; connect-src 'self'";
const _bookNavAt = (bookNav, placement) => bookNav.replaceAll('class="dk-book"', `class="dk-book ${placement}"`);
const _PAGE_DEFAULTS = { kitCss: '', kitJs: '', bookNav: '', enableToc: true, reloadScript: '', trustedScripts: [] };
function _assemblePage(page, bodyHtml, fileName, options) {
  const { kitCss, kitJs, bookNav, enableToc, reloadScript, trustedScripts } = { ..._PAGE_DEFAULTS, ...options };
  const title = page.meta.title || page.h1 || _fileStem(fileName) || 'doc-kit';
  const lang = page.meta.lang || _languageOf(page.ja);
  const view = _pageView(page, bodyHtml, lang);
  const { h1Html, mainHtml } = _moveFirstH1IntoHeader(bodyHtml, title);
  const header = _headerHtml(page, view, h1Html);
  const tocHtml = _tocHtml(page, view.words, enableToc);
  const depthAttr = view.defaultSimple ? ' data-depth="simple"' : '';
  const csp = _offlinePageCsp([kitJs, ..._inlineScriptBodies(reloadScript), ...trustedScripts]) + (reloadScript ? _RELOAD_STREAM_CSP : '');
  const fullHtml = `<!doctype html>\n<html lang="${_escAttr(lang)}"${depthAttr}>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">\n<title>${_escAttr(title)}</title>\n<style data-doc-kit>${kitCss}</style>\n</head>\n<body>\n`
    + `<div class="dk-progress" aria-hidden="true"></div>\n<div class="${tocHtml ? 'dk-shell dk-shell-toc' : 'dk-shell'}">\n${_bookNavAt(bookNav, 'dk-book-top')}\n${header}\n${tocHtml}\n`
    + `<main class="dk-main" id="all">\n${mainHtml}\n</main>\n${_bookNavAt(bookNav, 'dk-book-bottom')}\n</div>\n${_balloonHtml(page, view.words)}\n${_glossaryDrawerHtml(page, view.words)}\n`
    + `${_dataIslandHtml(page)}<script>${kitJs}</` + `script>${reloadScript}\n</body>\n</html>\n`;
  const readingMinutes = { full: view.minsFull, simple: view.minsSimple, initial: _openingReadingMinutes(view) };
  return { fullHtml, lang, title, header, tocHtml, bodyHtml, mainHtml, readingMinutes, sig: _pageSignature(page, lang, tocHtml), warnings: page.warnings };
}
function compileMd(raw, fileName = '', options = {}) {
  const page = _newPage(raw, options);
  const bodyHtml = _renderLineSequence(page, page.lines, true);
  page.warnings.sort((a, b) => a.line - b.line);
  return _assemblePage(page, bodyHtml, fileName, options);
}
function pageAroundFragment(bodyHtml, title, lang, options = {}) {
  const page = { meta: { title, lang }, h1: null, ja: false, hasDeep: false, hasHome: false, views: [], headings: [], search: [], terms: {}, gloss: [], warnings: [] };
  return _assemblePage(page, bodyHtml, '', { ...options, enableToc: false, trustedScripts: _inlineScriptBodies(bodyHtml) });
}
export { compileMd, diagnoseMd, findingMessage, findingTerms, findingText, newDocumentTemplate, pageAroundFragment, _pythonRepr as pythonRepr, _isJa as isJapanese, _splitFrontmatter as splitFrontmatter, _unescapeHtml as unescapeHtml, _escAttr as escapeHtml };
