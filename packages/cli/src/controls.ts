import { allMatching, markPressed, rootElement, setHidden } from './dom.ts';
import { readerText } from './reader-text.ts';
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
markPressed(scope,'data-filter',group);
scope.querySelectorAll('.dk-card').forEach(card=>setHidden(card,group!=='all'&&card.getAttribute('data-group')!==group));
};
const applyScale=(scale:string):void=>{
if(scale==='md'){rootElement.removeAttribute('data-scale');return;}
rootElement.setAttribute('data-scale',scale);
};
const markScaleButtons=(scale:string):void=>markPressed(document,'data-set-scale',scale);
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
const showReadingAid=(aided:boolean):void=>{
rootElement.toggleAttribute('data-reading-aid',aided);
allMatching('[data-toggle-reading-aid]').forEach(button=>button.setAttribute('aria-pressed',String(aided)));
};
const toggleReadingAid=():void=>{
const aided=!rootElement.hasAttribute('data-reading-aid');
showReadingAid(aided);
saveSetting('dk-reading-aid',aided?'on':'off');
};
const restoreSavedReadingAid=():void=>showReadingAid(savedSetting('dk-reading-aid')==='on');
const copyCodeFromButton=async(target:Element):Promise<void>=>{
const copyButton=target.closest('[data-copy]');if(!copyButton)return;
const pre=copyButton.closest('.dk-code')?.querySelector('pre');if(!pre)return;
try{
await navigator.clipboard.writeText(pre.textContent||'');
const labelBeforeCopy=copyButton.textContent;copyButton.textContent=readerText('copied');
setTimeout(()=>copyButton.textContent=labelBeforeCopy,1200);
}catch{}
};
export { copyCodeFromButton, filterCards, restoreSavedReadingAid, restoreSavedScale, setScaleFromButton, showPickedPanel, toggleReadingAid };
