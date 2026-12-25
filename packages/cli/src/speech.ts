import { allMatching, firstMatching } from './dom.ts';
import { readerText } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';
import { isSimpleView } from './views.ts';

const speech='speechSynthesis'in window?window.speechSynthesis:null;
const removeSpeakButtonsWithoutSpeech=():void=>{
if(speech)return;
allMatching('[data-speak-page],[data-speak-section],[data-speech-rate]').forEach(element=>element.remove());
};
type SpeechRate=readonly[rate:number,label:'speechSlow'|'speechNormal'|'speechFast'];
const NORMAL_RATE:SpeechRate=[1,'speechNormal'];
const SPEECH_RATES:readonly SpeechRate[]=[[0.8,'speechSlow'],NORMAL_RATE,[1.25,'speechFast']];
let speechRate=NORMAL_RATE;
const showSpeechRate=(rate:SpeechRate|undefined):void=>{
if(!rate)return;
speechRate=rate;
allMatching('[data-speech-rate]').forEach(button=>button.textContent=readerText(rate[1]));
};
const cycleSpeechRate=():void=>{
showSpeechRate(SPEECH_RATES[(SPEECH_RATES.indexOf(speechRate)+1)%SPEECH_RATES.length]);
saveSetting('dk-speech-rate',String(speechRate[0]));
};
const restoreSavedSpeechRate=():void=>showSpeechRate(SPEECH_RATES.find(([rate])=>String(rate)===savedSetting('dk-speech-rate')));
let speakButton:Element|null=null,blockBeingRead:Element|null=null,blocksToRead:Element[]=[];
const unmarkBlockBeingRead=():void=>{
if(!blockBeingRead)return;
blockBeingRead.classList.remove('is-reading');blockBeingRead=null;
};
const resetSpeakButton=():void=>{
if(!speakButton)return;
speakButton.setAttribute('aria-pressed','false');
speakButton.textContent=readerText('listen');speakButton=null;
};
const stopSpeak=():void=>{
if(speech)speech.cancel();
blocksToRead=[];
unmarkBlockBeingRead();
resetSpeakButton();
};
const textToRead=(block:Element):string=>{
const copy=block.cloneNode(true);if(!(copy instanceof Element))return'';
copy.querySelectorAll('.dk-help,.dk-sec-num,.dk-anchor,.dk-speak-sec,.dk-code,pre,svg,rt,rp,button:not(.dk-term)').forEach(node=>node.remove());
return(copy.textContent||'').replace(/\s+/g,' ').trim();
};
const isReadAloudBlock=(block:Element):boolean=>{
if(block.closest('.dk-toc,.dk-code,.dk-topbar,.dk-tabs,.dk-book'))return false;
if(isSimpleView()&&block.closest('.dk-deep:not(.is-expanded)'))return false;
if(!(block instanceof HTMLElement)||block.offsetParent===null)return false;
return textToRead(block).length>0;
};
const blocksOfSectionStartingAt=(blocks:readonly Element[],sectionHeading:Element):Element[]=>{
const start=blocks.indexOf(sectionHeading);if(start<0)return[];
const section=blocks.slice(start);
const nextSection=section.findIndex((block,index)=>index>0&&block.tagName==='H2');
return nextSection<0?section:section.slice(0,nextSection);
};
const collectBlocks=(sectionHeading:Element|null):Element[]=>{
const shell=firstMatching('.dk-shell');if(!shell)return[];
const blocks=[...shell.querySelectorAll('h1,h2,h3,p,li,blockquote,dt,dd')].filter(isReadAloudBlock);
if(!sectionHeading)return blocks;
return blocksOfSectionStartingAt(blocks,sectionHeading);
};
const markBlockBeingRead=(block:Element):void=>{
if(blockBeingRead)blockBeingRead.classList.remove('is-reading');
blockBeingRead=block;
block.classList.add('is-reading');
block.scrollIntoView({behavior:'smooth',block:'nearest'});
};
const utteranceReading=(block:Element):SpeechSynthesisUtterance=>{
const utterance=new SpeechSynthesisUtterance(textToRead(block));
utterance.lang=readerText('speechLang');utterance.rate=speechRate[0];
utterance.onend=()=>speakNext();utterance.onerror=()=>stopSpeak();
return utterance;
};
const speakNext=():void=>{
const nextBlock=blocksToRead.shift();
if(!speech||!nextBlock){stopSpeak();return;}
markBlockBeingRead(nextBlock);
speech.speak(utteranceReading(nextBlock));
};
const startSpeak=(button:Element,sectionHeading:Element|null):void=>{
if(!speech)return;
const sameButtonStopsReading=speakButton===button;stopSpeak();if(sameButtonStopsReading)return;
blocksToRead=collectBlocks(sectionHeading);if(!blocksToRead.length)return;
speakButton=button;button.setAttribute('aria-pressed','true');button.textContent=readerText('stopListening');
speakNext();
};
const speakPage=(speakPageButton:Element):void=>startSpeak(speakPageButton,null);
const speakSection=(speakSectionButton:Element):void=>startSpeak(speakSectionButton,speakSectionButton.closest('h2'));
export { cycleSpeechRate, removeSpeakButtonsWithoutSpeech, restoreSavedSpeechRate, speakPage, speakSection, stopSpeak };
