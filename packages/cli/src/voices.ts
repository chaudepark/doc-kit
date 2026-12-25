import { allMatching, newElement, setHidden } from './dom.ts';
import { readerText } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';

const speech='speechSynthesis'in window?window.speechSynthesis:null;
const SPEECH_LANG=readerText('speechLang');
const NOVELTY_VOICE=/\b(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley|Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Fred|Good News|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;
const VOICES_BEST_FIRST:readonly RegExp[]=[/Premium|Enhanced|Natural|Neural/i,/\b(Kyoko|O-Ren|Hattori|Samantha|Ava|Allison|Alex|Daniel|Karen)\b/,/^/];
let voices:SpeechSynthesisVoice[]=[],voice:SpeechSynthesisVoice|undefined,savedVoice:string|null=null;
const languageOf=(candidate:SpeechSynthesisVoice):string=>candidate.lang.replace('_','-');
const speaksThePageLanguage=(candidate:SpeechSynthesisVoice):boolean=>candidate.localService&&languageOf(candidate).startsWith(SPEECH_LANG.slice(0,2));
const rankOf=(candidate:SpeechSynthesisVoice):number=>{
const rank=NOVELTY_VOICE.test(candidate.name)?VOICES_BEST_FIRST.length:VOICES_BEST_FIRST.findIndex(names=>names.test(candidate.name));
return rank*2+Number(languageOf(candidate)!==SPEECH_LANG);
};
const voiceOption=(candidate:SpeechSynthesisVoice):HTMLOptionElement=>{
const option=newElement('option');
option.textContent=candidate.name;option.selected=candidate===voice;
return option;
};
const showVoices=(picker:Element):void=>{
picker.replaceChildren(...voices.map(voiceOption));
setHidden(picker,voices.length<2);
};
const listVoices=():void=>{
if(!speech)return;
voices=speech.getVoices().filter(speaksThePageLanguage).sort((one,other)=>rankOf(one)-rankOf(other));
voice=voices.find(candidate=>candidate.name===savedVoice)??voices[0];
allMatching('[data-speech-voice]').forEach(showVoices);
};
const followVoices=():void=>{
if(speech)speech.onvoiceschanged=listVoices;
listVoices();
};
const restoreSavedVoice=():void=>{savedVoice=savedSetting('dk-speech-voice');};
const pickVoice=(picker:HTMLSelectElement):void=>{
savedVoice=picker.value;
saveSetting('dk-speech-voice',savedVoice);
listVoices();
};
const voiceAt=(utterance:SpeechSynthesisUtterance):void=>{
utterance.lang=SPEECH_LANG;
if(voice)utterance.voice=voice;
};
export { followVoices, pickVoice, restoreSavedVoice, speech, voiceAt };
