import { restartFlash, rootElement } from './dom.ts';
import { READER_TEXT } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';

const isSimpleView=():boolean=>rootElement.getAttribute('data-depth')==='simple';
const expandDeepBlockFoldedBySimpleView=(element:Element):void=>{
const deepBlock=element.closest('.dk-deep');
if(!deepBlock||!isSimpleView())return;
deepBlock.classList.add('is-expanded');
const peekButton=deepBlock.querySelector('[data-deep-peek]');if(!peekButton)return;
peekButton.setAttribute('aria-expanded','true');peekButton.textContent=READER_TEXT.hideDeepBlock;
};
const jumpTo=(href:string|null):void=>{
const id=(href||'').replace(/^#/,'');if(!id)return;
const target=document.getElementById(id);if(!target)return;
expandDeepBlockFoldedBySimpleView(target);
target.scrollIntoView({behavior:'smooth',block:'center'});
restartFlash(target);
setTimeout(()=>target.classList.remove('dk-flash'),1500);
};
const syncReadTime=():void=>{
const readTime=document.querySelector('.dk-readtime');if(!readTime)return;
const mins=isSimpleView()?readTime.getAttribute('data-mins-simple'):readTime.getAttribute('data-mins-full');
if(mins)readTime.textContent=READER_TEXT.readingTime(mins);
};
let toastTimer:ReturnType<typeof setTimeout>|undefined;
const createToast=():HTMLDivElement=>{
const toast=document.createElement('div');
toast.className='dk-toast';toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');
document.body.appendChild(toast);
return toast;
};
const notify=(message:string):void=>{
const toast=document.querySelector('.dk-toast')||createToast();
toast.textContent=message;toast.classList.add('is-visible');
clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('is-visible'),2000);
};
const applyDepth=(depth:string):void=>{
if(depth==='simple'){rootElement.setAttribute('data-depth','simple');return;}
rootElement.removeAttribute('data-depth');
};
const collapseDeepBlock=(deepBlock:Element):void=>{
deepBlock.classList.remove('is-expanded');
const peekButton=deepBlock.querySelector('[data-deep-peek]');if(!peekButton)return;
peekButton.setAttribute('aria-expanded','false');peekButton.textContent=READER_TEXT.showDeepBlock;
};
const announceDepth=(depth:string):void=>{
const deepBlockCount=document.querySelectorAll('.dk-deep').length;
notify(depth==='simple'?READER_TEXT.simpleViewNotice(deepBlockCount):READER_TEXT.fullViewNotice);
};
const setDepth=(depth:string,announce:boolean):void=>{
applyDepth(depth);
document.querySelectorAll('.dk-deep.is-expanded').forEach(collapseDeepBlock);
document.querySelectorAll('[data-set-depth]').forEach(button=>button.setAttribute('aria-pressed',String(button.getAttribute('data-set-depth')===depth)));
syncReadTime();
if(announce)announceDepth(depth);
};
const toggleDeepBlock=(peekButton:Element):void=>{
const deepBlock=peekButton.closest('.dk-deep');if(!deepBlock)return;
const expanded=deepBlock.classList.toggle('is-expanded');
peekButton.setAttribute('aria-expanded',String(expanded));
peekButton.textContent=expanded?READER_TEXT.hideDeepBlock:READER_TEXT.showDeepBlock;
};
const setDepthFromButton=(depthButton:Element):void=>{
const depth=depthButton.getAttribute('data-set-depth')??'';
setDepth(depth,true);
saveSetting('dk-depth',depth);
};
const restoreSavedDepth=():void=>{
const savedDepth=savedSetting('dk-depth');
if(savedDepth&&document.querySelector('[data-set-depth]'))setDepth(savedDepth,false);
};
export { isSimpleView, jumpTo, restoreSavedDepth, setDepthFromButton, toggleDeepBlock };
