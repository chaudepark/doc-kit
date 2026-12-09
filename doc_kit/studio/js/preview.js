// Zero-flicker in-place preview DOM patcher, telemetry, Doctor badge, and crisp instant scroll sync
function updateCursorStats() {
  const pos = ed.selectionStart;
  const ls = ed.value.slice(0, pos).split('\n');
  statPos.textContent = `Ln ${ls.length}, Col ${ls[ls.length - 1].length + 1}`;
  const chars = ed.value.replace(/\s+/g, '').length;
  const mins = Math.max(1, Math.round(chars / 550));
  statCount.textContent = `${chars.toLocaleString()} 文字 · 約 ${mins} 分`;
}

function updateDoctor(md) {
  const d = diagnoseMd(md);
  docBtn.textContent = `Doctor ${d.score} · ${d.grade}`;
  docBtn.classList.toggle('warn', d.score < 90 && d.score >= 75);
  docBtn.classList.toggle('bad', d.score < 75);
  docTitle.textContent = `doc-kit Doctor — ${d.score}/100 (${d.grade})`;
  docBody.innerHTML = d.findings.length
    ? `<ul>${d.findings.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`
    : `<p class="st-pop-ok">✓ ${d.ja ? '認知負荷の問題は見つかりませんでした。すっきり読みやすい構成です！' : 'No cognitive-load issues found. Crisp and scannable!'}</p>`;
}

function syncPreviewScroll() {
  if (!appState.syncScroll || !pv.contentDocument?.documentElement) return;
  const maxEd = Math.max(1, ed.scrollHeight - ed.clientHeight);
  const ratio = Math.max(0, Math.min(1, ed.scrollTop / maxEd));
  const doc = pv.contentDocument.documentElement;
  const maxPv = Math.max(0, doc.scrollHeight - pv.clientHeight);
  doc.scrollTop = Math.round(ratio * maxPv);
}

function render() {
  const t0 = performance.now();
  const c = compileMd(ed.value);
  appState.lastHtml = c.fullHtml;
  const pdoc = pv.contentDocument;

  if (appState.pvLoaded && pdoc && c.sig === appState.pvSig && pdoc.querySelector('main.dk-main')) {
    const main = pdoc.querySelector('main.dk-main');
    const hdr = pdoc.querySelector('header.dk-header');
    const toc = pdoc.querySelector('aside.dk-toc');
    if (main) main.innerHTML = c.mainHtml;
    if (hdr) {
      const tmp = pdoc.createElement('div');
      tmp.innerHTML = c.header;
      const newH1 = tmp.querySelector('h1'), oldH1 = hdr.querySelector('h1');
      if (newH1 && oldH1) oldH1.innerHTML = newH1.innerHTML;
      const newLead = tmp.querySelector('.dk-lead'), oldLead = hdr.querySelector('.dk-lead');
      if (newLead && oldLead) oldLead.innerHTML = newLead.innerHTML;
      else if (newLead && !oldLead) hdr.appendChild(newLead);
      else if (!newLead && oldLead) oldLead.remove();
    }
    if (toc && c.tocHtml) {
      const tmp = pdoc.createElement('div');
      tmp.innerHTML = c.tocHtml;
      const newOl = tmp.querySelector('ol'), oldOl = toc.querySelector('ol');
      if (newOl && oldOl) oldOl.innerHTML = newOl.innerHTML;
    }
  } else {
    const prevTheme = pdoc?.documentElement?.getAttribute('data-theme') || '';
    const prevScale = pdoc?.documentElement?.getAttribute('data-scale') || '';
    const prevDepth = pdoc?.documentElement?.getAttribute('data-depth') || '';
    const prevY = pdoc?.documentElement?.scrollTop || 0;
    const pvCsp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
    const previewHtml = c.fullHtml.replace('</head>', `${pvCsp}<style data-preview-calm>html{scroll-behavior:auto!important}</style></head>`);
    appState.pvLoaded = false;
    appState.pvSig = c.sig;
    pv.onload = () => {
      appState.pvLoaded = true;
      const doc = pv.contentDocument;
      const d = doc?.documentElement;
      if (doc && !doc.__dkNavGuarded) {
        doc.__dkNavGuarded = true;
        const onPreviewLink = ev => {
          if (ev.type === 'auxclick' && ev.button !== 1) return;
          const a = ev.target?.closest?.('a[href]');
          if (!a) return;
          const href = (a.getAttribute('href') || '').trim();
          ev.preventDefault();
          if (href === '#') return;
          if (href.startsWith('#')) {
            if (pv.contentWindow) pv.contentWindow.location.hash = href;
            return;
          }
          if (/^https?:/i.test(href)) {
            showToast('オフライン保護のためプレビューからの外部アクセスをブロックしました');
          } else {
            showToast('プレビュー内リンクの画面遷移をブロックしました');
          }
        };
        doc.addEventListener('click', onPreviewLink, true);
        doc.addEventListener('auxclick', onPreviewLink, true);
      }
      if (d) {
        if (prevTheme) d.setAttribute('data-theme', prevTheme);
        if (prevScale) d.setAttribute('data-scale', prevScale);
        if (prevDepth) d.setAttribute('data-depth', prevDepth);
        if (appState.syncScroll) syncPreviewScroll();
        else if (prevY > 0) d.scrollTop = prevY;
      }
    };
    pv.srcdoc = previewHtml;
  }

  updateDoctor(ed.value);
  updateCursorStats();
  if (findBar.classList.contains('open')) refreshFindMatches(false);
  stat.textContent = `${(performance.now() - t0).toFixed(1)}ms · ${(new Blob([appState.lastHtml]).size / 1024).toFixed(1)} KB`;
  // Never leave plaintext confidential documents in WebView localStorage on desktop!
  if (!IS_TAURI) {
    try { localStorage.setItem('dk-studio-draft', ed.value); } catch (_) {}
  }
}

ed.addEventListener('scroll', () => {
  if (!appState.syncScroll) return;
  if (appState.scrollRaf) cancelAnimationFrame(appState.scrollRaf);
  appState.scrollRaf = requestAnimationFrame(() => { appState.scrollRaf = 0; syncPreviewScroll(); });
});

function toggleSyncScroll() {
  appState.syncScroll = !appState.syncScroll;
  syncBtn.setAttribute('aria-pressed', appState.syncScroll ? 'true' : 'false');
  syncBtn.textContent = appState.syncScroll ? '連動スクロール ON' : '連動スクロール OFF';
  showToast(appState.syncScroll ? '連動スクロール ON' : '連動スクロール OFF');
}
syncBtn.addEventListener('click', toggleSyncScroll);
