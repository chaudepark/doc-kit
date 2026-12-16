import { uiText } from './language.ts';
import { jumpToLine } from './find.ts';
import { html, unwrapMarkup, type Markup } from './markup.ts';
import { pageElement, taggedPageElement } from './schemas/page.ts';
import { type SearchHit, searchHitsFrom } from './schemas/workspace.ts';
import { sideNotice } from './sidebar-tree.ts';
import { IS_TAURI, appState, bodyEl, errorText, showToast, sideList, tauriInvoke } from './state.ts';
import { openByPath, renderSidebar } from './workspace.ts';

const tabFiles = taggedPageElement('button', 'tab-files');
const tabSearch = taggedPageElement('button', 'tab-search');
const sideFilterWrap = pageElement('side-filter-wrap');
const projSearchWrap = pageElement('proj-search-wrap');
const projSearchIn = taggedPageElement('input', 'proj-search-in');
const PROJECT_SEARCH_DELAY_MS = 120;

let projTimer: ReturnType<typeof setTimeout> | number = 0;
let projSeq = 0;

function showSideTabSelected(tab: string): void {
  tabFiles.setAttribute('aria-selected', tab === 'files' ? 'true' : 'false');
  tabSearch.setAttribute('aria-selected', tab === 'search' ? 'true' : 'false');
  tabFiles.tabIndex = tab === 'files' ? 0 : -1;
  tabSearch.tabIndex = tab === 'search' ? 0 : -1;
  sideList.setAttribute('aria-labelledby', tab === 'files' ? 'tab-files' : 'tab-search');
  sideFilterWrap.hidden = tab !== 'files';
  projSearchWrap.hidden = tab !== 'search';
}

function setSideTab(tab: string): void {
  appState.sideTab = tab;
  showSideTabSelected(tab);
  if (tab === 'files') {
    renderSidebar();
    return;
  }
  projSearchIn.focus();
  runProjectSearch();
}

function sideTabMoveTarget(key: string, current: number, count: number): number | undefined {
  return new Map([['ArrowRight', current + 1], ['ArrowLeft', current - 1], ['Home', 0], ['End', count - 1]]).get(key);
}

function moveBetweenShownSideTabsWithArrowHomeEnd(event: KeyboardEvent, tab: HTMLButtonElement): void {
  const tabs = [tabFiles, tabSearch].filter(shown => !shown.hidden);
  const target = sideTabMoveTarget(event.key, tabs.indexOf(tab), tabs.length);
  if (target === undefined || tabs.length < 2) return;
  event.preventDefault();
  const next = tabs[(target + tabs.length) % tabs.length];
  next?.click();
  next?.focus();
}

function projectSearchCannotRunNotice(query: string): Markup | undefined {
  if (!appState.workspaceRoot) return sideNotice('search.needsFolder');
  if (!query) return sideNotice('search.needsQuery');
  if (!IS_TAURI) return sideNotice('search.desktopOnly');
  return undefined;
}

function projectSearchHitButton(hit: SearchHit): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'st-hit';
  button.innerHTML = unwrapMarkup(html`<span class="st-hit-file">${hit.name}:${hit.line}</span><span class="st-hit-txt">${hit.preview}</span>`);
  button.addEventListener('click', async () => {
    if (await openByPath(hit.path, hit.name)) jumpToLine(hit.line);
  });
  return button;
}

function showProjectSearchHits(hits: readonly SearchHit[]): void {
  if (!hits.length) {
    sideList.innerHTML = unwrapMarkup(sideNotice('search.noMatch'));
    return;
  }
  sideList.innerHTML = '';
  hits.forEach(hit => sideList.appendChild(projectSearchHitButton(hit)));
}

async function projectSearchHits(seq: number, query: string): Promise<readonly SearchHit[]> {
  let hits: readonly SearchHit[];
  try {
    hits = searchHitsFrom(await tauriInvoke('search_in_folder', { root: appState.workspaceRoot, query }));
  } catch (error) {
    hits = [];
    if (seq === projSeq) showToast(uiText('toast.searchFailed', { error: errorText(error) }));
  }
  return hits;
}

async function runProjectSearch(): Promise<void> {
  if (appState.sideTab !== 'search') return;
  const query = (projSearchIn.value || '').trim();
  const whyProjectSearchCannotRun = projectSearchCannotRunNotice(query);
  if (whyProjectSearchCannotRun) {
    sideList.innerHTML = unwrapMarkup(whyProjectSearchCannotRun);
    return;
  }
  const seq = ++projSeq;
  const hits = await projectSearchHits(seq, query);
  if (seq !== projSeq || appState.sideTab !== 'search') return;
  showProjectSearchHits(hits);
}

function runProjectSearchSoon(): void {
  clearTimeout(projTimer);
  projTimer = setTimeout(runProjectSearch, PROJECT_SEARCH_DELAY_MS);
}

function openProjectSearch(): void {
  bodyEl.classList.remove('no-side');
  setSideTab('search');
  projSearchIn.select();
}

tabFiles.addEventListener('click', () => setSideTab('files'));
tabSearch.addEventListener('click', () => setSideTab('search'));
for (const tab of [tabFiles, tabSearch]) {
  tab.addEventListener('keydown', event => moveBetweenShownSideTabsWithArrowHomeEnd(event, tab));
}
projSearchIn.addEventListener('input', runProjectSearchSoon);

export { openProjectSearch, projectSearchHitButton, runProjectSearch, setSideTab, showProjectSearchHits, tabSearch };
