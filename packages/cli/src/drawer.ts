import { allMatching, elementById, focusIfFocusable, isOpen, markClosed, markExpanded, markOpen, newElement, restartFlash, setHidden } from './dom.ts';
import { pageDataReparsedWhenItsTextChanged } from './page-data.ts';
import type { GlossaryEntry, PageData } from './schemas/page-data.ts';

const drawer=elementById('dk-drawer');
const drawerBackdrop=elementById('dk-drawer-bg');
const drawerList=elementById('dk-drawer-list');
const drawerSearch=elementById('dk-drawer-in');
let drawerOpener:Element|null=null,drawerListBuiltFrom:PageData|null=null;
const glossaryEntrySearchText=(entry:GlossaryEntry):string=>[entry.term,...entry.aliases,entry.desc].join(' ').toLowerCase();
const glossaryEntryHeading=(entry:GlossaryEntry):string=>entry.aliases.length?`${entry.term} (${entry.aliases.join(' / ')})`:entry.term;
const glossaryItem=(entry:GlossaryEntry):HTMLDivElement=>{
const item=newElement('div');item.className='dk-drawer-item';item.dataset['gid']=entry.id;
const heading=newElement('dt'),description=newElement('dd');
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
const setGlossaryButtonsExpanded=(expanded:boolean):void=>allMatching('[data-open-glossary]').forEach(button=>markExpanded(button,expanded));
const scrollToAndFlashGlossaryItem=(list:HTMLElement,glossaryId:string):void=>{
const item=list.querySelector(`[data-gid="${CSS.escape(glossaryId)}"]`);if(!(item instanceof HTMLElement))return;
item.tabIndex=-1;item.focus({preventScroll:true});
item.scrollIntoView({behavior:'smooth',block:'center'});
restartFlash(item);
};
const showDrawer=(shownDrawer:HTMLElement,backdrop:HTMLElement):void=>{
markOpen(shownDrawer);markOpen(backdrop);
setGlossaryButtonsExpanded(true);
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
if(!isOpen(drawer))return;
markClosed(drawer);markClosed(drawerBackdrop);
setGlossaryButtonsExpanded(false);
focusIfFocusable(drawerOpener);
};
const toggleDrawer=(opener:Element|null):void=>{
if(isOpen(drawer)){closeDrawer();return;}
openDrawer('',opener);
};
const filterGlossaryBySearch=():void=>{
if(!(drawerSearch instanceof HTMLInputElement))return;
const query=drawerSearch.value.trim().toLowerCase();
drawerList?.querySelectorAll('.dk-drawer-item').forEach(item=>setHidden(item,!!query&&!(item.getAttribute('data-q')??'').includes(query)));
};
const keepTabInsideDrawer=(event:KeyboardEvent):void=>{
if(event.key!=='Tab'||!drawer||!isOpen(drawer))return;
const stops=[...drawer.querySelectorAll('button,input')];if(event.shiftKey)stops.reverse();
const stop=stops.findIndex(element=>element===document.activeElement);if(stop>=0&&stop<stops.length-1)return;
event.preventDefault();focusIfFocusable(stops[0]??null);
};
const listenToDrawerSearch=():void=>drawerSearch?.addEventListener('input',filterGlossaryBySearch);
const isGlossaryCloser=(target:Element):boolean=>target.closest('[data-close-glossary]')!==null||target===drawerBackdrop;
const hasDrawer=():boolean=>drawer!==null;
export { closeDrawer, hasDrawer, isGlossaryCloser, keepTabInsideDrawer, listenToDrawerSearch, openDrawer, toggleDrawer };
