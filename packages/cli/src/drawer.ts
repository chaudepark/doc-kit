import { focusIfFocusable, restartFlash, setHidden } from './dom.ts';
import { pageDataReparsedWhenItsTextChanged } from './page-data.ts';
import type { GlossaryEntry, PageData } from './schemas/page-data.ts';

const drawer=document.getElementById('dk-drawer');
const drawerBackdrop=document.getElementById('dk-drawer-bg');
const drawerList=document.getElementById('dk-drawer-list');
const drawerSearch=document.getElementById('dk-drawer-in');
let drawerOpener:Element|null=null,drawerListBuiltFrom:PageData|null=null;
const glossaryEntrySearchText=(entry:GlossaryEntry):string=>[entry.term,...entry.aliases,entry.desc].join(' ').toLowerCase();
const glossaryEntryHeading=(entry:GlossaryEntry):string=>entry.aliases.length?`${entry.term} (${entry.aliases.join(' / ')})`:entry.term;
const glossaryItem=(entry:GlossaryEntry):HTMLDivElement=>{
const item=document.createElement('div');item.className='dk-drawer-item';item.dataset['gid']=entry.id;
const heading=document.createElement('dt'),description=document.createElement('dd');
item.append(heading,description);
item.dataset['q']=glossaryEntrySearchText(entry);
heading.textContent=glossaryEntryHeading(entry);
description.textContent=entry.desc;
return item;
};
const buildDrawer=():void=>{
const pageData=pageDataReparsedWhenItsTextChanged();if(drawerListBuiltFrom===pageData||!drawerList)return;drawerListBuiltFrom=pageData;
drawerList.replaceChildren(...pageData.glossary.map(glossaryItem));
};
const showAllGlossaryItems=():void=>drawerList?.querySelectorAll('.dk-drawer-item').forEach(item=>setHidden(item,false));
const clearDrawerSearch=():void=>{
if(!(drawerSearch instanceof HTMLInputElement))return;
drawerSearch.value='';
showAllGlossaryItems();
};
const setGlossaryButtonsExpanded=(expanded:string):void=>document.querySelectorAll('[data-open-glossary]').forEach(button=>button.setAttribute('aria-expanded',expanded));
const scrollToAndFlashGlossaryItem=(list:HTMLElement,glossaryId:string):void=>{
const item=list.querySelector(`[data-gid="${CSS.escape(glossaryId)}"]`);if(!(item instanceof HTMLElement))return;
item.scrollIntoView({behavior:'smooth',block:'center'});
restartFlash(item);
};
const showDrawer=(shownDrawer:HTMLElement,backdrop:HTMLElement):void=>{
shownDrawer.classList.add('is-open');backdrop.classList.add('is-open');
setGlossaryButtonsExpanded('true');
};
const openDrawer=(focusId:string,opener:Element|null):void=>{
if(!drawer||!drawerBackdrop)return;
buildDrawer();
drawerOpener=opener||document.activeElement;
clearDrawerSearch();
showDrawer(drawer,drawerBackdrop);
if(focusId&&drawerList){scrollToAndFlashGlossaryItem(drawerList,focusId);return;}
drawerSearch?.focus();
};
const closeDrawer=():void=>{
if(!drawer?.classList.contains('is-open'))return;
drawer.classList.remove('is-open');drawerBackdrop?.classList.remove('is-open');
setGlossaryButtonsExpanded('false');
focusIfFocusable(drawerOpener);
};
const toggleDrawer=(opener:Element|null):void=>{
if(drawer?.classList.contains('is-open')){closeDrawer();return;}
openDrawer('',opener);
};
const filterGlossaryBySearch=():void=>{
if(!(drawerSearch instanceof HTMLInputElement))return;
const query=drawerSearch.value.trim().toLowerCase();
drawerList?.querySelectorAll('.dk-drawer-item').forEach(item=>setHidden(item,!!query&&!(item.getAttribute('data-q')??'').includes(query)));
};
const listenToDrawerSearch=():void=>drawerSearch?.addEventListener('input',filterGlossaryBySearch);
const isGlossaryCloser=(target:Element):boolean=>target.closest('[data-close-glossary]')!==null||target===drawerBackdrop;
const hasDrawer=():boolean=>drawer!==null;
export { closeDrawer, hasDrawer, isGlossaryCloser, listenToDrawerSearch, openDrawer, toggleDrawer };
