// Zero-LLM Doctor, Markdown + :::directives compiler, SVG flow renderer, and Confluence I/O
// Python's \w is Unicode-aware, so the CLI's _DIRECTIVE_OPEN takes [\p{L}\p{N}_-] after the first letter
const _DIR_OPEN_RE = /^(:{3,})\s*([a-zA-Z][\p{L}\p{N}_-]*)(?:\s+(.*))?$/u;
function _normalizeInput(raw) {
  return raw.replace(/\x00/g, '').replace(/^\ufeff+/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
// Normalize input and split off leading `---` frontmatter like the CLI's parse_frontmatter: keys lowercased,
// # comment lines and trailing ` # comments` dropped, a quoted value keeps its inside, the closing fence is a whole
// `---` line, and a block that is not all `key: value` lines is no frontmatter at all
function _frontmatterValue(v) {
  v = v.trim();
  const q = v.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
  return q ? q[2] : v.replace(/(?:^|\s+)#.*$/, '').trim();
}
function _splitFrontmatter(raw) {
  const src = _normalizeInput(raw);
  const fm = src.match(/^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/);
  if (!fm) return { meta: {}, body: src };
  const meta = {};
  for (const rl of (fm[1] || '').split('\n')) {
    const l = rl.trim();
    if (!l || l.startsWith('#')) continue;
    if (!/^[^\s:#"'-][^:]*:/.test(l)) return { meta: {}, body: src };
    const i = l.indexOf(':');
    meta[l.slice(0, i).trim().toLowerCase()] = _frontmatterValue(l.slice(i + 1));
  }
  return { meta, body: src.slice(fm[0].length) };
}
// The CLI's is_japanese: comments, style/script/pre/code elements, Markdown code fences and inline code, tags and
// entities are not prose
function _isJa(body) {
  const prose = body.replace(/<!--(?:(?!<!--)[\s\S])*?-->|<(style|script|pre|code)\b(?:(?!<\1\b)[\s\S])*?<\/\1>|(?:^|\n)[ \t]*(`{3,}(?!`)|~{3,}(?!~))[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)|`[^`\n]+`|<[^<>]*>|&#?[0-9a-z]+;/gi, ' ');
  const jp = (prose.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  const lat = (prose.match(/[A-Za-z]/g) || []).length;
  return jp * 10 > jp + lat;
}
// `- Term | Alias: description` -> { head: 'Term | Alias', desc }, split at the first ':' or '：' (the CLI's split_glossary_entry)
function _splitGlossaryEntry(line) {
  const e = line.trim().replace(/^[-*+]\s+/, '');
  const idx = e.search(/[:：]/);
  return idx < 0 ? null : { head: e.slice(0, idx), desc: e.slice(idx + 1).trim() };
}
// Every entry of every :::glossary block in the document
function _glossaryEntries(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const dm = lines[i].trim().match(_DIR_OPEN_RE);
    if (dm && dm[2].toLowerCase() === 'glossary') {
      i++;
      while (i < lines.length && !/^:{3,}$/.test(lines[i].trim())) {
        const g = _splitGlossaryEntry(lines[i]);
        if (g) out.push(g);
        i++;
      }
    }
  }
  return out;
}
// Lines inside a directive whose opener is just before `start`, up to its matching `:::` (the CLI's directive_body):
// a `:::` line inside a code fence is code, not a closer
function _directiveBody(ls, start) {
  const inner = [];
  let d = 1, i = start, fence = null;
  for (; i < ls.length; i++) {
    const s = ls[i].trim();
    if (fence) {
      if (new RegExp(`^${fence[0] === '`' ? '`' : '~'}{${fence[1]},}$`).test(s)) fence = null;
    } else if (/^(`{3,}|~{3,})([^\s`~]*)(.*)$/.test(s)) {
      const f = s.match(/^(`{3,}|~{3,})/)[1];
      fence = [f[0], f.length];
    } else if (_DIR_OPEN_RE.test(s)) d++;
    else if (/^:{3,}$/.test(s) && --d === 0) return { inner, next: i + 1 };
    inner.push(ls[i]);
  }
  return { inner, next: i };
}
// Confluence link targets like the CLI's safe_cf_url: script-capable schemes become '#', the rest is escaped
function _safeUrl(u) {
  return _rewriteLink(u) === '#' ? '#' : _escAttr(u.trim());
}
// Python's html.escape(s) (quote=True) and html.escape(s, quote=False)
const _escAttr = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const _escText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// The CLI's escape_text: document text escaped once, character references the author wrote (&amp; &copy; &#169;) kept
const _escDocText = s => String(s).replace(/&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Named references a document or a Confluence export realistically holds (names are case-sensitive, as in HTML)
const _NAMED_ENT = {
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", nbsp: '\u00a0', colon: ':', Tab: '\t', NewLine: '\n',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  middot: '·', bull: '•', times: '×', divide: '÷', deg: '°', plusmn: '±', para: '¶', sect: '§', euro: '€', yen: '¥', pound: '£', cent: '¢',
  rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', lArr: '⇐', hArr: '⇔', check: '✓', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwj: '\u200d', zwnj: '\u200c', shy: '\u00ad',
};
// Python's str.splitlines (minus the trailing-newline subtlety, which callers trim anyway)
const _splitLines = s => s.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
// Python's html.unescape for the entities a document realistically holds
function _unescapeHtml(s) {
  return String(s).replace(/&(?:(#[xX][0-9a-fA-F]+|#\d+);?|([a-zA-Z]+);)/g, (m, num, name) => {
    const e = num || name;
    if (num) {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\ufffd';
    }
    const v = Object.prototype.hasOwnProperty.call(_NAMED_ENT, e) ? _NAMED_ENT[e] : undefined;
    return v === undefined ? m : v;
  });
}
// ids the page itself uses (the CLI's PAGE_IDS): a heading called "All" or "dk-search" gets all-2 / dk-search-2
const _PAGE_IDS = ['all', 'home', 'dk-search', 'dk-search-res', 'dk-balloon', 'dk-balloon-t', 'dk-balloon-b', 'dk-balloon-m',
  'dk-drawer', 'dk-drawer-bg', 'dk-drawer-h', 'dk-drawer-in', 'dk-drawer-list', 'dk-data'];
// Heading/glossary ids like the CLI's Slugger: Unicode word characters, repeated (or reserved) ids get -2, -3, ...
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
// The CLI's link rewrite: script-capable schemes (even split by control chars or spaces) become '#'
function _rewriteLink(u) {
  if (u.includes('\x00')) return '#';
  return /^(?:javascript|vbscript|data|file):/i.test(u.replace(/[\u0000-\u001f\s]+/g, '')) ? '#' : u;
}
// The CLI's local_image_refusal: an absolute path, a '..' segment or a non-image extension is never read
function _localImageRefused(target) {
  const p = target.split(/[?#]/)[0];
  return /^(?:[/\\~]|[A-Za-z]:)/.test(p) || p.split(/[/\\]/).includes('..') || !/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(p);
}
// The CLI inlines a local image file; Studio has no file access, so it links the path like the CLI does
// for an external or missing image. Image sources that could run script become '#'; a local path the CLI
// refuses to read leaves only its alt text, as in the CLI.
function _imageHtml(alt, target, block) {
  const safeAlt = _escAttr(alt);
  const src = /^(?:javascript|vbscript|file):|^data:(?!image\/)/i.test(target.replace(/[\u0000-\u001f\s]+/g, '')) || target.includes('\x00') ? '#' : target;
  if (src !== '#' && !/^[A-Za-z][A-Za-z0-9+.-]+:/.test(target) && _localImageRefused(target)) {
    const text = _escText(alt);
    return block ? (text ? `<p>${text}</p>` : '') : text;
  }
  const img = `<img src="${_escAttr(src)}" alt="${safeAlt}">`;
  return block ? `<figure class="dk-fig">${img}<figcaption>${_escText(alt)}</figcaption></figure>` : img;
}
// Raw HTML the CLI passes through verbatim. The preview iframe runs scripts on Studio's origin, so Studio
// passes raw HTML through only when it holds nothing that can run script; otherwise it stays visible as text.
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
// Table cells split on unescaped pipes, outer pipes dropped
// The CLI's LINK_DEST: (url) or (url "title"); the url may hold one level of balanced parentheses (#59)
const _LINK_DEST = String.raw`\(((?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"\n]*)")?\)`;
const _linkRe = (head, tail, flags = '') => new RegExp(head + _LINK_DEST + tail, flags);
// A link title (already escaped document text, no double quote) as an attribute
const _titleAttr = t => (t ? ` title="${t}"` : '');
function _splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(c => c.trim().split('\\|').join('|'));
}
// The CLI's content-proportional column classes for tables with a prose column
function _tableLayout(header, rows) {
  const n = header.length;
  if (n < 2 || !rows.length) return ['', ''];
  const scores = header.map((h, ci) => {
    const vals = rows.filter(r => ci < r.length).map(r => _visW(r[ci])).sort((a, b) => a - b);
    const p75 = vals.length ? vals[Math.floor((vals.length - 1) * 0.75)] : 0;
    return Math.max(p75, Math.min(_visW(h), 18));
  });
  const maxS = Math.max(...scores);
  if (maxS < 44) return ['', ''];
  const fill = scores.indexOf(maxS), tiers = [['dk-col-xs', 11], ['dk-col-sm', 16], ['dk-col-md', 22], ['dk-col-lg', 34]];
  const as = scores.map((sc, ci) => (ci === fill ? -1 : sc <= 12 ? 0 : sc <= 22 ? 1 : sc <= 38 ? 2 : 3));
  while (as.filter(t => t >= 0).reduce((a, t) => a + tiers[t][1], 0) > 62) {
    let widest = null;
    as.forEach((t, ci) => { if (t > 0 && (widest === null || t > as[widest])) widest = ci; });
    if (widest === null) break;
    as[widest]--;
  }
  return ['dk-table-prose', `<colgroup>${as.map(t => `<col class="${t < 0 ? 'dk-col-fill' : tiers[t][0]}">`).join('')}</colgroup>`];
}
const _RAW_HTML_OPEN = /^<(svg|figure|div|section|nav|header|footer|aside|details|style|table|dl)\b/i;
const _HR_RE = /^(?:[-*_]\s*){3,}$/;
// The CLI's visual width: tags and `*~[] stripped, wide (CJK) characters count 2
const _visW = s => [...String(s).replace(/<[^>]+>|[`*~[\]]/g, '').trim()].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);
// Raw width as the CLI's Doctor counts it: wide (CJK) characters count 2, nothing stripped
const _rawW = s => [...s].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);
// Line-for-line port of dockit check on a .md file (doc_kit/doctor.py): same score, same findings, same wording
function diagnoseMd(raw) {
  const { meta, body } = _splitFrontmatter(raw);
  const ja = _isJa(body);
  const lines = body.split('\n');
  const prose = [];
  let inCode = false, uiD = 0;
  for (const l of lines) {
    const st = l.trim();
    if (_FENCE_RE.test(st)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const dm = st.match(_DIR_OPEN_RE);
    if (dm) { if (['picker', 'cards'].includes(dm[2].toLowerCase()) || uiD > 0) uiD++; prose.push(l); continue; }
    if (/^:{3,}$/.test(st) && uiD > 0) { uiD--; prose.push(l); continue; }
    prose.push(uiD > 0 && st.startsWith('### ') ? '' : l);
  }
  const pTxt = prose.join('\n');
  const pLen = _rawW(pTxt.replace(/\s+/g, ''));
  let score = 100;
  const findings = [];
  if (pLen > 900 && !meta.lead && !/^:{3,}\s*(?:tldr|summary)\b/m.test(body)) {
    score -= 12;
    findings.push(ja ? '冒頭に lead または :::tldr（3行まとめ）を追加すると、読み手が全体像を3秒で掴めます。' : 'Add frontmatter `lead:` or a `:::tldr` block so readers grasp the takeaway in seconds.');
  }
  let prevLvl = 0, secChars = 0, secTitle = '', secStruct = false;
  for (const l of prose) {
    const hm = l.trim().match(_HEADING_RE);
    if (hm) {
      const lv = hm[1].length;
      if (prevLvl && lv > prevLvl + 1) {
        score -= 6;
        findings.push(ja ? `見出し階層が飛んでいます（h${prevLvl} → h${lv}: ${hm[2]}）` : `Skipped heading level h${prevLvl} -> h${lv}: ${hm[2]}`);
      }
      if (secTitle && secChars > 1800 && !secStruct) {
        score -= 8;
        findings.push(ja ? `「${secTitle}」節が長文のまま続いています（表・箇条書き・小見出しで分割すると読みやすくなります）` : `Section '${secTitle}' is very long without lists, tables, or subheadings.`);
      }
      prevLvl = lv; secTitle = hm[2].trim(); secChars = 0; secStruct = false;
    } else {
      const st = l.trim();
      if (/^(?:[-*|>]|:::|\d+[.)]\s)/.test(st)) secStruct = true;
      secChars += _rawW(st);
    }
  }
  let longP = 0, curP = [];
  for (const l of [...prose, '']) {
    const st = l.trim();
    if (!st || /^(?:[#\-*>|<]|:::|```|\d+[.)]\s)/.test(st)) {
      if (curP.length) {
        const p = curP.join(' '), sents = (p.match(/[。！？.!?](?:\s|$)/g) || []).length;
        if (_rawW(p) > 340 || sents >= 5) longP++;
        curP = [];
      }
    } else curP.push(st);
  }
  if (longP) {
    score -= Math.min(20, longP * 6);
    findings.push(ja ? `長すぎる段落が ${longP} 箇所あります（1段落は 1〜3 文・全角 150 字以内が理想です）` : `${longP} wall-of-text paragraph(s) found (aim for 1–3 sentences per paragraph).`);
  }
  const noAlt = (pTxt.match(/!\[\s*\]\([^()\n]+\)/g) || []).length;
  if (noAlt) {
    score -= Math.min(12, noAlt * 6);
    findings.push(ja ? `代替テキスト（alt）が空の画像が ${noAlt} 件あります` : `${noAlt} image(s) missing alt text.`);
  }
  // Every name of every glossary entry that has a description, like _extract_glossary
  const known = [];
  _glossaryEntries(lines).forEach(g => { if (g.desc) g.head.split('|').map(x => x.trim()).filter(Boolean).forEach(x => known.push(x.toLowerCase())); });
  const okSet = new Set(['HTML', 'CSS', 'URL', 'CLI', 'PDF', 'PNG', 'SVG', 'JPG', 'API', 'JSON', 'YAML', 'HTTP', 'HTTPS', 'UTF', 'FAQ', 'README', 'MIT']);
  const acMap = new Map();
  (pTxt.replace(/`[^`]+`/g, ' ').match(/(?<![\p{L}\p{N}_])[A-Z][A-Z0-9]{2,}(?![\p{L}\p{N}_])/gu) || []).forEach(a => {
    const al = a.toLowerCase();
    if (!okSet.has(a) && !known.some(k => k.includes(al))) acMap.set(a, (acMap.get(a) || 0) + 1);
  });
  // Python: sorted by count, most first (stable), at least 3 uses, top five
  const unexp = [...acMap].sort((x, y) => y[1] - x[1]).filter(([, v]) => v >= 3).map(([k]) => k).slice(0, 5);
  if (unexp.length) {
    score -= 8;
    const joined = unexp.join(', ');
    findings.push(ja ? `頻出する略語・専門語が用語集に未登録です: ${joined}（:::glossary に追加すると自動で ? バルーンが付きます）` : `Frequent unexplained acronyms: ${joined} (add to :::glossary for automatic ? balloons).`);
  }
  if (pLen > 3600 && !/^:{3,}\s*deep\b/m.test(body)) {
    score -= 8;
    findings.push(ja ? '文量が多いページです。仕様表や詳細コードを :::deep で囲むと「かんたん / くわしく」切替が有効になります。' : 'Long document without :::deep blocks — wrapping specs in :::deep enables the Simple | Full toggle.');
  }
  score = Math.max(0, score);
  const grade = score >= 90 ? 'A' : (score >= 75 ? 'B' : (score >= 60 ? 'C' : 'D'));
  return { score, grade, findings, ja };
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

// The CLI's _placeholder_plain_text: placeholders restored, tags dropped, entities decoded
function _plainPhText(s, ph, tag) {
  return _unescapeHtml(_restorePh(s, ph, tag).replace(/<[^>]+>/g, '')).replace(/\x00/g, '');
}

function compileMd(raw) {
  const { meta, body } = _splitFrontmatter(raw);
  const ja = _isJa(body);
  const lines = body.split('\n');

  const gloss = [], byWord = new Map(), terms = {}, glossSlug = _makeSlugger();
  for (const { head, desc } of _glossaryEntries(lines)) {
    const names = head.split('|').map(x => x.trim()).filter(Boolean);
    if (!names.length || !desc) continue;
    const gid = 'glossary-' + glossSlug(names[0]);
    const item = { id: gid, term: names[0], aliases: names.slice(1), desc };
    gloss.push(item);
    terms[gid] = { title: names[0], desc, href: '#' + gid };
    names.forEach(w => byWord.set(w, item));
  }
  // ASCII terms match whole words only (API, not APIary), like the CLI
  const glossRe = byWord.size ? new RegExp([...byWord.keys()].sort((a, b) => b.length - a.length).map(w => {
    const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return /^[A-Za-z0-9 _-]+$/.test(w) ? `(?<![A-Za-z0-9_&#])${e}(?![A-Za-z0-9_])` : e;
  }).join('|'), 'g') : null;
  const seenSec = new Set(), headings = [], search = [], slug = _makeSlugger(_PAGE_IDS);
  let h1 = '', hasDeep = false, secNum = 0, chkSeq = 0, tipSeq = 0, pendingSearch = null;
  gloss.forEach(g => search.push({ title: g.term, sub: g.desc.slice(0, 100), href: '#' + g.id, q: [g.term, ...g.aliases, g.desc].join(' ').toLowerCase() }));

  const balloon = (label, desc, key = null, href = '', plainLabel = null) => {
    if (key === null) key = 'tip-' + (++tipSeq);
    const clean = plainLabel !== null ? plainLabel : label;
    if (!(key in terms)) terms[key] = { title: clean, desc, href };
    const aria = ja ? `${_escAttr(clean)}の説明を見る` : `Explain ${_escAttr(clean)}`;
    return `<button type="button" class="dk-term" data-term="${_escAttr(key)}" aria-label="${aria}" aria-expanded="false">${label}<span class="dk-help" aria-hidden="true">?</span></button>`;
  };
  // Link targets come from escaped text: unescape before re-escaping, so ?a=1&b=2 survives
  const href = u => _escAttr(_rewriteLink(_unescapeHtml(u.trim())));

  const inline = (txt, allowG = true) => {
    txt = txt.replace(/\x00/g, '');
    const ph = [];
    const hold = s => { ph.push(s); return `\x00I${ph.length - 1}\x00`; };
    txt = txt.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${_escAttr(c)}</code>`));
    // Inline svg / kbd / span / ruby / br pass through, unless they could run script in the preview
    txt = txt.replace(/<(svg\b[\s\S]*?<\/svg>|kbd\b[^>]*>.*?<\/kbd>|span\b[^>]*>.*?<\/span>|ruby\b[^>]*>.*?<\/ruby>|br\s*\/?>)/g, m => (_rawHtmlSafe(m) ? hold(m) : m));
    txt = _escDocText(txt);
    txt = txt.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, (_, a, b) => hold(`<ruby>${a}<rp>(</rp><rt>${b}</rt><rp>)</rp></ruby>`));
    txt = txt.replace(/\[\[([^\[\]]+)\]\]/g, (_, k) => hold(`<kbd class="dk-kbd">${k}</kbd>`));
    txt = txt.replace(/\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g, (_, l, a, b) => hold(balloon(l, _plainPhText(a || b, ph, 'I'), null, '', _plainPhText(l, ph, 'I'))));
    txt = txt.replace(_linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g'), (_, alt, u) => hold(_imageHtml(_plainPhText(alt, ph, 'I'), _unescapeHtml(u.trim()), false)));
    txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(btn-primary|btn)\}`, 'g'), (_, l, u, t, c) => hold(`<a class="${c === 'btn-primary' ? 'dk-btn dk-btn-primary' : 'dk-btn'}" href="${href(u)}"${_titleAttr(t)}>${l}</a>`));
    txt = txt.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_, l) => hold(`<span class="dk-badge">${l}</span>`));
    txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g'), (_, l, u, t) => hold(`<a href="${href(u)}"${_titleAttr(t)}>${l}</a>`));
    if (allowG && glossRe) {
      txt = txt.split(/(\x00I\d+\x00)/g).map((seg, idx) => (
        idx % 2 === 1 ? seg : seg.replace(glossRe, m => {
          const it = byWord.get(m);
          if (!it || seenSec.has(it.id)) return m;
          seenSec.add(it.id);
          return hold(balloon(m, it.desc, it.id, '#' + it.id));
        })
      )).join('');
    }
    txt = txt.replace(/(?:^|\s)(?:---|—)(?:\s|$)/g, () => hold('<span class="dk-dash" aria-hidden="true">—</span>'));
    txt = txt.replace(/(?<=\d)--(?=\d)/g, '–');
    txt = txt.replace(/\s--\s/g, ' – ');
    txt = txt.replace(/==(.+?)==/g, '<mark class="dk-mark">$1</mark>');
    txt = txt.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    txt = txt.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    txt = txt.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
    txt = txt.replace(/~~(.+?)~~/g, '<del>$1</del>');
    return _restorePh(txt, ph, 'I');
  };

  const renderFlow = (cap, inner) => {
    const rows = [];
    for (const rl of inner) {
      const l = rl.trim();
      if (!l) continue;
      const parts = l.split(/\s*(?:-\[([^\]]+)\]->|->|→)\s*/);
      const nodes = [], edges = [];
      parts.forEach((p, idx) => {
        if (idx % 2 === 0) {
          let t = (p || '').trim(), hi = t.startsWith('*') && t.endsWith('*') && t.length > 2;
          if (hi) t = t.slice(1, -1).trim();
          let sub = '';
          const sm = t.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
          if (sm) { t = sm[1].trim(); sub = sm[2].trim(); }
          nodes.push([t, sub, hi]);
        } else edges.push((p || '').trim());
      });
      if (nodes.length) rows.push([nodes, edges]);
    }
    if (!rows.length) return '';
    const f1 = v => v.toFixed(1), els = [];
    let y = 16, maxW = 0;
    const bh = 54;
    for (const [nodes, edges] of rows) {
      let x = 16;
      nodes.forEach(([t, sub, hi], ni) => {
        const bw = Math.max(116, Math.floor(Math.max(_visW(t) * 8 + 32, sub ? _visW(sub) * 6.5 + 28 : 0)));
        els.push(`<rect class="${hi ? 'dk-flow-box-hi' : 'dk-flow-box'}" x="${x}" y="${y}" width="${bw}" height="${bh}" rx="8"/>`);
        const cx = f1(x + bw / 2);
        if (sub) {
          els.push(`<text class="dk-flow-label" x="${cx}" y="${y + 23}" text-anchor="middle">${_escAttr(t)}</text><text class="dk-flow-sub" x="${cx}" y="${y + 41}" text-anchor="middle">${_escAttr(sub)}</text>`);
        } else {
          els.push(`<text class="dk-flow-label" x="${cx}" y="${y + 32}" text-anchor="middle">${_escAttr(t)}</text>`);
        }
        if (ni < nodes.length - 1) {
          const el = edges[ni] || '', eg = el ? Math.max(48, _visW(el) * 7 + 26) : 48, x1 = x + bw, x2 = x + bw + eg, cy = y + bh / 2;
          els.push(`<line class="dk-flow-edge" x1="${x1}" y1="${f1(cy)}" x2="${x2 - 8}" y2="${f1(cy)}"/><polygon class="dk-flow-arrow" points="${x2 - 8},${f1(cy - 4.5)} ${x2},${f1(cy)} ${x2 - 8},${f1(cy + 4.5)}"/>`);
          if (el) els.push(`<text class="dk-flow-edge-lbl" x="${f1((x1 + x2 - 4) / 2)}" y="${f1(cy - 8)}" text-anchor="middle">${_escAttr(el)}</text>`);
          x = x2;
        } else x += bw;
      });
      maxW = Math.max(maxW, x + 16);
      y += bh + 24;
    }
    const th = y - 8;
    const aria = _escAttr(cap || (ja ? 'フロー図' : 'Flow diagram'));
    return `<figure class="dk-flow" role="img" aria-label="${aria}"><svg viewBox="0 0 ${maxW} ${th}" width="${maxW}" height="${th}">${els.join('')}</svg>${cap ? `<figcaption>${inline(cap, false)}</figcaption>` : ''}</figure>`;
  };

  // :::cards [2] [filter] — each ### heading is a card; a trailing [Tag] groups it, a [link](url) heading makes it a link
  const renderCards = (arg, inner) => {
    const tokens = arg.toLowerCase().split(/\s+/), cls = tokens.includes('2') ? 'dk-cards dk-cards-2' : 'dk-cards', cards = [], intro = [];
    let cur = null;
    for (const l of inner) {
      const m = l.trim().match(/^###\s+(.+)$/);
      if (m) {
        const rawH = m[1].trim(), tm = rawH.match(/\s+\[([^\]]+)\]$/);
        const tagged = tm && (!rawH.startsWith('[') || (rawH.includes('](') && tm.index > rawH.indexOf(')')));
        cur = tagged ? [rawH.slice(0, tm.index).trim(), tm[1].trim(), []] : [rawH, '', []];
        cards.push(cur);
      } else if (cur) cur[2].push(l);
      else intro.push(l);
    }
    const groups = [];
    cards.forEach(([, tag]) => { if (tag && !groups.includes(tag)) groups.push(tag); });
    const html = cards.map(([head, tag, body]) => {
      const lm = head.match(_linkRe(String.raw`^\[([^\]]+)\]`, '$')), bodyHtml = blocks(body);
      const grp = tag ? ` data-group="${_escAttr(tag)}"` : '', pill = tag ? `<span class="dk-badge">${_escAttr(tag)}</span>` : '';
      if (lm) {
        return `<a class="dk-card"${grp} href="${_escAttr(_rewriteLink(lm[2].trim()))}"><h3 class="dk-card-title"><span>${inline(lm[1], false)}</span><span class="dk-card-arrow" aria-hidden="true">→</span></h3>${pill}${bodyHtml}</a>`;
      }
      const sm = head.match(/^(\d+)\.\s+(.+)$/);
      const headHtml = sm ? `<span class="dk-badge dk-badge-step">${sm[1]}</span><span>${inline(sm[2], false)}</span>` : inline(head, false);
      return `<div class="dk-card"${grp}><h3 class="dk-card-title">${headHtml}</h3>${pill}${bodyHtml}</div>`;
    }).join('');
    if (groups.length >= 2) {
      const btns = [`<button type="button" class="dk-filter-btn" data-filter="all" aria-pressed="true">${ja ? 'すべて' : 'All'}</button>`,
        ...groups.map(g => `<button type="button" class="dk-filter-btn" data-filter="${_escAttr(g)}" aria-pressed="false">${_escAttr(g)}</button>`)];
      return `${blocks(intro)}<div data-filter-scope><div class="dk-filters" role="group" aria-label="${ja ? '絞り込み' : 'Filter'}">${btns.join('')}</div><div class="${cls}">${html}</div></div>`;
    }
    return `${blocks(intro)}<div class="${cls}">${html}</div>`;
  };

  // Lists nest by indentation; continuation lines indented past the marker join their item, blocks indented
  // under it after a blank line (or a fence) belong to it, and a blank line between two items keeps one list
  const parseList = (ls, start) => {
    const isOl = _OL_RE.test(ls[start]), tag = isOl ? 'ol' : 'ul', pat = isOl ? _OL_RE : _UL_RE;
    const base = ls[start].match(pat)[1].length, entries = [];
    const startNum = isOl ? parseInt(ls[start].match(/\s*(\d+)/)[1], 10) : 1;
    const indent = l => l.length - l.trimStart().length;
    const nextFilled = j => { while (j < ls.length && !ls[j].trim()) j++; return j; };
    let i = start;
    while (i < ls.length) {
      const m = ls[i].match(pat);
      if (!m || m[1].length !== base) break;
      const text = [m[2].trim()];
      let sub = '';
      i++;
      while (i < ls.length && ls[i].trim()) {
        const nu = ls[i].match(_UL_RE), no = ls[i].match(_OL_RE);
        if ((nu && nu[1].length > base) || (no && no[1].length > base)) {
          const [nested, next] = parseList(ls, i);
          sub += nested; i = next;
          continue;
        }
        if (nu || no) break;
        if (ls[i].startsWith(' '.repeat(base + 2)) && !_FENCE_RE.test(ls[i].trim())) { text.push(ls[i].trim()); i++; } else break;
      }
      let j = nextFilled(i);
      if (j < ls.length && indent(ls[j]) >= base + 2) {
        const block = [];
        while (i < ls.length && (!ls[i].trim() || indent(ls[i]) >= base + 2)) {
          if (!ls[i].trim() && (nextFilled(i) >= ls.length || indent(ls[nextFilled(i)]) < base + 2)) break;
          block.push(ls[i]); i++;
        }
        const cut = Math.min(...block.filter(b => b.trim()).map(indent));
        sub += blocks(block.map(b => b.slice(cut)));
      }
      const joined = text.join(' '), tm = joined.match(/^\[([ xX])\]\s+(.*)$/);
      entries.push(tm ? { done: tm[1].toLowerCase() === 'x', html: inline(tm[2]), sub } : { done: null, html: inline(joined), sub });
      j = nextFilled(i);
      const nm = j < ls.length ? ls[j].match(pat) : null;
      if (j > i && nm && nm[1].length === base) i = j;
    }
    const hasTasks = entries.some(e => e.done !== null), allTasks = entries.length > 0 && entries.every(e => e.done !== null);
    if (!isOl && base === 0 && allTasks) {
      const cid = 'cl-' + (++chkSeq), done = entries.filter(e => e.done).length;
      const its = entries.map((e, idx) => `<li><label class="dk-check-item"><input type="checkbox" data-chk="${cid}-${idx}"${e.done ? ' checked' : ''}><span>${e.html}</span></label>${e.sub}</li>`);
      return [`<div class="dk-check-wrap" data-checklist="${cid}"><div class="dk-check-head"><span data-chk-count>${done} / ${entries.length} ${ja ? '完了' : 'done'}</span><span class="dk-check-bar" aria-hidden="true"><i></i></span></div><ul class="dk-checklist">${its.join('')}</ul></div>`, i];
    }
    const persist = base === 0 && hasTasks, cid = persist ? 'cl-' + (++chkSeq) : '';
    let taskIdx = 0;
    const its = entries.map(e => {
      if (e.done === null) return `<li>${e.html}${e.sub}</li>`;
      const chk = persist ? ` data-chk="${cid}-${taskIdx}"` : '';
      taskIdx++;
      return `<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox"${chk}${e.done ? ' checked' : ''}><span>${e.html}</span></label>${e.sub}</li>`;
    });
    return [`<${tag}${persist ? ` data-checklist="${cid}"` : ''}${startNum !== 1 ? ` start="${startNum}"` : ''}>${its.join('')}</${tag}>`, i];
  };

  const blocks = (ls, top = false) => {
    const out = [];
    for (let i = 0; i < ls.length;) {
      const st = ls[i].trim();
      if (!st) { i++; continue; }
      const dm = st.match(_DIR_OPEN_RE);
      if (dm) {
        const kind = dm[2].toLowerCase(), arg = (dm[3] || '').trim();
        const { inner, next } = _directiveBody(ls, i + 1);
        i = next;
        const title = t => inline(t, false);
        if (['info', 'note', 'warn', 'warning', 'danger', 'ok', 'tip'].includes(kind)) {
          const v = { note: 'info', tip: 'info', warning: 'warn' }[kind] || kind;
          const dflt = { info: ja ? '補足' : 'Note', warn: ja ? '注意' : 'Warning', danger: ja ? '警告' : 'Danger', ok: ja ? 'ポイント' : 'Good to know' }[v];
          out.push(`<div class="dk-callout dk-callout-${v}" role="note"><p class="dk-callout-title">${title(arg || dflt)}</p>${blocks(inner)}</div>`);
        } else if (kind === 'tldr' || kind === 'summary') {
          const t = arg || (ja ? 'このページでわかること' : 'Key takeaways');
          out.push(`<section class="dk-tldr" aria-label="${_escAttr(t)}"><p class="dk-tldr-title">${title(t)}</p>${blocks(inner)}</section>`);
        } else if (kind === 'analogy') {
          const t = arg || (ja ? 'たとえ話' : 'Everyday analogy');
          out.push(`<aside class="dk-analogy" aria-label="${_escAttr(t)}"><p class="dk-analogy-title">${title(t)}</p>${blocks(inner)}</aside>`);
        } else if (kind === 'simple') {
          hasDeep = true;
          out.push(`<div class="dk-simple"><p class="dk-simple-title">${title(arg || (ja ? 'かんたん説明' : 'In plain words'))}</p>${blocks(inner)}</div>`);
        } else if (kind === 'deep') {
          hasDeep = true;
          out.push(`<div class="dk-deep" data-deep><div class="dk-deep-bar"><span class="dk-deep-label">${title(arg || (ja ? 'くわしい技術解説' : 'Technical detail'))}</span><button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">${ja ? '開く' : 'Show'}</button></div><div class="dk-deep-body">${blocks(inner)}</div></div>`);
        } else if (kind === 'details') {
          out.push(`<details><summary>${title(arg || (ja ? '詳細を見る' : 'Details'))}</summary><div class="dk-details-body">${blocks(inner)}</div></details>`);
        } else if (kind === 'flow') {
          out.push(renderFlow(arg, inner));
        } else if (kind === 'steps') {
          // Each list is a full list (continuation lines, code, sub-points); text around it stays as blocks
          const parts = [];
          let pending = [];
          for (let k = 0; k < inner.length;) {
            if (_UL_RE.test(inner[k]) || _OL_RE.test(inner[k])) {
              parts.push(blocks(pending));
              pending = [];
              const [lh, next] = parseList(inner, k);
              parts.push(lh.replace(/^<(?:ol|ul)\b([^>]*)>([\s\S]*)<\/(?:ol|ul)>$/, '<ol class="dk-steps"$1>$2</ol>'));
              k = next;
            } else pending.push(inner[k++]);
          }
          parts.push(blocks(pending));
          out.push(parts.join(''));
        } else if (kind === 'glossary') {
          const rows = [];
          for (const l of inner) {
            const g = _splitGlossaryEntry(l);
            if (!g) continue;
            const names = g.head.split('|').map(x => x.trim()).filter(Boolean), desc = g.desc;
            if (!names.length || !desc) continue;
            const it = byWord.get(names[0]);
            const gid = it ? it.id : 'glossary-' + slug(names[0]);
            const alias = names.length > 1 ? ` <span class="dk-note">(${_escAttr(names.slice(1).join(' / '))})</span>` : '';
            rows.push(`<div class="dk-glossary-item" id="${_escAttr(gid)}"><dt>${_escAttr(names[0])}${alias}</dt><dd>${inline(desc, false)}</dd></div>`);
          }
          out.push(`<dl class="dk-glossary">${rows.join('')}</dl>`);
        } else if (kind === 'ba') {
          const lbls = arg.includes('|') ? (k => [arg.slice(0, k).trim(), arg.slice(k + 1).trim()])(arg.indexOf('|')) : (ja ? ['いま', 'こうなる'] : ['Before', 'After']);
          const L = [], R = [];
          let side = 0;
          for (const l of inner) {
            if (side === 0 && _HR_RE.test(l.trim())) { side = 1; continue; }
            (side === 0 ? L : R).push(l);
          }
          out.push(`<div class="dk-ba"><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(lbls[0])}</span>${blocks(L)}</div><span class="dk-ba-to" aria-hidden="true">→</span><div class="dk-ba-side"><span class="dk-ba-label">${_escAttr(lbls[1])}</span>${blocks(R)}</div></div>`);
        } else if (kind === 'picker') {
          const t = arg || (ja ? 'やりたいことから選ぶ' : 'Quick picker'), opts = [], intro = [];
          let cur = null;
          for (const l of inner) {
            const m = l.trim().match(/^###\s+(.+)$/);
            if (m) { cur = [m[1].trim(), []]; opts.push(cur); } else if (cur) cur[1].push(l); else intro.push(l);
          }
          const btns = opts.map(([label], idx) => `<button type="button" class="dk-picker-btn" role="tab" data-pick="${idx}" aria-selected="${idx === 0}">${title(label)}</button>`);
          const panels = opts.map(([, body], idx) => `<div class="dk-picker-panel" role="tabpanel" data-panel="${idx}"${idx === 0 ? '' : ' hidden'}>${blocks(body)}</div>`);
          out.push(`<section class="dk-picker" data-picker aria-label="${_escAttr(t)}"><p class="dk-picker-title">${title(t)}</p>${blocks(intro)}<div class="dk-picker-tabs" role="tablist">${btns.join('')}</div>${panels.join('')}</section>`);
        } else if (kind === 'cards') {
          out.push(renderCards(arg, inner));
        } else if (kind === 'lead' || kind === 'abstract' || kind === 'how') {
          out.push(`<p class="${kind === 'how' ? 'dk-how' : 'dk-lead'}">${inline(inner.map(l => l.trim()).filter(Boolean).join(' '))}</p>`);
        } else if (kind === 'vals') {
          out.push(`<div class="${/few/i.test(arg) ? 'dk-vals dk-vals-few' : 'dk-vals'}">${blocks(inner)}</div>`);
        } else if (kind === 'home') {
          out.push(`<div class="dk-home" id="home">${blocks(inner)}</div>`);
        } else if (kind === 'view') {
          const vid = arg.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'view';
          seenSec.clear();
          out.push(`<section class="dk-view" id="${_escAttr(vid)}"><a class="dk-btn dk-btn-ghost" href="#home"><span class="dk-ico-back" aria-hidden="true">←</span><span>${ja ? '戻る' : 'Back'}</span></a>${blocks(inner)}</section>`);
        } else if (kind === 'section') {
          out.push(`<section>${blocks(inner)}</section>`);
        } else out.push(blocks(inner));
        continue;
      }
      const fm = st.match(_FENCE_RE);
      if (fm) {
        const close = new RegExp(`^\\s*${fm[1][0]}{${fm[1].length},}\\s*$`), lang = fm[2].trim() || 'code', cl = [];
        i++;
        while (i < ls.length) {
          if (close.test(ls[i])) { i++; break; }
          cl.push(ls[i]); i++;
        }
        out.push(`<div class="dk-code"><div class="dk-code-bar"><span class="dk-code-lang">${_escAttr(lang)}</span><button type="button" class="dk-btn dk-btn-xs" data-copy>${ja ? 'コピー' : 'Copy'}</button></div><pre><code>${_escAttr(cl.join('\n'))}</code></pre></div>`);
        continue;
      }
      const rm = st.match(_RAW_HTML_OPEN);
      if (rm) {
        const close = `</${rm[1].toLowerCase()}>`, raw = [ls[i]];
        i++;
        if (!st.toLowerCase().includes(close)) {
          while (i < ls.length) {
            raw.push(ls[i]);
            i++;
            if (ls[i - 1].toLowerCase().includes(close)) break;
          }
        }
        const h = raw.join('\n');
        out.push(_rawHtmlSafe(h) ? h : `<p>${_escText(h)}</p>`);
        continue;
      }
      const im = st.match(_linkRe(String.raw`^!\[([^\]]*)\]`, '$'));
      if (im) { out.push(_imageHtml(_unescapeHtml(im[1]), _unescapeHtml(im[2].trim()), true)); i++; continue; }
      const hm = st.match(_HEADING_RE);
      if (hm) {
        const lv = hm[1].length;
        if (lv === 2) seenSec.clear();
        const rendered = inline(hm[2].trim(), false);
        const plain = _unescapeHtml(rendered.replace(/<[^>]+>/g, '')).trim();
        if (lv === 1 && !h1) { h1 = plain; out.push(`<h1>${rendered}</h1>`); }
        else {
          const sl = slug(plain);
          if (top && (lv === 2 || lv === 3)) {
            headings.push([lv, sl, plain]);
            search.push({ title: plain, sub: '', href: '#' + sl, q: plain.toLowerCase() });
            pendingSearch = search[search.length - 1];
          }
          const num = lv === 2 && top && !/^\d+[.)\s]/.test(plain) ? `<span class="dk-sec-num" aria-hidden="true">${String(++secNum).padStart(2, '0')}</span>` : '';
          const aria = _escAttr(plain);
          const anchor = lv === 2 || lv === 3 ? `<a class="dk-anchor" href="#${sl}" aria-label="${ja ? `${aria}へのリンク` : `Link to ${aria}`}">#</a>` : '';
          const speak = lv === 2 && top
            ? `<button type="button" class="dk-speak-sec" data-speak-section aria-pressed="false" aria-label="${ja ? `${aria}を読み上げる` : `Read ${aria} aloud`}">${ja ? '聴く' : 'Listen'}</button>`
            : '';
          out.push(`<h${lv} id="${sl}">${num}${rendered}${anchor}${speak}</h${lv}>`);
        }
        i++; continue;
      }
      if (_HR_RE.test(st)) { out.push('<hr>'); i++; continue; }
      if (st.startsWith('>')) {
        const ql = [];
        while (i < ls.length && ls[i].trim().startsWith('>')) { ql.push(ls[i].replace(/^\s*>\s?/, '')); i++; }
        out.push(`<blockquote>${blocks(ql)}</blockquote>`);
        continue;
      }
      if (_UL_RE.test(ls[i]) || _OL_RE.test(ls[i])) {
        const [html, next] = parseList(ls, i);
        out.push(html);
        i = next;
        continue;
      }
      if (st.includes('|') && i + 1 < ls.length && _TABLE_SEP_RE.test(ls[i + 1].trim())) {
        const hdr = _splitRow(st), rows = [];
        i += 2;
        while (i < ls.length && ls[i].trim() && ls[i].includes('|')) { rows.push(_splitRow(ls[i].trim())); i++; }
        const [cls, colgroup] = _tableLayout(hdr, rows);
        const body = rows.map(r => '<tr>' + r.map((c, ci) => (ci === 0 && r.length > 1 ? `<th>${inline(c, false)}</th>` : `<td>${inline(c, false)}</td>`)).join('') + '</tr>').join('');
        out.push(`<div class="dk-table-wrap"><table${cls ? ` class="${cls}"` : ''}>${colgroup}<thead><tr>${hdr.map(c => `<th>${inline(c, false)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`);
        continue;
      }
      const pl = [];
      do {
        pl.push(ls[i].trim());
        i++;
      } while (
        i < ls.length &&
        ls[i].trim() &&
        !_DIR_OPEN_RE.test(ls[i].trim()) &&
        !/^(#{1,6}\s|>)/.test(ls[i].trim()) &&
        !_UL_RE.test(ls[i]) && !_OL_RE.test(ls[i]) &&
        !_FENCE_RE.test(ls[i].trim()) &&
        !_RAW_HTML_OPEN.test(ls[i].trim()) &&
        !_HR_RE.test(ls[i].trim()) &&
        !_linkRe(String.raw`^!\[([^\]]*)\]`, '$').test(ls[i].trim()) &&
        !(ls[i].includes('|') && i + 1 < ls.length && _TABLE_SEP_RE.test(ls[i + 1].trim()))
      );
      const paraRaw = pl.join(' ');
      if (pendingSearch) {
        const snip = _unescapeHtml(paraRaw.replace(/[`*~\[\]{}|]+/g, '')).trim();
        pendingSearch.sub = snip.slice(0, 96);
        pendingSearch.q = `${pendingSearch.q} ${snip.toLowerCase()}`;
        pendingSearch = null;
      }
      out.push(`<p>${inline(paraRaw)}</p>`);
    }
    return out.join('\n');
  };

  // bodyHtml is the compiled body like the CLI's (leading h1 included); mainHtml is what goes in <main>
  const bodyHtml = blocks(lines, true);
  const title = meta.title || h1 || 'doc-kit';
  // The first H1 is the page title wherever it sits, as in the CLI's assemble_document: one <h1>, in the header
  const h1m = bodyHtml.match(/\s*(<h1\b[^>]*>[\s\S]*?<\/h1>)\s*/);
  const h1Html = h1m ? h1m[1] : `<h1>${esc(title)}</h1>`;
  const mainHtml = h1m ? bodyHtml.slice(0, h1m.index) + (h1m.index ? '\n' : '') + bodyHtml.slice(h1m.index + h1m[0].length) : bodyHtml;
  const lang = ja ? 'ja' : 'en';
  const depthCtrl = hasDeep ? `<div class="dk-seg"><button type="button" data-set-depth="simple" aria-pressed="false">${ja ? 'かんたん' : 'Simple'}</button><button type="button" data-set-depth="full" aria-pressed="true">${ja ? 'くわしく' : 'Full'}</button></div>` : '';
  const glossCtrl = gloss.length ? `<div class="dk-seg"><button type="button" data-open-glossary aria-expanded="false">${ja ? '用語' : 'Terms'}<span class="dk-count">${gloss.length}</span></button></div>` : '';
  const header = `<header class="dk-header"><div class="dk-topbar"><div class="dk-eyebrow">${meta.badge ? `<span class="dk-badge">${esc(meta.badge)}</span>` : ''}</div><div class="dk-controls">${depthCtrl}${glossCtrl}<div class="dk-seg"><button type="button" data-set-scale="md" aria-pressed="true">A</button><button type="button" data-set-scale="lg" aria-pressed="false">A+</button><button type="button" data-set-scale="xl" aria-pressed="false">A++</button></div><div class="dk-seg"><button type="button" data-speak-page aria-pressed="false">${ja ? '聴く' : 'Listen'}</button></div><div class="dk-seg"><button type="button" data-toggle-theme aria-pressed="false">${ja ? '明' : 'Light'}</button></div></div></div>${h1Html}${meta.lead ? `<p class="dk-lead">${esc(meta.lead)}</p>` : ''}</header>`;
  const showToc = meta.toc !== 'false' && headings.filter(h => h[0] === 2).length >= 2;
  const searchBox = search.length ? `<div class="dk-search-wrap"><svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg><input id="dk-search" class="dk-search" type="search" placeholder="${ja ? 'ページ内検索（/）' : 'Search page (/)'}"><div id="dk-search-res" class="dk-search-results"></div></div>` : '';
  const tocHtml = showToc ? `<aside class="dk-toc">${searchBox}<p class="dk-toc-title">${ja ? '目次' : 'On this page'}</p><ol>${headings.map(([l, s, t]) => `<li><a${l === 3 ? ' class="dk-toc-sub"' : ''} href="#${s}">${esc(t)}</a></li>`).join('')}</ol>${gloss.length ? `<button type="button" class="dk-toc-gloss" data-open-glossary><span>${ja ? '用語一覧（g）' : 'Glossary (g)'}</span><span class="dk-count">${gloss.length}</span></button>` : ''}</aside>` : '';
  const balHtml = Object.keys(terms).length ? `<div class="dk-balloon-pop" id="dk-balloon" role="tooltip"><span class="dk-balloon-term" id="dk-balloon-t"></span><div id="dk-balloon-b"></div><a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>${ja ? '用語集で見る →' : 'See in glossary →'}</a></div>` : '';
  const drwHtml = gloss.length ? `<div class="dk-drawer-backdrop" id="dk-drawer-bg"></div><aside class="dk-drawer" id="dk-drawer" role="dialog"><div class="dk-drawer-head"><div><h2 class="dk-drawer-title">${ja ? `用語集（${gloss.length} 語）` : `Glossary (${gloss.length})`}</h2><p class="dk-drawer-sub">${ja ? 'Esc で閉じる' : 'Esc to close'}</p></div><button type="button" class="dk-btn dk-btn-xs" data-close-glossary>✕</button></div><div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="${ja ? '用語を絞り込む…' : 'Filter terms…'}"></div><dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>` : '';
  const dataTag = `<script id="dk-data" type="application/json">${JSON.stringify({ terms, search, glossary: gloss }).replace(/</g, '\\u003c')}</` + `script>`;
  const fullHtml = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style data-doc-kit>${KIT_CSS}</style></head><body><div class="dk-progress"></div><div class="${tocHtml ? 'dk-shell dk-shell-toc' : 'dk-shell'}">${header}${tocHtml}<main class="dk-main" id="all">${mainHtml}</main></div>${balHtml}${drwHtml}${dataTag}<script>${KIT_JS}</` + `script></body></html>`;
  return {
    fullHtml, lang, title, header, tocHtml, bodyHtml, mainHtml,
    sig: `${lang}:${hasDeep ? 1 : 0}:${tocHtml ? 1 : 0}:${Object.keys(terms).length}:${gloss.length}`,
  };
}

// Line-for-line port of the CLI's markdown_to_confluence (doc_kit/confluence.py)
function toConfluence(md) {
  const { meta, body } = _splitFrontmatter(md);
  const ja = _isJa(body);

  const emphasisCf = t => t.replace(/==(.+?)==/g, '<strong>$1</strong>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>').replace(/~~(.+?)~~/g, '<s>$1</s>');
  // The CLI's image_cf: an http(s) image by URL, a local one as a page attachment, anything else as its alt text
  const imageCf = (alt, url) => {
    const a = _escAttr(alt);
    if (/^https?:\/\//i.test(url) && _safeUrl(url) !== '#') return `<ac:image ac:alt="${a}"><ri:url ri:value="${_escAttr(url)}" /></ac:image>`;
    if (!/^[A-Za-z][A-Za-z0-9+.-]+:/.test(url) && !url.includes('\x00')) {
      const name = url.split(/[?#]/)[0].split(/[/\\]/).pop();
      if (name) return `<ac:image ac:alt="${a}"><ri:attachment ri:filename="${_escAttr(name)}" /></ac:image>`;
    }
    return _escText(alt);
  };
  const inlineCf = txt => {
    txt = txt.replace(/\x00/g, '');
    const ph = [];
    const hold = s => { ph.push(s); return `\x00CF${ph.length - 1}\x00`; };
    txt = txt.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${_escAttr(c)}</code>`));
    txt = txt.replace(_linkRe(String.raw`!\[([^\[\]]*)\]`, '', 'g'), (_, alt, u) => hold(imageCf(alt, u.trim())));
    txt = txt.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, '$1($2)');
    txt = txt.replace(/\[([^\[\]]+)\]\{tip=(?:"([^"]+)"|'([^']+)')\}/g, (_, l, a, b) => hold(`<strong>${_escAttr(l)}</strong>（${_escAttr(a || b || '')}）`));
    txt = txt.replace(/\[\[([^\[\]]+)\]\]/g, (_, k) => hold(`<code>${_escAttr(k)}</code>`));
    txt = txt.replace(/\[([^\[\]]+)\]\{\.badge\}/g, (_, l) => hold(`<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">${_escAttr(l)}</ac:parameter></ac:structured-macro>`));
    txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, String.raw`\{\.(?:btn-primary|btn)\}`, 'g'), (_, l, u) => hold(`<a href="${_safeUrl(u)}"><strong>${emphasisCf(_escText(l))}</strong></a>`));
    txt = txt.replace(_linkRe(String.raw`\[([^\[\]]+)\]`, '', 'g'), (_, l, u) => hold(`<a href="${_safeUrl(u)}">${emphasisCf(_escText(l))}</a>`));
    txt = emphasisCf(_escText(txt));
    txt = txt.replace(/(?:^|\s)---(?:\s|$)/g, ' — ');
    txt = txt.replace(/(?<=\d)--(?=\d)/g, '–');
    return _restorePh(txt, ph, 'CF');
  };
  const macro = (name, innerHtml, title = '') => {
    const tp = title ? `<ac:parameter ac:name="title">${_escAttr(title)}</ac:parameter>` : '';
    return `<ac:structured-macro ac:name="${name}">${tp}<ac:rich-text-body>${innerHtml}</ac:rich-text-body></ac:structured-macro>`;
  };
  // The CLI's list_cf: nested by indent, continuation lines joined, blank lines between items and blocks
  // indented under an item kept in the list
  const listCf = (ls, start) => {
    const isOl = _OL_RE.test(ls[start]), pat = isOl ? _OL_RE : _UL_RE, base = ls[start].match(pat)[1].length, lis = [];
    const indent = l => l.length - l.trimStart().length;
    const nextFilled = j => { while (j < ls.length && !ls[j].trim()) j++; return j; };
    let i = start;
    while (i < ls.length) {
      const m = ls[i].match(pat);
      if (!m || m[1].length !== base) break;
      const text = [m[2].trim()];
      let sub = '';
      i++;
      while (i < ls.length && ls[i].trim()) {
        const nu = ls[i].match(_UL_RE), no = ls[i].match(_OL_RE);
        if ((nu && nu[1].length > base) || (no && no[1].length > base)) { const [nested, next] = listCf(ls, i); sub += nested; i = next; continue; }
        if (nu || no) break;
        if (ls[i].startsWith(' '.repeat(base + 2)) && !_FENCE_RE.test(ls[i].trim())) { text.push(ls[i].trim()); i++; } else break;
      }
      let j = nextFilled(i);
      if (j < ls.length && indent(ls[j]) >= base + 2) {
        const block = [];
        while (i < ls.length && (!ls[i].trim() || indent(ls[i]) >= base + 2)) {
          if (!ls[i].trim() && (nextFilled(i) >= ls.length || indent(ls[nextFilled(i)]) < base + 2)) break;
          block.push(ls[i]); i++;
        }
        const cut = Math.min(...block.filter(b => b.trim()).map(indent));
        sub += renderCf(block.map(b => b.slice(cut)));
      }
      const txt = text.join(' ').replace(/^\[([ xX])\]\s+/, (_, c) => (c.toLowerCase() === 'x' ? '☑ ' : '☐ '));
      lis.push(`<li>${inlineCf(txt)}${sub}</li>`);
      j = nextFilled(i);
      const nm = j < ls.length ? ls[j].match(pat) : null;
      if (j > i && nm && nm[1].length === base) i = j;
    }
    return [`<${isOl ? 'ol' : 'ul'}>${lis.join('')}</${isOl ? 'ol' : 'ul'}>`, i];
  };
  const renderCf = ls => {
    const out = [];
    for (let i = 0; i < ls.length;) {
      const st = ls[i].trim();
      if (!st) { i++; continue; }
      const dm = st.match(_DIR_OPEN_RE);
      if (dm) {
        const kind = dm[2].toLowerCase(), arg = (dm[3] || '').trim();
        const { inner, next } = _directiveBody(ls, i + 1);
        i = next;
        if (['info', 'note', 'tip'].includes(kind)) out.push(macro('info', renderCf(inner), arg || (ja ? '補足' : 'Note')));
        else if (['warn', 'warning', 'danger'].includes(kind)) out.push(macro('warning', renderCf(inner), arg || (ja ? '注意' : 'Warning')));
        else if (kind === 'ok') out.push(macro('tip', renderCf(inner), arg || (ja ? 'ポイント' : 'Tip')));
        else if (['tldr', 'summary', 'analogy', 'simple'].includes(kind)) {
          const pt = { tldr: ja ? 'このページでわかること' : 'Key takeaways', analogy: ja ? 'たとえ話' : 'Everyday analogy', simple: ja ? 'かんたん説明' : 'In plain words' };
          out.push(macro('panel', renderCf(inner), arg || pt[kind === 'summary' ? 'tldr' : kind]));
        }
        else if (['details', 'deep'].includes(kind)) out.push(macro('expand', renderCf(inner), arg || (ja ? '詳細を見る' : 'Details')));
        else if (kind === 'glossary') {
          const rows = [];
          for (const gl of inner) {
            const g = _splitGlossaryEntry(gl);
            if (g) rows.push(`<tr><th>${_escAttr(g.head.trim())}</th><td>${inlineCf(g.desc)}</td></tr>`);
          }
          out.push(`<table><thead><tr><th>${ja ? '用語' : 'Term'}</th><th>${ja ? '説明' : 'Definition'}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`);
        } else if (kind === 'flow') {
          const fl = inner.map(l => l.trim()).filter(Boolean).map(_escAttr);
          out.push(macro('panel', `<p><code>${fl.join(' / ')}</code></p>`, arg || (ja ? 'フロー' : 'Flow')));
        } else out.push(renderCf(inner));
        continue;
      }
      const fm = st.match(_FENCE_RE);
      if (fm) {
        const close = new RegExp(`^\\s*${fm[1][0]}{${fm[1].length},}\\s*$`), lang = fm[2].trim(), cl = [];
        i++;
        while (i < ls.length) {
          if (close.test(ls[i])) { i++; break; }
          cl.push(ls[i]); i++;
        }
        const lp = lang ? `<ac:parameter ac:name="language">${_escAttr(lang)}</ac:parameter>` : '';
        const cdata = cl.join('\n').replace(/]]>/g, ']]]]><![CDATA[>');
        out.push(`<ac:structured-macro ac:name="code">${lp}<ac:plain-text-body><![CDATA[${cdata}]]></ac:plain-text-body></ac:structured-macro>`);
        continue;
      }
      const hm = st.match(_HEADING_RE);
      if (hm) { out.push(`<h${hm[1].length}>${inlineCf(hm[2].trim())}</h${hm[1].length}>`); i++; continue; }
      if (_HR_RE.test(st)) { out.push('<hr />'); i++; continue; }
      if (st.startsWith('>')) {
        const ql = [];
        while (i < ls.length && ls[i].trim().startsWith('>')) { ql.push(ls[i].replace(/^\s*>\s?/, '')); i++; }
        out.push(`<blockquote>${renderCf(ql)}</blockquote>`); continue;
      }
      if (st.includes('|') && i + 1 < ls.length && _TABLE_SEP_RE.test(ls[i + 1].trim())) {
        const hdr = _splitRow(st), rows = [];
        i += 2;
        while (i < ls.length && ls[i].trim() && ls[i].includes('|')) { rows.push(_splitRow(ls[i].trim())); i++; }
        out.push(`<table><thead><tr>${hdr.map(c => `<th>${inlineCf(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => '<tr>' + r.map(c => `<td>${inlineCf(c)}</td>`).join('') + '</tr>').join('')}</tbody></table>`);
        continue;
      }
      if (_UL_RE.test(ls[i]) || _OL_RE.test(ls[i])) {
        const [lh, next] = listCf(ls, i);
        out.push(lh);
        i = next;
        continue;
      }
      const pl = [];
      while (
        i < ls.length && ls[i].trim() &&
        !(_DIR_OPEN_RE.test(ls[i].trim()) || _FENCE_RE.test(ls[i].trim()) || _HEADING_RE.test(ls[i].trim()) || _HR_RE.test(ls[i].trim()) ||
          ls[i].trim().startsWith('>') || _UL_RE.test(ls[i]) || _OL_RE.test(ls[i]) ||
          (ls[i].includes('|') && i + 1 < ls.length && _TABLE_SEP_RE.test(ls[i + 1].trim())))
      ) { pl.push(ls[i].trim()); i++; }
      out.push(`<p>${inlineCf(pl.join(' '))}</p>`);
    }
    return out.join('\n');
  };
  const head = meta.lead ? [macro('info', `<p>${_escAttr(meta.lead)}</p>`, meta.badge || '')] : [];
  // Characters XML 1.0 does not allow (\x0b, \x0c, other C0 controls) would make the page ill-formed
  return [...head, renderCf(body.split('\n'))].join('\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '') + '\n';
}

// Line-for-line port of the CLI's confluence_to_markdown (doc_kit/confluence.py): code is held until the whole
// page is done; text is decoded once at the end, then '<' that could open a tag and '&' that would start a
// reference are escaped again so the next build reads them as text
function fromConfluence(raw) {
  const held = [];
  return _restorePh(_cfToMd(_normalizeInput(raw), held), held, 'CK');
}
const _CALLOUT_MACROS = { info: 'info', note: 'info', warning: 'warn', tip: 'ok', expand: 'details', panel: 'info' };
const _INNERMOST_MACRO = /<ac:structured-macro\b([^>]*)>((?:(?!<ac:structured-macro\b)[\s\S])*?)<\/ac:structured-macro>/gi;
const _INNERMOST_LIST = /<(ul|ol)\b([^>]*)>((?:(?!<(?:ul|ol)\b)[\s\S])*?)<\/\1>/gi;
const _CALLOUT_DIV = /<div\b[^>]*\bclass="((?:[^"]*\s)?confluence-information-macro(?:\s[^"]*)?)"[^>]*>/i;
const _LIST_LINE = '\x02'; // marks a line a converted list wrote, so the item around a nested list can indent it
const _untilFixed = (s, re, fn) => { for (let prev = null; prev !== s;) { prev = s; s = s.replace(re, fn); } return s; };
// The content of the <div> whose start tag ends at pos, up to its own </div>, and where that end tag ends
function _divInner(s, pos) {
  const re = /<(\/?)div\b[^>]*>/gi;
  re.lastIndex = pos;
  let depth = 1, m;
  while ((m = re.exec(s))) {
    depth += m[1] ? -1 : 1;
    if (!depth) return [s.slice(pos, m.index), m.index + m[0].length];
  }
  return [s.slice(pos), s.length];
}
const _cfAttr = (tag, name) => { const m = tag.match(new RegExp(`(?<![\\w:-])${name}="([^"]*)"`)); return m ? m[1] : ''; };
const _mdImage = (alt, url) => {
  alt = alt.replace(/[[\]\n]/g, '').trim();
  url = url.trim().replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  return url ? `![${alt}](${url})` : alt;
};
// A fragment as one line: block tags become spaces, other tags go, whitespace collapses
const _flatText = f => f.replace(/<\/?(?:p|div|br|li|ul|ol|h[1-6])\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').split(/\s+/).filter(Boolean).join(' ');
function _cfToMd(s, held) {
  const hold = md => { held.push(md); return `\x00CK${held.length - 1}\x00`; };
  const bm = s.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bm) s = bm[1];
  const mc = /<div\b[^>]*\bid="main-content"[^>]*>/i.exec(s);
  if (mc) s = _divInner(s, mc.index + mc[0].length)[0];
  const noTags = t => t.replace(/<[^>]+>/g, '');
  s = s.replace(/<(script|style|nav|footer)\b[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<ac:structured-macro[^>]*ac:name="toc"[^>]*>[\s\S]*?<\/ac:structured-macro>/gi, '');
  s = s.replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?<\/ac:structured-macro>/gi, b => {
    const lm = b.match(/ac:name="language"[^>]*>([^<]+)</);
    const cm = b.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
    const code = cm ? cm[1] : noTags(b);
    return '\n\n' + hold(`\`\`\`${lm ? lm[1].trim() : ''}\n${code.trim()}\n\`\`\``) + '\n\n';
  });
  s = s.replace(/<ac:link\b[^>]*>([\s\S]*?)<\/ac:link>/gi, (_, b) => {
    const lb = b.match(/<ac:(plain-text-)?link-body>([\s\S]*?)<\/ac:(?:plain-text-)?link-body>/i);
    if (lb) {
      const cd = lb[2].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
      return cd ? cd[1].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : lb[2];
    }
    const tm = b.match(/ri:(?:content-title|filename|value)="([^"]*)"/);
    return tm ? tm[1] : '';
  });
  s = s.replace(/<ac:image\b([^>]*)>([\s\S]*?)<\/ac:image>/gi, (_, a, b) => _mdImage(_cfAttr(a, 'ac:alt'), _cfAttr(b, 'ri:value') || _cfAttr(b, 'ri:filename')));
  s = s.replace(/<img\b([^>]*)>/gi, (_, a) => _mdImage(_cfAttr(a, 'alt'), _cfAttr(a, 'src')));
  s = s.replace(/<ac:task\b[^>]*>([\s\S]*?)<\/ac:task>/gi, (_, b) => {
    const st = b.match(/<ac:task-status>\s*([^<]*?)\s*<\/ac:task-status>/i), tb = b.match(/<ac:task-body>([\s\S]*?)<\/ac:task-body>/i);
    return `<li>${st && st[1].toLowerCase() === 'complete' ? '[x]' : '[ ]'} ${tb ? tb[1] : ''}</li>`;
  });
  s = s.replace(/<(\/?)ac:task-list\b[^>]*>/gi, '<$1ul>');
  s = _untilFixed(s, _INNERMOST_MACRO, (_, a, inner) => {
    const name = _cfAttr(a, 'ac:name').toLowerCase();
    const tm = inner.match(/<ac:parameter[^>]*ac:name="title"[^>]*>([^<]*)</i), title = tm ? tm[1].trim() : '';
    if (name === 'status') return title ? `[${title}]{.badge}` : '';
    const rm = inner.match(/<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body>/i);
    const content = rm ? rm[1] : inner.replace(/<ac:parameter\b[^>]*>[\s\S]*?<\/ac:parameter>/gi, '');
    if (Object.hasOwn(_CALLOUT_MACROS, name)) return `\n\n:::${_CALLOUT_MACROS[name]}${title ? ' ' + title : ''}\n${_cfToMd(content, held).trim()}\n:::\n\n`;
    const body = _cfToMd(content, held).trim();
    return body ? `\n\n${body}\n\n` : '';
  });
  for (let cm; (cm = _CALLOUT_DIV.exec(s));) {
    const [inner, after] = _divInner(s, cm.index + cm[0].length), c = cm[1].toLowerCase();
    const kind = c.includes('warning') ? 'warn' : (c.includes('tip') ? 'ok' : 'info');
    s = s.slice(0, cm.index) + `\n\n:::${kind}\n${_cfToMd(inner, held).trim()}\n:::\n\n` + s.slice(after);
  }
  for (let lv = 1; lv <= 6; lv++) {
    s = s.replace(new RegExp(`<h${lv}\\b[^>]*>([\\s\\S]*?)<\\/h${lv}>`, 'gi'), (_, t) => `\n\n${'#'.repeat(lv)} ${noTags(t).trim()}\n\n`);
  }
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, t) => '\n\n' + hold(`\`\`\`\n${_unescapeHtml(noTags(t)).trim()}\n\`\`\``) + '\n\n');
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, t) => '\n\n' + _splitLines(_cfToMd(t, held).trim()).map(l => '> ' + l).join('\n') + '\n\n');
  s = s.replace(/<a\b[^<>]*href=["']([^"'<>]+)["'][^<>]*>([\s\S]*?)<\/a>/gi, (_, u, t) => `[${noTags(t).trim()}](${u})`);
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, t) => hold(`\`${_unescapeHtml(noTags(t))}\``));
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tbl) => {
    const trs = [...tbl.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
      [...m[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => _flatText(c[1]).replace(/\|/g, '\\|'))
    ).filter(r => r.length);
    if (!trs.length) return '';
    const cols = Math.max(...trs.map(r => r.length));
    const norm = trs.map(r => [...r, ...Array(cols - r.length).fill('')]);
    return '\n\n' + ['| ' + norm[0].join(' | ') + ' |', '| ' + Array(cols).fill('---').join(' | ') + ' |', ...norm.slice(1).map(r => '| ' + r.join(' | ') + ' |')].join('\n') + '\n\n';
  });
  s = _untilFixed(s, _INNERMOST_LIST, (_, tag, attrs, body) => {
    const ordered = tag.toLowerCase() === 'ol', tasks = attrs.includes('inline-task-list'), out = [];
    [...body.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)].forEach((li, k) => {
      const marker = ordered ? `${k + 1}. ` : '- ';
      const box = tasks ? (/class="[^"]*\bchecked\b/.test(li[1]) ? '[x] ' : '[ ] ') : '';
      const lines = li[2].split('\n');
      out.push(_LIST_LINE + marker + box + _flatText(lines.filter(l => !l.startsWith(_LIST_LINE)).join('\n')));
      lines.filter(l => l.startsWith(_LIST_LINE)).forEach(l => out.push(_LIST_LINE + ' '.repeat(marker.length) + l.slice(1)));
    });
    return '\n\n' + out.join('\n') + '\n\n';
  });
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => '\n- ' + _flatText(t)).split(_LIST_LINE).join('');
  s = s.replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n').replace(/<br\b[^>]*\/?>/gi, ' ');
  s = s.replace(/<\/?(p|div|ul|ol|section|article|span|thead|tbody)[^>]*>/gi, '\n');
  s = _unescapeHtml(s.replace(/<[^<>]+>/g, '')).replace(/&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g, '&amp;').replace(/<(?=[A-Za-z/!?])/g, '&lt;');
  return _splitLines(s).map(l => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
