(()=>{
const rootElement=document.documentElement;
const UI=rootElement.lang==='ja'?{
switchToDark:'暗',switchToLight:'明',
hideDeepBlock:'閉じる',showDeepBlock:'開く',
readingTime:mins=>`約 ${mins} 分で読めます`,
simpleViewNotice:foldedCount=>`かんたん表示：技術詳細 ${foldedCount} 件を折りたたみました`,
fullViewNotice:'くわしく表示：すべての詳細を表示中',
listen:'聴く',stopListening:'停止',speechLang:'ja-JP',
noSearchMatches:'見つかりませんでした',
copied:'コピー済',
checklistProgress:(done,total)=>`${done} / ${total} 完了`,
}:{
switchToDark:'Dark',switchToLight:'Light',
hideDeepBlock:'Hide',showDeepBlock:'Show',
readingTime:mins=>`~${mins} min read`,
simpleViewNotice:foldedCount=>`Simple view: ${foldedCount} technical block(s) folded`,
fullViewNotice:'Full view: showing all details',
listen:'Listen',stopListening:'Stop',speechLang:'en-US',
noSearchMatches:'No matches',
copied:'Copied',
checklistProgress:(done,total)=>`${done} / ${total} done`,
};
const OS_PREFERS_LIGHT=window.matchMedia?matchMedia('(prefers-color-scheme: light)'):{matches:false};
const isShownThemeLight=()=>{
const readerChosenTheme=rootElement.getAttribute('data-theme');
return readerChosenTheme?readerChosenTheme==='light':OS_PREFERS_LIGHT.matches;
};
const showTheme=()=>{
const themeToggle=document.querySelector('[data-toggle-theme]');if(!themeToggle)return;
const light=isShownThemeLight();
themeToggle.setAttribute('aria-pressed',String(light));
themeToggle.textContent=light?UI.switchToDark:UI.switchToLight;
};
const pageDataElement=document.getElementById('dk-data');
let lastParsedPageDataText=null,lastParsedPageData=null,drawerListBuilt=false;
const pageDataText=()=>pageDataElement?pageDataElement.textContent||'{}':'{}';
const parseJsonOrEmptyObject=text=>{try{return JSON.parse(text);}catch{return{};}};
const pageDataReparsedWhenItsTextChanged=()=>{
const text=pageDataText();
if(text===lastParsedPageDataText)return lastParsedPageData;
lastParsedPageDataText=text;drawerListBuilt=false;
lastParsedPageData=parseJsonOrEmptyObject(text);
return lastParsedPageData;
};
const balloon=document.getElementById('dk-balloon');
const balloonTitle=document.getElementById('dk-balloon-t');
const balloonBody=document.getElementById('dk-balloon-b');
const balloonMoreLink=document.getElementById('dk-balloon-m');
const drawer=document.getElementById('dk-drawer');
const drawerBackdrop=document.getElementById('dk-drawer-bg');
const drawerList=document.getElementById('dk-drawer-list');
const drawerSearch=document.getElementById('dk-drawer-in');
let drawerOpener=null;
const glossaryEntrySearchText=entry=>[entry.term,...(entry.aliases||[]),entry.desc].join(' ').toLowerCase();
const glossaryEntryHeading=entry=>entry.aliases?.length?`${entry.term} (${entry.aliases.join(' / ')})`:entry.term;
const fillGlossaryItem=(item,entry)=>{
item.dataset.q=glossaryEntrySearchText(entry);
item.querySelector('dt').textContent=glossaryEntryHeading(entry);
item.querySelector('dd').textContent=entry.desc;
};
const buildDrawer=()=>{
const pageData=pageDataReparsedWhenItsTextChanged();if(drawerListBuilt||!drawerList)return;drawerListBuilt=true;
drawerList.innerHTML=(pageData.glossary||[]).map(g=>`<div class="dk-drawer-item" data-gid="${g.id}" data-q=""><dt></dt><dd></dd></div>`).join('');
[...drawerList.children].forEach((item,i)=>fillGlossaryItem(item,pageData.glossary[i]));
};
const showAllGlossaryItems=()=>drawerList?.querySelectorAll('.dk-drawer-item').forEach(item=>item.hidden=false);
const clearDrawerSearch=()=>{
if(!drawerSearch)return;
drawerSearch.value='';
showAllGlossaryItems();
};
const setGlossaryButtonsExpanded=expanded=>document.querySelectorAll('[data-open-glossary]').forEach(b=>b.setAttribute('aria-expanded',expanded));
const restartFlash=el=>{el.classList.remove('dk-flash');void el.offsetWidth;el.classList.add('dk-flash');};
const scrollToAndFlashGlossaryItem=glossaryId=>{
const item=drawerList.querySelector(`[data-gid="${CSS.escape(glossaryId)}"]`);if(!item)return;
item.scrollIntoView({behavior:'smooth',block:'center'});
restartFlash(item);
};
const openDrawer=(focusId,opener)=>{
if(!drawer||!drawerBackdrop)return;
buildDrawer();
drawerOpener=opener||document.activeElement;
clearDrawerSearch();
drawer.classList.add('is-open');drawerBackdrop.classList.add('is-open');
setGlossaryButtonsExpanded('true');
if(focusId&&drawerList){scrollToAndFlashGlossaryItem(focusId);return;}
drawerSearch?.focus();
};
const focusIfFocusable=el=>{if(el&&typeof el.focus==='function')el.focus();};
const closeDrawer=()=>{
if(!drawer?.classList.contains('is-open'))return;
drawer.classList.remove('is-open');drawerBackdrop?.classList.remove('is-open');
setGlossaryButtonsExpanded('false');
focusIfFocusable(drawerOpener);
};
const toggleDrawer=opener=>{
if(drawer?.classList.contains('is-open')){closeDrawer();return;}
openDrawer('',opener);
};
const filterGlossaryBySearch=()=>{
const query=drawerSearch.value.trim().toLowerCase();
drawerList?.querySelectorAll('.dk-drawer-item').forEach(item=>{item.hidden=!!query&&!item.dataset.q.includes(query);});
};
const listenToDrawerSearch=()=>drawerSearch?.addEventListener('input',filterGlossaryBySearch);
listenToDrawerSearch();
let pinnedTerm=null,activeTerm=null,balloonShownAt=0,balloonHideTimer=0;
const positionBalloonBy=term=>{
if(!balloon)return;
const termBox=term.getBoundingClientRect(),balloonWidth=balloon.offsetWidth||300,balloonHeight=balloon.offsetHeight||100;
const left=Math.max(12,Math.min(innerWidth-balloonWidth-12,termBox.left+termBox.width/2-balloonWidth/2));
const topWhenAbove=termBox.top-balloonHeight-10;
const top=topWhenAbove>8?topWhenAbove:termBox.bottom+10;
balloon.style.left=Math.round(left)+'px';balloon.style.top=Math.round(top)+'px';
};
const hideBalloon=()=>{
if(activeTerm)activeTerm.setAttribute('aria-expanded','false');
pinnedTerm=null;activeTerm=null;balloon?.classList.remove('is-open');
};
const balloonPartsPresent=()=>balloon&&balloonTitle&&balloonBody&&balloonMoreLink;
const termInfo=term=>pageDataReparsedWhenItsTextChanged().terms?.[term.dataset.term];
const collapseActiveTermOtherThan=term=>{if(activeTerm&&activeTerm!==term)activeTerm.setAttribute('aria-expanded','false');};
const showBalloonMoreLink=href=>{
if(!href){balloonMoreLink.hidden=true;return;}
balloonMoreLink.href=href;balloonMoreLink.hidden=false;
};
const fillBalloon=info=>{
balloonTitle.textContent=info.title||'';balloonBody.textContent=info.desc||'';
showBalloonMoreLink(info.href);
};
const showBalloon=(term,pin)=>{
if(!balloonPartsPresent())return;
const info=termInfo(term);if(!info)return;
clearTimeout(balloonHideTimer);
collapseActiveTermOtherThan(term);
activeTerm=term;balloonShownAt=performance.now();
if(pin)pinnedTerm=term;
term.setAttribute('aria-expanded','true');
fillBalloon(info);
balloon.classList.add('is-open');positionBalloonBy(term);
};
const isSimpleView=()=>rootElement.getAttribute('data-depth')==='simple';
const expandDeepBlockFoldedBySimpleView=el=>{
const deepBlock=el.closest('.dk-deep');
if(!deepBlock||!isSimpleView())return;
deepBlock.classList.add('is-expanded');
const peekButton=deepBlock.querySelector('[data-deep-peek]');if(!peekButton)return;
peekButton.setAttribute('aria-expanded','true');peekButton.textContent=UI.hideDeepBlock;
};
const jumpTo=href=>{
const id=(href||'').replace(/^#/,'');if(!id)return;
const el=document.getElementById(id);if(!el)return;
expandDeepBlockFoldedBySimpleView(el);
el.scrollIntoView({behavior:'smooth',block:'center'});
restartFlash(el);
setTimeout(()=>el.classList.remove('dk-flash'),1500);
};
const syncReadTime=()=>{
const readTime=document.querySelector('.dk-readtime');if(!readTime)return;
const mins=isSimpleView()?readTime.dataset.minsSimple:readTime.dataset.minsFull;
if(mins)readTime.textContent=UI.readingTime(mins);
};
let toastTimer=null;
const createToast=()=>{
const toast=document.createElement('div');
toast.className='dk-toast';toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');
document.body.appendChild(toast);
return toast;
};
const notify=msg=>{
const toast=document.querySelector('.dk-toast')||createToast();
toast.textContent=msg;toast.classList.add('is-visible');
clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('is-visible'),2000);
};
const applyDepth=depth=>{
if(depth==='simple'){rootElement.setAttribute('data-depth','simple');return;}
rootElement.removeAttribute('data-depth');
};
const collapseDeepBlock=deepBlock=>{
deepBlock.classList.remove('is-expanded');
const peekButton=deepBlock.querySelector('[data-deep-peek]');if(!peekButton)return;
peekButton.setAttribute('aria-expanded','false');peekButton.textContent=UI.showDeepBlock;
};
const announceDepth=depth=>{
const deepBlockCount=document.querySelectorAll('.dk-deep').length;
notify(depth==='simple'?UI.simpleViewNotice(deepBlockCount):UI.fullViewNotice);
};
const setDepth=(depth,announce)=>{
applyDepth(depth);
document.querySelectorAll('.dk-deep.is-expanded').forEach(collapseDeepBlock);
document.querySelectorAll('[data-set-depth]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.setDepth===depth)));
syncReadTime();
if(announce)announceDepth(depth);
};
const speech='speechSynthesis'in window?window.speechSynthesis:null;
const removeSpeakButtonsWithoutSpeech=()=>{
if(speech)return;
document.querySelectorAll('[data-speak-page],[data-speak-section]').forEach(el=>el.remove());
};
removeSpeakButtonsWithoutSpeech();
let speakButton=null,blockBeingRead=null,blocksToRead=[];
const unmarkBlockBeingRead=()=>{
if(!blockBeingRead)return;
blockBeingRead.classList.remove('is-reading');blockBeingRead=null;
};
const resetSpeakButton=()=>{
if(!speakButton)return;
speakButton.setAttribute('aria-pressed','false');
speakButton.textContent=UI.listen;speakButton=null;
};
const stopSpeak=()=>{
if(speech)speech.cancel();
blocksToRead=[];
unmarkBlockBeingRead();
resetSpeakButton();
};
const textToRead=el=>{
const copy=el.cloneNode(true);
copy.querySelectorAll('.dk-help,.dk-sec-num,.dk-anchor,.dk-speak-sec,.dk-code,pre,svg,rt,rp,button:not(.dk-term)').forEach(n=>n.remove());
return(copy.textContent||'').replace(/\s+/g,' ').trim();
};
const isReadAloudBlock=el=>{
if(el.closest('.dk-toc,.dk-code,.dk-topbar,.dk-tabs,.dk-book'))return false;
if(isSimpleView()&&el.closest('.dk-deep:not(.is-expanded)'))return false;
if(el.offsetParent===null)return false;
return textToRead(el).length>0;
};
const blocksOfSectionStartingAt=(blocks,sectionHeading)=>{
const start=blocks.indexOf(sectionHeading);if(start<0)return[];
const section=[];
for(let i=start;i<blocks.length;i++){
if(i>start&&blocks[i].tagName==='H2')break;
section.push(blocks[i]);
}
return section;
};
const collectBlocks=sectionHeading=>{
const shell=document.querySelector('.dk-shell');if(!shell)return[];
const blocks=[...shell.querySelectorAll('h1,h2,h3,p,li,blockquote,dt,dd')].filter(isReadAloudBlock);
if(!sectionHeading)return blocks;
return blocksOfSectionStartingAt(blocks,sectionHeading);
};
const speakNext=()=>{
if(!speech||!blocksToRead.length){stopSpeak();return;}
if(blockBeingRead)blockBeingRead.classList.remove('is-reading');
blockBeingRead=blocksToRead.shift();
blockBeingRead.classList.add('is-reading');
blockBeingRead.scrollIntoView({behavior:'smooth',block:'nearest'});
const utterance=new SpeechSynthesisUtterance(textToRead(blockBeingRead));
utterance.lang=UI.speechLang;utterance.rate=1.0;
utterance.onend=()=>speakNext();utterance.onerror=()=>stopSpeak();
speech.speak(utterance);
};
const startSpeak=(button,sectionHeading)=>{
if(!speech)return;
const sameButtonStopsReading=speakButton===button;stopSpeak();if(sameButtonStopsReading)return;
blocksToRead=collectBlocks(sectionHeading);if(!blocksToRead.length)return;
speakButton=button;button.setAttribute('aria-pressed','true');button.textContent=UI.stopListening;
speakNext();
};
const searchInput=document.getElementById('dk-search');
const searchResults=document.getElementById('dk-search-res');
const clearSearchResults=()=>{searchResults.classList.remove('is-open');searchResults.innerHTML='';};
const hideSearchResults=()=>searchResults?.classList.remove('is-open');
const showNoSearchMatches=()=>{
searchResults.innerHTML=`<div class="dk-search-item"><div class="dk-search-item-sub">${UI.noSearchMatches}</div></div>`;
searchResults.classList.add('is-open');
};
const fillSearchHit=(node,hit)=>{
node.querySelector('.dk-search-item-title').textContent=hit.title;
node.querySelector('.dk-search-item-sub').textContent=hit.sub;
};
const showSearchHits=hits=>{
searchResults.innerHTML=hits.map(it=>`<button type="button" class="dk-search-item" data-jump="${it.href}"><div class="dk-search-item-title"></div><div class="dk-search-item-sub"></div></button>`).join('');
[...searchResults.children].forEach((node,i)=>fillSearchHit(node,hits[i]));
searchResults.classList.add('is-open');
};
const runSearch=()=>{
if(!searchInput||!searchResults)return;
const query=searchInput.value.trim().toLowerCase();
if(!query){clearSearchResults();return;}
const hits=(pageDataReparsedWhenItsTextChanged().search||[]).filter(it=>it.q.includes(query)).slice(0,12);
if(!hits.length){showNoSearchMatches();return;}
showSearchHits(hits);
};
const jumpToFirstSearchHitOnEnter=e=>{if(e.key==='Enter')searchResults?.querySelector('[data-jump]')?.click();};
const listenToSearchInput=()=>{
searchInput?.addEventListener('input',runSearch);
searchInput?.addEventListener('focus',runSearch);
searchInput?.addEventListener('keydown',jumpToFirstSearchHitOnEnter);
};
listenToSearchInput();
const hideBalloonUnlessPinned=()=>{if(!pinnedTerm)hideBalloon();};
const hideBalloonAfter=delayMs=>{balloonHideTimer=setTimeout(hideBalloonUnlessPinned,delayMs);};
const showBalloonForHoveredTerm=e=>{
const term=e.target.closest?.('.dk-term');
if(term){showBalloon(term,false);return;}
if(e.target.closest?.('#dk-balloon'))clearTimeout(balloonHideTimer);
};
const isTermOrBalloon=target=>target.closest?.('.dk-term')||target.closest?.('#dk-balloon');
const hideBalloonSoonAfterMouseLeaves=e=>{
if(pinnedTerm)return;
if(isTermOrBalloon(e.target))hideBalloonAfter(180);
};
const showBalloonForFocusedTerm=e=>{
const term=e.target.closest?.('.dk-term');if(term)showBalloon(term,false);
};
const hideBalloonSoonAfterFocusLeaves=e=>{
if(pinnedTerm)return;
if(e.target.closest?.('.dk-term'))hideBalloonAfter(120);
};
const isTypingInField=()=>['INPUT','TEXTAREA'].includes(document.activeElement?.tagName);
const hasModifierKey=e=>e.metaKey||e.ctrlKey||e.altKey;
const closeEverything=()=>{hideBalloon();stopSpeak();closeDrawer();hideSearchResults();};
const focusSearchOnSlash=e=>{
if(e.key!=='/'||!searchInput||isTypingInField())return;
e.preventDefault();searchInput.focus();
};
const toggleDrawerOnG=e=>{
if(e.key!=='g'||!drawer||hasModifierKey(e)||isTypingInField())return;
e.preventDefault();toggleDrawer(null);
};
const handleShortcutKey=e=>{
if(e.key==='Escape')closeEverything();
focusSearchOnSlash(e);
toggleDrawerOnG(e);
};
const actOnClickInside=(selector,action)=>e=>{
const el=e.target.closest(selector);if(!el)return false;
action(el,e);
return true;
};
const isGlossaryCloser=target=>target.closest('[data-close-glossary]')||target===drawerBackdrop;
const closeDrawerOnCloserClick=e=>{
if(!isGlossaryCloser(e.target))return false;
closeDrawer();
return true;
};
const togglePinnedBalloon=(term,e)=>{
e.stopPropagation();
if(pinnedTerm===term){hideBalloon();return;}
showBalloon(term,true);
};
const openGlossaryEntryElseJump=id=>{
if(drawer&&id){openDrawer(id,null);return;}
jumpTo('#'+id);
};
const followBalloonMoreLink=(moreLink,e)=>{
e.preventDefault();
const id=(moreLink.getAttribute('href')||'').replace(/^#/,'');
hideBalloon();
openGlossaryEntryElseJump(id);
};
const CLICKS_HANDLED_BEFORE_BALLOON_CLOSES=[
actOnClickInside('[data-open-glossary]',toggleDrawer),
closeDrawerOnCloserClick,
actOnClickInside('.dk-term',togglePinnedBalloon),
actOnClickInside('#dk-balloon-m',followBalloonMoreLink),
];
const jumpFromSearchHitOrLink=jumpButton=>{
jumpTo(jumpButton.dataset.jump);
hideSearchResults();
if(searchInput)searchInput.value='';
};
const showPickedPanel=pickButton=>{
const picker=pickButton.closest('[data-picker]');const picked=pickButton.dataset.pick;
picker.querySelectorAll('[data-pick]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.pick===picked)));
picker.querySelectorAll('[data-panel]').forEach(panel=>panel.hidden=panel.dataset.panel!==picked);
};
const filterCards=filterButton=>{
const scope=filterButton.closest('[data-filter-scope]');const group=filterButton.dataset.filter;
scope.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===group)));
scope.querySelectorAll('.dk-card').forEach(card=>{card.hidden=group!=='all'&&card.dataset.group!==group;});
};
const toggleDeepBlock=peekButton=>{
const expanded=peekButton.closest('.dk-deep').classList.toggle('is-expanded');
peekButton.setAttribute('aria-expanded',String(expanded));
peekButton.textContent=expanded?UI.hideDeepBlock:UI.showDeepBlock;
};
const saveSetting=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
const setDepthFromButton=depthButton=>{
setDepth(depthButton.dataset.setDepth,true);
saveSetting('dk-depth',depthButton.dataset.setDepth);
};
const speakPage=speakPageButton=>startSpeak(speakPageButton,null);
const speakSection=speakSectionButton=>startSpeak(speakSectionButton,speakSectionButton.closest('h2'));
const applyScale=scale=>{
if(scale==='md'){rootElement.removeAttribute('data-scale');return;}
rootElement.setAttribute('data-scale',scale);
};
const markScaleButtons=scale=>document.querySelectorAll('[data-set-scale]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.setScale===scale)));
const setScaleFromButton=scaleButton=>{
const scale=scaleButton.dataset.setScale;
applyScale(scale);
markScaleButtons(scale);
saveSetting('dk-scale',scale);
};
const toggleTheme=()=>{
const next=isShownThemeLight()?'dark':'light';
rootElement.setAttribute('data-theme',next);showTheme();
saveSetting('dk-theme',next);
};
const PAGE_CONTROL_CLICKS=[
actOnClickInside('[data-pick]',showPickedPanel),
actOnClickInside('[data-filter]',filterCards),
actOnClickInside('[data-deep-peek]',toggleDeepBlock),
actOnClickInside('[data-set-depth]',setDepthFromButton),
actOnClickInside('[data-speak-page]',speakPage),
actOnClickInside('[data-speak-section]',speakSection),
actOnClickInside('[data-set-scale]',setScaleFromButton),
actOnClickInside('[data-toggle-theme]',toggleTheme),
];
const copyCodeFromButton=async target=>{
const copyButton=target.closest('[data-copy]');if(!copyButton)return;
const pre=copyButton.closest('.dk-code')?.querySelector('pre');if(!pre)return;
try{
await navigator.clipboard.writeText(pre.textContent||'');
const labelBeforeCopy=copyButton.textContent;copyButton.textContent=UI.copied;
setTimeout(()=>copyButton.textContent=labelBeforeCopy,1200);
}catch{}
};
const firstClickActionHandles=(clickActions,e)=>clickActions.some(action=>action(e));
const handleClick=async e=>{
if(firstClickActionHandles(CLICKS_HANDLED_BEFORE_BALLOON_CLOSES,e))return;
if(!e.target.closest('#dk-balloon'))hideBalloon();
if(actOnClickInside('[data-jump]',jumpFromSearchHitOrLink)(e))return;
if(!e.target.closest('.dk-search-wrap'))hideSearchResults();
if(firstClickActionHandles(PAGE_CONTROL_CLICKS,e))return;
await copyCodeFromButton(e.target);
};
document.addEventListener('mouseover',showBalloonForHoveredTerm);
document.addEventListener('mouseout',hideBalloonSoonAfterMouseLeaves);
document.addEventListener('focusin',showBalloonForFocusedTerm);
document.addEventListener('focusout',hideBalloonSoonAfterFocusLeaves);
document.addEventListener('keydown',handleShortcutKey);
document.addEventListener('click',handleClick);
const restoreSavedScale=()=>{
const savedScale=localStorage.getItem('dk-scale');if(!savedScale||savedScale==='md')return;
rootElement.setAttribute('data-scale',savedScale);
markScaleButtons(savedScale);
};
const restoreSavedTheme=()=>{
const savedTheme=localStorage.getItem('dk-theme');
if(savedTheme==='light'||savedTheme==='dark')rootElement.setAttribute('data-theme',savedTheme);
};
const restoreSavedDepth=()=>{
const savedDepth=localStorage.getItem('dk-depth');
if(savedDepth&&document.querySelector('[data-set-depth]'))setDepth(savedDepth);
};
const restoreSavedSettings=()=>{
try{restoreSavedScale();restoreSavedTheme();restoreSavedDepth();}catch{}
};
restoreSavedSettings();
showTheme();
const followOsThemeChanges=()=>{try{OS_PREFERS_LIGHT.addEventListener('change',showTheme);}catch{}};
followOsThemeChanges();
const loadSavedChecks=storageKey=>{try{return JSON.parse(localStorage.getItem(storageKey)||'{}');}catch{return{};}};
const saveChecks=(storageKey,savedChecks)=>{try{localStorage.setItem(storageKey,JSON.stringify(savedChecks));}catch{}};
const restoreChecks=(boxes,savedChecks)=>boxes.forEach(box=>{if(box.dataset.chk in savedChecks)box.checked=!!savedChecks[box.dataset.chk];});
const showChecklistProgress=(checklist,boxes)=>{
const done=boxes.filter(box=>box.checked).length,total=boxes.length;
const progressLabel=checklist.querySelector('[data-chk-count]');
if(progressLabel)progressLabel.textContent=UI.checklistProgress(done,total);
checklist.style.setProperty('--dk-check-pct',(total?Math.round(done*100/total):0)+'%');
};
const saveCheckChange=(e,checklist,boxes,savedChecks,storageKey)=>{
const box=e.target.closest('input[data-chk]');if(!box)return;
savedChecks[box.dataset.chk]=box.checked;
saveChecks(storageKey,savedChecks);
showChecklistProgress(checklist,boxes);
};
const setUpChecklist=(checklist,savedChecks,storageKey)=>{
const boxes=[...checklist.querySelectorAll('input[data-chk]')];
restoreChecks(boxes,savedChecks);
showChecklistProgress(checklist,boxes);
checklist.addEventListener('change',e=>saveCheckChange(e,checklist,boxes,savedChecks,storageKey));
};
const syncChecklists=()=>{
const storageKey='dk-chk:'+location.pathname+':'+document.title;
const savedChecks=loadSavedChecks(storageKey);
document.querySelectorAll('[data-checklist]').forEach(checklist=>setUpChecklist(checklist,savedChecks,storageKey));
};
syncChecklists();
const markCurrentTocLink=(tocLinks,tocLinkByHeadingId,heading)=>{
tocLinks.forEach(a=>a.removeAttribute('aria-current'));
tocLinkByHeadingId.get(heading.id)?.setAttribute('aria-current','location');
};
const observeIfPresent=(observer,id)=>{const el=document.getElementById(id);if(el)observer.observe(el);};
const observeTocHeadings=tocLinks=>{
const tocLinkByHeadingId=new Map(tocLinks.map(a=>[a.getAttribute('href').slice(1),a]));
const observer=new IntersectionObserver(entries=>{
for(const entry of entries){
if(!entry.isIntersecting)continue;
markCurrentTocLink(tocLinks,tocLinkByHeadingId,entry.target);
}
},{rootMargin:'-8% 0px -75% 0px'});
for(const id of tocLinkByHeadingId.keys())observeIfPresent(observer,id);
};
const highlightCurrentTocSection=()=>{
const tocLinks=[...document.querySelectorAll('.dk-toc a[href^="#"]')];
if(!tocLinks.length||!('IntersectionObserver'in window))return;
observeTocHeadings(tocLinks);
};
highlightCurrentTocSection();
const markCurrentTab=tabs=>{
const currentHash=location.hash||'#home';
tabs.forEach(tab=>tab.toggleAttribute('aria-current',tab.getAttribute('href')===currentHash));
tabs.forEach(tab=>{if(tab.getAttribute('href')===currentHash)tab.setAttribute('aria-current','page');});
};
const followHashWithTabs=()=>{
const tabs=[...document.querySelectorAll('.dk-tabs .dk-tab[href^="#"]')];if(!tabs.length)return;
const syncTabs=()=>markCurrentTab(tabs);
addEventListener('hashchange',syncTabs);syncTabs();
};
followHashWithTabs();
let progressUpdateScheduled=false;
const roundingOfWholePixelSizesPlusOneDevicePixel=()=>2+1/(window.devicePixelRatio||1);
const updateReadingProgress=()=>{
progressUpdateScheduled=false;
const max=Math.max(1,document.documentElement.scrollHeight-innerHeight);
const atBottom=scrollY>0&&max-scrollY<=roundingOfWholePixelSizesPlusOneDevicePixel();
rootElement.style.setProperty('--dk-progress',(atBottom?1:Math.min(1,Math.max(0,scrollY/max))).toFixed(4));
};
const followOrHideOpenBalloonOnScroll=()=>{
if(!balloon?.classList.contains('is-open'))return;
if(performance.now()-balloonShownAt<140&&activeTerm){positionBalloonBy(activeTerm);return;}
hideBalloon();
};
const scheduleProgressUpdate=()=>{
if(progressUpdateScheduled)return;
progressUpdateScheduled=true;requestAnimationFrame(updateReadingProgress);
};
addEventListener('scroll',()=>{followOrHideOpenBalloonOnScroll();scheduleProgressUpdate();},{passive:true});
updateReadingProgress();
addEventListener('beforeunload',stopSpeak);
})();
