import { followBalloonMoreLink, hideBalloon, hideBalloonSoonAfterFocusLeaves, hideBalloonSoonAfterMouseLeaves, showBalloonForFocusedTerm, showBalloonForHoveredTerm, togglePinnedBalloon } from './balloon.ts';
import { syncChecklists } from './checklists.ts';
import { copyCodeFromButton, filterCards, restoreSavedReadingAid, restoreSavedScale, setScaleFromButton, showPickedPanel, toggleReadingAid } from './controls.ts';
import { elementById, eventElement, focusIfFocusable, isTypingInField } from './dom.ts';
import { closeDrawer, hasDrawer, isGlossaryCloser, keepTabInsideDrawer, listenToDrawerSearch, toggleDrawer } from './drawer.ts';
import { followHashWithTabs, followScroll, highlightCurrentTocSection } from './navigation.ts';
import { focusSearchOnSlash, hideSearchResults, jumpFromSearchHitOrLink, listenToSearchInput } from './search.ts';
import { cycleSpeechRate, prepareSpeech, restoreSavedSpeechRate, speakFromClickedBlock, speakPage, speakSection, speakWithPickedVoice, stepSpeech, stopSpeak, togglePause } from './speech.ts';
import { followOsThemeChanges, restoreSavedTheme, showTheme, toggleTheme } from './theme.ts';
import { restoreSavedDepth, setDepthFromButton, toggleDeepBlock } from './views.ts';
import { restoreSavedVoice } from './voices.ts';

type ClickAction=(event:MouseEvent)=>boolean;
const hasModifierKey=(event:KeyboardEvent):boolean=>event.metaKey||event.ctrlKey||event.altKey;
const closeEverything=():void=>{hideBalloon();stopSpeak();closeDrawer();hideSearchResults();};
const printPage=():void=>{closeEverything();print();};
const skipToMain=(_link:Element,event:Event):void=>{event.preventDefault();focusIfFocusable(elementById('all'));};
const toggleDrawerOnG=(event:KeyboardEvent):void=>{
if(event.key!=='g'||!hasDrawer()||hasModifierKey(event)||isTypingInField())return;
event.preventDefault();toggleDrawer(null);
};
const handleShortcutKey=(event:KeyboardEvent):void=>{
if(event.key==='Escape')closeEverything();
focusSearchOnSlash(event);
keepTabInsideDrawer(event);
toggleDrawerOnG(event);
};
const actOnClickInside=(selector:string,action:(element:Element,event:MouseEvent)=>void):ClickAction=>event=>{
const element=eventElement(event)?.closest(selector);if(!element)return false;
action(element,event);
return true;
};
const closeDrawerOnCloserClick=(event:MouseEvent):boolean=>{
const target=eventElement(event);
if(!target||!isGlossaryCloser(target))return false;
closeDrawer();
return true;
};
const CLICKS_HANDLED_BEFORE_BALLOON_CLOSES:readonly ClickAction[]=[
actOnClickInside('[data-open-glossary]',toggleDrawer),
closeDrawerOnCloserClick,
actOnClickInside('.dk-term',togglePinnedBalloon),
actOnClickInside('#dk-balloon-m',followBalloonMoreLink),
];
const PAGE_CONTROL_CLICKS:readonly ClickAction[]=[
actOnClickInside('[data-pick]',showPickedPanel),
actOnClickInside('[data-filter]',filterCards),
actOnClickInside('[data-deep-peek]',toggleDeepBlock),
actOnClickInside('[data-set-depth]',setDepthFromButton),
actOnClickInside('[data-speak-page]',speakPage),
actOnClickInside('[data-speak-section]',speakSection),
actOnClickInside('[data-speech-rate]',cycleSpeechRate),
actOnClickInside('[data-speech-step]',stepSpeech),
actOnClickInside('[data-speech-pause]',togglePause),
actOnClickInside('[data-speech-stop]',stopSpeak),
actOnClickInside('[data-toggle-reading-aid]',toggleReadingAid),
actOnClickInside('[data-set-scale]',setScaleFromButton),
actOnClickInside('[data-print-page]',printPage),
actOnClickInside('[data-toggle-theme]',toggleTheme),
actOnClickInside('.dk-skip',skipToMain),
speakFromClickedBlock,
];
const firstClickActionHandles=(clickActions:readonly ClickAction[],event:MouseEvent):boolean=>clickActions.some(action=>action(event));
const handleClick=async(event:MouseEvent):Promise<void>=>{
if(firstClickActionHandles(CLICKS_HANDLED_BEFORE_BALLOON_CLOSES,event))return;
const target=eventElement(event);if(!target)return;
if(!target.closest('#dk-balloon'))hideBalloon();
if(actOnClickInside('[data-jump]',jumpFromSearchHitOrLink)(event))return;
if(!target.closest('.dk-search-wrap'))hideSearchResults();
if(firstClickActionHandles(PAGE_CONTROL_CLICKS,event))return;
await copyCodeFromButton(target);
};
const listenToDocument=<Type extends keyof DocumentEventMap>(type:Type,listener:(event:DocumentEventMap[Type])=>void):void=>document.addEventListener(type,listener);
const listenToThePage=():void=>{
listenToDocument('mouseover',showBalloonForHoveredTerm);
listenToDocument('mouseout',hideBalloonSoonAfterMouseLeaves);
listenToDocument('focusin',showBalloonForFocusedTerm);
listenToDocument('focusout',hideBalloonSoonAfterFocusLeaves);
listenToDocument('keydown',handleShortcutKey);
listenToDocument('click',handleClick);
listenToDocument('change',speakWithPickedVoice);
};
const restoreSavedSettings=():void=>{
try{restoreSavedScale();restoreSavedTheme();restoreSavedDepth();restoreSavedSpeechRate();restoreSavedReadingAid();restoreSavedVoice();}catch{}
};
const enhancePage=():void=>{
listenToDrawerSearch();
listenToSearchInput();
listenToThePage();
restoreSavedSettings();
prepareSpeech();
showTheme();
followOsThemeChanges();
syncChecklists();
highlightCurrentTocSection();
followHashWithTabs();
};
enhancePage();
followScroll();
addEventListener('beforeunload',stopSpeak);
