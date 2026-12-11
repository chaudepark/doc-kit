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
function _isJa(body) {
  const prose = body.replace(_PROSE_STRIP, ' ');
  const jp = (prose.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  const lat = (prose.match(/[A-Za-z]/g) || []).length;
  return jp * 10 > jp + lat;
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
function _glossaryEntries(lines) {
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    if (!_isGlossaryOpener(lines[i])) continue;
    const end = _endOfGlossaryBlock(lines, i + 1);
    for (const entry of lines.slice(i + 1, end).map(_splitGlossaryEntry)) entries.push(entry);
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
const _warn = (ctx, line, message) => ctx.warnings.push({ line, message });
const MAX_NESTING_DEPTH = 50;
const _NESTING_TOO_DEEP_WARNING = `lists, blockquotes and ::: blocks nest more than ${MAX_NESTING_DEPTH} deep: the deeper ones are shown as text`;
function _warnNestingTooDeep(warnings, line) {
  const earlier = warnings.findIndex(w => w.message === _NESTING_TOO_DEEP_WARNING);
  if (earlier >= 0 && warnings[earlier].line <= line) return;
  if (earlier >= 0) warnings.splice(earlier, 1);
  warnings.push({ line, message: _NESTING_TOO_DEEP_WARNING });
}
function _nestingExceeded(ctx, line) {
  if (ctx.nesting < MAX_NESTING_DEPTH) return false;
  _warnNestingTooDeep(ctx.warnings, line);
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
const _lazyPair = (closer, attributesBeforeTheBody, bodyEndsAt = null, attributesContain = null) => ({ closer, attributesBeforeTheBody, bodyEndsAt, attributesContain });
const _TAG_END = />/;
const _LINE_END = /[\n\r\u2028\u2029]/;
const _INLINE_HTML_KEPT_WHEN_SAFE = /<(?:(svg)\b|(kbd)\b|(span)\b|(ruby)\b|br\s*\/?>)/g;
const _INLINE_HTML_PAIRS = [
  _lazyPair(/<\/svg>/, false),
  _lazyPair(/<\/kbd>/, true, _LINE_END),
  _lazyPair(/<\/span>/, true, _LINE_END),
  _lazyPair(/<\/ruby>/, true, _LINE_END),
];
function _attributesHold(pair, attributesStart, tagEnd, scans) {
  if (!pair.attributesContain) return true;
  const found = scans.get(pair.attributesContain)(attributesStart);
  return Boolean(found) && found.index + found[0].length <= tagEnd.index;
}
function _lazyPairBodyStart(candidate, pair, scans) {
  const afterName = candidate.index + candidate[0].length;
  if (!pair.attributesBeforeTheBody) return afterName;
  const tagEnd = scans.get(_TAG_END)(afterName);
  return tagEnd && _attributesHold(pair, afterName, tagEnd, scans) ? tagEnd.index + 1 : -1;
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
    const attributes = pair && pair.attributesBeforeTheBody ? text.slice(candidate.index + candidate[0].length, span[0] - 1) : '';
    yield { opener: candidate, end: span[2], whole: text.slice(candidate.index, span[2]), attributes, body: text.slice(span[0], span[1]) };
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
function _safeUrl(u) {
  return _rewriteLink(u) === '#' ? '#' : _escAttr(u.trim());
}
const _escAttr = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const _escText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _escDocText = s => String(s).replace(/&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
function _splitLines(s) {
  const lines = s.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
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
function _rewriteLink(u) {
  if (u.includes('\x00')) return '#';
  return /^(?:javascript|vbscript|data|file):/i.test(u.replace(/[\u0000-\u001f\s]+/g, '')) ? '#' : u;
}
const _IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'];
function _localImageRefusal(target) {
  const p = target.split(/[?#]/)[0];
  if (/^(?:[/\\~]|[A-Za-z]:)/.test(p)) return 'absolute paths are not read';
  if (p.split(/[/\\]/).includes('..')) return "'..' leaves the document's folder";
  if (!_IMAGE_EXTENSIONS.some(extension => p.toLowerCase().endsWith(extension))) return `only ${_IMAGE_EXTENSIONS.join(', ')} files are embedded`;
  return '';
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
  return src !== '#' && !_hasUrlScheme(target) ? _localImageRefusal(target) : '';
}
function _imageHtml(page, alt, target, block) {
  const safeAlt = _escAttr(alt);
  const src = _scriptSafeImageSource(target);
  const refusal = _imageRefusal(target, src);
  if (refusal) {
    _warn(page, page.line, `image ${_pythonRepr(target)} not embedded: ${refusal}; its alt text is shown instead`);
    return _altTextInPlaceOfImage(alt, block);
  }
  const img = `<img src="${_escAttr(src)}" alt="${safeAlt}">`;
  return block ? `<figure class="dk-fig">${img}<figcaption>${_escText(alt)}</figcaption></figure>` : img;
}
function _rawHtmlSafe(h) {
  const flat = _unescapeHtml(h).replace(/[\u0000- \u007f-\u009f]+/g, '');
  return !(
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
const _tiersWidth = tiers => tiers.filter(t => t >= 0).reduce((a, t) => a + _COLUMN_TIERS[t][1], 0);
function _widestNarrowableColumn(tiers) {
  let widest = null;
  tiers.forEach((t, ci) => {
    if (t > 0 && (widest === null || t > tiers[widest])) widest = ci;
  });
  return widest;
}
function _narrowColumnsToFit(tiers) {
  while (_tiersWidth(tiers) > 62) {
    const widest = _widestNarrowableColumn(tiers);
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
  const tiers = scores.map((sc, ci) => (ci === fill ? -1 : _columnTier(sc)));
  _narrowColumnsToFit(tiers);
  return ['dk-table-prose', `<colgroup>${tiers.map(t => `<col class="${t < 0 ? 'dk-col-fill' : _COLUMN_TIERS[t][0]}">`).join('')}</colgroup>`];
}
const _RAW_HTML_OPEN = /^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b/i;
const _HR_RE = /^(?:[-*_]\s*){3,}$/;
const _visW = s => [...String(s).replace(/<[^>]+>|[`*~[\]]/g, '').trim()].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);
const _rawW = s => [...s].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);

const _DOCTOR_SAYS = {
  ja: {
    addLead: '冒頭に lead または :::tldr（3行まとめ）を追加すると、読み手が全体像を3秒で掴めます。',
    skippedHeadingLevel: (from, to, text) => `見出し階層が飛んでいます（h${from} → h${to}: ${text}）`,
    longSection: title => `「${title}」節が長文のまま続いています（表・箇条書き・小見出しで分割すると読みやすくなります）`,
    wallsOfText: count => `長すぎる段落が ${count} 箇所あります（1段落は 1〜3 文・全角 150 字以内が理想です）`,
    imagesWithoutAlt: count => `代替テキスト（alt）が空の画像が ${count} 件あります`,
    unexplainedAcronyms: joined => `頻出する略語・専門語が用語集に未登録です: ${joined}（:::glossary に追加すると自動で ? バルーンが付きます）`,
    addDeep: '文量が多いページです。仕様表や詳細コードを :::deep で囲むと「かんたん / くわしく」切替が有効になります。',
  },
  en: {
    addLead: 'Add frontmatter `lead:` or a `:::tldr` block so readers grasp the takeaway in seconds.',
    skippedHeadingLevel: (from, to, text) => `Skipped heading level h${from} -> h${to}: ${text}`,
    longSection: title => `Section '${title}' is very long without lists, tables, or subheadings.`,
    wallsOfText: count => `${count} wall-of-text paragraph(s) found (aim for 1–3 sentences per paragraph).`,
    imagesWithoutAlt: count => `${count} image(s) missing alt text.`,
    unexplainedAcronyms: joined => `Frequent unexplained acronyms: ${joined} (add to :::glossary for automatic ? balloons).`,
    addDeep: 'Long document without :::deep blocks — wrapping specs in :::deep enables the Simple | Full toggle.',
  },
};
const _WELL_KNOWN_ACRONYMS = new Set(['HTML', 'CSS', 'URL', 'CLI', 'PDF', 'PNG', 'SVG', 'JPG', 'API', 'JSON', 'YAML', 'HTTP', 'HTTPS', 'UTF', 'FAQ', 'README', 'MIT']);
const _GRADE_FLOORS = [[90, 'A'], [75, 'B'], [60, 'C'], [-Infinity, 'D']];
const _gradeFor = score => _GRADE_FLOORS.find(([floor]) => score >= floor)[1];
const _isUiDirective = name => ['picker', 'cards'].includes(name.toLowerCase());
function _deduct(report, points, finding) {
  report.score -= points;
  report.findings.push(finding);
}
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
    return null;
  }
  if (scan.inCode) return null;
  return _proseLineOutsideUiBlocks(scan, line, st);
}
function _doctorProseLines(lines) {
  const prose = [], scan = { inCode: false, uiDepth: 0 };
  for (const line of lines) {
    const kept = _proseLineOutsideCode(scan, line);
    if (kept !== null) prose.push(kept);
  }
  return prose;
}
function _doctorLeadFinding(doctor) {
  if (doctor.proseWidth > 900 && !doctor.meta.lead && !/^:{3,}\s*(?:tldr|summary)\b/m.test(doctor.body)) _deduct(doctor.report, 12, doctor.say.addLead);
}
function _doctorEnterSection(doctor, section, heading) {
  const level = heading[1].length;
  if (section.level && level > section.level + 1) _deduct(doctor.report, 6, doctor.say.skippedHeadingLevel(section.level, level, heading[2]));
  if (section.title && section.width > 1800 && !section.structured) _deduct(doctor.report, 8, doctor.say.longSection(section.title));
  Object.assign(section, { level, title: heading[2].trim(), width: 0, structured: false });
}
function _doctorCountSectionLine(section, st) {
  if (/^(?:[-*|>]|:::|\d+[.)]\s)/.test(st)) section.structured = true;
  section.width += _rawW(st);
}
function _doctorSectionFindings(doctor) {
  const section = { level: 0, width: 0, title: '', structured: false };
  for (const line of doctor.prose) {
    const heading = line.trim().match(_HEADING_RE);
    if (heading) _doctorEnterSection(doctor, section, heading);
    else _doctorCountSectionLine(section, line.trim());
  }
}
function _doctorParagraphs(prose) {
  const paragraphs = [];
  let current = [];
  for (const line of [...prose, '']) {
    const st = line.trim();
    if (st && !/^(?:[#\-*>|<]|:::|```|\d+[.)]\s)/.test(st)) {
      current.push(st);
      continue;
    }
    if (current.length) paragraphs.push(current.join(' '));
    current = [];
  }
  return paragraphs;
}
const _isWallOfText = p => _rawW(p) > 340 || (p.match(/[。！？.!?](?:\s|$)/g) || []).length >= 5;
function _doctorParagraphFinding(doctor) {
  const walls = _doctorParagraphs(doctor.prose).filter(_isWallOfText).length;
  if (walls) _deduct(doctor.report, Math.min(20, walls * 6), doctor.say.wallsOfText(walls));
}
function _doctorAltFinding(doctor) {
  const missing = (doctor.proseText.match(/!\[\s*\]\([^()\n]+\)/g) || []).length;
  if (missing) _deduct(doctor.report, Math.min(12, missing * 6), doctor.say.imagesWithoutAlt(missing));
}
function _describedGlossaryNames(lines) {
  return _glossaryEntries(lines).filter(g => g.desc).flatMap(g => _glossaryNames(g.head)).map(name => name.toLowerCase());
}
function _unexplainedAcronyms(proseText, known) {
  const counts = new Map();
  const acronyms = proseText.replace(/`[^`]+`/g, ' ').match(/(?<![\p{L}\p{N}_])[A-Z][A-Z0-9]{2,}(?![\p{L}\p{N}_])/gu) || [];
  for (const a of acronyms) {
    const lower = a.toLowerCase();
    if (_WELL_KNOWN_ACRONYMS.has(a) || known.some(k => k.includes(lower))) continue;
    counts.set(a, (counts.get(a) || 0) + 1);
  }
  return [...counts].sort((x, y) => y[1] - x[1]).filter(([, v]) => v >= 3).map(([k]) => k).slice(0, 5);
}
function _doctorAcronymFinding(doctor) {
  const unexplained = _unexplainedAcronyms(doctor.proseText, _describedGlossaryNames(doctor.lines));
  if (unexplained.length) _deduct(doctor.report, 8, doctor.say.unexplainedAcronyms(unexplained.join(', ')));
}
function _doctorDeepFinding(doctor) {
  if (doctor.proseWidth > 3600 && !/^:{3,}\s*deep\b/m.test(doctor.body)) _deduct(doctor.report, 8, doctor.say.addDeep);
}
function diagnoseMd(raw) {
  const { meta, body } = _splitFrontmatter(raw);
  const ja = _isJa(body);
  const lines = body.split('\n');
  const prose = _doctorProseLines(lines);
  const proseText = prose.join('\n');
  const doctor = {
    meta, body, lines, prose, proseText,
    proseWidth: _rawW(proseText.replace(/\s+/g, '')),
    say: _DOCTOR_SAYS[_languageOf(ja)],
    report: { score: 100, findings: [] },
  };
  _doctorLeadFinding(doctor);
  _doctorSectionFindings(doctor);
  _doctorParagraphFinding(doctor);
  _doctorAltFinding(doctor);
  _doctorAcronymFinding(doctor);
  _doctorDeepFinding(doctor);
  const score = Math.max(0, doctor.report.score);
  return { score, grade: _gradeFor(score), findings: doctor.report.findings, ja };
}

function _restorePh(s, ph, tag) {
  const re = new RegExp(`\\x00${tag}(\\d{1,6})\\x00`, 'g');
  const marker = `\x00${tag}`;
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

const _PAGE_WORDS = {
  ja: {
    explainTerm: term => `${term}の説明を見る`,
    flowDiagram: 'フロー図',
    filterAll: 'すべて',
    filterGroup: '絞り込み',
    checklistDone: '完了',
    calloutTitles: { info: '補足', warn: '注意', danger: '警告', ok: 'ポイント' },
    tldrTitle: 'このページでわかること',
    analogyTitle: 'たとえ話',
    simpleTitle: 'かんたん説明',
    deepTitle: 'くわしい技術解説',
    showDeep: '開く',
    detailsTitle: '詳細を見る',
    beforeAfter: ['いま', 'こうなる'],
    pickerTitle: 'やりたいことから選ぶ',
    back: '戻る',
    copy: 'コピー',
    linkTo: heading => `${heading}へのリンク`,
    readAloud: heading => `${heading}を読み上げる`,
    listen: '聴く',
  },
  en: {
    explainTerm: term => `Explain ${term}`,
    flowDiagram: 'Flow diagram',
    filterAll: 'All',
    filterGroup: 'Filter',
    checklistDone: 'done',
    calloutTitles: { info: 'Note', warn: 'Warning', danger: 'Danger', ok: 'Good to know' },
    tldrTitle: 'Key takeaways',
    analogyTitle: 'Everyday analogy',
    simpleTitle: 'In plain words',
    deepTitle: 'Technical detail',
    showDeep: 'Show',
    detailsTitle: 'Details',
    beforeAfter: ['Before', 'After'],
    pickerTitle: 'Quick picker',
    back: 'Back',
    copy: 'Copy',
    linkTo: heading => `Link to ${heading}`,
    readAloud: heading => `Read ${heading} aloud`,
    listen: 'Listen',
  },
};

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
    names.forEach(w => page.byWord.set(w, item));
  }
}
const _FRONTMATTER_ALLOWED_VALUES = [['toc', ['auto', 'true', 'false']], ['depth', ['simple', 'full']]];
function _warnAboutUnknownFrontmatterValues(page, keyLines) {
  for (const [key, allowed] of _FRONTMATTER_ALLOWED_VALUES) {
    if (!Object.hasOwn(page.meta, key) || allowed.includes(page.meta[key].toLowerCase())) continue;
    _warn(page, keyLines[key], `frontmatter ${key}: ${_pythonRepr(page.meta[key])} is not ${allowed.slice(0, -1).join(', ')} or ${allowed[allowed.length - 1]}`);
  }
}
function _newPage(raw) {
  const { meta, body, keyLines, bodyLine } = _splitFrontmatter(raw);
  const ja = _isJa(body);
  const page = {
    meta, ja, words: _PAGE_WORDS[_languageOf(ja)], lines: _numbered(body.split('\n'), bodyLine),
    gloss: [], byWord: new Map(), terms: {}, glossRe: null,
    seenSec: new Set(), headings: [], search: [], slug: null,
    h1: null, hasDeep: false, hasHome: false, views: [], secNum: 0, chkSeq: 0, tipSeq: 0, pendingSearch: null,
    nesting: 0, warnings: [], line: bodyLine,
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
const _linkHref = u => _escAttr(_rewriteLink(_unescapeHtml(u.trim())));
const _buttonClass = variant => (variant === 'btn-primary' ? 'dk-btn dk-btn-primary' : 'dk-btn');
function _inline(page, txt, linkGlossary = true) {
  txt = txt.replace(/\x00/g, '');
  const ph = [];
  const hold = s => { ph.push(s); return `\x00I${ph.length - 1}\x00`; };
  txt = txt.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${_escAttr(c)}</code>`));
  txt = _subLazyPairs(txt, _INLINE_HTML_KEPT_WHEN_SAFE, _INLINE_HTML_PAIRS, m => (_rawHtmlSafe(m) ? hold(m) : m));
  txt = _escDocText(txt);
  txt = txt.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, (_, a, b) => hold(`<ruby>${a}<rp>(</rp><rt>${b}</rt><rp>)</rp></ruby>`));
  txt = txt.replace(/\[\[([^\[\]]+)\]\]/g, (_, k) => hold(`<kbd class="dk-kbd">${k}</kbd>`));
  txt = txt.replace(/\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g, (_, l, a, b) => hold(_tipBalloon(page, l, _plainPhText(a || b, ph, 'I'), _plainPhText(l, ph, 'I'))));
  txt = txt.replace(_linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g'), (_, alt, u) => hold(_imageHtml(page, _plainPhText(alt, ph, 'I'), _unescapeHtml(u.trim()), false)));
  txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(btn-primary|btn)\}`, 'g'), (_, l, u, t, c) => hold(`<a class="${_buttonClass(c)}" href="${_linkHref(u)}"${_titleAttr(t)}>${l}</a>`));
  txt = txt.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_, l) => hold(`<span class="dk-badge">${l}</span>`));
  txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g'), (_, l, u, t) => hold(`<a href="${_linkHref(u)}"${_titleAttr(t)}>${l}</a>`));
  if (linkGlossary && page.glossRe) txt = _linkGlossaryTerms(page, txt, hold);
  txt = txt.replace(/(?:^|\s)(?:---|—)(?:\s|$)/g, () => hold('<span class="dk-dash" aria-hidden="true">—</span>'));
  txt = txt.replace(/(?<=\d)--(?=\d)/g, '–');
  txt = txt.replace(/\s--\s/g, ' – ');
  txt = txt.replace(/==(.+?)==/g, '<mark class="dk-mark">$1</mark>');
  txt = txt.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  txt = txt.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  txt = txt.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  txt = txt.replace(/~~(.+?)~~/g, '<del>$1</del>');
  return _restorePh(txt, ph, 'I');
}
const _inlineTitle = (page, text) => _inline(page, text, false);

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
function _drawFlowNode(els, [text, sub, highlighted], x, y) {
  const bw = Math.max(116, Math.floor(Math.max(_visW(text) * 8 + 32, sub ? _visW(sub) * 6.5 + 28 : 0)));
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
function _renderFlow(page, cap, inner) {
  const rows = inner.map(l => l.trim()).filter(Boolean).map(l => _flowRow(l)).filter(([nodes]) => nodes.length);
  if (!rows.length) return '';
  const aria = _escAttr(cap || page.words.flowDiagram);
  return `<figure class="dk-flow" role="img" aria-label="${aria}">${_flowSvg(rows)}${cap ? `<figcaption>${_inlineTitle(page, cap)}</figcaption>` : ''}</figure>`;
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
function _renderCard(page, { head, tag, lines }) {
  const link = head.match(_CARD_LINK_HEADING_RE), bodyHtml = _renderBlocks(page, lines);
  const grp = tag ? ` data-group="${_escAttr(tag)}"` : '', pill = tag ? `<span class="dk-badge">${_escAttr(tag)}</span>` : '';
  if (link) {
    return `<a class="dk-card"${grp} href="${_escAttr(_rewriteLink(link[2].trim()))}"><h3 class="dk-card-title"><span>${_inlineTitle(page, link[1])}</span><span class="dk-card-arrow" aria-hidden="true">→</span></h3>${pill}${bodyHtml}</a>`;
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
  return `<${tag}${persist ? ` data-checklist="${cid}"` : ''}${startNum !== 1 ? ` start="${startNum}"` : ''}>${its.join('')}</${tag}>`;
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
  const vid = arg.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'view';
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
const _directiveRenderer = (renderers, kind, fallback) => (Object.hasOwn(renderers, kind) ? renderers[kind] : fallback);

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
function _firstBlock(ctx, ls, i, st, top, renderers) {
  for (const render of renderers) {
    const block = render(ctx, ls, i, st, top);
    if (block) return block;
  }
  return null;
}
function _renderLineSequence(ctx, ls, renderers, renderParagraph, top) {
  const out = [];
  for (let i = 0; i < ls.length;) {
    const st = ls[i].trim();
    if (!st) {
      i++;
      continue;
    }
    const block = _atLine(ctx, _sourceLine(ls, i), () => _firstBlock(ctx, ls, i, st, top, renderers) || renderParagraph(ctx, ls, i));
    out.push(block.html);
    i = block.next;
  }
  return out.join('\n');
}

function _warnAboutDirective(page, directive) {
  if (!directive.closed) _warn(page, directive.line, `:::${directive.kind} is never closed: it runs to the end of the document`);
  if (!Object.hasOwn(_DIRECTIVE_RENDERERS, directive.kind)) _warn(page, directive.line, `unknown directive :::${directive.kind}: its title is dropped and its body is shown as plain blocks`);
}
function _directiveHtml(page, ls, i, st) {
  const directive = _directiveBlock(ls, i, st);
  if (!directive) return null;
  if (_nestingExceeded(page, directive.line)) return { html: _sourceLinesAsText(ls.slice(i, directive.next)), next: directive.next };
  _warnAboutDirective(page, directive);
  const render = _directiveRenderer(_DIRECTIVE_RENDERERS, directive.kind, _renderUnknownDirective);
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
const _tableBodyCell = (page, row, c, ci) => (ci === 0 && row.length > 1 ? `<th>${_inlineTitle(page, c)}</th>` : `<td>${_inlineTitle(page, c)}</td>`);
const _tableBodyRow = (page, row) => '<tr>' + row.map((c, ci) => _tableBodyCell(page, row, c, ci)).join('') + '</tr>';
function _tableHtml(page, ls, i) {
  if (!_startsTable(ls, i)) return null;
  const { header, rows, next } = _tableRows(ls, i);
  const [cls, colgroup] = _tableLayout(header, rows);
  const body = rows.map((r, k) => _atLine(page, _sourceLine(ls, i + 2 + k), () => _tableBodyRow(page, r))).join('');
  return { html: `<div class="dk-table-wrap"><table${cls ? ` class="${cls}"` : ''}>${colgroup}<thead><tr>${header.map(c => `<th>${_inlineTitle(page, c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`, next };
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
    if (_DIRECTIVE_CLOSER_RE.test(ls[k].trim())) _warn(page, _sourceLine(ls, k), "a ':::' line closes no directive: it is shown as text");
  }
  _completePendingSearch(page, text);
  return { html: `<p>${_inline(page, text)}</p>`, next };
}
const _HTML_BLOCK_RENDERERS = [_directiveHtml, _codeHtml, _rawHtml, _blockImageHtml, _headingHtml, _ruleHtml, _quoteHtml, _listHtml, _tableHtml];
function _renderBlocks(page, ls) {
  return _renderLineSequence(page, ls, _HTML_BLOCK_RENDERERS, _paragraphHtml, false);
}

const _PAGE_CHROME_WORDS = {
  ja: {
    readingTime: mins => `約 ${mins} 分で読めます`,
    readingDepth: '詳しさの切替',
    simpleView: 'かんたん',
    fullView: 'くわしく',
    terms: '用語',
    openGlossary: count => `用語集を開く（${count}語・gキー）`,
    listen: '聴く',
    readPageAloud: 'ページ全体を読み上げる',
    lightTheme: '明',
    toggleLightTheme: '明るいテーマに切替',
    textSize: '文字サイズ',
    overview: '一覧',
    allOnOnePage: 'すべて表示',
    views: '目次',
    searchPage: 'ページ内検索（/）',
    searchResults: '検索結果',
    onThisPage: '目次',
    glossaryShortcut: '用語一覧（g）',
    seeInGlossary: '用語集で見る →',
    glossaryHeading: count => `用語集（${count} 語）`,
    glossaryUse: '読む前の予習にも、途中の確認にも使えます（Esc で閉じる）',
    filterTerms: '用語を絞り込む…',
    close: '閉じる',
  },
  en: {
    readingTime: mins => `~${mins} min read`,
    readingDepth: 'Reading depth',
    simpleView: 'Simple',
    fullView: 'Full',
    terms: 'Terms',
    openGlossary: count => `Open glossary (${count} terms, key g)`,
    listen: 'Listen',
    readPageAloud: 'Read page aloud',
    lightTheme: 'Light',
    toggleLightTheme: 'Toggle light theme',
    textSize: 'Text size',
    overview: 'Overview',
    allOnOnePage: 'All on one page',
    views: 'Views',
    searchPage: 'Search page (/)',
    searchResults: 'Search results',
    onThisPage: 'On this page',
    glossaryShortcut: 'Glossary (g)',
    seeInGlossary: 'See in glossary →',
    glossaryHeading: count => `Glossary (${count})`,
    glossaryUse: 'Preview terms before reading or review anytime (Esc to close)',
    filterTerms: 'Filter terms…',
    close: 'Close',
  },
};
const _OFFLINE_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
const _DEEP_BLOCK_OPENER = '<div class="dk-deep" data-deep>';
const _FIRST_H1_WITH_SURROUNDING_SPACE = /\s*(<h1\b[^>]*>[\s\S]*?<\/h1>)\s*/;
const _metaOr = (meta, key, fallback) => (Object.hasOwn(meta, key) ? meta[key] : fallback);
function _fileStem(fileName) {
  const base = String(fileName || '').split(/[/\\]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}
function _readingMinutes(markup) {
  const prose = markup.replace(_PROSE_STRIP, ' ');
  const japaneseMinutes = (prose.match(/[぀-ヿ一-鿿]/g) || []).length / 500;
  const latinMinutes = (prose.match(/[A-Za-z0-9]+/g) || []).length / 220;
  return Math.max(1, Math.ceil(japaneseMinutes + latinMinutes));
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
function _showsToc(page) {
  const setting = _metaOr(page.meta, 'toc', 'auto').toLowerCase();
  const wanted = setting === 'true' || (setting === 'auto' && page.headings.filter(([level]) => level === 2).length >= 2);
  return wanted && !page.views.length && page.headings.length > 0;
}
function _tocHtml(page, words) {
  if (!_showsToc(page)) return '';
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
    words: _PAGE_CHROME_WORDS[lang === 'ja' ? 'ja' : 'en'],
    minsFull,
    minsSimple: page.hasDeep ? _readingMinutes(_stripDeepBlocks(bodyHtml)) : minsFull,
    defaultSimple: page.hasDeep && _metaOr(page.meta, 'depth', 'full').toLowerCase() === 'simple',
  };
}
function _assemblePage(page, bodyHtml, fileName) {
  const title = page.meta.title || page.h1 || _fileStem(fileName) || 'doc-kit';
  const lang = page.meta.lang || _languageOf(page.ja);
  const view = _pageView(page, bodyHtml, lang);
  const { h1Html, mainHtml } = _moveFirstH1IntoHeader(bodyHtml, title);
  const header = _headerHtml(page, view, h1Html);
  const tocHtml = _tocHtml(page, view.words);
  const depthAttr = view.defaultSimple ? ' data-depth="simple"' : '';
  const fullHtml = `<!doctype html>\n<html lang="${_escAttr(lang)}"${depthAttr}>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n`
    + `<meta http-equiv="Content-Security-Policy" content="${_OFFLINE_PAGE_CSP}">\n<title>${_escAttr(title)}</title>\n<style data-doc-kit>${KIT_CSS}</style>\n</head>\n<body>\n`
    + `<div class="dk-progress" aria-hidden="true"></div>\n<div class="${tocHtml ? 'dk-shell dk-shell-toc' : 'dk-shell'}">\n\n${header}\n${tocHtml}\n`
    + `<main class="dk-main" id="all">\n${mainHtml}\n</main>\n\n</div>\n${_balloonHtml(page, view.words)}\n${_glossaryDrawerHtml(page, view.words)}\n`
    + `${_dataIslandHtml(page)}<script>${KIT_JS}</` + 'script>\n</body>\n</html>\n';
  const readingMinutes = { full: view.minsFull, simple: view.minsSimple, initial: _openingReadingMinutes(view) };
  return { fullHtml, lang, title, header, tocHtml, bodyHtml, mainHtml, readingMinutes, sig: _pageSignature(page, lang, tocHtml), warnings: page.warnings };
}
function compileMd(raw, fileName = '') {
  const page = _newPage(raw);
  const bodyHtml = _renderLineSequence(page, page.lines, _HTML_BLOCK_RENDERERS, _paragraphHtml, true);
  page.warnings.sort((a, b) => a.line - b.line);
  return _assemblePage(page, bodyHtml, fileName);
}

const _CONFLUENCE_WORDS = {
  ja: {
    note: '補足', warning: '注意', tip: 'ポイント', details: '詳細を見る', term: '用語', definition: '説明', flow: 'フロー', beforeAfter: ['いま', 'こうなる'],
    panelTitles: { tldr: 'このページでわかること', summary: 'このページでわかること', analogy: 'たとえ話', simple: 'かんたん説明' },
  },
  en: {
    note: 'Note', warning: 'Warning', tip: 'Tip', details: 'Details', term: 'Term', definition: 'Definition', flow: 'Flow', beforeAfter: ['Before', 'After'],
    panelTitles: { tldr: 'Key takeaways', summary: 'Key takeaways', analogy: 'Everyday analogy', simple: 'In plain words' },
  },
};
const _emphasisCf = t => t.replace(/==(.+?)==/g, '<strong>$1</strong>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>').replace(/~~(.+?)~~/g, '<s>$1</s>');
function _attachmentName(url) {
  if (_hasUrlScheme(url) || url.includes('\x00')) return '';
  return url.split(/[?#]/)[0].split(/[/\\]/).pop();
}
function _imageCf(alt, url) {
  const a = _escAttr(alt);
  if (/^https?:\/\//i.test(url) && _safeUrl(url) !== '#') return `<ac:image ac:alt="${a}"><ri:url ri:value="${_escAttr(url)}" /></ac:image>`;
  const name = _attachmentName(url);
  if (name) return `<ac:image ac:alt="${a}"><ri:attachment ri:filename="${_escAttr(name)}" /></ac:image>`;
  return _escText(alt);
}
function _inlineCf(txt) {
  txt = txt.replace(/\x00/g, '');
  const ph = [];
  const hold = s => { ph.push(s); return `\x00CF${ph.length - 1}\x00`; };
  txt = txt.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${_escAttr(c)}</code>`));
  txt = txt.replace(_linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g'), (_, alt, u) => hold(_imageCf(alt, u.trim())));
  txt = txt.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, '$1($2)');
  txt = txt.replace(/\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g, (_, l, a, b) => hold(`<strong>${_escAttr(l)}</strong>（${_escAttr(a || b || '')}）`));
  txt = txt.replace(/\[\[([^\[\]]+)\]\]/g, (_, k) => hold(`<code>${_escAttr(k)}</code>`));
  txt = txt.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_, l) => hold(`<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">${_escAttr(l)}</ac:parameter></ac:structured-macro>`));
  txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(?:btn-primary|btn)\}`, 'g'), (_, l, u) => hold(`<a href="${_safeUrl(u)}"><strong>${_emphasisCf(_escText(l))}</strong></a>`));
  txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g'), (_, l, u) => hold(`<a href="${_safeUrl(u)}">${_emphasisCf(_escText(l))}</a>`));
  txt = _emphasisCf(_escText(txt));
  txt = txt.replace(/(?:^|\s)---(?:\s|$)/g, ' — ');
  txt = txt.replace(/(?<=\d)--(?=\d)/g, '–');
  return _restorePh(txt, ph, 'CF');
}
function _cfMacro(name, innerHtml, title) {
  const tp = title ? `<ac:parameter ac:name="title">${_escAttr(title)}</ac:parameter>` : '';
  return `<ac:structured-macro ac:name="${name}">${tp}<ac:rich-text-body>${innerHtml}</ac:rich-text-body></ac:structured-macro>`;
}
const _taskBoxCf = text => text.replace(/^\[([ xX])\]\s+/, (_, c) => (c.toLowerCase() === 'x' ? '☑ ' : '☐ '));
function _cfList(cf, ls, start) {
  if (_nestingExceeded(cf, _sourceLine(ls, start))) return _listShownAsText(ls, start);
  return _insideNesting(cf, () => _cfListWithinTheCap(cf, ls, start));
}
function _cfListWithinTheCap(cf, ls, start) {
  const shape = _listShape(ls[start]);
  const render = {
    nested: (lines, i) => _cfList(cf, lines, i),
    blocks: lines => _renderCf(cf, lines),
    item: (text, sub) => `<li>${_inlineCf(_taskBoxCf(text.join(' ')))}${sub}</li>`,
  };
  const { items, next } = _scanListItems(ls, start, shape, render);
  const tag = shape.isOl ? 'ol' : 'ul';
  return [`<${tag}>${items.join('')}</${tag}>`, next];
}
function _cfInfo(cf, arg, inner) {
  return _cfMacro('info', _renderCf(cf, inner), arg || cf.words.note);
}
function _cfWarning(cf, arg, inner) {
  return _cfMacro('warning', _renderCf(cf, inner), arg || cf.words.warning);
}
function _cfTip(cf, arg, inner) {
  return _cfMacro('tip', _renderCf(cf, inner), arg || cf.words.tip);
}
function _cfPanel(cf, arg, inner, kind) {
  return _cfMacro('panel', _renderCf(cf, inner), arg || cf.words.panelTitles[kind]);
}
function _cfExpand(cf, arg, inner) {
  return _cfMacro('expand', _renderCf(cf, inner), arg || cf.words.details);
}
function _cfGlossaryTable(cf, arg, inner) {
  const rows = inner.map(line => _splitGlossaryEntry(line)).filter(Boolean).map(g => `<tr><th>${_escAttr(g.head.trim())}</th><td>${_inlineCf(g.desc)}</td></tr>`);
  return `<table><thead><tr><th>${cf.words.term}</th><th>${cf.words.definition}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
function _cfFlowPanel(cf, arg, inner) {
  const steps = inner.map(l => l.trim()).filter(Boolean).map(_escAttr);
  return _cfMacro('panel', `<p><code>${steps.join(' / ')}</code></p>`, arg || cf.words.flow);
}
function _cfLeadParagraph(cf, arg, inner) {
  return _cfParagraphOf(inner.map(l => l.trim()).filter(Boolean));
}
const _cfBoldLabel = label => `<p><strong>${_escAttr(label)}</strong></p>`;
function _cfBeforeAfter(cf, arg, inner) {
  const [before, after] = _beforeAfterLabels(cf, arg);
  const [beforeLines, afterLines] = _splitAtFirstRule(inner);
  return [_cfBoldLabel(before), _renderCf(cf, beforeLines), _cfBoldLabel(after), _renderCf(cf, afterLines)].filter(Boolean).join('\n');
}
function _cfUnknownDirective(cf, arg, inner) {
  return _renderCf(cf, inner);
}
const _CF_DIRECTIVE_RENDERERS = {
  info: _cfInfo, note: _cfInfo, tip: _cfInfo,
  warn: _cfWarning, warning: _cfWarning, danger: _cfWarning,
  ok: _cfTip,
  tldr: _cfPanel, summary: _cfPanel, analogy: _cfPanel, simple: _cfPanel,
  details: _cfExpand, deep: _cfExpand,
  glossary: _cfGlossaryTable,
  flow: _cfFlowPanel,
  ba: _cfBeforeAfter,
  lead: _cfLeadParagraph, abstract: _cfLeadParagraph, how: _cfLeadParagraph,
};
function _cfDirective(cf, ls, i, st) {
  const directive = _directiveBlock(ls, i, st);
  if (!directive) return null;
  if (_nestingExceeded(cf, directive.line)) return { html: _sourceLinesAsText(ls.slice(i, directive.next)), next: directive.next };
  const render = _directiveRenderer(_CF_DIRECTIVE_RENDERERS, directive.kind, _cfUnknownDirective);
  return { html: _insideNesting(cf, () => render(cf, directive.arg, directive.inner, directive.kind)), next: directive.next };
}
function _cfCode(cf, ls, i, st) {
  const fence = st.match(_FENCE_RE);
  if (!fence) return null;
  const lang = fence[2].trim(), { code, next } = _fencedCode(ls, i + 1, fence[1]);
  const lp = lang ? `<ac:parameter ac:name="language">${_escAttr(lang)}</ac:parameter>` : '';
  const cdata = code.replace(/]]>/g, ']]]]><![CDATA[>');
  return { html: `<ac:structured-macro ac:name="code">${lp}<ac:plain-text-body><![CDATA[${cdata}]]></ac:plain-text-body></ac:structured-macro>`, next };
}
function _runsOfFilledLines(text) {
  const runs = [[]];
  for (const line of text.split('\n')) {
    if (line.trim()) {
      runs[runs.length - 1].push(line.trim());
      continue;
    }
    if (runs[runs.length - 1].length) runs.push([]);
  }
  return runs.filter(run => run.length);
}
const _accessibleName = name => _splitAsPython(_unescapeHtml(name)).join(' ');
function _svgName(svg) {
  const label = _accessibleName(_cfAttr(svg.attributes, 'aria-label'));
  if (label) return label;
  const title = _cfFirst(svg.body, _CF_SVG_TITLE);
  return title ? _accessibleName(_withoutTags(title.body)) : '';
}
function _cfRawHtmlContent(markup) {
  if (!_rawHtmlSafe(markup)) return `<p>${_escText(markup)}</p>`;
  const names = [];
  const nameInPlace = name => {
    if (!name) return '';
    names.push(name);
    return `\x01${names.length - 1}\x01`;
  };
  let content = _cfSub(markup.replace(/\x01/g, ''), _CF_STYLE, () => '');
  content = _cfSub(content, _CF_SVG, m => nameInPlace(_svgName(m)));
  content = _subCompleteTags(content, /<img(?![\p{L}\p{N}_])([^>]*)>/giu, (_, a) => nameInPlace(_accessibleName(_cfAttr(a, 'alt'))));
  const paragraphs = _runsOfFilledLines(_withoutTags(content)).map(_cfParagraphOf).join('\n');
  return paragraphs.replace(/\x01([0-9]+)\x01/g, (_, k) => _escAttr(names[Number(k)]));
}
function _cfRawHtml(cf, ls, i, st) {
  const raw = _rawHtmlBlock(ls, i, st);
  return raw && { html: _cfRawHtmlContent(raw.markup), next: raw.next };
}
function _cfBlockImage(cf, ls, i, st) {
  const image = st.match(_BLOCK_IMAGE_RE);
  return image && { html: `<p>${_imageCf(image[1], image[2].trim())}</p>`, next: i + 1 };
}
function _cfHeading(cf, ls, i, st) {
  const heading = st.match(_HEADING_RE);
  if (!heading) return null;
  return { html: `<h${heading[1].length}>${_inlineCf(heading[2].trim())}</h${heading[1].length}>`, next: i + 1 };
}
function _cfRule(cf, ls, i, st) {
  return _HR_RE.test(st) ? { html: '<hr />', next: i + 1 } : null;
}
function _cfQuote(cf, ls, i, st) {
  if (!st.startsWith('>')) return null;
  const { quoted, next } = _quotedLines(ls, i);
  if (_nestingExceeded(cf, _sourceLine(ls, i))) return { html: _sourceLinesAsText(ls.slice(i, next)), next };
  return { html: `<blockquote>${_insideNesting(cf, () => _renderCf(cf, quoted))}</blockquote>`, next };
}
const _cfTableRow = (cells, tag) => '<tr>' + cells.map(c => `<${tag}>${_inlineCf(c)}</${tag}>`).join('') + '</tr>';
function _cfTable(cf, ls, i) {
  if (!_startsTable(ls, i)) return null;
  const { header, rows, next } = _tableRows(ls, i);
  return { html: `<table><thead>${_cfTableRow(header, 'th')}</thead><tbody>${rows.map(r => _cfTableRow(r, 'td')).join('')}</tbody></table>`, next };
}
function _cfListBlock(cf, ls, i) {
  if (!_isListItem(ls[i])) return null;
  const [html, next] = _cfList(cf, ls, i);
  return { html, next };
}
const _CF_PARAGRAPH_BREAKERS = [_DIR_OPEN_RE, _FENCE_RE, _HEADING_RE, _HR_RE, _RAW_HTML_OPEN, _BLOCK_IMAGE_RE];
function _endsCfParagraph(ls, i) {
  const st = ls[i].trim();
  return !st || _CF_PARAGRAPH_BREAKERS.some(re => re.test(st)) || st.startsWith('>') || _isListItem(ls[i]) || _startsTable(ls, i);
}
const _cfParagraphOf = lines => `<p>${_inlineCf(lines.join(' '))}</p>`;
function _cfParagraph(cf, ls, i) {
  const { text, next } = _paragraphLines(ls, i, _endsCfParagraph);
  return { html: `<p>${_inlineCf(text)}</p>`, next };
}
const _CF_BLOCK_RENDERERS = [_cfDirective, _cfCode, _cfRawHtml, _cfBlockImage, _cfHeading, _cfRule, _cfQuote, _cfTable, _cfListBlock];
function _renderCf(cf, ls) {
  return _renderLineSequence(cf, ls, _CF_BLOCK_RENDERERS, _cfParagraph, false);
}
function toConfluence(md, warnings = []) {
  const { meta, body, bodyLine } = _splitFrontmatter(md);
  const cf = { words: _CONFLUENCE_WORDS[_languageOf(_isJa(body))], nesting: 0, warnings, line: bodyLine };
  const head = meta.lead ? [_cfMacro('info', `<p>${_escAttr(meta.lead)}</p>`, meta.badge || '')] : [];
  return [...head, _renderCf(cf, _numbered(body.split('\n'), bodyLine))].join('\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '') + '\n';
}

function fromConfluence(raw) {
  const held = [];
  return _restorePh(_cfToMd(_normalizeInput(raw), held, 0), held, 'CK');
}
const _CALLOUT_MACROS = { info: 'info', note: 'info', warning: 'warn', tip: 'ok', expand: 'details', panel: 'info' };
const _LINE_WRITTEN_BY_A_CONVERTED_LIST = '\x02';
const _PYTHON_WHITESPACE = /[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const _PYTHON_WHITESPACE_RUN = new RegExp(`${_PYTHON_WHITESPACE.source}+`);
function _stripEndAsPython(s) {
  let end = s.length;
  while (end > 0 && _PYTHON_WHITESPACE.test(s[end - 1])) end -= 1;
  return s.slice(0, end);
}
function _stripAsPython(s) {
  let start = 0;
  while (start < s.length && _PYTHON_WHITESPACE.test(s[start])) start += 1;
  return _stripEndAsPython(s.slice(start));
}
const _splitAsPython = s => s.split(_PYTHON_WHITESPACE_RUN).filter(Boolean);
const _CALLOUT_CLASSES = new RegExp(`^(?:[^"]*${_PYTHON_WHITESPACE.source})?confluence-information-macro(?:${_PYTHON_WHITESPACE.source}[^"]*)?$`, 'iu');
const _cfElement = (names, attributesBeforeTheBody = true) => ({
  opener: new RegExp(`<(?:${names.map(name => `(${name})`).join('|')})(?![\\p{L}\\p{N}_])`, 'giu'),
  pairs: names.map(name => _lazyPair(new RegExp(`</${name}>`, 'iu'), attributesBeforeTheBody)),
});
const _cfElementWithoutAttributes = name => ({ opener: new RegExp(`<(${name})>`, 'giu'), pairs: [_lazyPair(new RegExp(`</${name}>`, 'iu'), false)] });
const _cfMacroNamed = name => ({ opener: /<(ac:structured-macro)/giu, pairs: [_lazyPair(/<\/ac:structured-macro>/iu, true, null, new RegExp(`ac:name="${name}"`, 'iu'))] });
const _CF_BODY = _cfElement(['body']);
const _CF_MAIN_CONTENT_START_TAG = { opener: /<(div)(?![\p{L}\p{N}_])/giu, pairs: [_lazyPair(/(?:)/, true, null, /(?<![\p{L}\p{N}_])id="main-content"/iu)] };
const _CF_SCRIPTS_STYLES_AND_CHROME = _cfElement(['script', 'style', 'nav', 'footer'], false);
const _CF_STYLE = _cfElement(['style'], false);
const _CF_SVG = _cfElement(['svg']);
const _CF_SVG_TITLE = _cfElement(['title']);
const _CF_TOC_MACRO = _cfMacroNamed('toc');
const _CF_CODE_MACRO = _cfMacroNamed('code');
const _CF_PAGE_LINK = _cfElement(['ac:link']);
const _CF_LINK_BODY = { opener: /<(ac:(?:plain-text-)?link-body)>/giu, pairs: [_lazyPair(/<\/ac:(?:plain-text-)?link-body>/iu, false)] };
const _CF_IMAGE = _cfElement(['ac:image']);
const _CF_TASK = _cfElement(['ac:task']);
const _CF_TASK_BODY = _cfElementWithoutAttributes('ac:task-body');
const _INNERMOST_MACRO = { opener: /<(ac:structured-macro)(?![\p{L}\p{N}_])/giu, pairs: [_lazyPair(/<\/ac:structured-macro>/iu, true, /<ac:structured-macro(?![\p{L}\p{N}_])/iu)] };
const _CF_RICH_TEXT_BODY = _cfElementWithoutAttributes('ac:rich-text-body');
const _CF_PARAMETER = _cfElement(['ac:parameter']);
const _CF_TITLE_PARAMETER = { opener: /<(ac:parameter)/giu, pairs: [_lazyPair(/</, true, null, /ac:name="title"/iu)] };
const _CF_HEADINGS = [1, 2, 3, 4, 5, 6].map(level => [level, _cfElement([`h${level}`])]);
const _CF_PRE = _cfElement(['pre']);
const _CF_BLOCKQUOTE = _cfElement(['blockquote']);
const _CF_LINK = { opener: /<a(?![\p{L}\p{N}_])[^<>]*href=["']([^"'<>]+)["'][^<>]*>/giu, pairs: [_lazyPair(/<\/a>/iu, false)] };
const _CF_BOLD = _cfElement(['strong', 'b']);
const _CF_ITALIC = _cfElement(['em', 'i']);
const _CF_CODE = _cfElement(['code']);
const _CF_TABLE = _cfElement(['table']);
const _CF_TABLE_ROW = _cfElement(['tr']);
const _CF_TABLE_CELL = { opener: /<(t[hd])(?![\p{L}\p{N}_])/giu, pairs: [_lazyPair(/<\/t[hd]>/iu, true)] };
const _LIST_START = /<(?:ul|ol)(?![\p{L}\p{N}_])/iu;
const _INNERMOST_LIST = { opener: /<(?:(ul)|(ol))(?![\p{L}\p{N}_])/giu, pairs: [_lazyPair(/<\/ul>/iu, true, _LIST_START), _lazyPair(/<\/ol>/iu, true, _LIST_START)] };
const _CF_LIST_ITEM = _cfElement(['li']);
const _NESTED_MACRO_TAGS = /<(?<opens>ac:structured-macro)(?![\p{L}\p{N}_])[^<>]*>|<\/(?<closes>ac:structured-macro)>/giu;
const _NESTED_LIST_TAGS = /<(?<opens>ul|ol)(?![\p{L}\p{N}_])[^<>]*>|<\/(?<closes>ul|ol)>/giu;
const _LINE_BREAKING_TAG_BEYOND_THE_CAP = /<\/?(?:p|div|br|li|ul|ol|h[1-6]|ac:structured-macro|ac:parameter|ac:rich-text-body)(?![\p{L}\p{N}_])[^>]*>/giu;
const _cfMatches = (s, element) => _lazyPairMatches(s, element.opener, element.pairs);
const _cfFirst = (s, element) => _cfMatches(s, element).next().value || null;
const _cfSub = (s, element, repl) => _subLazyPairMatches(s, element.opener, element.pairs, repl);
function _subCompleteTags(s, re, repl) {
  const tagsEnd = s.lastIndexOf('>') + 1;
  return s.slice(0, tagsEnd).replace(re, repl) + s.slice(tagsEnd);
}
const _untilFixed = (s, step) => { for (let prev = null; prev !== s;) { prev = s; s = step(s); } return s; };
function _divInner(s, pos, tagsEnd) {
  const re = /<(\/?)div(?![\p{L}\p{N}_])[^>]*>/giu, tags = s.slice(0, tagsEnd);
  re.lastIndex = pos;
  let depth = 1, m;
  while ((m = re.exec(tags))) {
    depth += m[1] ? -1 : 1;
    if (!depth) return [s.slice(pos, m.index), m.index + m[0].length];
  }
  return [s.slice(pos), s.length];
}
function _calloutDivs(s) {
  const divStarts = s.matchAll(/<div(?![\p{L}\p{N}_])/giu), classStarts = s.matchAll(/(?<![\p{L}\p{N}_])class="/giu);
  const divTagEnds = _firstMatchFrom(_TAG_END, s), tagEndsAfterClasses = _firstMatchFrom(_TAG_END, s);
  let nextClassStart = classStarts.next().value, lastCalloutClass = null;
  const rememberIfCallout = classStart => {
    const valueStart = classStart.index + classStart[0].length, valueEnd = s.indexOf('"', valueStart);
    if (valueEnd < 0 || !_CALLOUT_CLASSES.test(s.slice(valueStart, valueEnd))) return;
    const tagEnd = tagEndsAfterClasses(valueEnd + 1);
    if (tagEnd) lastCalloutClass = { start: classStart.index, tagEnd: tagEnd.index + 1, classes: s.slice(valueStart, valueEnd) };
  };
  const readClassAttributesBefore = limit => {
    for (; nextClassStart && nextClassStart.index < limit; nextClassStart = classStarts.next().value) rememberIfCallout(nextClassStart);
  };
  return position => {
    for (let div = divStarts.next().value; div; div = divStarts.next().value) {
      if (div.index < position) continue;
      const tagEnd = divTagEnds(div.index + div[0].length);
      if (!tagEnd) return null;
      readClassAttributesBefore(tagEnd.index);
      if (lastCalloutClass && lastCalloutClass.start >= div.index + div[0].length) return { ...lastCalloutClass, start: div.index };
    }
    return null;
  };
}
const _cfAttr = (tag, name) => { const m = tag.match(new RegExp(`(?<![\\p{L}\\p{N}_:-])${name}="([^"]*)"`, 'u')); return m ? m[1] : ''; };
const _mdImage = (alt, url) => {
  alt = _stripAsPython(alt.replace(/[[\]\n]/g, ''));
  url = _stripAsPython(url).replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  return url ? `![${alt}](${url})` : alt;
};
const _withoutTags = t => _subCompleteTags(t, /<[^>]+>/g, '');
const _LINE_BREAKING_TAG = /<\/?(?:p|div|br|li|ul|ol|h[1-6])(?![\p{L}\p{N}_])[^>]*>/giu;
const _flatText = f => _splitAsPython(_withoutTags(_subCompleteTags(f, _LINE_BREAKING_TAG, ' '))).join(' ');
function _cfCodeMacroLanguage(macro) {
  let tagEnd = -1;
  for (const parameter of macro.matchAll(/ac:name="language"/g)) {
    const parameterEnd = parameter.index + parameter[0].length;
    if (parameterEnd <= tagEnd) continue;
    tagEnd = macro.indexOf('>', parameterEnd);
    if (tagEnd < 0) return '';
    const textEnd = macro.indexOf('<', tagEnd + 1);
    if (textEnd < 0) return '';
    if (textEnd > tagEnd + 1) return _stripAsPython(macro.slice(tagEnd + 1, textEnd));
  }
  return '';
}
const _CDATA_START = '<![CDATA[', _CDATA_END = ']]>';
function _cfFirstCdataContent(macro) {
  const start = macro.indexOf(_CDATA_START);
  const end = start < 0 ? -1 : macro.indexOf(_CDATA_END, start + _CDATA_START.length);
  return end < 0 ? null : macro.slice(start + _CDATA_START.length, end);
}
function _cfCodeMacroToMd(macro, hold) {
  const cdata = _cfFirstCdataContent(macro);
  const code = cdata === null ? _withoutTags(macro) : cdata;
  return '\n\n' + hold(`\`\`\`${_cfCodeMacroLanguage(macro)}\n${_stripAsPython(code)}\n\`\`\``) + '\n\n';
}
const _CF_CDATA_LINK_BODY = new RegExp(`^${_PYTHON_WHITESPACE.source}*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>${_PYTHON_WHITESPACE.source}*$`);
function _cfLinkBodyText(linkBody) {
  const cd = linkBody.match(_CF_CDATA_LINK_BODY);
  return cd ? cd[1].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : linkBody;
}
function _cfLinkToText(link) {
  const lb = _cfFirst(link, _CF_LINK_BODY);
  if (lb) return _cfLinkBodyText(lb.body);
  const tm = link.match(/ri:(?:content-title|filename|value)="([^"]*)"/);
  return tm ? tm[1] : '';
}
const _CF_TASK_STATUS = new RegExp(`<ac:task-status>${_PYTHON_WHITESPACE.source}*([^<]*?)${_PYTHON_WHITESPACE.source}*<\\/ac:task-status>`, 'iu');
function _cfTaskToListItem(task) {
  const st = task.match(_CF_TASK_STATUS), tb = _cfFirst(task, _CF_TASK_BODY);
  return `<li>${st && st[1].toLowerCase() === 'complete' ? '[x]' : '[ ]'} ${tb ? tb.body : ''}</li>`;
}
function _cfMacroTitle(inner) {
  const title = _cfFirst(inner, _CF_TITLE_PARAMETER);
  return title ? _stripAsPython(title.body) : '';
}
function _cfMacroContent(inner) {
  const rich = _cfFirst(inner, _CF_RICH_TEXT_BODY);
  return rich ? rich.body : _cfSub(inner, _CF_PARAMETER, () => '');
}
function _cfMacroToMd(attrs, inner, held, calloutDepth) {
  const name = _cfAttr(attrs, 'ac:name').toLowerCase(), title = _cfMacroTitle(inner);
  if (name === 'status') return title ? `[${title}]{.badge}` : '';
  const content = _cfMacroContent(inner);
  if (Object.hasOwn(_CALLOUT_MACROS, name)) return `\n\n:::${_CALLOUT_MACROS[name]}${title ? ' ' + title : ''}\n${_stripAsPython(_cfToMd(content, held, calloutDepth))}\n:::\n\n`;
  const body = _stripAsPython(_cfToMd(content, held, calloutDepth));
  return body ? `\n\n${body}\n\n` : '';
}
function _calloutDivKind(classes) {
  if (classes.includes('warning')) return 'warn';
  return classes.includes('tip') ? 'ok' : 'info';
}
const _nestingTag = m => {
  const opens = m.groups.opens !== undefined;
  return { start: m.index, end: m.index + m[0].length, kind: (m.groups.opens || m.groups.closes).toLowerCase(), opens, counts: opens };
};
const _nestingTags = (s, tags) => [...s.matchAll(tags)].map(_nestingTag);
function _calloutDivNestingTags(s) {
  const divTags = [...s.slice(0, s.lastIndexOf('>') + 1).matchAll(/<(\/?)div(?![\p{L}\p{N}_])[^>]*>/giu)];
  if (!divTags.length) return [];
  const firstCalloutAtOrAfter = _calloutDivs(s);
  let callout = firstCalloutAtOrAfter(0);
  return divTags.map(m => {
    while (callout && callout.start < m.index) callout = firstCalloutAtOrAfter(callout.start + 1);
    const opens = !m[1];
    return { start: m.index, end: m.index + m[0].length, kind: 'div', opens, counts: opens && Boolean(callout) && callout.start === m.index };
  });
}
function _closersOf(tags) {
  const openTags = [], closerOf = new Map();
  tags.forEach((tag, index) => {
    if (tag.opens) openTags.push(index);
    else if (openTags.length && tags[openTags[openTags.length - 1]].kind === tag.kind) closerOf.set(openTags.pop(), index);
  });
  return closerOf;
}
const _opensALevel = (tag, closer, unclosedOnesNest) => tag.counts && (closer !== undefined || unclosedOnesNest);
function _spansNestedDeeperThan(s, depthLimit, tags, unclosedOnesNest) {
  const closerOf = _closersOf(tags), spans = [], levelEnds = new Set();
  let depth = 0, skipBefore = 0;
  tags.forEach((tag, index) => {
    if (tag.start < skipBefore) return;
    if (levelEnds.has(index)) { depth -= 1; return; }
    const closer = closerOf.get(index);
    if (!_opensALevel(tag, closer, unclosedOnesNest)) return;
    const end = closer === undefined ? s.length : tags[closer].end;
    if (depth >= depthLimit) { spans.push([tag.start, end]); skipBefore = end; return; }
    depth += 1;
    levelEnds.add(closer);
  });
  return spans;
}
function _deeperThanTheCapAsText(s, depthLimit, tags, unclosedOnesNest) {
  const parts = [];
  let done = 0;
  for (const [start, end] of _spansNestedDeeperThan(s, depthLimit, tags, unclosedOnesNest)) {
    parts.push(s.slice(done, start), '\n' + _withoutTags(_subCompleteTags(s.slice(start, end), _LINE_BREAKING_TAG_BEYOND_THE_CAP, '\n')) + '\n');
    done = end;
  }
  parts.push(s.slice(done));
  return parts.join('');
}
function _cfCalloutDivsToMd(s, held, calloutDepth) {
  s = _deeperThanTheCapAsText(s, MAX_NESTING_DEPTH - calloutDepth, _calloutDivNestingTags(s), true);
  const firstCalloutAtOrAfter = _calloutDivs(s), tagsEnd = s.lastIndexOf('>') + 1, parts = [];
  let done = 0;
  for (let callout = firstCalloutAtOrAfter(done); callout; callout = firstCalloutAtOrAfter(done)) {
    const [inner, after] = _divInner(s, callout.tagEnd, tagsEnd);
    parts.push(s.slice(done, callout.start), `\n\n:::${_calloutDivKind(callout.classes.toLowerCase())}\n${_stripAsPython(_cfToMd(inner, held, calloutDepth + 1))}\n:::\n\n`);
    done = after;
  }
  parts.push(s.slice(done));
  return parts.join('');
}
function _cfHeadingsToMd(s) {
  for (const [level, heading] of _CF_HEADINGS) s = _cfSub(s, heading, m => `\n\n${'#'.repeat(level)} ${_stripAsPython(_withoutTags(m.body))}\n\n`);
  return s;
}
const _cfTableRowCells = row => [..._cfMatches(row, _CF_TABLE_CELL)].map(c => _flatText(c.body).replace(/\|/g, '\\|'));
const _mdTableRow = cells => '| ' + cells.join(' | ') + ' |';
function _cfTableToMd(table) {
  const trs = [..._cfMatches(table, _CF_TABLE_ROW)].map(m => _cfTableRowCells(m.body)).filter(r => r.length);
  if (!trs.length) return '';
  const cols = Math.max(...trs.map(r => r.length));
  const norm = trs.map(r => [...r, ...Array(cols - r.length).fill('')]);
  return '\n\n' + [_mdTableRow(norm[0]), _mdTableRow(Array(cols).fill('---')), ...norm.slice(1).map(_mdTableRow)].join('\n') + '\n\n';
}
function _cfListItemLines(li, marker, box) {
  const lines = li.body.split('\n');
  const isConverted = l => l.startsWith(_LINE_WRITTEN_BY_A_CONVERTED_LIST);
  const own = _LINE_WRITTEN_BY_A_CONVERTED_LIST + marker + box + _flatText(lines.filter(l => !isConverted(l)).join('\n'));
  const nested = lines.filter(isConverted).map(l => _LINE_WRITTEN_BY_A_CONVERTED_LIST + ' '.repeat(marker.length) + l.slice(1));
  return [own, ...nested];
}
const _cfTaskBox = (tasks, li) => {
  if (!tasks) return '';
  return /class="[^"]*(?<![\p{L}\p{N}_])checked(?![\p{L}\p{N}_])/u.test(li.attributes) ? '[x] ' : '[ ] ';
};
function _cfListToMd(list) {
  const ordered = Boolean(list.opener[2]), tasks = list.attributes.includes('inline-task-list'), out = [];
  [..._cfMatches(list.body, _CF_LIST_ITEM)].forEach((li, k) => {
    for (const line of _cfListItemLines(li, ordered ? `${k + 1}. ` : '- ', _cfTaskBox(tasks, li))) out.push(line);
  });
  return '\n\n' + out.join('\n') + '\n\n';
}
function _cfPageContentOnly(s) {
  const body = _cfFirst(s, _CF_BODY);
  if (body) s = body.body;
  const mainContent = _cfFirst(s, _CF_MAIN_CONTENT_START_TAG);
  return mainContent ? _divInner(s, mainContent.end, s.lastIndexOf('>') + 1)[0] : s;
}
function _cfElementsToMd(s, held, calloutDepth) {
  const hold = md => { held.push(md); return `\x00CK${held.length - 1}\x00`; };
  s = _cfPageContentOnly(s);
  s = _cfSub(s, _CF_SCRIPTS_STYLES_AND_CHROME, () => '');
  s = _cfSub(s, _CF_TOC_MACRO, () => '');
  s = _cfSub(s, _CF_CODE_MACRO, m => _cfCodeMacroToMd(m.whole, hold));
  s = _cfSub(s, _CF_PAGE_LINK, m => _cfLinkToText(m.body));
  s = _cfSub(s, _CF_IMAGE, m => _mdImage(_cfAttr(m.attributes, 'ac:alt'), _cfAttr(m.body, 'ri:value') || _cfAttr(m.body, 'ri:filename')));
  s = _subCompleteTags(s, /<img(?![\p{L}\p{N}_])([^>]*)>/giu, (_, a) => _mdImage(_cfAttr(a, 'alt'), _cfAttr(a, 'src')));
  s = _cfSub(s, _CF_TASK, m => _cfTaskToListItem(m.body));
  s = _subCompleteTags(s, /<(\/?)ac:task-list(?![\p{L}\p{N}_])[^>]*>/giu, '<$1ul>');
  s = _deeperThanTheCapAsText(s, MAX_NESTING_DEPTH, _nestingTags(s, _NESTED_MACRO_TAGS), false);
  s = _untilFixed(s, text => _cfSub(text, _INNERMOST_MACRO, m => _cfMacroToMd(m.attributes, m.body, held, calloutDepth)));
  s = _cfCalloutDivsToMd(s, held, calloutDepth);
  s = _cfHeadingsToMd(s);
  s = _cfSub(s, _CF_PRE, m => '\n\n' + hold(`\`\`\`\n${_stripAsPython(_unescapeHtml(_withoutTags(m.body)))}\n\`\`\``) + '\n\n');
  s = _cfSub(s, _CF_BLOCKQUOTE, m => '\n\n' + _splitLines(_stripAsPython(_cfToMd(m.body, held, calloutDepth))).map(l => '> ' + l).join('\n') + '\n\n');
  s = _cfSub(s, _CF_LINK, m => `[${_stripAsPython(_withoutTags(m.body))}](${m.opener[1]})`);
  s = _cfSub(s, _CF_BOLD, m => `**${m.body}**`);
  s = _cfSub(s, _CF_ITALIC, m => `*${m.body}*`);
  s = _cfSub(s, _CF_CODE, m => hold(`\`${_unescapeHtml(_withoutTags(m.body))}\``));
  s = _cfSub(s, _CF_TABLE, m => _cfTableToMd(m.body));
  s = _deeperThanTheCapAsText(s, MAX_NESTING_DEPTH, _nestingTags(s, _NESTED_LIST_TAGS), false);
  s = _untilFixed(s, text => _cfSub(text, _INNERMOST_LIST, _cfListToMd));
  return _cfSub(s, _CF_LIST_ITEM, m => '\n- ' + _flatText(m.body));
}
function _cfToMd(s, held, calloutDepth) {
  if (s.includes('<')) s = _cfElementsToMd(s, held, calloutDepth);
  s = s.split(_LINE_WRITTEN_BY_A_CONVERTED_LIST).join('');
  s = _subCompleteTags(s, /<hr(?![\p{L}\p{N}_])[^>]*\/?>/giu, '\n\n---\n\n');
  s = _subCompleteTags(s, /<br(?![\p{L}\p{N}_])[^>]*\/?>/giu, ' ');
  s = _subCompleteTags(s, /<\/?(p|div|ul|ol|section|article|span|thead|tbody)[^>]*>/giu, '\n');
  s = _unescapeHtml(s.replace(/<[^<>]+>/g, '')).replace(/&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/<(?=[A-Za-z/!?])/g, '&lt;');
  return _stripAsPython(_splitLines(s).map(_stripEndAsPython).join('\n').replace(/\n{3,}/g, '\n\n')) + '\n';
}
