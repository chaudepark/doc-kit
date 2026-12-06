// Zero-LLM Doctor, Markdown + :::directives compiler, SVG flow renderer, and Confluence I/O
function diagnoseMd(raw) {
  let meta = {}, body = raw.replace(/\r\n/g, '\n');
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    fm[1].split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); });
    body = body.slice(fm[0].length);
  }
  const jp = (body.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  const lat = (body.match(/[A-Za-z]/g) || []).length;
  const ja = jp * 10 > jp + lat;
  const lines = body.split('\n');
  const prose = [];
  let inCode = false, uiD = 0;
  for (const l of lines) {
    const st = l.trim();
    if (/^(`{3,}|~{3,})/.test(st)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const dm = st.match(/^:{3,}\s*([a-zA-Z][\w-]*)/);
    if (dm) { if (['picker', 'cards'].includes(dm[1].toLowerCase()) || uiD > 0) uiD++; prose.push(l); continue; }
    if (/^:{3,}$/.test(st) && uiD > 0) { uiD--; prose.push(l); continue; }
    prose.push(uiD > 0 && st.startsWith('### ') ? '' : l);
  }
  const pTxt = prose.join('\n');
  const pLen = visW(pTxt.replace(/\s+/g, ''));
  let score = 100;
  const findings = [];
  if (pLen > 900 && !meta.lead && !/^:{3,}\s*(?:tldr|summary)\b/m.test(body)) {
    score -= 12;
    findings.push(ja ? '冒頭に lead または :::tldr（3行まとめ）を追加すると全体像が3秒で伝わります。' : 'Add `lead:` or `:::tldr` so readers grasp the takeaway in seconds.');
  }
  let prevLvl = 0, longP = 0, curP = [];
  for (const l of [...prose, '']) {
    const st = l.trim();
    const hm = st.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const lv = hm[1].length;
      if (prevLvl && lv > prevLvl + 1) {
        score -= 6;
        findings.push(ja ? `見出し階層が飛んでいます（h${prevLvl} → h${lv}: ${hm[2]}）` : `Skipped heading h${prevLvl} → h${lv}: ${hm[2]}`);
      }
      prevLvl = lv;
    }
    if (!st || /^(#|[-*+]\s|\d+[.)]\s|>|\||:::|```|<)/.test(st)) {
      if (curP.length) {
        const p = curP.join(' '), w = visW(p), sents = (p.match(/[。！？.!?](?:\s|$)/g) || []).length;
        if (w > 340 || sents >= 5) longP++;
        curP = [];
      }
    } else curP.push(st);
  }
  if (longP) {
    score -= Math.min(20, longP * 6);
    findings.push(ja ? `長すぎる段落が ${longP} 箇所あります（1段落 1〜3 文が理想です）` : `${longP} long wall-of-text paragraph(s) found (aim for 1–3 sentences).`);
  }
  const noAlt = (pTxt.match(/!\[\s*\]\([^)]+\)/g) || []).length;
  if (noAlt) {
    score -= Math.min(12, noAlt * 6);
    findings.push(ja ? `代替テキスト（alt）が空の画像が ${noAlt} 件あります` : `${noAlt} image(s) missing alt text.`);
  }
  const known = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (/^:{3,}\s*glossary\b/i.test(lines[i].trim())) {
      i++;
      while (i < lines.length && !/^:{3,}$/.test(lines[i].trim())) {
        const e = lines[i].trim().replace(/^[-*+]\s+/, ''), sp = e.includes(':') ? ':' : (e.includes('：') ? '：' : null);
        if (sp) e.slice(0, e.indexOf(sp)).split('|').forEach(x => known.add(x.trim().toLowerCase()));
        i++;
      }
    }
  }
  const okSet = new Set(['HTML', 'CSS', 'URL', 'CLI', 'PDF', 'PNG', 'SVG', 'JPG', 'API', 'JSON', 'YAML', 'HTTP', 'HTTPS', 'UTF', 'FAQ', 'README', 'MIT']);
  const acMap = {};
  (pTxt.replace(/`[^`]+`/g, ' ').match(/\b[A-Z][A-Z0-9]{2,}\b/g) || []).forEach(a => {
    const al = a.toLowerCase();
    if (!okSet.has(a) && ![...known].some(k => k.includes(al))) acMap[a] = (acMap[a] || 0) + 1;
  });
  const unexp = Object.entries(acMap).filter(([, v]) => v >= 3).map(([k]) => k).slice(0, 4);
  if (unexp.length) {
    score -= 8;
    findings.push(ja ? `未定義の頻出略語: ${unexp.join(', ')}（:::glossary に追加すると ? バルーンが付きます）` : `Frequent unexplained acronyms: ${unexp.join(', ')} (add to :::glossary).`);
  }
  if (pLen > 3600 && !/^:{3,}\s*deep\b/m.test(body)) {
    score -= 8;
    findings.push(ja ? '文量が多いページです。詳細仕様を :::deep で囲むと「かんたん / くわしく」切替が有効になります。' : 'Long doc without :::deep blocks — wrap technical specs to enable Simple | Full.');
  }
  score = Math.max(0, score);
  const grade = score >= 90 ? 'A' : (score >= 75 ? 'B' : (score >= 60 ? 'C' : 'D'));
  return { score, grade, findings, ja };
}

function compileMd(raw) {
  let meta = {}, body = raw.replace(/\r\n/g, '\n');
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    fm[1].split('\n').forEach(l => {
      const i = l.indexOf(':');
      if (i > 0) meta[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    });
    body = body.slice(fm[0].length);
  }
  const jp = (body.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  const lat = (body.match(/[A-Za-z]/g) || []).length;
  const ja = jp * 10 > jp + lat;
  const lines = body.split('\n');

  const gloss = [], byWord = new Map(), terms = {};
  for (let i = 0; i < lines.length; i++) {
    if (/^:{3,}\s*glossary\b/i.test(lines[i].trim())) {
      i++;
      while (i < lines.length && !/^:{3,}$/.test(lines[i].trim())) {
        const e = lines[i].trim().replace(/^[-*+]\s+/, '');
        const sp = e.includes(':') ? ':' : (e.includes('：') ? '：' : null);
        if (sp) {
          const idx = e.indexOf(sp), names = e.slice(0, idx).split('|').map(x => x.trim()).filter(Boolean), desc = e.slice(idx + 1).trim();
          if (names.length && desc) {
            const gid = 'glossary-' + names[0].toLowerCase().replace(/[^\w\u3040-\u30ff\u4e00-\u9fff-]+/g, '-');
            const item = { id: gid, term: names[0], aliases: names.slice(1), desc };
            gloss.push(item);
            terms[gid] = { title: names[0], desc, href: '#' + gid };
            names.forEach(w => byWord.set(w, item));
          }
        }
        i++;
      }
    }
  }
  const glossRe = byWord.size ? new RegExp([...byWord.keys()].sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
  const seenSec = new Set(), headings = [], search = [];
  let h1 = '', hasDeep = false, secNum = 0, chkSeq = 0, tipSeq = 0;
  gloss.forEach(g => search.push({ title: g.term, sub: g.desc.slice(0, 90), href: '#' + g.id, q: [g.term, ...g.aliases, g.desc].join(' ').toLowerCase() }));

  const safeHref = u => {
    const clean = (u || '').trim().replace(/[\u0000-\u001f\s]+/g, '');
    if (/^(?:javascript|vbscript|data|file):/i.test(clean)) return '#';
    return esc(u.trim());
  };

  const inline = (txt, allowG = true) => {
    const ph = [];
    const hold = s => { ph.push(s); return `\x00I${ph.length - 1}\x00`; };
    txt = txt.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
    txt = esc(txt);
    txt = txt.replace(/\{([^|{}\n]+)\|([^|{}\n]+)\}/g, (_, a, b) => hold(`<ruby>${a}<rp>(</rp><rt>${b}</rt><rp>)</rp></ruby>`));
    txt = txt.replace(/\[\[([^\]]+)\]\]/g, (_, k) => hold(`<kbd class="dk-kbd">${k}</kbd>`));
    txt = txt.replace(/\[([^\]]+)\]\{tip=(?:&quot;([^&]+)&quot;|&#39;([^&]+)&#39;|"([^"]+)")\}/g, (_, l, a, b, c) => {
      const k = 'tip-' + (++tipSeq);
      terms[k] = { title: l, desc: a || b || c || '', href: '' };
      return hold(`<button type="button" class="dk-term" data-term="${k}" aria-expanded="false">${l}<span class="dk-help" aria-hidden="true">?</span></button>`);
    });
    txt = txt.replace(/\[([^\]]+)\]\(([^)]+)\)\{\.(btn-primary|btn)\}/g, (_, l, u, c) => hold(`<a class="${c === 'btn-primary' ? 'dk-btn dk-btn-primary' : 'dk-btn'}" href="${safeHref(u)}">${l}</a>`));
    txt = txt.replace(/\[([^\]]+)\]\{\.badge\}/g, (_, l) => hold(`<span class="dk-badge">${l}</span>`));
    txt = txt.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, l, u) => hold(`<a href="${safeHref(u)}">${l}</a>`));
    if (allowG && glossRe) {
      txt = txt.replace(glossRe, m => {
        const it = byWord.get(m);
        if (!it || seenSec.has(it.id)) return m;
        seenSec.add(it.id);
        return hold(`<button type="button" class="dk-term" data-term="${it.id}" aria-expanded="false">${m}<span class="dk-help" aria-hidden="true">?</span></button>`);
      });
    }
    txt = txt.replace(/(?:^|\s)---(?:\s|$)/g, () => hold('<span class="dk-dash" aria-hidden="true">—</span>'));
    txt = txt.replace(/(?<=\d)--(?=\d)/g, '–');
    txt = txt.replace(/==(.+?)==/g, '<mark class="dk-mark">$1</mark>');
    txt = txt.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    txt = txt.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
    for (let k = 0; k < 3 && txt.includes('\x00I'); k++) txt = txt.replace(/\x00I(\d+)\x00/g, (_, i) => ph[+i]);
    return txt;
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
    const els = [];
    let y = 16, maxW = 0, bh = 54;
    for (const [nodes, edges] of rows) {
      let x = 16;
      nodes.forEach(([t, sub, hi], ni) => {
        const bw = Math.max(116, Math.ceil(Math.max(visW(t) * 8 + 32, sub ? visW(sub) * 6.5 + 28 : 0)));
        els.push(`<rect class="${hi ? 'dk-flow-box-hi' : 'dk-flow-box'}" x="${x}" y="${y}" width="${bw}" height="${bh}" rx="8"/>`);
        const cx = x + bw / 2;
        if (sub) {
          els.push(`<text class="dk-flow-label" x="${cx}" y="${y + 23}" text-anchor="middle">${esc(t)}</text><text class="dk-flow-sub" x="${cx}" y="${y + 41}" text-anchor="middle">${esc(sub)}</text>`);
        } else {
          els.push(`<text class="dk-flow-label" x="${cx}" y="${y + 32}" text-anchor="middle">${esc(t)}</text>`);
        }
        if (ni < nodes.length - 1) {
          const el = edges[ni] || '', eg = el ? Math.max(48, visW(el) * 7 + 26) : 48, x1 = x + bw, x2 = x + bw + eg, cy = y + bh / 2;
          els.push(`<line class="dk-flow-edge" x1="${x1}" y1="${cy}" x2="${x2 - 8}" y2="${cy}"/><polygon class="dk-flow-arrow" points="${x2 - 8},${cy - 4.5} ${x2},${cy} ${x2 - 8},${cy + 4.5}"/>`);
          if (el) els.push(`<text class="dk-flow-edge-lbl" x="${(x1 + x2 - 4) / 2}" y="${cy - 8}" text-anchor="middle">${esc(el)}</text>`);
          x = x2;
        } else x += bw;
      });
      maxW = Math.max(maxW, x + 16);
      y += bh + 24;
    }
    const th = y - 8;
    return `<figure class="dk-flow"><svg viewBox="0 0 ${maxW} ${th}" width="${maxW}" height="${th}">${els.join('')}</svg>${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
  };

  const blocks = (ls, top = false) => {
    const out = [];
    for (let i = 0; i < ls.length;) {
      const st = ls[i].trim();
      if (!st) { i++; continue; }
      const dm = st.match(/^(:{3,})\s*([a-zA-Z][\w-]*)(?:\s+(.*))?$/);
      if (dm) {
        const kind = dm[2].toLowerCase(), arg = (dm[3] || '').trim(), inner = [];
        let d = 1; i++;
        while (i < ls.length && d > 0) {
          const s = ls[i].trim();
          if (/^:{3,}\s*[a-zA-Z]/.test(s)) { d++; inner.push(ls[i]); }
          else if (/^:{3,}$/.test(s)) { d--; if (d > 0) inner.push(ls[i]); }
          else inner.push(ls[i]);
          i++;
        }
        if (['info', 'note', 'warn', 'warning', 'danger', 'ok', 'tip'].includes(kind)) {
          const v = { note: 'info', tip: 'info', warning: 'warn' }[kind] || kind;
          out.push(`<div class="dk-callout dk-callout-${v}"><p class="dk-callout-title">${esc(arg || v.toUpperCase())}</p>${blocks(inner)}</div>`);
        } else if (kind === 'tldr' || kind === 'summary') {
          out.push(`<section class="dk-tldr"><p class="dk-tldr-title">${esc(arg || (ja ? 'このページでわかること' : 'Key takeaways'))}</p>${blocks(inner)}</section>`);
        } else if (kind === 'analogy') {
          out.push(`<aside class="dk-analogy"><p class="dk-analogy-title">${esc(arg || (ja ? 'たとえ話' : 'Everyday analogy'))}</p>${blocks(inner)}</aside>`);
        } else if (kind === 'simple') {
          hasDeep = true;
          out.push(`<div class="dk-simple"><p class="dk-simple-title">${esc(arg || (ja ? 'かんたん説明' : 'In plain words'))}</p>${blocks(inner)}</div>`);
        } else if (kind === 'deep') {
          hasDeep = true;
          out.push(`<div class="dk-deep" data-deep><div class="dk-deep-bar"><span class="dk-deep-label">${esc(arg || (ja ? 'くわしい解説' : 'Technical detail'))}</span><button type="button" class="dk-deep-toggle" data-deep-peek aria-expanded="false">${ja ? '開く' : 'Show'}</button></div><div class="dk-deep-body">${blocks(inner)}</div></div>`);
        } else if (kind === 'details') {
          out.push(`<details><summary>${esc(arg || (ja ? '詳細' : 'Details'))}</summary><div class="dk-details-body">${blocks(inner)}</div></details>`);
        } else if (kind === 'flow') {
          out.push(renderFlow(arg, inner));
        } else if (kind === 'steps') {
          const its = inner.map(l => l.match(/^\s*(?:\d+[.)]|[-*+])\s+(.+)$/)).filter(Boolean).map(m => `<li>${inline(m[1])}</li>`).join('');
          out.push(`<ol class="dk-steps">${its}</ol>`);
        } else if (kind === 'glossary') {
          const rows = gloss.map(g => `<div class="dk-glossary-item" id="${g.id}"><dt>${esc(g.term)}</dt><dd>${inline(g.desc, false)}</dd></div>`).join('');
          out.push(`<dl class="dk-glossary">${rows}</dl>`);
        } else if (kind === 'ba') {
          const lbls = arg.includes('|') ? arg.split('|').map(x => x.trim()) : (ja ? ['いま', 'こうなる'] : ['Before', 'After']);
          const cut = inner.findIndex(l => /^---+$/.test(l.trim()));
          const L = cut >= 0 ? inner.slice(0, cut) : inner, R = cut >= 0 ? inner.slice(cut + 1) : [];
          out.push(`<div class="dk-ba"><div class="dk-ba-side"><span class="dk-ba-label">${esc(lbls[0])}</span>${blocks(L)}</div><span class="dk-ba-to">→</span><div class="dk-ba-side"><span class="dk-ba-label">${esc(lbls[1] || '')}</span>${blocks(R)}</div></div>`);
        } else out.push(blocks(inner));
        continue;
      }
      const fm = st.match(/^(`{3,})([^\s`]*)/);
      if (fm) {
        const lang = fm[2] || 'code', cl = [];
        i++;
        while (i < ls.length && !ls[i].trim().startsWith(fm[1])) { cl.push(ls[i]); i++; }
        if (i < ls.length) i++;
        out.push(`<div class="dk-code"><div class="dk-code-bar"><span class="dk-code-lang">${esc(lang)}</span><button type="button" class="dk-btn dk-btn-xs" data-copy>${ja ? 'コピー' : 'Copy'}</button></div><pre><code>${esc(cl.join('\n'))}</code></pre></div>`);
        continue;
      }
      const hm = st.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lv = hm[1].length, txt = hm[2].trim();
        if (lv === 2) seenSec.clear();
        if (lv === 1 && !h1) { h1 = txt; out.push(`<h1>${inline(txt, false)}</h1>`); }
        else {
          const sl = txt.toLowerCase().replace(/[^\w\u3040-\u30ff\u4e00-\u9fff-]+/g, '-') || 'sec';
          if (top && (lv === 2 || lv === 3)) { headings.push([lv, sl, txt]); search.push({ title: txt, sub: '', href: '#' + sl, q: txt.toLowerCase() }); }
          const num = lv === 2 && top ? `<span class="dk-sec-num" aria-hidden="true">${String(++secNum).padStart(2, '0')}</span>` : '';
          out.push(`<h${lv} id="${sl}">${num}${inline(txt, false)}</h${lv}>`);
        }
        i++; continue;
      }
      if (/^[-*+]\s+\[([ xX])\]\s+/.test(st)) {
        const cid = 'cl-' + (++chkSeq), its = [];
        let done = 0;
        while (i < ls.length && /^[-*+]\s+\[([ xX])\]\s+/.test(ls[i].trim())) {
          const m = ls[i].trim().match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
          const ck = m[1].toLowerCase() === 'x';
          if (ck) done++;
          its.push(`<li><label class="dk-check-item"><input type="checkbox" data-chk="${cid}-${its.length}"${ck ? ' checked' : ''}><span>${inline(m[2])}</span></label></li>`);
          i++;
        }
        out.push(`<div class="dk-check-wrap" data-checklist="${cid}"><div class="dk-check-head"><span data-chk-count>${done} / ${its.length} ${ja ? '完了' : 'done'}</span><span class="dk-check-bar"><i></i></span></div><ul class="dk-checklist">${its.join('')}</ul></div>`);
        continue;
      }
      if (/^[-*+]\s+/.test(st)) {
        const its = [];
        while (i < ls.length && /^[-*+]\s+/.test(ls[i].trim())) { its.push(`<li>${inline(ls[i].trim().replace(/^[-*+]\s+/, ''))}</li>`); i++; }
        out.push(`<ul>${its.join('')}</ul>`); continue;
      }
      if (/^\d+[.)]\s+/.test(st)) {
        const its = [];
        while (i < ls.length && /^\d+[.)]\s+/.test(ls[i].trim())) { its.push(`<li>${inline(ls[i].trim().replace(/^\d+[.)]\s+/, ''))}</li>`); i++; }
        out.push(`<ol>${its.join('')}</ol>`); continue;
      }
      if (st.includes('|') && i + 1 < ls.length && /^\|?\s*:?-{2,}/.test(ls[i + 1].trim())) {
        const sp = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        const hdr = sp(st); i += 2;
        const rows = [];
        while (i < ls.length && ls[i].trim().includes('|')) { rows.push(sp(ls[i])); i++; }
        out.push(`<div class="dk-table-wrap"><table><thead><tr>${hdr.map(c => `<th>${inline(c, false)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => '<tr>' + r.map((c, ci) => ci === 0 ? `<th>${inline(c, false)}</th>` : `<td>${inline(c, false)}</td>`).join('') + '</tr>').join('')}</tbody></table></div>`);
        continue;
      }
      const pl = [];
      while (i < ls.length && ls[i].trim() && !/^(#{1,4}\s|:{3,}|```|[-*+]\s|\d+[.)]\s)/.test(ls[i].trim())) { pl.push(ls[i].trim()); i++; }
      out.push(`<p>${inline(pl.join(' '))}</p>`);
    }
    return out.join('\n');
  };

  let bodyHtml = blocks(lines, true);
  const h1m = bodyHtml.match(/^\s*(<h1[^>]*>[\s\S]*?<\/h1>)\s*/);
  const h1Html = h1m ? h1m[1] : `<h1>${esc(meta.title || 'Document')}</h1>`;
  if (h1m) bodyHtml = bodyHtml.slice(h1m[0].length);
  const lang = ja ? 'ja' : 'en';
  const depthCtrl = hasDeep ? `<div class="dk-seg"><button type="button" data-set-depth="simple" aria-pressed="false">${ja ? 'かんたん' : 'Simple'}</button><button type="button" data-set-depth="full" aria-pressed="true">${ja ? 'くわしく' : 'Full'}</button></div>` : '';
  const glossCtrl = gloss.length ? `<div class="dk-seg"><button type="button" data-open-glossary aria-expanded="false">${ja ? '用語' : 'Terms'}<span class="dk-count">${gloss.length}</span></button></div>` : '';
  const header = `<header class="dk-header"><div class="dk-topbar"><div class="dk-eyebrow">${meta.badge ? `<span class="dk-badge">${esc(meta.badge)}</span>` : ''}</div><div class="dk-controls">${depthCtrl}${glossCtrl}<div class="dk-seg"><button type="button" data-set-scale="md" aria-pressed="true">A</button><button type="button" data-set-scale="lg" aria-pressed="false">A+</button><button type="button" data-set-scale="xl" aria-pressed="false">A++</button></div><div class="dk-seg"><button type="button" data-speak-page aria-pressed="false">${ja ? '聴く' : 'Listen'}</button></div><div class="dk-seg"><button type="button" data-toggle-theme aria-pressed="false">${ja ? '明' : 'Light'}</button></div></div></div>${h1Html}${meta.lead ? `<p class="dk-lead">${esc(meta.lead)}</p>` : ''}</header>`;
  const showToc = meta.toc !== 'false' && headings.filter(h => h[0] === 2).length >= 2;
  const searchBox = search.length ? `<div class="dk-search-wrap"><svg class="dk-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14" stroke-linecap="round"/></svg><input id="dk-search" class="dk-search" type="search" placeholder="${ja ? 'ページ内検索（/）' : 'Search page (/)'}"><div id="dk-search-res" class="dk-search-results"></div></div>` : '';
  const tocHtml = showToc ? `<aside class="dk-toc">${searchBox}<p class="dk-toc-title">${ja ? '目次' : 'On this page'}</p><ol>${headings.map(([l, s, t]) => `<li><a${l === 3 ? ' class="dk-toc-sub"' : ''} href="#${s}">${esc(t)}</a></li>`).join('')}</ol>${gloss.length ? `<button type="button" class="dk-toc-gloss" data-open-glossary><span>${ja ? '用語一覧（g）' : 'Glossary (g)'}</span><span class="dk-count">${gloss.length}</span></button>` : ''}</aside>` : '';
  const balHtml = Object.keys(terms).length ? `<div class="dk-balloon-pop" id="dk-balloon" role="tooltip"><span class="dk-balloon-term" id="dk-balloon-t"></span><div id="dk-balloon-b"></div><a class="dk-balloon-more" id="dk-balloon-m" href="#" hidden>${ja ? '用語集で見る →' : 'See in glossary →'}</a></div>` : '';
  const drwHtml = gloss.length ? `<div class="dk-drawer-backdrop" id="dk-drawer-bg"></div><aside class="dk-drawer" id="dk-drawer" role="dialog"><div class="dk-drawer-head"><div><h2 class="dk-drawer-title">${ja ? `用語集（${gloss.length} 語）` : `Glossary (${gloss.length})`}</h2><p class="dk-drawer-sub">${ja ? 'Esc で閉じる' : 'Esc to close'}</p></div><button type="button" class="dk-btn dk-btn-xs" data-close-glossary>✕</button></div><div class="dk-drawer-filter"><input id="dk-drawer-in" type="search" placeholder="${ja ? '用語を絞り込む…' : 'Filter terms…'}"></div><dl class="dk-drawer-list" id="dk-drawer-list"></dl></aside>` : '';
  const dataTag = `<script id="dk-data" type="application/json">${JSON.stringify({ terms, search, glossary: gloss }).replace(/<\//g, '<\\/')}</` + `script>`;
  const fullHtml = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(h1 || 'doc-kit')}</title><style data-doc-kit>${KIT_CSS}</style></head><body><div class="dk-progress"></div><div class="${tocHtml ? 'dk-shell dk-shell-toc' : 'dk-shell'}">${header}${tocHtml}<main class="dk-main" id="all">${bodyHtml}</main></div>${balHtml}${drwHtml}${dataTag}<script>${KIT_JS}</` + `script></body></html>`;
  return {
    fullHtml, lang, title: h1 || 'doc-kit', header, tocHtml, bodyHtml,
    sig: `${lang}:${hasDeep ? 1 : 0}:${tocHtml ? 1 : 0}:${Object.keys(terms).length}:${gloss.length}`,
  };
}

function toConfluence(md) {
  const body = md.replace(/^---\n[\s\S]*?\n---\n?/, '');
  return body
    .replace(/^:::info([^\n]*)\n([\s\S]*?)\n:::/gm, (_, t, b) => `<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">${esc(t.trim() || 'Note')}</ac:parameter><ac:rich-text-body><p>${esc(b.trim())}</p></ac:rich-text-body></ac:structured-macro>`)
    .replace(/^:::warn([^\n]*)\n([\s\S]*?)\n:::/gm, (_, t, b) => `<ac:structured-macro ac:name="warning"><ac:parameter ac:name="title">${esc(t.trim() || 'Warning')}</ac:parameter><ac:rich-text-body><p>${esc(b.trim())}</p></ac:rich-text-body></ac:structured-macro>`)
    .replace(/^:::(?:deep|details)([^\n]*)\n([\s\S]*?)\n:::/gm, (_, t, b) => `<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">${esc(t.trim() || 'Details')}</ac:parameter><ac:rich-text-body><p>${esc(b.trim())}</p></ac:rich-text-body></ac:structured-macro>`)
    .replace(/^:::(?:tldr|analogy)([^\n]*)\n([\s\S]*?)\n:::/gm, (_, t, b) => `<ac:structured-macro ac:name="panel"><ac:parameter ac:name="title">${esc(t.trim() || 'Summary')}</ac:parameter><ac:rich-text-body><p>${esc(b.trim())}</p></ac:rich-text-body></ac:structured-macro>`)
    .replace(/```(\w*)\n([\s\S]*?)\n```/g, (_, l, c) => `<ac:structured-macro ac:name="code">${l ? `<ac:parameter ac:name="language">${esc(l)}</ac:parameter>` : ''}<ac:plain-text-body><![CDATA[${c}]]></ac:plain-text-body></ac:structured-macro>`)
    .replace(/^### (.+)$/gm, '<h3>$1</h3>').replace(/^## (.+)$/gm, '<h2>$1</h2>').replace(/^# (.+)$/gm, '<h1>$1</h1>');
}

function fromConfluence(raw) {
  return raw
    .replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?<!\[CDATA\[([\s\S]*?)\]\]>[\s\S]*?<\/ac:structured-macro>/gi, '\n```\n$1\n```\n')
    .replace(/<ac:structured-macro[^>]*ac:name="(info|warning|tip|expand|panel)"[^>]*>[\s\S]*?<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body><\/ac:structured-macro>/gi, (_, k, b) => {
      const m = { info: 'info', warning: 'warn', tip: 'ok', expand: 'details', panel: 'info' }[k.toLowerCase()] || 'info';
      return `\n:::${m}\n${b.replace(/<[^>]+>/g, '').trim()}\n:::\n`;
    })
    .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '\n# $1\n').replace(/<h2[^>]*>(.*?)<\/h2>/gi, '\n## $1\n').replace(/<h3[^>]*>(.*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<li[^>]*>(.*?)<\/li>/gi, '\n- $1').replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**').replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
