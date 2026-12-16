import { allMatching, eventElement } from './dom.ts';
import { filledReaderText } from './reader-text.ts';
import { loadSavedChecks, saveChecks } from './schemas/saved-settings.ts';
import type { SavedChecks } from './schemas/saved-settings.ts';

type CheckSaver=(box:HTMLInputElement)=>void;
const checkId=(box:Element):string=>box.getAttribute('data-chk')??'';
const restoreChecks=(boxes:readonly HTMLInputElement[],savedChecks:SavedChecks):void=>boxes.forEach(box=>{if(checkId(box)in savedChecks)box.checked=!!savedChecks[checkId(box)];});
const showChecklistProgress=(checklist:HTMLElement,boxes:readonly HTMLInputElement[]):void=>{
const done=boxes.filter(box=>box.checked).length,total=boxes.length;
const progressLabel=checklist.querySelector('[data-chk-count]');
if(progressLabel)progressLabel.textContent=filledReaderText('checklistProgress',{done,total});
checklist.style.setProperty('--dk-check-pct',(total?Math.round(done*100/total):0)+'%');
};
const saveCheckChange=(event:Event,saveCheck:CheckSaver):void=>{
const box=eventElement(event)?.closest('input[data-chk]');if(box instanceof HTMLInputElement)saveCheck(box);
};
const setUpChecklist=(element:Element,savedChecks:SavedChecks,storageKey:string):void=>{
if(!(element instanceof HTMLElement))return;
const boxes=[...element.querySelectorAll('input[data-chk]')].filter(box=>box instanceof HTMLInputElement);
const saveCheck:CheckSaver=box=>{
savedChecks[checkId(box)]=box.checked;
saveChecks(storageKey,savedChecks);
showChecklistProgress(element,boxes);
};
restoreChecks(boxes,savedChecks);
showChecklistProgress(element,boxes);
element.addEventListener('change',event=>saveCheckChange(event,saveCheck));
};
const syncChecklists=():void=>{
const storageKey='dk-chk:'+location.pathname+':'+document.title;
const savedChecks=loadSavedChecks(storageKey);
allMatching('[data-checklist]').forEach(checklist=>setUpChecklist(checklist,savedChecks,storageKey));
};
export { syncChecklists };
