(() => {
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('dk-web-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    root.dataset.theme = savedTheme;
  }

  const themeBtns = document.querySelectorAll('[data-action="toggle-theme"]');
  const syncThemeLabel = () => {
    const isLight = root.dataset.theme === 'light';
    const isEn = root.lang === 'en';
    themeBtns.forEach(btn => {
      btn.textContent = isLight ? (isEn ? 'Dark' : '暗') : (isEn ? 'Light' : '明');
    });
  };
  themeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      localStorage.setItem('dk-web-theme', next);
      syncThemeLabel();
    });
  });

  const depthBtns = document.querySelectorAll('[data-depth]');
  const deepBlocks = document.querySelectorAll('[data-deep-block]');
  const simpleBlocks = document.querySelectorAll('[data-simple-block]');
  depthBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.depth;
      depthBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.depth === mode)));
      deepBlocks.forEach(el => { el.hidden = mode !== 'full'; });
      simpleBlocks.forEach(el => { el.hidden = mode === 'full'; });
    });
  });

  const scaleBtns = document.querySelectorAll('[data-scale]');
  const demoBody = document.getElementById('demo-body');
  const demoSource = document.getElementById('demo-source');
  const sourceBtn = document.getElementById('demo-source-toggle');
  const syncSourceLabel = () => {
    if (!sourceBtn || !demoSource) return;
    const showing = !demoSource.hidden;
    const isEn = root.lang === 'en';
    sourceBtn.setAttribute('aria-pressed', String(showing));
    sourceBtn.textContent = showing
      ? (isEn ? 'Page' : 'ページ')
      : (isEn ? 'Source (⌘E)' : 'ソース (⌘E)');
  };
  if (sourceBtn && demoBody && demoSource) {
    sourceBtn.addEventListener('click', () => {
      const showSource = demoSource.hidden;
      demoSource.hidden = !showSource;
      demoBody.hidden = showSource;
      syncSourceLabel();
    });
  }
  scaleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.scale;
      scaleBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scale === s)));
      if (demoBody) demoBody.dataset.scale = s;
    });
  });

  const popButtons = document.querySelectorAll('.term-q');
  const closeAllPops = () => {
    document.querySelectorAll('.term-pop.open').forEach(p => p.classList.remove('open'));
    popButtons.forEach(b => b.setAttribute('aria-expanded', 'false'));
  };
  popButtons.forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const pop = btn.nextElementSibling;
      const willOpen = pop && !pop.classList.contains('open');
      closeAllPops();
      if (willOpen) {
        pop.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
  document.addEventListener('click', closeAllPops);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeAllPops();
  });

  const checks = document.querySelectorAll('.demo-check input');
  const progFill = document.getElementById('demo-prog-fill');
  const progText = document.getElementById('demo-prog-text');
  const syncProg = () => {
    const done = Array.from(checks).filter(c => c.checked).length;
    const total = checks.length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (progFill) progFill.style.width = `${pct}%`;
    if (progText) progText.textContent = `${done} / ${total}`;
  };
  checks.forEach(c => c.addEventListener('change', syncProg));
  syncProg();

  const filterChips = document.querySelectorAll('[data-filter]');
  const featureCards = document.querySelectorAll('[data-cat]');
  filterChips.forEach(chip => {
    chip.addEventListener('click', () => {
      const f = chip.dataset.filter;
      filterChips.forEach(c => c.setAttribute('aria-pressed', String(c.dataset.filter === f)));
      featureCards.forEach(card => {
        card.hidden = f !== 'all' && card.dataset.cat !== f;
      });
    });
  });

  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copy);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.textContent.trim());
        const prev = btn.textContent;
        btn.textContent = root.lang === 'en' ? 'Copied' : 'コピー済み';
        setTimeout(() => { btn.textContent = prev; }, 1600);
      } catch {
        btn.textContent = 'Select & copy';
      }
    });
  });

  const langBtn = document.getElementById('lang-toggle');
  const docsLink = document.getElementById('nav-docs-link');
  const applyLang = lang => {
    root.lang = lang;
    localStorage.setItem('dk-web-lang', lang);
    document.querySelectorAll('[data-ja][data-en]').forEach(el => {
      el.textContent = el.dataset[lang];
    });
    if (docsLink) docsLink.setAttribute('href', lang === 'en' ? 'syntax.en.html' : 'syntax.html');
    if (langBtn) langBtn.textContent = lang === 'ja' ? 'EN' : '日本語';
    syncThemeLabel();
    syncSourceLabel();
  };
  const savedLang = localStorage.getItem('dk-web-lang');
  if (savedLang === 'en' || savedLang === 'ja') {
    applyLang(savedLang);
  } else {
    syncThemeLabel();
    syncSourceLabel();
  }
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      applyLang(root.lang === 'ja' ? 'en' : 'ja');
    });
  }
})();
