import { rootElement, setHidden } from './dom.ts';
import { READER_TEXT } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';

const showPickedPanel=(pickButton:Element):void=>{
const picker=pickButton.closest('[data-picker]');if(!picker)return;
const picked=pickButton.getAttribute('data-pick');
picker.querySelectorAll('[data-pick]').forEach(button=>button.setAttribute('aria-selected',String(button.getAttribute('data-pick')===picked)));
picker.querySelectorAll('[data-panel]').forEach(panel=>setHidden(panel,panel.getAttribute('data-panel')!==picked));
};
const filterCards=(filterButton:Element):void=>{
const scope=filterButton.closest('[data-filter-scope]');if(!scope)return;
const group=filterButton.getAttribute('data-filter');
scope.querySelectorAll('[data-filter]').forEach(button=>button.setAttribute('aria-pressed',String(button.getAttribute('data-filter')===group)));
scope.querySelectorAll('.dk-card').forEach(card=>setHidden(card,group!=='all'&&card.getAttribute('data-group')!==group));
};
const applyScale=(scale:string):void=>{
if(scale==='md'){rootElement.removeAttribute('data-scale');return;}
rootElement.setAttribute('data-scale',scale);
};
const markScaleButtons=(scale:string):void=>document.querySelectorAll('[data-set-scale]').forEach(button=>button.setAttribute('aria-pressed',String(button.getAttribute('data-set-scale')===scale)));
const setScaleFromButton=(scaleButton:Element):void=>{
const scale=scaleButton.getAttribute('data-set-scale')??'';
applyScale(scale);
markScaleButtons(scale);
saveSetting('dk-scale',scale);
};
const restoreSavedScale=():void=>{
const savedScale=savedSetting('dk-scale');if(!savedScale||savedScale==='md')return;
rootElement.setAttribute('data-scale',savedScale);
markScaleButtons(savedScale);
};
const copyCodeFromButton=async(target:Element):Promise<void>=>{
const copyButton=target.closest('[data-copy]');if(!copyButton)return;
const pre=copyButton.closest('.dk-code')?.querySelector('pre');if(!pre)return;
try{
await navigator.clipboard.writeText(pre.textContent||'');
const labelBeforeCopy=copyButton.textContent;copyButton.textContent=READER_TEXT.copied;
setTimeout(()=>copyButton.textContent=labelBeforeCopy,1200);
}catch{}
};
export { copyCodeFromButton, filterCards, restoreSavedScale, setScaleFromButton, showPickedPanel };
