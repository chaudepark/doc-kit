import { allMatching, eventElement, setHidden } from './dom.ts';
import { readerText } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';
import { collectBlocks, textToRead } from './speech-text.ts';
import { followVoices, pickVoice, speech, voiceAt } from './voices.ts';

const prepareSpeech=():void=>{
if(speech){followVoices();return;}
allMatching('[data-speak-page],[data-speak-section],[data-speech-rate],[data-speech-voice],.dk-player').forEach(element=>element.remove());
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
let blockIndex=0,pauseTimer:ReturnType<typeof setTimeout>|undefined,paused=false,utteranceBeingSpoken:SpeechSynthesisUtterance|null=null;
const unmarkBlockBeingRead=():void=>{
if(!blockBeingRead)return;
blockBeingRead.classList.remove('is-reading');blockBeingRead=null;
};
const resetSpeakButton=():void=>{
if(!speakButton)return;
speakButton.setAttribute('aria-pressed','false');
speakButton.textContent=readerText('listen');speakButton=null;
};
const showPlayer=(nowPaused:boolean):void=>{
paused=nowPaused;
allMatching('.dk-player').forEach(player=>setHidden(player,!blocksToRead.length));
allMatching('[data-speech-pause]').forEach(button=>button.setAttribute('aria-pressed',String(paused)));
};
const silence=():void=>{
clearTimeout(pauseTimer);utteranceBeingSpoken=null;
if(speech)speech.cancel();
};
const stopSpeak=():void=>{
silence();
blocksToRead=[];
unmarkBlockBeingRead();
resetSpeakButton();
showPlayer(false);
};
const markBlockBeingRead=(block:Element):void=>{
if(blockBeingRead)blockBeingRead.classList.remove('is-reading');
blockBeingRead=block;
block.classList.add('is-reading');
block.scrollIntoView({behavior:'smooth',block:'nearest'});
};
const utteranceReading=(block:Element):SpeechSynthesisUtterance=>{
const utterance=new SpeechSynthesisUtterance(textToRead(block));
voiceAt(utterance);utterance.rate=speechRate[0];
utterance.onend=()=>{if(utterance===utteranceBeingSpoken)pauseTimer=setTimeout(()=>speakBlockAt(blockIndex+1),/^H/.test(block.tagName)?350:180);};
utterance.onerror=()=>{if(utterance===utteranceBeingSpoken)stopSpeak();};
return utterance;
};
const speakBlockAt=(index:number):void=>{
silence();
const block=blocksToRead[index];
if(!speech||!block){stopSpeak();return;}
blockIndex=index;showPlayer(false);
markBlockBeingRead(block);
utteranceBeingSpoken=utteranceReading(block);
speech.speak(utteranceBeingSpoken);
};
const startSpeak=(button:Element,sectionHeading:Element|null):void=>{
if(!speech)return;
const sameButtonStopsReading=speakButton===button;stopSpeak();if(sameButtonStopsReading)return;
blocksToRead=collectBlocks(sectionHeading);if(!blocksToRead.length)return;
speakButton=button;button.setAttribute('aria-pressed','true');button.textContent=readerText('stopListening');
speakBlockAt(0);
};
const speakPage=(speakPageButton:Element):void=>startSpeak(speakPageButton,null);
const speakSection=(speakSectionButton:Element):void=>startSpeak(speakSectionButton,speakSectionButton.closest('h2'));
const stepSpeech=(stepButton:Element):void=>speakBlockAt(Math.max(0,blockIndex+Number(stepButton.getAttribute('data-speech-step'))));
const togglePause=():void=>{
if(paused){speakBlockAt(blockIndex);return;}
silence();showPlayer(true);
};
const speakFromClickedBlock=(event:MouseEvent):boolean=>{
const target=eventElement(event);if(!target||target.closest('a,button,label,input,select'))return false;
const clicked=blocksToRead.findLastIndex(block=>block.contains(target));if(clicked<0)return false;
speakBlockAt(clicked);
return true;
};
const speakWithPickedVoice=(event:Event):void=>{
const picker=eventElement(event);if(!(picker instanceof HTMLSelectElement)||!picker.matches('[data-speech-voice]'))return;
pickVoice(picker);
if(blocksToRead.length&&!paused)speakBlockAt(blockIndex);
};
export { cycleSpeechRate, prepareSpeech, restoreSavedSpeechRate, speakFromClickedBlock, speakPage, speakSection, speakWithPickedVoice, stepSpeech, stopSpeak, togglePause };
