(()=>{
const R=document.documentElement,JA=R.lang==='ja';
// The theme shown: the reader's choice (data-theme), else the OS, which kit.css follows without script
const OS_LIGHT=window.matchMedia?matchMedia('(prefers-color-scheme: light)'):{matches:false};
const isLight=()=>{const t=R.getAttribute('data-theme');return t?t==='light':OS_LIGHT.matches;};
const showTheme=()=>{const th=document.querySelector('[data-toggle-theme]');if(!th)return;const l=isLight();
th.setAttribute('aria-pressed',String(l));th.textContent=JA?(l?'暗':'明'):(l?'Dark':'Light');};
const dataEl=document.getElementById('dk-data');
// Page data is read again whenever its text changes (Studio's live preview updates it in place)
let dSrc=null,dVal=null,drwBuilt=false;
const data=()=>{const t=dataEl?dataEl.textContent||'{}':'{}';if(t!==dSrc){dSrc=t;drwBuilt=false;try{dVal=JSON.parse(t);}catch{dVal={};}}return dVal;};
const bal=document.getElementById('dk-balloon');
const balT=document.getElementById('dk-balloon-t');
const balB=document.getElementById('dk-balloon-b');
const balM=document.getElementById('dk-balloon-m');
const drw=document.getElementById('dk-drawer');
const drwBg=document.getElementById('dk-drawer-bg');
const drwList=document.getElementById('dk-drawer-list');
const drwIn=document.getElementById('dk-drawer-in');
let drwOpener=null;
const buildDrawer=()=>{
const D=data();if(drwBuilt||!drwList)return;drwBuilt=true;
drwList.innerHTML=(D.glossary||[]).map(g=>`<div class="dk-drawer-item" data-gid="${g.id}" data-q=""><dt></dt><dd></dd></div>`).join('');
[...drwList.children].forEach((node,i)=>{
const g=D.glossary[i];
node.dataset.q=[g.term,...(g.aliases||[]),g.desc].join(' ').toLowerCase();
node.querySelector('dt').textContent=g.aliases?.length?`${g.term} (${g.aliases.join(' / ')})`:g.term;
node.querySelector('dd').textContent=g.desc;
});
};
const openDrawer=(focusId,opener)=>{
if(!drw||!drwBg)return;
buildDrawer();
drwOpener=opener||document.activeElement;
if(drwIn){drwIn.value='';drwList?.querySelectorAll('.dk-drawer-item').forEach(x=>x.hidden=false);}
drw.classList.add('is-open');drwBg.classList.add('is-open');
document.querySelectorAll('[data-open-glossary]').forEach(b=>b.setAttribute('aria-expanded','true'));
if(focusId&&drwList){
const it=drwList.querySelector(`[data-gid="${CSS.escape(focusId)}"]`);
if(it){it.scrollIntoView({behavior:'smooth',block:'center'});it.classList.remove('dk-flash');void it.offsetWidth;it.classList.add('dk-flash');}
}else{drwIn?.focus();}
};
const closeDrawer=()=>{
if(!drw?.classList.contains('is-open'))return;
drw.classList.remove('is-open');drwBg?.classList.remove('is-open');
document.querySelectorAll('[data-open-glossary]').forEach(b=>b.setAttribute('aria-expanded','false'));
if(drwOpener&&typeof drwOpener.focus==='function')drwOpener.focus();
};
drwIn?.addEventListener('input',()=>{
const q=drwIn.value.trim().toLowerCase();
drwList?.querySelectorAll('.dk-drawer-item').forEach(it=>{it.hidden=!!q&&!it.dataset.q.includes(q);});
});
let pinTerm=null,actTerm=null,balAt=0,hideTm=0;
const posBal=el=>{
if(!bal)return;
const r=el.getBoundingClientRect(),bw=bal.offsetWidth||300,bh=bal.offsetHeight||100;
const left=Math.max(12,Math.min(innerWidth-bw-12,r.left+r.width/2-bw/2));
const top=r.top-bh-10>8?r.top-bh-10:r.bottom+10;
bal.style.left=Math.round(left)+'px';bal.style.top=Math.round(top)+'px';
};
const hideBal=()=>{
if(actTerm)actTerm.setAttribute('aria-expanded','false');
pinTerm=null;actTerm=null;bal?.classList.remove('is-open');
};
const showBal=(el,pin)=>{
if(!bal||!balT||!balB||!balM)return;
const info=data().terms?.[el.dataset.term];if(!info)return;
clearTimeout(hideTm);
if(actTerm&&actTerm!==el)actTerm.setAttribute('aria-expanded','false');
actTerm=el;balAt=performance.now();
if(pin)pinTerm=el;
el.setAttribute('aria-expanded','true');
balT.textContent=info.title||'';balB.textContent=info.desc||'';
if(info.href){balM.href=info.href;balM.hidden=false;}else{balM.hidden=true;}
bal.classList.add('is-open');posBal(el);
};
const jumpTo=href=>{
const id=(href||'').replace(/^#/,'');if(!id)return;
const el=document.getElementById(id);if(!el)return;
const deep=el.closest('.dk-deep');
if(deep&&R.getAttribute('data-depth')==='simple'){
deep.classList.add('is-expanded');
const pb=deep.querySelector('[data-deep-peek]');
if(pb){pb.setAttribute('aria-expanded','true');pb.textContent=JA?'閉じる':'Hide';}
}
el.scrollIntoView({behavior:'smooth',block:'center'});
el.classList.remove('dk-flash');void el.offsetWidth;el.classList.add('dk-flash');
setTimeout(()=>el.classList.remove('dk-flash'),1500);
};
const syncReadTime=()=>{
const rt=document.querySelector('.dk-readtime');if(!rt)return;
const mins=R.getAttribute('data-depth')==='simple'?rt.dataset.minsSimple:rt.dataset.minsFull;
if(mins)rt.textContent=JA?`約 ${mins} 分で読めます`:`~${mins} min read`;
};
let toastTimer=null;
const notify=msg=>{
let t=document.querySelector('.dk-toast');
if(!t){t=document.createElement('div');t.className='dk-toast';t.setAttribute('role','status');t.setAttribute('aria-live','polite');document.body.appendChild(t);}
t.textContent=msg;t.classList.add('is-visible');
clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('is-visible'),2000);
};
const setDepth=(v,announce)=>{
v==='simple'?R.setAttribute('data-depth','simple'):R.removeAttribute('data-depth');
document.querySelectorAll('.dk-deep.is-expanded').forEach(box=>{
box.classList.remove('is-expanded');
const b=box.querySelector('[data-deep-peek]');
if(b){b.setAttribute('aria-expanded','false');b.textContent=JA?'開く':'Show';}
});
document.querySelectorAll('[data-set-depth]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.setDepth===v)));
syncReadTime();
if(announce){
const n=document.querySelectorAll('.dk-deep').length;
notify(v==='simple'?(JA?`かんたん表示：技術詳細 ${n} 件を折りたたみました`:`Simple view: ${n} technical block(s) folded`):(JA?'くわしく表示：すべての詳細を表示中':'Full view: showing all details'));
}
};
const synth='speechSynthesis'in window?window.speechSynthesis:null;
if(!synth)document.querySelectorAll('[data-speak-page],[data-speak-section]').forEach(el=>el.remove());
let speakBtn=null,speakEl=null,speakQueue=[];
const stopSpeak=()=>{
if(synth)synth.cancel();
speakQueue=[];
if(speakEl){speakEl.classList.remove('is-reading');speakEl=null;}
if(speakBtn){speakBtn.setAttribute('aria-pressed','false');
speakBtn.textContent=JA?'聴く':'Listen';speakBtn=null;}
};
const cleanText=el=>{
const c=el.cloneNode(true);
c.querySelectorAll('.dk-help,.dk-sec-num,.dk-anchor,.dk-speak-sec,.dk-code,pre,svg,rt,rp,button:not(.dk-term)').forEach(n=>n.remove());
return(c.textContent||'').replace(/\s+/g,' ').trim();
};
const collectBlocks=startH2=>{
const root=document.querySelector('.dk-shell');if(!root)return[];
const all=[...root.querySelectorAll('h1,h2,h3,p,li,blockquote,dt,dd')].filter(el=>{
if(el.closest('.dk-toc,.dk-code,.dk-topbar,.dk-tabs,.dk-book'))return false;
if(R.getAttribute('data-depth')==='simple'&&el.closest('.dk-deep:not(.is-expanded)'))return false;
if(el.offsetParent===null)return false;
return cleanText(el).length>0;
});
if(!startH2)return all;
const idx=all.indexOf(startH2);if(idx<0)return[];
const slice=[];
for(let i=idx;i<all.length;i++){if(i>idx&&all[i].tagName==='H2')break;slice.push(all[i]);}
return slice;
};
const speakNext=()=>{
if(!synth||!speakQueue.length){stopSpeak();return;}
if(speakEl)speakEl.classList.remove('is-reading');
speakEl=speakQueue.shift();
speakEl.classList.add('is-reading');
speakEl.scrollIntoView({behavior:'smooth',block:'nearest'});
const u=new SpeechSynthesisUtterance(cleanText(speakEl));
u.lang=JA?'ja-JP':'en-US';u.rate=1.0;
u.onend=()=>speakNext();u.onerror=()=>stopSpeak();
synth.speak(u);
};
const startSpeak=(btn,startH2)=>{
if(!synth)return;
const same=speakBtn===btn;stopSpeak();if(same)return;
speakQueue=collectBlocks(startH2);if(!speakQueue.length)return;
speakBtn=btn;btn.setAttribute('aria-pressed','true');btn.textContent=JA?'停止':'Stop';
speakNext();
};
const sIn=document.getElementById('dk-search');
const sRes=document.getElementById('dk-search-res');
const runSearch=()=>{
if(!sIn||!sRes)return;
const q=sIn.value.trim().toLowerCase();
if(!q){sRes.classList.remove('is-open');sRes.innerHTML='';return;}
const hits=(data().search||[]).filter(it=>it.q.includes(q)).slice(0,12);
if(!hits.length){
sRes.innerHTML=`<div class="dk-search-item"><div class="dk-search-item-sub">${JA?'見つかりませんでした':'No matches'}</div></div>`;
sRes.classList.add('is-open');return;
}
sRes.innerHTML=hits.map(it=>`<button type="button" class="dk-search-item" data-jump="${it.href}"><div class="dk-search-item-title"></div><div class="dk-search-item-sub"></div></button>`).join('');
[...sRes.children].forEach((node,i)=>{
node.querySelector('.dk-search-item-title').textContent=hits[i].title;
node.querySelector('.dk-search-item-sub').textContent=hits[i].sub;
});
sRes.classList.add('is-open');
};
sIn?.addEventListener('input',runSearch);
sIn?.addEventListener('focus',runSearch);
sIn?.addEventListener('keydown',e=>{if(e.key==='Enter')sRes?.querySelector('[data-jump]')?.click();});
document.addEventListener('mouseover',e=>{
const t=e.target.closest?.('.dk-term');if(t)showBal(t,false);
else if(e.target.closest?.('#dk-balloon'))clearTimeout(hideTm);
});
document.addEventListener('mouseout',e=>{
if(pinTerm)return;
if(e.target.closest?.('.dk-term')||e.target.closest?.('#dk-balloon'))hideTm=setTimeout(()=>{if(!pinTerm)hideBal();},180);
});
document.addEventListener('focusin',e=>{
const t=e.target.closest?.('.dk-term');if(t)showBal(t,false);
});
document.addEventListener('focusout',e=>{
if(pinTerm)return;
if(e.target.closest?.('.dk-term'))hideTm=setTimeout(()=>{if(!pinTerm)hideBal();},120);
});
document.addEventListener('keydown',e=>{
if(e.key==='Escape'){hideBal();stopSpeak();closeDrawer();sRes?.classList.remove('is-open');}
if(e.key==='/'&&sIn&&!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)){e.preventDefault();sIn.focus();}
if(e.key==='g'&&drw&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)){
e.preventDefault();drw.classList.contains('is-open')?closeDrawer():openDrawer('',null);
}
});
document.addEventListener('click',async e=>{
const og=e.target.closest('[data-open-glossary]');
if(og){drw?.classList.contains('is-open')?closeDrawer():openDrawer('',og);return;}
if(e.target.closest('[data-close-glossary]')||e.target===drwBg){closeDrawer();return;}
const tm=e.target.closest('.dk-term');
if(tm){e.stopPropagation();if(pinTerm===tm){hideBal();}else{showBal(tm,true);}return;}
const bm=e.target.closest('#dk-balloon-m');
if(bm){e.preventDefault();const id=(bm.getAttribute('href')||'').replace(/^#/,'');hideBal();
if(drw&&id){openDrawer(id,null);}else{jumpTo('#'+id);}return;}
if(!e.target.closest('#dk-balloon'))hideBal();
const jmp=e.target.closest('[data-jump]');
if(jmp){jumpTo(jmp.dataset.jump);sRes?.classList.remove('is-open');if(sIn)sIn.value='';return;}
if(!e.target.closest('.dk-search-wrap'))sRes?.classList.remove('is-open');
const pk=e.target.closest('[data-pick]');
if(pk){const box=pk.closest('[data-picker]');const idx=pk.dataset.pick;
box.querySelectorAll('[data-pick]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.pick===idx)));
box.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==idx);return;}
const fl=e.target.closest('[data-filter]');
if(fl){const sc=fl.closest('[data-filter-scope]');const g=fl.dataset.filter;
sc.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===g)));
sc.querySelectorAll('.dk-card').forEach(c=>{c.hidden=g!=='all'&&c.dataset.group!==g;});return;}
const dp=e.target.closest('[data-deep-peek]');
if(dp){const box=dp.closest('.dk-deep');const exp=box.classList.toggle('is-expanded');
dp.setAttribute('aria-expanded',String(exp));dp.textContent=JA?(exp?'閉じる':'開く'):(exp?'Hide':'Show');return;}
const sd=e.target.closest('[data-set-depth]');
if(sd){setDepth(sd.dataset.setDepth,true);try{localStorage.setItem('dk-depth',sd.dataset.setDepth);}catch{}return;}
const sp=e.target.closest('[data-speak-page]');
if(sp){startSpeak(sp,null);return;}
const ss=e.target.closest('[data-speak-section]');
if(ss){startSpeak(ss,ss.closest('h2'));return;}
const sc=e.target.closest('[data-set-scale]');
if(sc){const v=sc.dataset.setScale;v==='md'?R.removeAttribute('data-scale'):R.setAttribute('data-scale',v);
document.querySelectorAll('[data-set-scale]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.setScale===v)));
try{localStorage.setItem('dk-scale',v);}catch{}return;}
const th=e.target.closest('[data-toggle-theme]');
if(th){const next=isLight()?'dark':'light';R.setAttribute('data-theme',next);showTheme();
try{localStorage.setItem('dk-theme',next);}catch{}return;}
const b=e.target.closest('[data-copy]');if(!b)return;
const pre=b.closest('.dk-code')?.querySelector('pre');if(!pre)return;
try{await navigator.clipboard.writeText(pre.textContent||'');
const o=b.textContent;b.textContent=JA?'コピー済':'Copied';
setTimeout(()=>b.textContent=o,1200);}catch{}
});
try{
const sv=localStorage.getItem('dk-scale');if(sv&&sv!=='md'){R.setAttribute('data-scale',sv);
document.querySelectorAll('[data-set-scale]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.setScale===sv)));}
const st=localStorage.getItem('dk-theme');if(st==='light'||st==='dark')R.setAttribute('data-theme',st);
const sd=localStorage.getItem('dk-depth');if(sd&&document.querySelector('[data-set-depth]'))setDepth(sd);
}catch{}
showTheme();
try{OS_LIGHT.addEventListener('change',showTheme);}catch{}
const syncChecklists=()=>{
const pKey='dk-chk:'+location.pathname+':'+document.title;
let saved={};try{saved=JSON.parse(localStorage.getItem(pKey)||'{}');}catch{}
document.querySelectorAll('[data-checklist]').forEach(wrap=>{
const boxes=[...wrap.querySelectorAll('input[data-chk]')];
boxes.forEach(b=>{if(b.dataset.chk in saved)b.checked=!!saved[b.dataset.chk];});
const upd=()=>{
const done=boxes.filter(b=>b.checked).length,tot=boxes.length;
const lbl=wrap.querySelector('[data-chk-count]');
if(lbl)lbl.textContent=JA?`${done} / ${tot} 完了`:`${done} / ${tot} done`;
wrap.style.setProperty('--dk-check-pct',(tot?Math.round(done*100/tot):0)+'%');
};
upd();
wrap.addEventListener('change',e=>{
const inp=e.target.closest('input[data-chk]');if(!inp)return;
saved[inp.dataset.chk]=inp.checked;
try{localStorage.setItem(pKey,JSON.stringify(saved));}catch{}
upd();
});
});
};
syncChecklists();
const toc=[...document.querySelectorAll('.dk-toc a[href^="#"]')];
if(toc.length&&'IntersectionObserver'in window){
const map=new Map(toc.map(a=>[a.getAttribute('href').slice(1),a]));
const obs=new IntersectionObserver(es=>{
for(const en of es)if(en.isIntersecting){
toc.forEach(a=>a.removeAttribute('aria-current'));
map.get(en.target.id)?.setAttribute('aria-current','location');
}},{rootMargin:'-8% 0px -75% 0px'});
for(const id of map.keys()){const el=document.getElementById(id);if(el)obs.observe(el);}
}
const tabs=[...document.querySelectorAll('.dk-tabs .dk-tab[href^="#"]')];
if(tabs.length){const sync=()=>{const h=location.hash||'#home';
tabs.forEach(t=>t.toggleAttribute('aria-current',t.getAttribute('href')===h));
tabs.forEach(t=>{if(t.getAttribute('href')===h)t.setAttribute('aria-current','page');});};
addEventListener('hashchange',sync);sync();}
let ticking=false;const prog=()=>{ticking=false;
const max=Math.max(1,document.documentElement.scrollHeight-innerHeight);
R.style.setProperty('--dk-progress',Math.min(1,Math.max(0,scrollY/max)).toFixed(4));};
addEventListener('scroll',()=>{
if(bal?.classList.contains('is-open')){if(performance.now()-balAt<140&&actTerm)posBal(actTerm);else hideBal();}
if(!ticking){ticking=true;requestAnimationFrame(prog);}
},{passive:true});prog();
addEventListener('beforeunload',stopSpeak);
})();
