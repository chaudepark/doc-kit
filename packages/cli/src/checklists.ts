import { eventElement } from './dom.ts';
import { READER_TEXT } from './reader-text.ts';
import { loadSavedChecks, saveChecks } from './schemas/saved-settings.ts';
import type { SavedChecks } from './schemas/saved-settings.ts';

type Checklist={readonly element:HTMLElement;readonly boxes:readonly HTMLInputElement[];readonly savedChecks:SavedChecks;readonly storageKey:string};
const checkId=(box:Element):string=>box.getAttribute('data-chk')??'';
const restoreChecks=(boxes:readonly HTMLInputElement[],savedChecks:SavedChecks):void=>boxes.forEach(box=>{if(checkId(box)in savedChecks)box.checked=!!savedChecks[checkId(box)];});
const showChecklistProgress=(checklist:HTMLElement,boxes:readonly HTMLInputElement[]):void=>{
const done=boxes.filter(box=>box.checked).length,total=boxes.length;
const progressLabel=checklist.querySelector('[data-chk-count]');
if(progressLabel)progressLabel.textContent=READER_TEXT.checklistProgress(done,total);
checklist.style.setProperty('--dk-check-pct',(total?Math.round(done*100/total):0)+'%');
};
const saveCheckChange=(event:Event,checklist:Checklist):void=>{
const box=eventElement(event)?.closest('input[data-chk]');if(!(box instanceof HTMLInputElement))return;
checklist.savedChecks[checkId(box)]=box.checked;
saveChecks(checklist.storageKey,checklist.savedChecks);
showChecklistProgress(checklist.element,checklist.boxes);
};
const setUpChecklist=(element:Element,savedChecks:SavedChecks,storageKey:string):void=>{
if(!(element instanceof HTMLElement))return;
const boxes=[...element.querySelectorAll('input[data-chk]')].filter(box=>box instanceof HTMLInputElement);
const checklist:Checklist={element,boxes,savedChecks,storageKey};
restoreChecks(boxes,savedChecks);
showChecklistProgress(element,boxes);
element.addEventListener('change',event=>saveCheckChange(event,checklist));
};
const syncChecklists=():void=>{
const storageKey='dk-chk:'+location.pathname+':'+document.title;
const savedChecks=loadSavedChecks(storageKey);
document.querySelectorAll('[data-checklist]').forEach(checklist=>setUpChecklist(checklist,savedChecks,storageKey));
};
export { syncChecklists };
